"""Unit and integration tests for HTTP headers, static file serving, and server lifecycle."""
import errno
import hashlib
import io
import json
import logging
import os
import ssl
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch
from urllib.parse import urlparse

from app.config import Config
from app.http_headers import (
    HttpHeadersMixin,
    JsonLogFormatter,
    _apply_cors_headers,
    _effective_port,
    _extract_forwarded_ip,
    _extract_host_without_port,
    _is_local_dev_origin,
    _normalize_ip_str,
    _origin_matches_host,
    _send_json_not_modified,
    _set_json_cache_headers,
    _should_send_hsts,
    apply_cors_and_sec_headers,
    extract_request_origin,
    get_client_ip,
    handle_unhandled_exception,
    is_etag_match,
    is_origin_allowed,
    log_request_message,
    log_security_event,
    send_error_json,
    send_json,
)
from app.main import CutoverHTTPServer, GameRequestHandler, _configure_server_tls, _register_sigterm_handler, run_server
from app.static_files import (
    _CONFIG_CACHE,
    _STATIC_FILE_CACHE,
    _build_cached_config_payload,
    _hash_static_subdir,
    _send_200_static_response,
    _send_304_static_response,
    _store_static_cache_entry,
    load_and_cache_file,
    route_get_metadata,
    serve_file,
    serve_safe_path,
)
from app.storage.base import StorageUnavailableError
from tests.api_test_helpers import BaseAPITestCase


def _make_mock_handler(headers=None, body=b""):
    handler = MagicMock(spec=GameRequestHandler)
    handler.headers = headers or {}
    handler.rfile = io.BytesIO(body)
    handler.wfile = io.BytesIO()
    handler.send_error_json = MagicMock()
    return handler


class TestHTTPRoutingAndMetadata(BaseAPITestCase):
    """Tests HEAD, OPTIONS/CORS, unknown routes, static aliases, and metadata ETags."""

    def test_head_options_unknown_routes_and_static_aliases(self):
        st_head, _, _ = self.client.request_full("HEAD", "/")
        self.assertEqual(st_head, 200)

        st_opt1, _, hdrs1 = self.client.request_full(
            "OPTIONS", "/api/config", headers={"Origin": "https://evil.example.com"}
        )
        self.assertEqual(st_opt1, 204)
        self.assertNotIn("access-control-allow-origin", hdrs1)

        with patch.object(Config, "CORS_ALLOWED_ORIGINS", ["http://localhost:3000"]):
            st_opt2, _, hdrs2 = self.client.request_full(
                "OPTIONS", "/api/config", headers={"Origin": "http://localhost:3000"}
            )
            self.assertEqual(st_opt2, 204)
            self.assertEqual(hdrs2.get("access-control-allow-origin"), "http://localhost:3000")

        st_g404, d_g404 = self.client.request("GET", "/api/nonexistent/route")
        self.assertEqual(st_g404, 404)
        self.assertEqual(d_g404.get("error_code"), "endpoint_not_found")

        st_p404, d_p404 = self.client.request("POST", "/api/nonexistent/route", {})
        self.assertEqual(st_p404, 404)
        self.assertEqual(d_p404.get("error_code"), "endpoint_not_found")

        st_fav, _, hdrs_fav = self.client.request_full("GET", "/favicon.ico")
        self.assertEqual(st_fav, 200)
        st_fav_304, _, _ = self.client.request_full(
            "GET", "/favicon.ico", headers={"If-None-Match": hdrs_fav.get("etag", "")}
        )
        self.assertEqual(st_fav_304, 304)

        self.assertEqual(self.client.request_full("GET", "/robots.txt")[0], 200)
        self.assertEqual(self.client.request_full("GET", "/.well-known/security.txt")[0], 200)
        self.assertEqual(self.client.request_full("GET", "/static/nonexistent_file_xyz.js")[0], 404)

        for ep in ("/api/config", "/api/decks/presets", "/api/cards"):
            st_200, _, h_200 = self.client.request_full("GET", ep)
            self.assertEqual(st_200, 200)
            st_304, _, _ = self.client.request_full(
                "GET", ep, headers={"If-None-Match": h_200.get("etag", "")}
            )
            self.assertEqual(st_304, 304)


