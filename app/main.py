"""Main application HTTP server and top-level router.

Serves the Cutover Web UI, Card Illustrations, and REST API.
Delegates header management to app.http_headers, static asset serving to app.static_files,
validation to app.validation, and game session logic to app.game_service.
"""
from __future__ import annotations

import concurrent.futures
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import logging
import mimetypes
import signal
import ssl
import sys
import threading
from typing import Any, List, Optional
from urllib.parse import urlparse

from app.cards import load_cards
from app.config import Config
from app.game_service import GameServiceMixin
from app.http_headers import (
    MIME_JSON,
    MIME_SVG,
    PREFIX_API_GAMES,
    HttpHeadersMixin,
    JsonLogFormatter,
    hash_ip_for_log,
)
from app.runtime import get_lan_ip
from app.security import (
    build_tls_context,
    ensure_local_tls_cert,
)
from app.static_files import StaticFilesMixin
from app.validation import ValidationMixin

__all__ = [
    "CutoverHTTPServer",
    "GameRequestHandler",
    "run_server",
]

logger = logging.getLogger(__name__)

# Register standard mimetypes
mimetypes.add_type(MIME_SVG, ".svg")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type(MIME_JSON, ".json")
mimetypes.add_type("text/html", ".html")
mimetypes.add_type("image/png", ".png")

# Configure structured JSON logging if requested
if Config.LOG_FORMAT == "json":
    _root_log = logging.getLogger()
    if not _root_log.handlers:
        _h = logging.StreamHandler(sys.stderr)
        _h.setFormatter(JsonLogFormatter())
        _root_log.addHandler(_h)
        _root_log.setLevel(logging.INFO)

# Pre-load core card catalog
load_cards()


class GameRequestHandler(
    HttpHeadersMixin,
    ValidationMixin,
    StaticFilesMixin,
    GameServiceMixin,
    BaseHTTPRequestHandler,
):
    """Unified HTTP request handler combining modular mixins for headers, files, and workshop game API."""

    server_version = "Cutover"
    sys_version = ""
    protocol_version = "HTTP/1.1"
    timeout = 5.0

    def handle_one_request(self) -> None:
        """Handles a single HTTP request and sheds keep-alive when server worker slots are busy."""
        self.command = ""
        self._headers_sent = False
        super().handle_one_request()
        srv = getattr(self, "server", None)
        if srv is not None and getattr(srv, "is_under_load", lambda: False)():
            self.close_connection = True

    def do_HEAD(self) -> None:
        """Handles HTTP HEAD requests via standard GET routing without response body."""
        self.do_GET()

    def do_OPTIONS(self) -> None:
        """Handles HTTP CORS pre-flight OPTIONS requests."""
        self.send_response(204)
        self._apply_cors_and_sec_headers()
        self.end_headers()

    def _route_get_game_api(self, path: str) -> bool:
        """Handles API routes for game sessions."""
        if not path.startswith(PREFIX_API_GAMES):
            return False
        parts = path.split("/")
        # Header-based player GET: /api/games/{game_id}/player (token strictly via X-Player-Token)
        if len(parts) == 5 and parts[2] == "games" and parts[4] == "player":
            token = self.headers.get("X-Player-Token", "").strip()
            self.handle_get_player_data(parts[3], token)
            return True
        if path.endswith("/timer") and len(parts) == 5 and parts[2] == "games":
            self.handle_get_game_timer(parts[3])
            return True
        if len(parts) == 4 and parts[2] == "games":
            self.handle_get_game_dashboard(parts[3])
            return True
        return False

    def do_GET(self) -> None:
        """Top-level GET dispatcher: metadata -> game API -> static files / SPA fallback."""
        try:
            parsed = urlparse(self.path)
            path = parsed.path.rstrip("/")
            if not path:
                path = "/"

            if self._route_get_metadata(path):
                return
            if self._route_get_game_api(path):
                return
            self._route_get_static(path, parsed.query or "")
        except Exception as exc:
            self._handle_unhandled_exception(exc)

    def _route_post_facilitator(self, path: str, parts: List[str]) -> bool:
        """Handles facilitator POST routes."""
        if path == "/api/games":
            self.handle_create_game()
            return True
        if len(parts) != 5 or parts[2] != "games":
            return False
        dispatch = {
            "unlock": self.handle_unlock_game,
            "timer": self.handle_update_game_timer,
            "master-state": self.handle_save_master_state,
            "delete": self.handle_delete_game,
        }
        handler_fn = dispatch.get(parts[4])
        if handler_fn is None:
            return False
        handler_fn(parts[3])
        return True

    def _route_post_player(self, parts: List[str]) -> bool:
        """Handles player POST routes using X-Player-Token header authentication."""
        if len(parts) == 6 and parts[2] == "games" and parts[4] == "player":
            token = self.headers.get("X-Player-Token", "").strip()
            if parts[5] == "triage":
                self.handle_save_player_triage(parts[3], token)
                return True
            if parts[5] == "avatar":
                self.handle_save_player_avatar(parts[3], token)
                return True
        return False

    def do_POST(self) -> None:
        """Top-level POST dispatcher: facilitator endpoints -> player endpoints."""
        try:
            parsed = urlparse(self.path)
            path = parsed.path.rstrip("/")
            parts = path.split("/")

            if self._route_post_facilitator(path, parts):
                return
            if self._route_post_player(parts):
                return
            self.send_error_json(404, "Endpoint not found.", error_code="endpoint_not_found")
        except Exception as exc:
            self._handle_unhandled_exception(exc)


