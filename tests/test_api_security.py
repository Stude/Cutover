"""REST API Tests."""
import io

from app.cards import get_categories
from app.config import Config
from app.main import GameRequestHandler
from tests.api_test_helpers import BaseAPITestCase


class TestAPISecurity(BaseAPITestCase):
    """API Security, rate limiting, and HTTP header tests."""

    def test_path_traversal_prevention(self):
        # Attempt traversal via static file endpoint
        status, _ = self.client.request("GET", "/static/../../etc/passwd")
        self.assertIn(status, [400, 403, 404])

        status2, _ = self.client.request("GET", "/static/../app/config.py")
        self.assertIn(status2, [400, 403, 404])

    def test_player_and_game_id_entropy_and_rate_limiting(self):
        """
        Verifies that game IDs and player tokens possess 128-bit cryptographic entropy
        and that player lookups are rate-limited.
        """
        from app.security import generate_secure_id, generate_player_token

        # 1. Game ID format and entropy check (prefix + 22 base64url chars = 128 bits)
        gid = generate_secure_id("game")
        self.assertTrue(gid.startswith("game_"))
        suffix = gid[len("game_"):]
        self.assertEqual(len(suffix), 22)

        # 2. Player token entropy check (32 hex chars = 128 bits)
        token = generate_player_token()
        self.assertEqual(len(token), 32)
        int(token, 16)  # Must be valid hex

        # 3. Rate limiting on player endpoint
        cats = get_categories()
        payload = {
            "name": "Rate Limit Test Game",
            "password": "Password123!",
            "deck_size": 10,
            "groups": [{"name": "Team", "categories": [cats[0]], "players": ["P1"]}]
        }
        status, resp = self.client.request("POST", "/api/games", payload)
        self.assertEqual(status, 201)
        gid = resp["game_id"]
        ptoken = resp["player_links"][0]["token"]

        # Exhaust 20 failed player token brute-force attempts via X-Player-Token header
        for i in range(20):
            probe_status, _ = self.client.request(
                "GET", f"/api/games/{gid}/player",
                headers={"X-Player-Token": f"invalid_probe_token_{i:02d}"}
            )
            self.assertEqual(probe_status, 404)

        # 21st attempt (even with valid token) must be blocked with HTTP 429
        blocked_status, b_data = self.client.request(
            "GET", f"/api/games/{gid}/player", headers={"X-Player-Token": ptoken}
        )
        self.assertEqual(blocked_status, 429)
        self.assertIn("Too many", b_data.get("error", ""))

    def test_security_headers_and_cors_protection(self):
        """Verifies that comprehensive security headers (CSP, COOP, CORP, XFO) and strict CORS are enforced."""
        status, _, headers = self.client.request_full(
            "GET", "/api/health", headers={"Origin": "https://evil.example.com"}
        )
        self.assertEqual(status, 200)

        # CORS: Unknown origin must NOT be reflected when CORS_ALLOWED_ORIGINS is empty
        self.assertNotIn("access-control-allow-origin", headers)

        # Mandatory hardening headers
        self.assertEqual(headers.get("x-frame-options"), "DENY")
        self.assertEqual(headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(headers.get("cross-origin-opener-policy"), "same-origin")
        self.assertEqual(headers.get("cross-origin-resource-policy"), "same-origin")
        self.assertIn("default-src 'self'", headers.get("content-security-policy", ""))
        self.assertIn("geolocation=()", headers.get("permissions-policy", ""))
        self.assertIn("no-store", headers.get("cache-control", ""))

    def test_input_validation_bounds(self):
        """Verifies that malicious or oversized payloads violate bounds checking."""
        base_payload = {
            "name": "Boundaries Test",
            "password": "valid_pass_123",
            "deck_size": 54,
            "groups": [{"name": "Group 1", "players": ["Alice", "Bob"]}]
        }

        # 1. Short password (< 8 chars)
        bad_pw = dict(base_payload, password="123")
        status, data = self.client.request("POST", "/api/games", bad_pw)
        self.assertEqual(status, 400)
        self.assertIn("at least 8 characters", data.get("error", ""))

        # 2. Oversized password (> 128 chars)
        huge_pw = dict(base_payload, password="a" * 150)
        status, data = self.client.request("POST", "/api/games", huge_pw)
        self.assertEqual(status, 400)
        self.assertIn("128 characters", data.get("error", ""))

        # 3. Invalid deck size (< 1 or > 200)
        bad_deck = dict(base_payload, deck_size=0)
        status, data = self.client.request("POST", "/api/games", bad_deck)
        self.assertEqual(status, 400)

        bad_deck_huge = dict(base_payload, deck_size=250)
        status, data = self.client.request("POST", "/api/games", bad_deck_huge)
        self.assertEqual(status, 400)

        # 4. Too many groups (> 20)
        over_groups = [{"name": f"G{i}", "players": ["P1"]} for i in range(25)]
        too_many_groups = dict(base_payload, groups=over_groups)
        status, data = self.client.request("POST", "/api/games", too_many_groups)
        self.assertEqual(status, 400)
        self.assertIn("20 groups", data.get("error", ""))

    def test_content_length_negative_rejection(self):
        """Verifies that requests with negative Content-Length are rejected with 400 (DoS defense)."""
        status, data = self.client.request(
            "POST", "/api/games",
            {"name": "DoS test"},
            headers={"Content-Length": "-1"}
        )
        self.assertEqual(status, 400)
        self.assertIn("Content-Length", data.get("error", ""))

    def test_csp_headers_strict_no_inline(self):
        """Verifies Content-Security-Policy header enforces strict script and style CSP without unsafe-inline."""
        status, _, headers = self.client.request_full("GET", "/")
        self.assertEqual(status, 200)
        csp = headers.get("content-security-policy", "")
        self.assertIn("script-src-attr 'none'", csp)
        self.assertIn("style-src 'self'", csp)
        self.assertIn("style-src-elem 'self'", csp)
        self.assertIn("style-src-attr 'none'", csp)
        self.assertNotIn("'unsafe-inline'", csp)

    def test_static_asset_immutable_cache_control(self):
        """Verifies static assets with asset-digest query strings receive public immutable cache headers."""
        cfg_status, cfg_body = self.client.request("GET", "/api/config")
        self.assertEqual(cfg_status, 200)
        asset_digest = cfg_body.get("asset_version", "")
        self.assertRegex(asset_digest, r"^[0-9a-f]{10}$")

        status, _, headers = self.client.request_full("GET", f"/static/css/tokens.css?v={asset_digest}")
        self.assertEqual(status, 200)
        cache_control = headers.get("cache-control", "")
        self.assertIn("public", cache_control)
        self.assertIn("max-age=604800", cache_control)
        self.assertIn("immutable", cache_control)

    def test_gzip_compression_enabled(self):
        """Verifies HTTP responses are gzip-compressed when Accept-Encoding gzip is requested."""
        status, _, headers = self.client.request_full(
            "GET", "/api/cards", headers={"Accept-Encoding": "gzip, deflate"}
        )
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("content-encoding"), "gzip")

    def test_csrf_and_content_type_validation(self):
        """Verifies Content-Type enforcement (415) and Origin header CSRF protection (403)."""
        # 1. Invalid Content-Type returns 415
        bad_ct_status, _ = self.client.request(
            "POST", "/api/games", {"name": "Bad CT"}, headers={"Content-Type": "text/plain"}
        )
        self.assertEqual(bad_ct_status, 415)

        # 2. Untrusted Origin returns 403
        bad_orig_status, _ = self.client.request(
            "POST", "/api/games", {"name": "Bad Origin"},
            headers={"Content-Type": "application/json", "Origin": "https://evil.example.com"}
        )
        self.assertEqual(bad_orig_status, 403)

    def test_card_assets_non_png_returns_404(self):
        """Verifies that /card_assets/ rejects non-image files (only .png and .webp allowed)."""
        status, _ = self.client.request("GET", "/card_assets/images/index.html")
        self.assertEqual(status, 404)
        status, _, headers = self.client.request_full("GET", "/card_assets/images/card_001.webp")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("content-type"), "image/webp")

    def test_player_token_redacted_in_access_logs(self):
        """Verifies GameRequestHandler.log_message redacts player tokens from stderr logs."""
        import sys
        handler = object.__new__(GameRequestHandler)
        handler.address_string = lambda: "127.0.0.1"
        handler.log_date_time_string = lambda: "01/Jan/2026 00:00:00"
        secret_tok = "a1b2c3d4e5f60718293a4b5c6d7e8f90"
        buf = io.StringIO()
        orig_stderr = sys.stderr
        try:
            sys.stderr = buf
            handler.log_message('"%s" %s %s', f"GET /api/games/game_123/player/{secret_tok} HTTP/1.1", "200", "-")
        finally:
            sys.stderr = orig_stderr
        logged = buf.getvalue()
        self.assertIn("/player/[REDACTED]", logged)
        self.assertNotIn(secret_tok, logged)

    def test_idle_keepalive_timeout_not_logged_as_error(self):
        """Verifies idle keep-alive timeouts (command=='') are suppressed while active request timeouts log."""
        import sys
        handler = object.__new__(GameRequestHandler)
        handler.address_string = lambda: "127.0.0.1"
        handler.log_date_time_string = lambda: "01/Jan/2026 00:00:00"
        buf = io.StringIO()
        orig_stderr = sys.stderr
        try:
            sys.stderr = buf
            handler.command = ""
            handler.log_error("Request timed out: %r", TimeoutError("timed out"))
            self.assertEqual(buf.getvalue(), "")

            handler.command = "GET"
            handler.log_error("Request timed out: %r", TimeoutError("timed out"))
            self.assertIn("Request timed out: TimeoutError('timed out')", buf.getvalue())
        finally:
            sys.stderr = orig_stderr

    def test_malformed_nested_payload_types_return_400_and_csrf_hardened(self):
        """Malformed nested types must return 400 (never 500) and spoofed Origin/Host schemes must return 403."""
        cats = get_categories()
        base = {
            "name": "Validation Test",
            "password": "Password123!",
            "deck_size": 4,
            "allow_server_sync": True,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}]
        }

        # Non-dict item in custom_cards -> 400
        bad_cc = dict(base, custom_cards=["not_a_dict"])
        s1, _ = self.client.request("POST", "/api/games", bad_cc)
        self.assertEqual(s1, 400)

        # Non-dict item in buckets -> 400
        bad_b = dict(base, buckets=["not_a_dict"])
        s2, _ = self.client.request("POST", "/api/games", bad_b)
        self.assertEqual(s2, 400)

        # Non-list forced_card_ids -> 400
        bad_fc = dict(base, groups=[{
            "name": "G1", "categories": [cats[0]], "players": ["Alice"], "forced_card_ids": "1,2"
        }])
        s3, _ = self.client.request("POST", "/api/games", bad_fc)
        self.assertEqual(s3, 400)

        # Non-list top-level categories -> 400
        bad_cats = dict(base, categories="not_a_list")
        s4, _ = self.client.request("POST", "/api/games", bad_cats)
        self.assertEqual(s4, 400)

        # Spoofed scheme / localhost.evil.example.com Origin -> 403
        s_scheme, _ = self.client.request(
            "POST", "/api/games", base,
            headers={"Host": "localhost:8080", "Origin": "ftp://localhost:8080"}
        )
        self.assertEqual(s_scheme, 403)
        s_evil, _ = self.client.request(
            "POST", "/api/games", base,
            headers={"Host": "localhost.evil.example.com", "Origin": "http://localhost:8080"}
        )
        self.assertEqual(s_evil, 403)

        # Valid game -> test invalid handled type & oversized handled in master-state -> 400
        s_ok, g_data = self.client.request("POST", "/api/games", base)
        self.assertEqual(s_ok, 201)
        gid = g_data["game_id"]
        mtok = g_data["master_token"]

        s_bad_h, _ = self.client.request("POST", f"/api/games/{gid}/master-state", {
            "master_token": mtok,
            "master_state": {"handled": ["not_a_dict"]}
        })
        self.assertEqual(s_bad_h, 400)

        s_huge_h, _ = self.client.request("POST", f"/api/games/{gid}/master-state", {
            "master_token": mtok,
            "master_state": {"handled": {str(i): True for i in range(205)}}
        })
        self.assertEqual(s_huge_h, 400)

    def test_shared_nat_session_traffic_vs_unlock_brute_force_rate_limit(self):
        """Corporate NAT workshop (>25 valid player/facilitator calls) succeeds while >20 unlock attempts get 429."""
        cats = get_categories()
        _, g_data = self.client.request("POST", "/api/games", {
            "name": "Corporate NAT Workshop",
            "password": "Password123!",
            "deck_size": 10,
            "allow_server_sync": True,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["A", "B", "C", "D"]}]
        })
        gid = g_data["game_id"]
        mtok = g_data["master_token"]
        ptok = g_data["player_links"][0]["token"]

        # 30 legitimate player loads + triage saves + facilitator polls from same IP must ALL return 200 (no 429)
        for _ in range(10):
            s_p, _ = self.client.request(
                "GET", f"/api/games/{gid}/player", headers={"X-Player-Token": ptok}
            )
            self.assertEqual(s_p, 200)
            triage_body = {
                "e2ee": True,
                "aad_bound": True,
                "ciphertext": "ZW5jcnlwdGVkX3BheWxvYWRfMTY=",
                "iv": "dGVzdF9pdl8xMjM0",
            }
            s_t, _ = self.client.request(
                "POST", f"/api/games/{gid}/player/triage",
                triage_body,
                headers={"X-Player-Token": ptok},
            )
            self.assertEqual(s_t, 200)
            s_f, _ = self.client.request(
                "GET", f"/api/games/{gid}", headers={"X-Master-Token": mtok}
            )
            self.assertEqual(s_f, 200)

        # Brute-forcing /unlock > 20 times from same IP must still trigger HTTP 429
        got_429 = False
        for _ in range(Config.RATE_LIMIT_AUTH_PER_MIN + 2):
            s_u, _ = self.client.request("POST", f"/api/games/{gid}/unlock", {"password": "wrongpassword"})
            if s_u == 429:
                got_429 = True
                break
        self.assertTrue(got_429, "Brute-force /unlock must be throttled with HTTP 429")

    def test_security_headers_include_permissions_policy_coop_corp(self):
        """Security headers include Permissions-Policy, Cross-Origin-Opener-Policy, Cross-Origin-Resource-Policy."""
        s, _, headers = self.client.request_full("GET", "/")
        self.assertEqual(s, 200)
        self.assertIn("permissions-policy", headers)
        self.assertIn("cross-origin-opener-policy", headers)
        self.assertEqual(headers["cross-origin-opener-policy"], "same-origin")
        self.assertIn("cross-origin-resource-policy", headers)
        self.assertEqual(headers["cross-origin-resource-policy"], "same-origin")

    def test_gcs_negative_404_caching(self):
        """GCS storage caches missing keys (404) negatively for TTL duration."""
        from app.storage.gcs import GoogleCloudStorage
        from unittest.mock import MagicMock, patch
        mock_bucket = MagicMock()
        mock_blob = MagicMock()
        mock_blob.download_as_text.side_effect = Exception("404 Not Found")
        mock_bucket.blob.return_value = mock_blob

        g_modules = {"google": MagicMock(), "google.cloud": MagicMock(), "google.cloud.storage": MagicMock()}
        with patch.dict("sys.modules", g_modules):
            gcs = GoogleCloudStorage(bucket_name="test-bucket")
            gcs._bucket = mock_bucket
            # First call hits bucket.blob and download_as_text, encounters 404
            res1 = gcs.get_game("game_nonexistent123")
            self.assertIsNone(res1)
            self.assertEqual(mock_bucket.blob.call_count, 1)

            # Second call within 3 seconds should hit cache and NOT call bucket.blob again
            res2 = gcs.get_game("game_nonexistent123")
            self.assertIsNone(res2)
            self.assertEqual(mock_bucket.blob.call_count, 1)

    def test_robots_txt_and_x_robots_tag_headers(self):
        """Verifies that /robots.txt disallows crawlers and X-Robots-Tag header is present on responses."""
        # 1. GET /robots.txt
        status, data, headers = self.client.request_full("GET", "/robots.txt")
        self.assertEqual(status, 200)
        self.assertIn("text/plain", headers.get("content-type", ""))
        raw_body = data.get("raw", b"").decode("utf-8") if isinstance(data.get("raw"), bytes) else str(data)
        self.assertIn("User-agent: *", raw_body)
        self.assertIn("Disallow: /", raw_body)

        # 2. Check X-Robots-Tag header
        self.assertEqual(headers.get("x-robots-tag"), "noindex, nofollow, noarchive")

        # 3. GET /robot.txt synonym
        status2, _, _ = self.client.request_full("GET", "/robot.txt")
        self.assertEqual(status2, 200)

        # 4. Check HTTP-served index document includes meta robots tag
        root_status, root_body, _ = self.client.request_full("GET", "/")
        self.assertEqual(root_status, 200)
        idx_html = root_body["raw"].decode("utf-8")
        self.assertIn('<meta name="robots" content="noindex, nofollow, noarchive">', idx_html)

    def test_origin_userinfo_rejection(self):
        """Verifies that Origin headers with userinfo are strictly rejected with 403."""
        cats = get_categories()[:2]
        payload = {
            "name": "Userinfo Origin Test",
            "password": "ValidPassword123",
            "categories": cats,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
        }
        status, _ = self.client.request(
            "POST",
            "/api/games",
            payload,
            headers={"Host": "localhost:8000", "Origin": "http://localhost:80@evil.example.com"},
        )
        self.assertEqual(status, 403)

    def test_origin_default_port_normalization(self):
        """Verifies that implicit default ports (80/443) match explicit Host ports behind proxies."""
        from urllib.parse import urlparse
        from app.http_headers import _origin_matches_host

        self.assertTrue(_origin_matches_host(urlparse("https://example.com"), "example.com:443"))
        self.assertTrue(_origin_matches_host(urlparse("https://example.com:443"), "example.com"))
        self.assertTrue(_origin_matches_host(urlparse("http://example.com"), "example.com:80"))
        self.assertFalse(_origin_matches_host(urlparse("https://example.com"), "example.com:8443"))

    def test_custom_card_svg_data_url_sanitized(self):
        """Verifies that data:image/svg+xml and external URLs in card images are sanitized to default back."""
        cats = get_categories()[:2]
        payload = {
            "name": "SVG Sanitization Test",
            "password": "ValidPassword123",
            "categories": cats,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
            "custom_cards": [
                {
                    "id": 9999,
                    "category": cats[0],
                    "title": "Malicious Card",
                    "description": "Testing SVG injection",
                    "image_url": "data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+",
                }
            ],
        }
        status, body = self.client.request("POST", "/api/games", payload)
        self.assertEqual(status, 201)
        ptoken = body["player_links"][0]["token"]
        s_p, p_view = self.client.request(
            "GET", f"/api/games/{body['game_id']}/player", headers={"X-Player-Token": ptoken}
        )
        self.assertEqual(s_p, 200)
        c9999 = next(c for c in p_view["cards"] if c["id"] == 9999)
        self.assertEqual(c9999["image_url"], "/card_assets/images/card_back.webp")

    def test_security_txt_endpoint(self):
        """Verifies GET /.well-known/security.txt returns RFC 9116 compliant headers and fields."""
        status, body = self.client.request("GET", "/.well-known/security.txt")
        self.assertEqual(status, 200)
        raw_txt = body.get("raw", "") if isinstance(body, dict) else str(body)
        self.assertIn("Contact: https://github.com/Stude/Cutover/security/advisories/new", raw_txt)
        self.assertIn("Expires: 2027-10-01T00:00:00.000Z", raw_txt)
        self.assertIn("Preferred-Languages: en, fi", raw_txt)
        self.assertIn("Policy: https://github.com/Stude/Cutover/blob/main/SECURITY.md", raw_txt)

    def test_hidden_dotfiles_return_404(self):
        """Verifies that paths with leading dot segments return 404 (file traversal/hidden file defense)."""
        s1, _ = self.client.request("GET", "/static/.DS_Store")
        self.assertEqual(s1, 404)
        s2, _ = self.client.request("GET", "/static/.env")
        self.assertEqual(s2, 404)
        s3, _ = self.client.request("GET", "/static/css/.hidden.css")
        self.assertEqual(s3, 404)

    def test_non_ascii_passphrase_and_master_token_entropy(self):
        """Verifies non-ASCII UTF-8 passphrase support and 256-bit (64 hex char) master token entropy."""
        cats = get_categories()[:2]
        pw = "Æstīvum€ 2026! "
        payload = {
            "name": "Passphrase Test",
            "password": pw,
            "categories": cats,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
        }
        status, body = self.client.request("POST", "/api/games", payload)
        self.assertEqual(status, 201)
        mtok = body["master_token"]
        self.assertEqual(len(mtok), 64)
        int(mtok, 16)  # Validates valid hex representation

        # Unlock with exact non-ASCII passphrase
        s_unl, _ = self.client.request("POST", f"/api/games/{body['game_id']}/unlock", {"password": pw})
        self.assertEqual(s_unl, 200)

    def test_unhandled_api_route_returns_404_json(self):
        """Verifies that unhandled /api/* routes return 404 JSON, not SPA index.html."""
        status, resp = self.client.request("GET", "/api/nonexistent_endpoint")
        self.assertEqual(status, 404)
        self.assertIn("error", resp)

    def test_non_dict_json_payload_returns_400(self):
        """Verifies that array or primitive JSON payloads return 400 Bad Request, not 500."""
        status, resp = self.client.request("POST", "/api/games", ["not", "an", "object"])
        self.assertEqual(status, 400)
        self.assertIn("error", resp)

    def test_head_request_handling(self):
        """Verifies HEAD request returns 200 with headers and no body."""
        status, resp = self.client.request("HEAD", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(resp, {})

    def test_metadata_static_and_card_assets_etag_and_gzip(self):
        """Verifies static metadata routes, card_assets serving, ETag 304, and gzip compression."""
        for route in (
            "/api/config",
            "/api/decks/presets",
            "/api/decks/presets/owasp_llm",
            "/static/i18n/en.json",
            "/static/i18n/fi.json",
            "/favicon.svg",
            "/.well-known/security.txt",
        ):
            st, _, _ = self.client.request_full("GET", route)
            self.assertEqual(st, 200)

        st_cfg, cfg_body = self.client.request("GET", "/api/config")
        self.assertEqual(st_cfg, 200)
        self.assertEqual(cfg_body.get("supported_languages"), ["en", "fi"])
        self.assertEqual(cfg_body.get("default_language"), "en")
        self.assertIn("game_ttl_days", cfg_body)
        asset_ver = cfg_body.get("asset_version", "")
        self.assertRegex(asset_ver, r"^[0-9a-f]{10}$")

        st_idx, idx_body, _ = self.client.request_full("GET", "/")
        self.assertEqual(st_idx, 200)
        idx_html = idx_body["raw"].decode("utf-8", errors="ignore")
        self.assertIn(f"/static/js/app.js?v={asset_ver}", idx_html)
        self.assertIn(f"/static/css/tokens.css?v={asset_ver}", idx_html)

        st_404, err_404 = self.client.request("GET", "/api/decks/presets/unknown_preset")
        self.assertEqual(st_404, 404)
        self.assertEqual(err_404.get("error_code"), "preset_not_found")

        st_bad_ext, _ = self.client.request("GET", "/card_assets/images/invalid.txt")
        self.assertEqual(st_bad_ext, 404)

        st_img, _, hdrs = self.client.request_full(
            "GET",
            "/card_assets/images/card_001.webp",
            headers={"Accept-Encoding": "gzip"},
        )
        self.assertEqual(st_img, 200)
        etag = hdrs.get("etag")
        self.assertTrue(etag)

        st_304, _, _ = self.client.request_full(
            "GET",
            "/card_assets/images/card_001.webp",
            headers={"If-None-Match": etag},
        )
        self.assertEqual(st_304, 304)

        st_cards, _, c_hdrs = self.client.request_full(
            "GET",
            "/api/cards",
            headers={"Accept-Encoding": "gzip"},
        )
        self.assertEqual(st_cards, 200)
        self.assertEqual(c_hdrs.get("content-encoding"), "gzip")

    def test_rejects_non_standard_json_constants(self):
        for bad_val in (float("nan"), float("inf"), float("-inf")):
            status, body = self.client.request(
                "POST",
                "/api/games",
                data={"deck_size": bad_val},
                headers={"Content-Type": "application/json"},
            )
            self.assertEqual(status, 400)
            self.assertIn("Invalid JSON", body.get("error", ""))

    def test_reject_overloaded_skips_tls_sendall_and_sets_tcp_timeout(self):
        """_reject_overloaded skips sendall on SSLSocket and sets 0.5s timeout on plain TCP."""
        import ssl
        from unittest.mock import MagicMock
        from app.main import CutoverHTTPServer

        srv = object.__new__(CutoverHTTPServer)
        srv.shutdown_request = MagicMock()

        ssl_req = MagicMock(spec=ssl.SSLSocket)
        srv._reject_overloaded(ssl_req, ("127.0.0.1", 12345))
        ssl_req.sendall.assert_not_called()
        srv.shutdown_request.assert_called_once_with(ssl_req)

        srv.shutdown_request.reset_mock()
        tcp_req = MagicMock()
        srv._reject_overloaded(tcp_req, ("127.0.0.1", 12346))
        tcp_req.settimeout.assert_called_once_with(0.05)
        tcp_req.sendall.assert_called_once()
        srv.shutdown_request.assert_called_once_with(tcp_req)

    def test_hsts_suppressed_for_self_signed_tls_and_private_hosts(self):
        """HSTS must not be sent for self-signed TLS or private/loopback hosts."""
        from unittest.mock import MagicMock, patch
        from app.http_headers import _should_send_hsts

        h = MagicMock()
        h.headers = {"Host": "cutover.example.com"}
        with patch.object(Config, "TLS_ENABLED", True), patch.object(Config, "TLS_CERT_FILE", ""):
            self.assertFalse(_should_send_hsts(h))

        with patch.object(Config, "TLS_ENABLED", False), patch.object(Config, "TLS_CERT_FILE", ""):
            for private_host in ("localhost:8080", "127.0.0.1:8080", "[::1]:8080", "192.168.1.42:8080", "10.0.0.5"):
                h.headers = {"Host": private_host}
                self.assertFalse(_should_send_hsts(h), f"HSTS should be suppressed for {private_host}")

            h.headers = {"Host": "cutover.example.com"}
            self.assertTrue(_should_send_hsts(h))

    def test_player_triage_requires_mandatory_aad_bound(self):
        """POST /player/triage rejects E2EE payloads missing aad_bound: true with HTTP 400."""
        cats = get_categories()
        s, g_data = self.client.request("POST", "/api/games", {
            "name": "AAD Enforcement Test",
            "password": "ValidPassword123!",
            "deck_size": 4,
            "allow_server_sync": True,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
        })
        self.assertEqual(s, 201)
        gid = g_data["game_id"]
        ptok = g_data["player_links"][0]["token"]

        for bad_payload in (
            {"e2ee": True, "ciphertext": "ZW5jcnlwdGVkX3BheWxvYWRfMTY=", "iv": "dGVzdF9pdl8xMjM0"},
            {"e2ee": True, "aad_bound": False, "ciphertext": "ZW5jcnlwdGVkX3BheWxvYWRfMTY=", "iv": "dGVzdF9pdl8xMjM0"},
        ):
            st, body = self.client.request(
                "POST",
                f"/api/games/{gid}/player/triage",
                bad_payload,
                headers={"X-Player-Token": ptok},
            )
            self.assertEqual(st, 400)
            self.assertIn("aad_bound", body.get("error", "").lower())

    def test_e2ee_ciphertext_over_per_player_limit_returns_413(self):
        """Per-player E2EE ciphertext > 65536 chars is rejected with HTTP 413."""
        cats = get_categories()
        s, g_data = self.client.request("POST", "/api/games", {
            "name": "Ciphertext Cap Test",
            "password": "ValidPassword123!",
            "deck_size": 4,
            "allow_server_sync": True,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
        })
        self.assertEqual(s, 201)
        gid = g_data["game_id"]
        ptok = g_data["player_links"][0]["token"]

        st, _ = self.client.request(
            "POST",
            f"/api/games/{gid}/player/triage",
            {"e2ee": True, "aad_bound": True, "ciphertext": "A" * 65_537, "iv": "dGVzdF9pdl8xMjM0"},
            headers={"X-Player-Token": ptok},
        )
        self.assertEqual(st, 413)

    def test_slow_drip_body_timeout_returns_408_and_closes_connection(self):
        """read_and_parse_json enforces total body read deadline with HTTP 408 and Connection: close."""
        from unittest.mock import MagicMock
        from app.validation import read_and_parse_json

        handler = MagicMock()
        handler.command = "POST"
        handler.headers = {"Accept-Encoding": ""}
        handler.close_connection = False
        handler.rfile = MagicMock()
        handler.rfile.read1 = MagicMock(side_effect=[b"{", TimeoutError("slow drip")])

        res = read_and_parse_json(handler, 100, timeout_seconds=0.5)
        self.assertIsNone(res)
        self.assertTrue(handler.close_connection)
        handler.send_response.assert_called_with(408)

    def test_per_game_auth_rate_limiter_blocks_distributed_bruteforce(self):
        """>30 password unlock attempts on one game_id from distinct IPs trigger HTTP 429."""
        cats = get_categories()
        s, g_data = self.client.request("POST", "/api/games", {
            "name": "PerGame Auth Limit",
            "password": "ValidPassword123!",
            "deck_size": 4,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
        })
        self.assertEqual(s, 201)
        gid = g_data["game_id"]

        from unittest.mock import patch

        with patch.object(Config, "TRUST_PROXY", True):
            for idx in range(30):
                st, _ = self.client.request(
                    "POST",
                    f"/api/games/{gid}/unlock",
                    {"password": "WrongPassword!"},
                    headers={"X-Forwarded-For": f"198.51.100.{idx + 1}"},
                )
                self.assertEqual(st, 401)
            st_429, _ = self.client.request(
                "POST",
                f"/api/games/{gid}/unlock",
                {"password": "WrongPassword!"},
                headers={"X-Forwarded-For": "198.51.100.250"},
            )
            self.assertEqual(st_429, 429)

    def test_static_api_cache_headers_and_config_rate_limit(self):
        from unittest.mock import patch
        from app import runtime as app_runtime
        from app import static_files as app_static_files

        with patch.object(app_static_files, "send_json", wraps=app_static_files.send_json) as mock_send:
            st, _ = self.client.request("GET", "/api/cards")
            self.assertEqual(st, 200)
            self.assertEqual(mock_send.call_args.kwargs.get("cache_max_age"), 86400)

            st, _ = self.client.request("GET", "/api/decks/presets")
            self.assertEqual(st, 200)
            self.assertEqual(mock_send.call_args.kwargs.get("cache_max_age"), 86400)

        with (
            patch.object(Config, "RATE_LIMIT_ENABLED", True),
            patch.object(app_runtime.static_rate_limiter, "is_allowed", return_value=False),
        ):
            st, _ = self.client.request("GET", "/api/config")
            self.assertEqual(st, 429)

    def test_distributed_brute_force_blocked_on_timer_master_state_and_delete(self):
        """game_auth_rate_limiter blocks distributed password guesses on /timer, /master-state, and /delete."""
        from unittest.mock import patch
        from app.cards import get_categories
        cats = get_categories()
        s, data = self.client.request("POST", "/api/games", {
            "name": "Action Brute Force Test",
            "password": "MasterPassword123!",
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
        })
        self.assertEqual(s, 201)
        gid = data["game_id"]

        with patch.object(Config, "TRUST_PROXY", True):
            routes = [
                ("POST", f"/api/games/{gid}/timer", {"password": "WrongPassword!", "action": "pause"}),
                ("POST", f"/api/games/{gid}/master-state", {"password": "WrongPassword!", "master_state": {}}),
                ("POST", f"/api/games/{gid}/delete", {"password": "WrongPassword!"}),
            ]
            for idx in range(30):
                method, path, body = routes[idx % len(routes)]
                st, _ = self.client.request(
                    method,
                    path,
                    body,
                    headers={"X-Forwarded-For": f"198.51.101.{idx + 1}"},
                )
                self.assertEqual(st, 401)
            for idx, (method, path, body) in enumerate(routes):
                st_429, _ = self.client.request(
                    method,
                    path,
                    body,
                    headers={"X-Forwarded-For": f"198.51.101.{200 + idx}"},
                )
                self.assertEqual(st_429, 429)

    def test_deeply_nested_json_returns_400_and_non_string_auth_rejected(self):
        """Deeply nested JSON (>16 levels) returns 400 (never 500 RecursionError)."""
        import io
        from unittest.mock import MagicMock
        from app.validation import read_and_parse_json

        deep_payload = ('{"a":' * 25 + '1' + '}' * 25).encode("utf-8")
        handler = MagicMock()
        handler.command = "POST"
        handler.headers = {"Accept-Encoding": ""}
        handler.close_connection = False
        handler.rfile = io.BytesIO(deep_payload)
        self.assertIsNone(read_and_parse_json(handler, len(deep_payload)))
        handler.send_response.assert_called_with(400)

        st_pw, _ = self.client.request("POST", "/api/games", {
            "name": "Test",
            "password": ["not", "a", "string", "12345678"],
            "groups": [{"name": "G1", "categories": [get_categories()[0]], "players": ["Alice"]}],
        })
        self.assertEqual(st_pw, 400)

    def test_game_auth_rate_limiter_not_evicted_by_404_probes(self):
        """Non-existent game_id probes do not populate game_auth_rate_limiter."""
        from app.runtime import game_auth_rate_limiter

        game_auth_rate_limiter._buckets.clear()
        st, _ = self.client.request(
            "POST",
            "/api/games/game_missing_probe_001/delete",
            {"password": "SomePassword123!"},
        )
        self.assertEqual(st, 404)
        self.assertNotIn("game_missing_probe_001", game_auth_rate_limiter._buckets)

    def test_storage_unavailable_returns_503_without_poisoning_unknown_cache(self):
        """StorageUnavailableError returns 503 and does not poison _UNKNOWN_GAMES_CACHE."""
        import time
        from unittest.mock import patch
        from app.runtime import is_unknown_game
        from app.storage import StorageUnavailableError, get_storage

        gid = "game_transient_outage_01"
        with patch.object(get_storage(), "get_game", side_effect=StorageUnavailableError("GCS down")):
            st, resp = self.client.request("GET", f"/api/games/{gid}/timer")
        self.assertEqual(st, 503)
        self.assertEqual(resp.get("error_code"), "storage_unavailable")
        self.assertFalse(is_unknown_game(gid, time.time()))

    def test_proto_keys_stripped_and_invalid_e2ee_iv_rejected(self):
        """__proto__ keys are stripped from notes/buckets and invalid E2EE IVs return 400."""
        from app.cards import get_categories
        from app.validation import sanitize_notes_dict

        cleaned = sanitize_notes_dict({"__proto__": "bad", "1": {"constructor": "x", "text": "ok"}})
        self.assertNotIn("__proto__", cleaned)
        self.assertNotIn("constructor", cleaned.get("1", {}))

        cats = get_categories()
        s, g_data = self.client.request("POST", "/api/games", {
            "name": "E2EE IV Check",
            "password": "ValidPassword123!",
            "deck_size": 4,
            "allow_server_sync": True,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
        })
        self.assertEqual(s, 201)
        st, _ = self.client.request(
            "POST",
            f"/api/games/{g_data['game_id']}/player/triage",
            {"e2ee": True, "aad_bound": True, "ciphertext": "ZW5jcnlwdGVkX3BheWxvYWRfMTY=", "iv": "c2hvcnQ="},
            headers={"X-Player-Token": g_data["player_links"][0]["token"]},
        )
        self.assertEqual(st, 400)

    def test_input_hardening_bool_timer_clean_str_proto_and_player_aad(self):
        """Rejects bool timers, __proto__ custom card IDs, non-string metadata, and binds player:<thash> AAD."""
        from app.cards import get_categories
        from app.security import decrypt_with_token, hash_token, make_envelope_aad
        from app.storage import get_storage

        cats = get_categories()
        # 1. duration_seconds: true -> 400
        st_bool, _ = self.client.request("POST", "/api/games", {
            "name": "Bool Timer",
            "password": "ValidPassword123!",
            "duration_seconds": True,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
        })
        self.assertEqual(st_bool, 400)

        # 2. custom_cards id: "__proto__" -> 400
        st_proto, _ = self.client.request("POST", "/api/games", {
            "name": "Proto Card",
            "password": "ValidPassword123!",
            "custom_cards": [{"id": "__proto__", "category": "Sec", "title": "T", "description": "D"}],
            "groups": [{"name": "G1", "categories": ["Sec"], "players": ["Alice"]}],
        })
        self.assertEqual(st_proto, 400)

        # 3. Non-string facilitator_name / localized dict values do not stringify to "None" / "{'x': 1}"
        st_clean, g_clean = self.client.request("POST", "/api/games", {
            "name": "Clean Str Game",
            "password": "ValidPassword123!",
            "facilitator_name": {"x": 1},
            "groups": [{"name": "G1", "categories": [cats[0]], "players": [{"name": None}]}],
        })
        self.assertEqual(st_clean, 201)
        self.assertEqual(g_clean["player_links"][0]["player_name"], "Player 1")

        # 4. Timer update with bool -> 400
        st_timer_bool, _ = self.client.request(
            "POST",
            f"/api/games/{g_clean['game_id']}/timer",
            {"remaining_seconds": True},
            headers={"X-Master-Token": g_clean["master_token"]},
        )
        self.assertEqual(st_timer_bool, 400)

        # 5. Player package AAD uses player:<thash> domain separation
        gid = g_clean["game_id"]
        ptok = g_clean["player_links"][0]["token"]
        thash = hash_token(ptok)
        bundle = get_storage().get_game(gid)
        raw_pkg = bundle["player_packages"][thash]
        wrong_aad = f"{gid}:{thash}".encode("utf-8")
        with self.assertRaises(ValueError):
            decrypt_with_token(raw_pkg, ptok, aad=wrong_aad)
        ppkg = decrypt_with_token(raw_pkg, ptok, aad=make_envelope_aad(gid, f"player:{thash}"))
        self.assertEqual(ppkg["player_name"], "Player 1")

    def test_storage_unavailable_on_save_and_delete_returns_503(self):
        """Transient save_game / delete_game failures return 503 storage_unavailable instead of 500."""
        from unittest.mock import patch
        from app.cards import get_categories
        from app.storage import StorageUnavailableError, get_storage

        cats = get_categories()
        storage = get_storage()

        # 1. Create game save_game transient failure -> 503
        with patch.object(storage, "save_game", side_effect=StorageUnavailableError("GCS write down")):
            st_create, r_create = self.client.request("POST", "/api/games", {
                "name": "Save Fail Game",
                "password": "ValidPassword123!",
                "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
            })
        self.assertEqual(st_create, 503)
        self.assertEqual(r_create.get("error_code"), "storage_unavailable")

        # Create a real game for update/delete tests
        st_ok, g_ok = self.client.request("POST", "/api/games", {
            "name": "Transient Write Delete Game",
            "password": "ValidPassword123!",
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
        })
        self.assertEqual(st_ok, 201)
        gid = g_ok["game_id"]
        mtok = g_ok["master_token"]

        # 2. Atomic update save_game transient failure -> 503
        with patch.object(storage, "save_game", side_effect=StorageUnavailableError("GCS write down")):
            st_timer, r_timer = self.client.request(
                "POST",
                f"/api/games/{gid}/timer",
                {"action": "pause"},
                headers={"X-Master-Token": mtok},
            )
        self.assertEqual(st_timer, 503)
        self.assertEqual(r_timer.get("error_code"), "storage_unavailable")

        # 3. delete_game transient failure -> 503
        with patch.object(storage, "delete_game", side_effect=StorageUnavailableError("GCS delete down")):
            st_del, r_del = self.client.request(
                "POST",
                f"/api/games/{gid}/delete",
                {"master_token": mtok},
            )
        self.assertEqual(st_del, 503)
        self.assertEqual(r_del.get("error_code"), "storage_unavailable")

    def test_security_warning_logging_on_missing_token_and_rate_limits(self):
        """Verifies WARNING security logs on 401 missing token and 429 rate-limit paths."""
        from unittest.mock import patch
        from app.cards import get_categories
        from app.runtime import auth_rate_limiter, session_rate_limiter

        cats = get_categories()
        st, resp = self.client.request("POST", "/api/games", {
            "name": "Log Warning Test",
            "password": "ValidPassword123!",
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
        })
        self.assertEqual(st, 201)
        gid = resp["game_id"]
        ptok = resp["player_links"][0]["token"]

        # 1. 401 missing X-Player-Token on GET and POST
        with self.assertLogs("app.http_headers", level="WARNING") as cm_get:
            st_get, _ = self.client.request("GET", f"/api/games/{gid}/player")
        self.assertEqual(st_get, 401)
        self.assertTrue(any("player_auth_failed" in m and "missing_token" in m for m in cm_get.output))

        with self.assertLogs("app.http_headers", level="WARNING") as cm_post:
            st_post, _ = self.client.request("POST", f"/api/games/{gid}/player/triage", {})
        self.assertEqual(st_post, 401)
        self.assertTrue(any("player_auth_failed" in m and "missing_token" in m for m in cm_post.output))

        # 1b. 404 invalid X-Player-Token on GET
        with self.assertLogs("app.http_headers", level="WARNING") as cm_bad:
            st_bad, _ = self.client.request(
                "GET", f"/api/games/{gid}/player", headers={"X-Player-Token": "wrong_secret_tok_999"}
            )
        self.assertEqual(st_bad, 404)
        self.assertTrue(any("player_auth_failed" in m and "invalid_token" in m for m in cm_bad.output))
        self.assertFalse(any("wrong_secret_tok_999" in m for m in cm_bad.output))

        # 2. 429 auth_rate_limiter on player write & facilitator write
        with patch.object(auth_rate_limiter, "is_limited", return_value=True):
            with self.assertLogs("app.http_headers", level="WARNING") as cm_pw:
                st_pw, _ = self.client.request(
                    "POST", f"/api/games/{gid}/player/triage", {}, headers={"X-Player-Token": ptok}
                )
            self.assertEqual(st_pw, 429)
            self.assertTrue(any("auth_rate_limited" in m for m in cm_pw.output))

            with self.assertLogs("app.http_headers", level="WARNING") as cm_fw:
                st_fw, _ = self.client.request("POST", f"/api/games/{gid}/timer", {"action": "pause"})
            self.assertEqual(st_fw, 429)
            self.assertTrue(any("auth_rate_limited" in m for m in cm_fw.output))

        with patch.object(auth_rate_limiter, "is_limited", return_value=False), \
                patch.object(auth_rate_limiter, "is_allowed", return_value=False):
            with self.assertLogs("app.http_headers", level="WARNING") as cm_fw2:
                st_fw2, _ = self.client.request(
                    "POST", f"/api/games/{gid}/timer", {"action": "pause", "password": "ValidPassword123!"}
                )
            self.assertEqual(st_fw2, 429)
            self.assertTrue(any("auth_rate_limited" in m for m in cm_fw2.output))

        # 3. 429 session_rate_limiter on player GET
        with patch.object(session_rate_limiter, "is_allowed", return_value=False):
            with self.assertLogs("app.http_headers", level="WARNING") as cm_sr:
                st_sr, _ = self.client.request(
                    "GET", f"/api/games/{gid}/player", headers={"X-Player-Token": ptok}
                )
            self.assertEqual(st_sr, 429)
            self.assertTrue(any("session_rate_limited" in m for m in cm_sr.output))

    def test_malformed_http_request_line_returns_400_json_with_security_headers(self):
        """Malformed HTTP request line must return HTTP 400 JSON with security headers, not crash."""
        import json
        import socket
        import threading
        from unittest.mock import MagicMock, patch

        for log_fmt in ("text", "json"):
            with self.subTest(log_format=log_fmt), patch.object(Config, "LOG_FORMAT", log_fmt):
                client_sock, server_sock = socket.socketpair()
                try:
                    client_sock.sendall(b"GARBAGE\r\n\r\n")
                    client_sock.shutdown(socket.SHUT_WR)
                    srv_mock = MagicMock()
                    srv_mock.is_under_load.return_value = False
                    t = threading.Thread(
                        target=GameRequestHandler,
                        args=(server_sock, ("127.0.0.1", 54321), srv_mock),
                        daemon=True,
                    )
                    t.start()
                    t.join(timeout=5.0)
                    server_sock.close()
                    chunks = []
                    while True:
                        chunk = client_sock.recv(4096)
                        if not chunk:
                            break
                        chunks.append(chunk)
                finally:
                    client_sock.close()
                raw_resp = b"".join(chunks).decode("utf-8", errors="replace")
                head, _, body_text = raw_resp.partition("\r\n\r\n")
                status_line = head.splitlines()[0] if head else ""
                self.assertIn("400", status_line)
                lower_head = head.lower()
                self.assertIn("content-type: application/json", lower_head)
                self.assertIn("content-security-policy:", lower_head)
                self.assertIn("x-content-type-options: nosniff", lower_head)
                self.assertNotIn("GARBAGE", body_text)
                payload = json.loads(body_text)
                self.assertEqual(payload.get("error_code"), "bad_request")

    def test_rejects_overflow_float_invalid_custom_card_id_and_invalid_timer_before_pbkdf2(self):
        """Rejects 1e309 floats, non-ASCII/oversized custom card IDs, and validates timer before PBKDF2."""
        import socket
        import threading
        from unittest.mock import MagicMock, patch

        def _post_raw_json(path: str, raw_body: bytes, extra_headers: dict | None = None) -> int:
            client_sock, server_sock = socket.socketpair()
            try:
                hdrs = [
                    f"POST {path} HTTP/1.1",
                    "Host: localhost",
                    "Content-Type: application/json",
                    f"Content-Length: {len(raw_body)}",
                ]
                for k, v in (extra_headers or {}).items():
                    hdrs.append(f"{k}: {v}")
                req = ("\r\n".join(hdrs) + "\r\n\r\n").encode("utf-8") + raw_body
                client_sock.sendall(req)
                client_sock.shutdown(socket.SHUT_WR)
                srv_mock = MagicMock()
                srv_mock.is_under_load.return_value = False
                t = threading.Thread(
                    target=GameRequestHandler,
                    args=(server_sock, ("127.0.0.1", 54321), srv_mock),
                    daemon=True,
                )
                t.start()
                t.join(timeout=5.0)
                server_sock.close()
                raw_resp = client_sock.recv(4096).decode("utf-8", errors="replace")
            finally:
                client_sock.close()
            status_line = raw_resp.splitlines()[0] if raw_resp else ""
            return int(status_line.split()[1])

        cats = get_categories()
        # 1. 1e309 in POST /api/games -> HTTP 400 (not 500)
        raw_game_inf = (
            f'{{"name":"Inf","password":"Password123!","deck_size":1e309,'
            f'"groups":[{{"name":"G","categories":["{cats[0]}"],"players":["P1"]}}]}}'
        ).encode("utf-8")
        self.assertEqual(_post_raw_json("/api/games", raw_game_inf), 400)

        # Create a valid game for timer test
        st, created = self.client.request(
            "POST",
            "/api/games",
            {
                "name": "Timer Inf Test",
                "password": "Password123!",
                "deck_size": 10,
                "groups": [{"name": "G", "categories": [cats[0]], "players": ["P1"]}],
            },
        )
        self.assertEqual(st, 201)
        gid = created["game_id"]
        mtok = created["master_token"]

        # 2. 1e309 in POST /api/games/{id}/timer -> HTTP 400
        self.assertEqual(
            _post_raw_json(
                f"/api/games/{gid}/timer",
                b'{"remaining_seconds": 1e309}',
                {"X-Master-Token": mtok},
            ),
            400,
        )

        # 3. custom_cards with "²" (201, no ValueError 500) and "9"*5000 (400, max 64 chars)
        for cid, expected_status in (("\u00b2", 201), ("9" * 5000, 400)):
            st_cid, _ = self.client.request(
                "POST",
                "/api/games",
                {
                    "name": "Custom ID Edge",
                    "password": "Password123!",
                    "deck_size": 1,
                    "groups": [{"name": "G", "categories": ["Custom"], "players": ["P1"]}],
                    "custom_cards": [
                        {"id": cid, "category": "Custom", "title": "T", "description": "D"}
                    ],
                },
            )
            self.assertEqual(st_cid, expected_status)

        # 4. duration_seconds=True returns 400 BEFORE calling _encrypt_master_with_semaphore (PBKDF2)
        with patch.object(GameRequestHandler, "_encrypt_master_with_semaphore") as mock_enc:
            st_bool, _ = self.client.request(
                "POST",
                "/api/games",
                {
                    "name": "Bool Timer",
                    "password": "Password123!",
                    "deck_size": 10,
                    "duration_seconds": True,
                    "groups": [{"name": "G", "categories": [cats[0]], "players": ["P1"]}],
                },
            )
        self.assertEqual(st_bool, 400)
        mock_enc.assert_not_called()