class TestHTTPHeadersAndLogging(unittest.TestCase):
    """Tests IP normalization, CORS/HSTS rules, JSON log formatting, and error helpers."""

    def test_ip_normalization_forwarded_ip_and_json_logging(self):
        self.assertEqual(_normalize_ip_str("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2:3:4:5:6")
        self.assertEqual(_normalize_ip_str("::ffff:192.0.2.1"), "192.0.2.1")
        self.assertIsNone(_normalize_ip_str("not_an_ip"))
        self.assertIsNone(_extract_forwarded_ip(_make_mock_handler(headers={"X-Forwarded-For": "   ,  "})))

        h_fwd = _make_mock_handler(
            headers={"X-Forwarded-For": "203.0.113.5, 10.0.0.1", "Referer": "https://cutover.example.com/room"}
        )
        h_fwd.client_address = ("10.0.0.1", 8080)
        with patch.object(Config, "TRUST_PROXY", True):
            self.assertEqual(get_client_ip(h_fwd), "10.0.0.1")
            h_no_fwd = _make_mock_handler()
            h_no_fwd.client_address = ("127.0.0.1", 12345)
            self.assertEqual(get_client_ip(h_no_fwd), "127.0.0.1")

        fmt = JsonLogFormatter()
        rec = logging.LogRecord("test", logging.INFO, __file__, 1, "hello %s", ("world",), None)
        self.assertEqual(json.loads(fmt.format(rec))["message"], "hello world")

        try:
            raise RuntimeError("boom")
        except RuntimeError:
            exc_rec = logging.LogRecord("app", logging.ERROR, __file__, 1, "failed", (), sys.exc_info())
        self.assertIn("exception", json.loads(fmt.format(exc_rec)))

        hm = _make_mock_handler()
        hm.client_address = ("127.0.0.1", 1234)
        hm.address_string.return_value = "127.0.0.1"
        hm.log_date_time_string.return_value = "01/Jan/2026"
        with patch.object(Config, "LOG_FORMAT", "json"):
            log_security_event("test_event", "127.0.0.1", game_id="g1")
            log_request_message(hm, "%s %s", "GET", "/api/health")

    def test_origin_matching_cors_hsts_and_malformed_url_guards(self):
        self.assertEqual(
            extract_request_origin(_make_mock_handler({"Origin": "https://example.com"})),
            "https://example.com",
        )
        self.assertIsNone(extract_request_origin(_make_mock_handler({})))
        self.assertEqual(
            extract_request_origin(_make_mock_handler({"Referer": "https://cutover.example.com/room"})),
            "https://cutover.example.com",
        )
        self.assertIsNone(extract_request_origin(_make_mock_handler({"Referer": "not-a-valid-url"})))
        self.assertIsNone(extract_request_origin(_make_mock_handler({"Referer": "http://[::1"})))

        self.assertEqual(_effective_port(None, "https"), 443)
        self.assertEqual(_effective_port(None, "http"), 80)
        self.assertIsNone(_effective_port(None, "ftp"))
        self.assertEqual(_extract_host_without_port(""), "")

        self.assertFalse(_origin_matches_host(urlparse("https://example.com"), ""))
        self.assertTrue(_origin_matches_host(urlparse("https://example.com"), "example.com:443", is_https=True))
        self.assertFalse(_origin_matches_host(urlparse("http://example.com"), "example.com", is_https=True))
        self.assertFalse(_origin_matches_host(urlparse("https://example.com"), "[::1"))

        with patch.dict(os.environ, {"K_SERVICE": "svc"}):
            self.assertFalse(_is_local_dev_origin("localhost", "localhost:8080"))
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("K_SERVICE", None)
            self.assertTrue(_is_local_dev_origin("localhost", "localhost:8080"))
            self.assertFalse(_is_local_dev_origin("localhost", "[::1"))

        self.assertTrue(is_origin_allowed("", "example.com"))
        self.assertFalse(is_origin_allowed("ftp://example.com", "example.com"))
        self.assertFalse(is_origin_allowed("http://[::1", "localhost"))

        h_cors = _make_mock_handler(headers={"Origin": "https://evil.example.com", "Host": ""})
        h_cors.close_connection = True
        with patch.object(Config, "CORS_ALLOWED_ORIGINS", ("https://allowed.example.com",)):
            _apply_cors_headers(h_cors, [])

        h_pub = _make_mock_handler(headers={"Host": "cutover.example.com", "X-Forwarded-Proto": "https"})
        h_pub.client_address = ("203.0.113.5", 443)
        with patch.object(Config, "TRUST_PROXY", True):
            self.assertTrue(_should_send_hsts(h_pub))
            apply_cors_and_sec_headers(h_pub)

        h_priv_host = _make_mock_handler(headers={"Host": "192.168.1.5", "X-Forwarded-Proto": "https"})
        h_priv_host.client_address = ("127.0.0.1", 443)
        with patch.object(Config, "TRUST_PROXY", True):
            self.assertFalse(_should_send_hsts(h_priv_host))

    def test_json_responses_etags_exception_handling_and_mixin_setup(self):
        self.assertFalse(is_etag_match(_make_mock_handler(), None))
        _set_json_cache_headers(_make_mock_handler(), None, None)

        h_304 = _make_mock_handler()
        h_304.close_connection = True
        _send_json_not_modified(h_304, "", no_cache=False, cache_max_age=60)
        self.assertIn(("Connection", "close"), [c[0] for c in h_304.send_header.call_args_list])

        h_cache = _make_mock_handler()
        send_json(h_cache, 200, {"ok": True}, cache_max_age=60)
        h_cache.send_response.assert_called_with(200)

        h_500 = _make_mock_handler()
        send_error_json(h_500, 500, "server error")
        h_500.send_response.assert_called_with(500)

        h_exc = _make_mock_handler()
        h_exc._headers_sent = False
        handle_unhandled_exception(h_exc, StorageUnavailableError("down"))
        handle_unhandled_exception(h_exc, RuntimeError("boom"))
        self.assertEqual(h_exc.send_response.call_count, 2)

        h_sent = _make_mock_handler()
        h_sent._headers_sent = True
        handle_unhandled_exception(h_sent, RuntimeError("already sent"))
        h_sent.send_response.assert_not_called()

        class _BaseDummy:
            def setup(self):
                pass

            def send_response(self, code, message=None):
                pass

        class _HdrDummy(HttpHeadersMixin, _BaseDummy):
            pass

        hd = _HdrDummy()
        hd.connection = MagicMock()
        hd.connection.do_handshake.side_effect = OSError("tls fail")
        with self.assertRaises(OSError):
            hd.setup()

        hd2 = _HdrDummy()
        hd2.connection = MagicMock()
        hd2.server = MagicMock()
        hd2.server.is_under_load.return_value = True
        hd2.setup()
        hd2.send_response(200)
        self.assertTrue(hd2.close_connection)


class TestStaticFiles(unittest.TestCase):
    """Tests static file serving, path traversal rejection, caching, and metadata rate limits."""

    def test_serve_safe_path_traversal_dotfiles_and_os_errors(self):
        h = _make_mock_handler({"Accept-Encoding": "gzip"})
        h.command = "GET"
        h.close_connection = True
        serve_safe_path(h, ".", "app/static/i18n/en.json\x00bad")
        h.send_response.assert_called_with(404)

        h_dot = _make_mock_handler()
        serve_safe_path(h_dot, ".", ".env")
        serve_safe_path(h_dot, ".", "a/" + "x" * 300)
        self.assertGreaterEqual(h_dot.send_response.call_count, 2)

        h_trav = _make_mock_handler()
        serve_safe_path(h_trav, "app/static", "../README.md")
        h_trav.send_response.assert_called_with(404)

        h_rp = _make_mock_handler()
        with patch("os.path.realpath", side_effect=OSError("rp err")):
            serve_safe_path(h_rp, ".", "app/static/i18n/en.json")
        h_rp.send_response.assert_called_with(500)

        h_long = _make_mock_handler()
        h_long.client_address = ("127.0.0.1", 12345)
        h_long.close_connection = True
        with patch("app.static_files.os.path.realpath", side_effect=OSError(errno.ENAMETOOLONG, "too long")):
            serve_safe_path(h_long, "/tmp", "js/app.js")
        h_long.send_response.assert_called_with(404)

    def test_serve_file_gzip_head_etag_cache_eviction_and_errors(self):
        from app.static_files import is_etag_match as static_is_etag_match

        self.assertTrue(static_is_etag_match(_make_mock_handler({"If-None-Match": 'W/"abc", "def"'}), '"abc"'))

        h_head = _make_mock_handler()
        h_head.command = "HEAD"
        h_head.close_connection = False
        _send_200_static_response(h_head, "text/plain", b"abc", 60, '"e"', False, False)
        self.assertEqual(h_head.wfile.getvalue(), b"")

        # Cache entry count and byte-size eviction
        for i in range(15):
            _store_static_cache_entry(f"/tmp/evict_{i}", (1.0, b"x", None, '"e"', "text/plain", 1))
        _store_static_cache_entry(
            "/tmp/huge_1",
            (1.0, b"x" * (5 * 1024 * 1024), None, '"e"', "text/plain", 5 * 1024 * 1024),
        )
        _store_static_cache_entry(
            "/tmp/huge_2",
            (1.0, b"x" * (5 * 1024 * 1024), None, '"e2"', "text/plain", 5 * 1024 * 1024),
        )

        with tempfile.TemporaryDirectory() as tmp:
            fpath = os.path.join(tmp, "big.js")
            with open(fpath, "w", encoding="utf-8") as f:
                f.write("console.log('hi');\n" * 200)
            h2 = _make_mock_handler({"Accept-Encoding": "gzip"})
            h2.command = "GET"
            h2.close_connection = True
            serve_file(h2, fpath)
            h2.send_response.assert_called_with(200)

            h_missing = _make_mock_handler()
            serve_file(h_missing, os.path.join(tmp, "nope.js"))
            h_missing.send_response.assert_called_with(404)

            h_ok = _make_mock_handler()
            c1 = load_and_cache_file(h_ok, fpath, "k_dup", 0)
            c2 = load_and_cache_file(h_ok, fpath, "k_dup", 0)
            self.assertIsNotNone(c1)
            self.assertEqual(c1[2], c2[2])

            h_close = _make_mock_handler()
            h_close.close_connection = True
            _send_304_static_response(h_close, 0, c1[2], False)

            with patch("app.static_files._STATIC_CACHE_MAX_BYTES", 2):
                c3 = load_and_cache_file(h_ok, fpath, "k_big", 0)
                self.assertIsNotNone(c3)
            _STATIC_FILE_CACHE.pop("k_dup", None)
            _STATIC_FILE_CACHE.pop("k_big", None)

        h_gm = _make_mock_handler()
        with patch("os.path.exists", return_value=True), patch("os.path.isdir", return_value=False), patch(
            "os.path.getmtime", side_effect=OSError("stat err")
        ):
            serve_file(h_gm, "/tmp/fake.js")
        h_gm.send_response.assert_called_with(404)

        h_err = _make_mock_handler()
        with patch("builtins.open", side_effect=OSError("disk error")):
            self.assertIsNone(load_and_cache_file(h_err, "/tmp/nonexistent_file_for_read_err.js", "k_err", 0))
        h_err.send_response.assert_called_with(500)

        serve_file(_make_mock_handler(), "/tmp/nonexistent_static_xyz.js", "application/javascript", 0)

    def test_config_cache_eviction_subdir_hash_and_metadata_rate_limit(self):
        _hash_static_subdir(hashlib.sha256(), "nonexistent_dir_xyz")
        _CONFIG_CACHE.clear()
        for i in range(17):
            _CONFIG_CACHE[(("en",), "en", i % 2 == 0, str(i))] = ({}, '"e"')
        with patch.object(Config, "DEFAULT_LANGUAGE", "en"):
            _build_cached_config_payload()
        self.assertLess(len(_CONFIG_CACHE), 17)

        limiter_mock = MagicMock()
        limiter_mock.is_allowed.return_value = False
        h_rl = _make_mock_handler()
        h_rl.client_address = ("127.0.0.1", 12345)
        route_get_metadata(h_rl, "/api/config", static_limiter=limiter_mock)
        h_rl.send_response.assert_called_with(429)


class TestMainServer(unittest.TestCase):
    """Tests CutoverHTTPServer lifecycle, load shedding, TLS setup, and dispatch error handling."""

    def test_server_header_version_suppression(self):
        self.assertEqual(GameRequestHandler.server_version, "Cutover")
        self.assertEqual(GameRequestHandler.sys_version, "")
        self.assertEqual(GameRequestHandler.protocol_version, "HTTP/1.1")

    def test_server_error_silencing_and_run_server_lifecycle(self):
        server = CutoverHTTPServer(("127.0.0.1", 0), lambda *a, **k: None)
        try:
            server.handle_error(None, ("127.0.0.1", 12345))
            try:
                raise BrokenPipeError("Client disconnected")
            except BrokenPipeError:
                server.handle_error(None, ("127.0.0.1", 12345))

            try:
                raise ssl.SSLError("SSL handshake aborted")
            except ssl.SSLError:
                server.handle_error(None, ("127.0.0.1", 12345))
        finally:
            server.server_close()

        mock_srv = MagicMock()
        mock_srv.serve_forever.side_effect = KeyboardInterrupt
        with patch("app.main.CutoverHTTPServer", return_value=mock_srv), patch("builtins.print"):
            run_server(host="127.0.0.1", port=65432)
            mock_srv.shutdown.assert_called_once()

        mock_tls_srv = MagicMock(spec=CutoverHTTPServer)
        mock_tls_srv.serve_forever.side_effect = KeyboardInterrupt()
        with patch("app.main.CutoverHTTPServer", return_value=mock_tls_srv), patch(
            "app.main._configure_server_tls", return_value="https"
        ), patch.object(Config, "TLS_ENABLED", True), patch("builtins.print"):
            run_server(host="0.0.0.0", port=8443)
            mock_tls_srv.shutdown.assert_called_once()
            mock_tls_srv.server_close.assert_called_once()

    def test_server_load_shedding_worker_tracking_and_shutdown_fallback(self):
        server = CutoverHTTPServer(("127.0.0.1", 0), lambda *a, **k: None)
        try:
            for _ in range(server._max_workers):
                self.assertTrue(server._thread_sem.acquire(blocking=False))

            mock_req = MagicMock()
            with patch.object(server._executor, "submit") as submit_spy, patch.object(
                server, "shutdown_request"
            ) as shutdown_spy:
                server.process_request(mock_req, ("127.0.0.1", 55555))
                submit_spy.assert_not_called()
                mock_req.sendall.assert_called_once()
                sent_bytes = mock_req.sendall.call_args[0][0]
                self.assertIn(b"503 Service Unavailable", sent_bytes)
                self.assertIn(b"Connection: close", sent_bytes)
                shutdown_spy.assert_called_once_with(mock_req)
        finally:
            for _ in range(server._max_workers):
                try:
                    server._thread_sem.release()
                except ValueError:
                    break
            server.server_close()

        # RuntimeError during executor submit falls back to _reject_overloaded
        srv2 = MagicMock(spec=CutoverHTTPServer)
        srv2._thread_sem = MagicMock()
        srv2._thread_sem.acquire.return_value = True
        srv2._active_lock = MagicMock()
        srv2._active_workers = 0
        srv2._executor = MagicMock()
        srv2._executor.submit.side_effect = RuntimeError("shutdown")
        CutoverHTTPServer.process_request(srv2, MagicMock(), ("127.0.0.1", 2))
        srv2._reject_overloaded.assert_called_once()

        # process_request_thread releases semaphore & is_under_load checks active workers
        srv3 = MagicMock(spec=CutoverHTTPServer)
        srv3._active_lock = MagicMock()
        srv3._active_workers = 1
        srv3._max_workers = 1
        srv3._thread_sem = MagicMock()
        self.assertTrue(CutoverHTTPServer.is_under_load(srv3))
        with patch("socketserver.ThreadingMixIn.process_request_thread", return_value=None):
            CutoverHTTPServer.process_request_thread(srv3, MagicMock(), ("127.0.0.1", 1))
        srv3._thread_sem.release.assert_called_once()

    def test_tls_configuration_sigterm_and_dispatch_exception_handling(self):
        srv = MagicMock(spec=CutoverHTTPServer)
        srv.socket = MagicMock()
        mock_ctx = MagicMock()

        with patch.object(Config, "TLS_ENABLED", True), patch.object(Config, "TLS_CERT_FILE", ""), patch.object(
            Config, "TLS_KEY_FILE", ""
        ), patch("app.main.ensure_local_tls_cert", return_value=("c.pem", "k.pem")), patch(
            "app.main.build_tls_context", return_value=mock_ctx
        ):
            self.assertEqual(_configure_server_tls(srv, "127.0.0.1"), "https")
            mock_ctx.wrap_socket.assert_called_once()

        with patch.object(Config, "TLS_ENABLED", True), patch.object(
            Config, "TLS_CERT_FILE", "/nonexistent/cert.pem"
        ), patch.object(Config, "TLS_KEY_FILE", "/nonexistent/key.pem"):
            with self.assertRaises((FileNotFoundError, OSError)):
                _configure_server_tls(MagicMock(), "127.0.0.1")

        with patch("app.main.signal.signal", side_effect=ValueError("not main thread")):
            _register_sigterm_handler(srv)

        captured_cb = {}

        def _cap_sig(sig, cb):
            captured_cb["fn"] = cb

        with patch("app.main.signal.signal", side_effect=_cap_sig), patch("app.main.threading.Thread") as mock_th:
            _register_sigterm_handler(srv)
            captured_cb["fn"](15, None)
            mock_th.assert_called_once()

        gh = GameRequestHandler.__new__(GameRequestHandler)
        gh.path = "/api/health"
        gh.headers = {}
        gh._handle_unhandled_exception = MagicMock()
        with patch.object(gh, "_route_get_metadata", side_effect=RuntimeError("boom")):
            gh.do_GET()
        with patch.object(gh, "parse_json_body", side_effect=RuntimeError("boom")):
            gh.path = "/api/games"
            gh.do_POST()
        self.assertEqual(gh._handle_unhandled_exception.call_count, 2)


if __name__ == "__main__":
    unittest.main()