class CutoverHTTPServer(ThreadingHTTPServer):
    """Threaded HTTP server with bounded ThreadPoolExecutor, pre-spawn 503 load shedding, and TLS error handling."""

    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 64
    _max_workers = 64

    def __init__(self, server_address, request_handler_class, bind_and_activate=True):
        self._thread_sem = threading.BoundedSemaphore(self._max_workers)
        self._active_workers = 0
        self._active_lock = threading.Lock()
        self._executor = concurrent.futures.ThreadPoolExecutor(
            max_workers=self._max_workers,
            thread_name_prefix="cutover-http",
        )
        super().__init__(server_address, request_handler_class, bind_and_activate=bind_and_activate)

    def is_under_load(self) -> bool:
        """Returns True when active workers reach half capacity, disabling idle HTTP/1.1 keep-alive."""
        with self._active_lock:
            return self._active_workers >= (self._max_workers // 2)

    def _reject_overloaded(self, request, client_address) -> None:
        raw_ip = client_address[0] if isinstance(client_address, tuple) and client_address else str(client_address)
        logger.warning(
            "CutoverHTTPServer worker pool saturated; returning 503 to client_ip_hash=%s",
            hash_ip_for_log(raw_ip),
        )
        try:
            if not isinstance(request, ssl.SSLSocket):
                request.settimeout(0.05)
                request.sendall(
                    b"HTTP/1.1 503 Service Unavailable\r\n"
                    b"Content-Type: text/plain\r\n"
                    b"Connection: close\r\n"
                    b"Content-Length: 19\r\n\r\n"
                    b"Service Unavailable"
                )
        except OSError as err:
            logger.debug("Failed sending 503 response to %s: %s", client_address, err)
        finally:
            self.shutdown_request(request)

    def process_request(self, request, client_address):
        """Checks worker availability BEFORE spawning/dispatching a thread; returns 503 immediately if full."""
        if not self._thread_sem.acquire(blocking=False):
            self._reject_overloaded(request, client_address)
            return
        with self._active_lock:
            self._active_workers += 1
        try:
            self._executor.submit(self.process_request_thread, request, client_address)
        except RuntimeError:
            with self._active_lock:
                self._active_workers = max(0, self._active_workers - 1)
            self._thread_sem.release()
            self._reject_overloaded(request, client_address)

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            with self._active_lock:
                self._active_workers = max(0, self._active_workers - 1)
            self._thread_sem.release()

    def server_close(self):
        try:
            self._executor.shutdown(wait=False, cancel_futures=True)
        finally:
            super().server_close()

    def handle_error(self, request, client_address):
        exc = sys.exc_info()[1]
        if isinstance(exc, (ssl.SSLError, BrokenPipeError, ConnectionResetError, TimeoutError)):
            logger.debug("Client connection closed during TLS/IO from %s: %s", client_address, exc)
            return
        super().handle_error(request, client_address)


def _configure_server_tls(server: CutoverHTTPServer, lan_ip: str) -> str:
    """Wraps server socket with TLS when enabled and returns URL scheme."""
    if not Config.TLS_ENABLED:
        return "http"
    if Config.TLS_CERT_FILE and Config.TLS_KEY_FILE:
        cert_file, key_file = Config.TLS_CERT_FILE, Config.TLS_KEY_FILE
    else:
        cert_file, key_file = ensure_local_tls_cert(Config.TLS_CERT_DIR, lan_ip=lan_ip)
    ssl_ctx = build_tls_context(cert_file, key_file)
    server.socket = ssl_ctx.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
    return "https"


def _register_sigterm_handler(server: CutoverHTTPServer) -> None:
    """Registers graceful SIGTERM shutdown handler when supported by current thread/OS."""
    def _sigterm_handler(signum: int, frame: Any) -> None:
        logger.info("Received SIGTERM signal, shutting down server gracefully...")
        threading.Thread(target=server.shutdown, daemon=True).start()

    try:
        signal.signal(signal.SIGTERM, _sigterm_handler)
    except (ValueError, AttributeError) as err:
        logger.debug("SIGTERM handler registration skipped: %s", err)


def run_server(host: Optional[str] = None, port: Optional[int] = None) -> None:
    """Launches the Cutover HTTP/HTTPS server with graceful SIGTERM termination handling."""
    Config.validate()
    host = host or Config.HOST
    port = port or Config.PORT
    lan_ip = get_lan_ip()
    server = CutoverHTTPServer((host, port), GameRequestHandler)
    scheme = _configure_server_tls(server, lan_ip)
    _register_sigterm_handler(server)

    print("================================================================")
    print(" ⚡ Cutover: The SaaS Migration Threat Modeling Game")
    print(f" Local machine:  {scheme}://localhost:{port}")
    if host not in ("127.0.0.1", "localhost", "::1") and not Config.IS_CLOUD_RUN:
        print(f" Wi-Fi / LAN IP: {scheme}://{lan_ip}:{port}  (Share this on Wi-Fi!)")
    print(f" Storage backend: {Config.STORAGE_TYPE.upper()}")
    if Config.TLS_ENABLED:
        print(" TLS / HTTPS:    ENABLED (Local self-signed TLS)")
    print("================================================================")
    try:
        # Local dev HTTP; TLS is enforced via Config.TLS_ENABLED or Cloud Run HTTPS termination
        server.serve_forever()  # NOSONAR
    except KeyboardInterrupt:
        print("\nShutting down server gracefully...")
        server.shutdown()
    finally:
        server.server_close()


if __name__ == "__main__":
    if "--https" in sys.argv:
        Config.TLS_ENABLED = True
    try:
        run_server()
    except (ValueError, FileNotFoundError) as exc:
        logger.exception("Startup configuration failed: %s", exc)
        sys.stderr.write(f"ERROR: Startup configuration failed:\n{exc}\n")
        sys.exit(1)
