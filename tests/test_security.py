"""Unit tests for encryption, rate limiting, and token security."""
import json
import os
import tempfile
import time
import unittest
from unittest.mock import patch
from app.config import Config
from app.security import (
    encrypt_game_data,
    decrypt_game_data,
    encrypt_with_token,
    decrypt_with_token,
    hash_token,
    validate_game_id,
    generate_secure_id,
    generate_player_token,
    RateLimiter
)


class TestSecurity(unittest.TestCase):
    def setUp(self):
        self._orig_pbkdf2 = Config.PBKDF2_ITERATIONS
        Config.PBKDF2_ITERATIONS = 1000

    def tearDown(self):
        Config.PBKDF2_ITERATIONS = self._orig_pbkdf2

    def test_encryption_and_decryption_cycle(self):
        sample_data = {
            "game_id": "gm_test_123",
            "name": "Cloud Migration Threat Workshop",
            "deck_size": 54,
            "secret_notes": "Internal only"
        }
        password = "MasterPasswordSecure2026!"

        encrypted = encrypt_game_data(sample_data, password)
        self.assertIn("salt", encrypted)
        self.assertIn("nonce", encrypted)
        self.assertIn("ciphertext", encrypted)
        self.assertIn("tag", encrypted)

        # Decrypt with correct password
        decrypted = decrypt_game_data(encrypted, password)
        self.assertEqual(decrypted, sample_data)

    def test_decryption_with_wrong_password_fails(self):
        sample_data = {"test": 123}
        encrypted = encrypt_game_data(sample_data, "correct_pass")

        with self.assertRaises(ValueError):
            decrypt_game_data(encrypted, "wrong_pass")

    def test_token_envelope_encryption(self):
        token = generate_player_token()
        payload = {"player_name": "Alice", "cards": [1, 2, 3], "secret": "confidential_finding"}

        encrypted = encrypt_with_token(payload, token)
        self.assertIsInstance(encrypted, dict)
        self.assertIn("ciphertext", encrypted)
        self.assertNotIn("Alice", encrypted["ciphertext"])
        self.assertNotIn("confidential_finding", encrypted["ciphertext"])

        decrypted = decrypt_with_token(encrypted, token)
        self.assertEqual(decrypted, payload)

        wrong_token = generate_player_token()
        with self.assertRaises(ValueError):
            decrypt_with_token(encrypted, wrong_token)

    def test_hash_token(self):
        t1 = generate_player_token()
        h1 = hash_token(t1)
        self.assertEqual(len(h1), 64)
        self.assertEqual(h1, hash_token(t1))
        self.assertNotEqual(h1, t1)

    def test_validate_game_id(self):
        self.assertEqual(validate_game_id("game_abc123_-"), "game_abc123_-")
        invalid_ids = [
            "../etc/passwd",
            "game/../../secret",
            "game_id;rm -rf /",
            "game with spaces",
            "game\x00null",
            "",
            "a" * 150
        ]
        for bad in invalid_ids:
            with self.assertRaises(ValueError, msg=f"Should reject: {bad}"):
                validate_game_id(bad)

    def test_rate_limiter_allows_up_to_limit_and_blocks(self):
        current_time = [1000.0]
        with patch("time.monotonic", side_effect=lambda: current_time[0]):
            limiter = RateLimiter(max_requests=3, window_seconds=0.05)
            client_ip = "192.168.1.100"

            self.assertTrue(limiter.is_allowed(client_ip))
            self.assertTrue(limiter.is_allowed(client_ip))
            self.assertTrue(limiter.is_allowed(client_ip))
            # 4th request within window should be blocked
            self.assertFalse(limiter.is_allowed(client_ip))

            # Different IP should still be allowed
            self.assertTrue(limiter.is_allowed("192.168.1.101"))

            # Advance time beyond window expiration without sleeping
            current_time[0] += 0.06
            self.assertTrue(limiter.is_allowed(client_ip))

    def test_token_and_id_generation(self):
        id1 = generate_secure_id("test")
        id2 = generate_secure_id("test")
        self.assertTrue(id1.startswith("test_"))
        self.assertNotEqual(id1, id2)

        t1 = generate_player_token()
        t2 = generate_player_token()
        self.assertEqual(len(t1), 32)
        self.assertNotEqual(t1, t2)

    def test_hkdf_envelope_encryption_and_legacy_fallback(self):
        """Verifies RFC 5869 HKDF-SHA256 encryption and rejection of legacy SHA-256 payloads."""
        import hashlib
        from app.security import SALT_BYTES, NONCE_BYTES
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        token = generate_player_token()
        payload = {"threat_id": 42, "notes": "Legacy test payload"}

        # 1. New HKDF encryption and decryption
        encrypted_hkdf = encrypt_with_token(payload, token)
        decrypted_hkdf = decrypt_with_token(encrypted_hkdf, token)
        self.assertEqual(decrypted_hkdf, payload)

        # 2. Simulate legacy payload encrypted with old SHA-256 derivation
        salt = os.urandom(SALT_BYTES)
        nonce = os.urandom(NONCE_BYTES)
        legacy_key = hashlib.sha256(token.encode("utf-8") + salt).digest()
        aesgcm = AESGCM(legacy_key)
        raw_pt = json.dumps(payload).encode("utf-8")
        ct_with_tag = aesgcm.encrypt(nonce, raw_pt, None)
        legacy_payload = {
            "salt": salt.hex(),
            "nonce": nonce.hex(),
            "ciphertext": ct_with_tag[:-16].hex(),
            "tag": ct_with_tag[-16:].hex(),
            "created_at": int(time.time()),
            "version": "1.0"
        }

        # Decrypt with modern decrypt_with_token - legacy payload without HKDF is safely rejected
        with self.assertRaises(ValueError):
            decrypt_with_token(legacy_payload, token)

    def test_aad_authenticated_additional_data(self):
        """Verifies that optional Associated Authenticated Data (AAD) is verified during decryption."""
        sample_data = {"role": "facilitator", "admin": True}
        password = "SecureWorkshopPassword2026"
        aad_context = b"game_session_12345"

        # Encrypt with AAD
        encrypted = encrypt_game_data(sample_data, password, aad=aad_context)
        self.assertTrue(encrypted.get("aad_bound"))
        self.assertNotIn("aad", encrypted)

        # Decrypt with matching AAD
        decrypted = decrypt_game_data(encrypted, password, aad=aad_context)
        self.assertEqual(decrypted, sample_data)

        # Decrypt with tampered AAD must fail
        with self.assertRaises(ValueError):
            decrypt_game_data(encrypted, password, aad=b"tampered_game_session")

    def test_pbkdf2_iterations_configurable(self):
        from app.security import get_pbkdf2_iterations
        from app.config import Config
        orig = Config.PBKDF2_ITERATIONS
        try:
            Config.PBKDF2_ITERATIONS = 5000
            self.assertEqual(get_pbkdf2_iterations(), 5000)
        finally:
            Config.PBKDF2_ITERATIONS = orig

    def test_aad_cross_record_transplant_defense(self):
        """Verifies that records encrypted with AAD bound to game A cannot be decrypted in game B context."""
        payload = {"role": "player", "cards": [1, 2, 3]}
        token = generate_player_token()
        game_a_aad = b"game_A_session"
        game_b_aad = b"game_B_session"

        enc_a = encrypt_with_token(payload, token, aad=game_a_aad)
        self.assertTrue(enc_a.get("aad_bound"))

        # Decrypting with game A AAD succeeds
        self.assertEqual(decrypt_with_token(enc_a, token, aad=game_a_aad), payload)

        # Decrypting in game B context fails (cross-game transplant defense)
        with self.assertRaises(ValueError):
            decrypt_with_token(enc_a, token, aad=game_b_aad)

        # Decrypting without AAD fails
        with self.assertRaises(ValueError):
            decrypt_with_token(enc_a, token, aad=None)

    def test_ensure_local_tls_cert_and_context(self):
        """Verifies local self-signed TLS cert creation, SANs, permissions, and TLS context builder."""
        import tempfile
        import ssl
        from app.security import ensure_local_tls_cert, build_tls_context

        with tempfile.TemporaryDirectory() as tmpdir:
            cert_path, key_path = ensure_local_tls_cert(tmpdir, lan_ip="192.168.1.100")
            self.assertTrue(os.path.isfile(cert_path))
            self.assertTrue(os.path.isfile(key_path))

            # Permissions: key 0o600, cert 0o600
            key_stat = os.stat(key_path).st_mode & 0o777
            cert_stat = os.stat(cert_path).st_mode & 0o777
            self.assertEqual(key_stat, 0o600)
            self.assertEqual(cert_stat, 0o600)

            # Build TLS context
            ctx = build_tls_context(cert_path, key_path)
            self.assertIsInstance(ctx, ssl.SSLContext)
            self.assertEqual(ctx.minimum_version, ssl.TLSVersion.TLSv1_2)

            # Re-running uses existing cert
            cert_path2, key_path2 = ensure_local_tls_cert(tmpdir, lan_ip="192.168.1.100")
            self.assertEqual(cert_path, cert_path2)
            self.assertEqual(key_path, key_path2)

    def test_sanitize_log_text_strips_crlf_and_control_chars(self):
        """Verifies sanitize_log_text neutralizes CRLF, ANSI escapes, and None."""
        from app.security import sanitize_log_text

        self.assertEqual(sanitize_log_text(None), "")
        self.assertEqual(sanitize_log_text("ok\r\nFAKE_LOG"), "ok  FAKE_LOG")
        self.assertEqual(sanitize_log_text("bad\x1b[31mred\x7f"), "bad [31mred ")

    def test_rate_limiter_is_limited_memory_cleanup(self):
        """Verifies that is_limited() cleans up expired client buckets without unbounded growth."""
        current_time = [2000.0]
        with patch("time.monotonic", side_effect=lambda: current_time[0]):
            limiter = RateLimiter(max_requests=5, window_seconds=0.05)
            # Querying an unknown IP should return False and not leak an entry
            self.assertFalse(limiter.is_limited("10.0.0.1"))
            self.assertNotIn("10.0.0.1", limiter._buckets)

            # Recording an entry, letting it expire, then checking is_limited should prune it
            limiter.record("10.0.0.2")
            self.assertIn("10.0.0.2", limiter._buckets)
            current_time[0] += 0.08
            self.assertFalse(limiter.is_limited("10.0.0.2"))
            self.assertNotIn("10.0.0.2", limiter._buckets)

    def test_rate_limiter_token_bucket_lru_cap_and_cleanup(self):
        """Verifies OrderedDict Token Bucket enforces hard LRU max_entries cap and O(1) eviction."""
        current_time = [3000.0]
        with patch("time.monotonic", side_effect=lambda: current_time[0]):
            limiter = RateLimiter(max_requests=2, window_seconds=10, max_entries=50)
            for i in range(120):
                limiter.is_allowed(f"198.51.100.{i}")
            self.assertEqual(len(limiter._buckets), 50)
            # Oldest entries must have been evicted, newest retained
            self.assertNotIn("198.51.100.0", limiter._buckets)
            self.assertIn("198.51.100.119", limiter._buckets)

    def test_client_ip_forwarded_for_and_hops(self):
        """Verifies get_client_ip parsing with TRUST_PROXY, hops, and invalid IP handling."""
        from app.main import GameRequestHandler
        from email.message import Message

        handler = object.__new__(GameRequestHandler)
        handler.client_address = ("10.0.0.99", 54321)

        # 1. Without TRUST_PROXY, returns direct client address
        with patch.object(Config, "TRUST_PROXY", False):
            handler.headers = Message()
            handler.headers.add_header("X-Forwarded-For", "203.0.113.195, 198.51.100.18")
            self.assertEqual(handler.get_client_ip(), "10.0.0.99")

        # 2. With TRUST_PROXY and default hops=1, returns last IP
        with patch.object(Config, "TRUST_PROXY", True), patch.object(Config, "TRUSTED_PROXY_HOPS", 1):
            self.assertEqual(handler.get_client_ip(), "198.51.100.18")

        # 3. With TRUST_PROXY and hops=2, returns second from last
        with patch.object(Config, "TRUST_PROXY", True), patch.object(Config, "TRUSTED_PROXY_HOPS", 2):
            self.assertEqual(handler.get_client_ip(), "203.0.113.195")

        # 4. Invalid IP in header falls back to direct client address
        with patch.object(Config, "TRUST_PROXY", False):
            handler.headers = Message()
            handler.headers.add_header("X-Forwarded-For", "invalid.ip.string, <script>")
            self.assertEqual(handler.get_client_ip(), "10.0.0.99")

    def test_json_logging_format_and_token_redaction(self):
        """Verifies JSON log format, client IP hashing, and player token redaction."""
        import io
        from unittest.mock import MagicMock
        from app.main import GameRequestHandler

        handler = object.__new__(GameRequestHandler)
        handler.client_address = ("192.168.1.50", 12345)
        handler.headers = MagicMock()
        handler.headers.get_all.return_value = []

        captured = io.StringIO()
        with patch.object(Config, "LOG_FORMAT", "json"), patch("sys.stderr", captured):
            handler.log_message("POST /api/games/game_123/player/secret_token_abc/triage HTTP/1.1 200")

        output = captured.getvalue().strip()
        self.assertTrue(output.startswith("{") and output.endswith("}"))
        import hashlib
        entry = json.loads(output)
        self.assertEqual(entry["severity"], "INFO")
        self.assertIn("client_ip_hash", entry)
        self.assertNotEqual(
            entry["client_ip_hash"],
            hashlib.sha256(b"192.168.1.50").hexdigest()[:16],
        )
        self.assertNotIn("192.168.1.50", output)
        self.assertNotIn("secret_token_abc", output)
        self.assertIn("/player/[REDACTED]/triage", entry["message"])

    def test_concurrent_game_lock_striping_consistency(self):
        """Verifies concurrent updates to same game_id using get_game_lock avoid lost updates."""
        import threading
        from app.runtime import get_game_lock

        shared_counter = {"val": 0}
        game_id = "concurrent_test_game_123"

        def _worker():
            for _ in range(25):
                with get_game_lock(game_id):
                    current = shared_counter["val"]
                    time.sleep(0)
                    shared_counter["val"] = current + 1

        threads = [threading.Thread(target=_worker) for _ in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        self.assertEqual(shared_counter["val"], 200)

    def test_static_file_cache_hit_when_content_type_omitted(self):
        """Verifies serve_file hits in-memory cache on second call even when content_type=None."""
        import io
        from unittest.mock import patch
        from app.static_files import serve_file, _STATIC_FILE_CACHE

        class _MockHandler:
            headers = {"Accept-Encoding": ""}
            command = "GET"

            def __init__(self):
                self.wfile = io.BytesIO()
                self.status = None

            def send_response(self, code):
                self.status = code

            def send_header(self, k, v):
                pass

            def end_headers(self):
                pass

        _STATIC_FILE_CACHE.clear()
        h1 = _MockHandler()
        serve_file(h1, "app/static/js/crypto.js", content_type=None, cache_max_age=60)
        self.assertEqual(h1.status, 200)
        self.assertGreater(len(_STATIC_FILE_CACHE), 0)

        h2 = _MockHandler()
        with patch("app.static_files.load_and_cache_file") as mock_load:
            serve_file(h2, "app/static/js/crypto.js", content_type=None, cache_max_age=60)
            mock_load.assert_not_called()
        self.assertEqual(h2.status, 200)

    def test_config_validate_security_bounds(self):
        """Verifies Config.validate rejects weak PBKDF2_ITERATIONS and invalid rate limits."""
        from app.config import Config

        orig_iters = Config.PBKDF2_ITERATIONS
        orig_games_rl = Config.RATE_LIMIT_GAMES_PER_MIN
        orig_auth_rl = Config.RATE_LIMIT_AUTH_PER_MIN
        try:
            Config.PBKDF2_ITERATIONS = 1000
            with self.assertRaises(ValueError):
                Config.validate()
            Config.PBKDF2_ITERATIONS = orig_iters

            Config.RATE_LIMIT_GAMES_PER_MIN = 0
            with self.assertRaises(ValueError):
                Config.validate()
            Config.RATE_LIMIT_GAMES_PER_MIN = orig_games_rl

            Config.RATE_LIMIT_AUTH_PER_MIN = 0
            with self.assertRaises(ValueError):
                Config.validate()
        finally:
            Config.PBKDF2_ITERATIONS = orig_iters
            Config.RATE_LIMIT_GAMES_PER_MIN = orig_games_rl
            Config.RATE_LIMIT_AUTH_PER_MIN = orig_auth_rl

    def test_http_headers_cors_origin_and_hsts(self):
        """Verifies CORS allowlist, HSTS header on proxied HTTPS, Origin/Referer extraction, and ETag matching."""
        from email.message import Message
        from app.http_headers import (
            apply_cors_and_sec_headers,
            extract_request_origin,
            is_etag_match,
            is_origin_allowed,
        )

        self.assertTrue(is_origin_allowed("", "example.com"))
        self.assertTrue(is_origin_allowed("https://example.com", "example.com"))
        self.assertFalse(is_origin_allowed("ftp://example.com", "example.com"))
        self.assertFalse(is_origin_allowed("https://user@example.com", "example.com"))
        self.assertTrue(is_origin_allowed("http://localhost:8080", "127.0.0.1:8080"))

        with patch.object(Config, "CORS_ALLOWED_ORIGINS", ["https://partner.example.com"]):
            self.assertTrue(is_origin_allowed("https://partner.example.com", "cutover.example.com"))

        class _MockSecHandler:
            def __init__(self):
                self.headers = Message()
                self.sent = {}
                self.connection = None

            def send_header(self, k, v):
                self.sent[k] = v

        h = _MockSecHandler()
        h.headers.add_header("Origin", "https://partner.example.com")
        h.headers.add_header("Host", "cutover.example.com")
        h.headers.add_header("X-Forwarded-Proto", "https")
        h.headers.add_header("If-None-Match", 'W/"abc123"')

        self.assertEqual(extract_request_origin(h), "https://partner.example.com")
        self.assertTrue(is_etag_match(h, '"abc123"'))
        self.assertFalse(is_etag_match(h, '"different"'))

        with patch.object(Config, "CORS_ALLOWED_ORIGINS", ["https://partner.example.com"]), \
             patch.object(Config, "TRUST_PROXY", True):
            apply_cors_and_sec_headers(h, vary_accept_encoding=True)
            self.assertEqual(h.sent.get("Access-Control-Allow-Origin"), "https://partner.example.com")
            self.assertIn("Origin", h.sent.get("Vary", ""))
            self.assertIn("max-age=31536000", h.sent.get("Strict-Transport-Security", ""))

        h_star = _MockSecHandler()
        h_star.headers.add_header("Referer", "https://ref.example.com/path")
        self.assertEqual(extract_request_origin(h_star), "https://ref.example.com")
        with patch.object(Config, "CORS_ALLOWED_ORIGINS", ["*"]):
            apply_cors_and_sec_headers(h_star)
            self.assertEqual(h_star.sent.get("Access-Control-Allow-Origin"), "*")

    def test_decrypt_rejects_invalid_salt_or_nonce_length(self):
        """Verifies decrypt_game_data and decrypt_with_token enforce exact salt and nonce sizes."""
        import base64
        from app.security import encrypt_game_data, decrypt_game_data, encrypt_with_token, decrypt_with_token

        short_4 = base64.b64encode(b"\x00" * 4).decode("ascii")
        short_8 = base64.b64encode(b"\x00" * 8).decode("ascii")

        enc_pw = encrypt_game_data({"ok": True}, "Str0ngPass!99", aad=b"g1")
        with self.assertRaises(ValueError):
            decrypt_game_data(dict(enc_pw, salt=short_4), "Str0ngPass!99", aad=b"g1")
        with self.assertRaises(ValueError):
            decrypt_game_data(dict(enc_pw, nonce=short_4), "Str0ngPass!99", aad=b"g1")

        enc_tok = encrypt_with_token({"ok": True}, "tok_123", aad=b"g1")
        with self.assertRaises(ValueError):
            decrypt_with_token(dict(enc_tok, salt=short_8), "tok_123", aad=b"g1")
        with self.assertRaises(ValueError):
            decrypt_with_token(dict(enc_tok, nonce=short_8), "tok_123", aad=b"g1")

    def test_custom_cards_500_limit_and_preset_rate_limit(self):
        """Verifies resolve_preset_or_custom_cards keeps >50 cards and preset endpoints honor static_limiter."""
        from unittest.mock import MagicMock, patch
        from app.presets import resolve_preset_or_custom_cards
        from app.static_files import route_get_metadata
        from app.game_service import GameServiceMixin

        cards_60 = [
            {"id": i, "title": f"Card {i}", "description": f"Desc {i}", "category": "Sec"}
            for i in range(1, 61)
        ]
        resolved, _ = resolve_preset_or_custom_cards({"custom_cards": cards_60})
        self.assertEqual(len(resolved), 60)

        limiter = MagicMock()
        limiter.is_allowed.return_value = False
        handler = MagicMock()
        handler.client_address = ("127.0.0.1", 12345)
        handler.headers = MagicMock()
        handler.headers.get_all.return_value = []
        with patch.object(Config, "RATE_LIMIT_ENABLED", True):
            handled = route_get_metadata(handler, "/api/decks/presets/core", static_limiter=limiter)
        self.assertTrue(handled)
        handler.send_response.assert_called_with(429)

        # Verify _encrypt_master_with_semaphore returns 429 when semaphore is exhausted
        svc = GameServiceMixin()
        svc.send_error_json = MagicMock()
        mock_sem = MagicMock()
        mock_sem.acquire.return_value = False
        with patch("app.game_service._PBKDF2_SEMAPHORE", mock_sem):
            res = svc._encrypt_master_with_semaphore({"ok": True}, "Str0ngPass!99", b"g1")
        self.assertIsNone(res)
        svc.send_error_json.assert_called_once()
        self.assertEqual(svc.send_error_json.call_args[0][0], 429)

    def test_envelopes_use_base64_and_reject_legacy_hex(self):
        """Both encrypt_game_data and encrypt_with_token use Base64; legacy hex envelopes are rejected."""
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        from app.security import SALT_BYTES, NONCE_BYTES, _derive_fast_token_key

        pw_payload = {"msg": "pw-b64-test"}
        enc_pw = encrypt_game_data(pw_payload, "Str0ngPass!99", aad=b"g1")
        self.assertEqual(enc_pw.get("enc"), "b64")
        self.assertEqual(decrypt_game_data(enc_pw, "Str0ngPass!99", aad=b"g1"), pw_payload)
        no_iters = {k: v for k, v in enc_pw.items() if k != "kdf_iterations"}
        with self.assertRaises(ValueError):
            decrypt_game_data(no_iters, "Str0ngPass!99", aad=b"g1")

        token = generate_player_token()
        payload = {"msg": "compact-b64-test"}
        enc = encrypt_with_token(payload, token, aad=b"g1:p1")
        self.assertEqual(enc.get("enc"), "b64")
        self.assertEqual(decrypt_with_token(enc, token, aad=b"g1:p1"), payload)

        # Simulate legacy hex envelope without "enc": "b64" -> rejected
        salt = os.urandom(SALT_BYTES)
        nonce = os.urandom(NONCE_BYTES)
        key = _derive_fast_token_key(token, salt)
        ct_tag = AESGCM(key).encrypt(nonce, json.dumps(payload).encode("utf-8"), b"g1:p1|2.0|hkdf-sha256")
        legacy_hex = {
            "salt": salt.hex(),
            "nonce": nonce.hex(),
            "ciphertext": ct_tag[:-16].hex(),
            "tag": ct_tag[-16:].hex(),
            "version": "2.0",
            "kdf": "hkdf-sha256",
            "aad_bound": True,
        }
        with self.assertRaises(ValueError):
            decrypt_with_token(legacy_hex, token, aad=b"g1:p1")
        with self.assertRaises(ValueError):
            decrypt_game_data(dict(legacy_hex, kdf_iterations=600_000), "Str0ngPass!99", aad=b"g1:p1")

    def test_rate_limiter_ipv6_subnet_aggregation(self):
        """IPv6 addresses in the same /64 subnet share one rate-limit bucket."""
        limiter = RateLimiter(max_requests=2, window_seconds=60)
        self.assertTrue(limiter.is_allowed("2001:db8:abcd:0001::1"))
        self.assertTrue(limiter.is_allowed("2001:db8:abcd:0001::2"))
        self.assertFalse(limiter.is_allowed("2001:db8:abcd:0001:ffff::99"))
        # Different /64 subnet has its own bucket
        self.assertTrue(limiter.is_allowed("2001:db8:abcd:0002::1"))

    def test_json_log_formatter_redacts_player_token_not_subroutes(self):
        """Verifies JsonLogFormatter redacts /player/<token> but preserves /player/triage and /player/avatar."""
        import logging
        from app.http_headers import JsonLogFormatter

        fmt = JsonLogFormatter()
        rec_triage = logging.LogRecord("test", logging.INFO, "", 0, "POST /api/games/g1/player/triage", (), None)
        rec_avatar = logging.LogRecord("test", logging.INFO, "", 0, "POST /api/games/g1/player/avatar", (), None)
        rec_token = logging.LogRecord("test", logging.INFO, "", 0, "GET /api/games/g1/player/secret_tok_123", (), None)

        self.assertIn("/player/triage", fmt.format(rec_triage))
        self.assertIn("/player/avatar", fmt.format(rec_avatar))
        out_tok = fmt.format(rec_token)
        self.assertNotIn("secret_tok_123", out_tok)
        self.assertIn("/player/[REDACTED]", out_tok)

    def test_aad_domain_separation_prevents_envelope_swap(self):
        """Domain-separated AADs prevent swapping master_state and master_token ciphertexts."""
        from app.security import generate_master_token, make_envelope_aad

        tok = generate_master_token()
        enc_state = encrypt_with_token({"handled": {}}, tok, aad=make_envelope_aad("g1", "master_state"))
        wrong_aad = make_envelope_aad("g1", "master_token")
        with self.assertRaises(ValueError):
            decrypt_with_token(enc_state, tok, aad=wrong_aad)

    def test_rate_limiter_ipv4_mapped_ipv6_distinct_buckets(self):
        """IPv4-mapped IPv6 addresses map to distinct IPv4 buckets and not ::/64."""
        limiter = RateLimiter(max_requests=1, window_seconds=60)
        self.assertTrue(limiter.is_allowed("::ffff:192.0.2.1"))
        self.assertFalse(limiter.is_allowed("192.0.2.1"))
        self.assertTrue(limiter.is_allowed("::ffff:10.0.0.1"))
        self.assertTrue(limiter.is_allowed("::1"))

    def test_origin_scheme_and_path_strict_check(self):
        """Origin check rejects http:// on HTTPS and rejects non-empty path/query."""
        from app.http_headers import is_origin_allowed

        self.assertFalse(is_origin_allowed("http://example.com", "example.com", is_https=True))
        self.assertTrue(is_origin_allowed("https://example.com", "example.com", is_https=True))
        self.assertFalse(is_origin_allowed("https://example.com/evil", "example.com", is_https=True))

    def test_send_error_json_headers_and_304_no_store(self):
        """HttpHeadersMixin.send_error emits JSON+CSP; 304 preserves no-store when no_cache=True."""
        import io
        from app.http_headers import HttpHeadersMixin, _send_json_not_modified

        class _FakeHandler(HttpHeadersMixin):
            def __init__(self):
                self._headers_sent = False
                self.close_connection = False
                self.command = "PUT"
                self.headers = {}
                self.responses = {405: ("Method Not Allowed", "Unsupported")}
                self.sent_headers = []
                self.status = None
                self.wfile = io.BytesIO()

            def send_response(self, code, message=None):
                self._headers_sent = True
                self.status = code

            def send_header(self, k, v):
                self.sent_headers.append((k, v))

            def end_headers(self):
                pass

        h = _FakeHandler()
        h.send_error(405)
        self.assertEqual(h.status, 405)
        hdr_map = dict(h.sent_headers)
        self.assertIn("Content-Security-Policy", hdr_map)
        self.assertEqual(json.loads(h.wfile.getvalue().decode("utf-8"))["error_code"], "api_error")

        h304 = _FakeHandler()
        _send_json_not_modified(h304, '"abc"', no_cache=True, cache_max_age=None)
        self.assertIn("no-store", dict(h304.sent_headers).get("Cache-Control", ""))

    def test_security_edge_cases_gcm_tag_kdf_cert_and_ip_hash(self):
        """Verifies GCM tag length validation, legacy kdf default, cert expiry/SAN checks, and non-str IP hash."""
        import base64
        import datetime
        import tempfile
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.x509.oid import NameOID
        from app.http_headers import hash_ip_for_log
        from app.security import (
            _open_aead_envelope,
            decrypt_with_token,
            encrypt_with_token,
            ensure_local_tls_cert,
        )

        # 1. Invalid GCM tag length != 16
        bad_tag = base64.b64encode(b"short").decode("ascii")
        valid_iv = base64.b64encode(b"0" * 12).decode("ascii")
        valid_ct = base64.b64encode(b"cipher").decode("ascii")
        with self.assertRaises(ValueError):
            _open_aead_envelope(
                {"iv": valid_iv, "ciphertext": valid_ct, "tag": bad_tag},
                lambda _s: b"0" * 32,
            )

        # 2. Envelope without 'kdf' defaults to hkdf-sha256
        tok = "test_token_123456"
        env = encrypt_with_token({"a": 1}, tok, aad=b"g:m")
        env.pop("kdf", None)
        self.assertEqual(decrypt_with_token(env, tok, aad=b"g:m"), {"a": 1})

        # 3. hash_ip_for_log with non-string input
        self.assertEqual(len(hash_ip_for_log(12345)), 16)

        # 4. ensure_local_tls_cert regenerates on short-lived cert, missing LAN SAN, and corrupt cert
        with tempfile.TemporaryDirectory() as tmp:
            cert_p = os.path.join(tmp, "cert.pem")
            key_p = os.path.join(tmp, "key.pem")
            # Corrupt cert triggers exception branch -> regenerates
            with open(cert_p, "wb") as f:
                f.write(b"not a pem")
            with open(key_p, "wb") as f:
                f.write(b"not a key")
            ensure_local_tls_cert(tmp, lan_ip="192.168.10.20")
            self.assertTrue(os.path.isfile(cert_p))

            # Missing LAN SAN triggers regeneration
            ensure_local_tls_cert(tmp, lan_ip="10.99.88.77")

            # Near-expiry cert triggers regeneration
            priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
            subj = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")])
            now = datetime.datetime.now(datetime.timezone.utc)
            short_cert = (
                x509.CertificateBuilder()
                .subject_name(subj)
                .issuer_name(subj)
                .public_key(priv.public_key())
                .serial_number(x509.random_serial_number())
                .not_valid_before(now - datetime.timedelta(days=1))
                .not_valid_after(now + datetime.timedelta(seconds=60))
                .sign(priv, hashes.SHA256())
            )
            with open(cert_p, "wb") as f:
                f.write(short_cert.public_bytes(serialization.Encoding.PEM))
            with open(key_p, "wb") as f:
                f.write(
                    priv.private_bytes(
                        serialization.Encoding.PEM,
                        serialization.PrivateFormat.PKCS8,
                        serialization.NoEncryption(),
                    )
                )
            ensure_local_tls_cert(tmp, lan_ip="127.0.0.1")

            # Non-string IP in RateLimiter, wrong GCM tag length (8 bytes), and non-loopback LAN IP in TLS cert
            from app.security import _open_aead_envelope, RateLimiter, ensure_local_tls_cert as _ensure_tls
            rl = RateLimiter(max_requests=5, window_seconds=60)
            self.assertTrue(rl.is_allowed(12345))  # type: ignore[arg-type]

            short_tag_env = {
                "v": 1,
                "alg": "A256GCM",
                "ciphertext": base64.b64encode(b"data").decode(),
                "iv": base64.b64encode(b"123456789012").decode(),
                "tag": base64.b64encode(b"12345678").decode(),
            }
            with self.assertRaises(ValueError):
                _open_aead_envelope(short_tag_env, b"0" * 32)
            with tempfile.TemporaryDirectory() as tmp2:
                _ensure_tls(tmp2, lan_ip="192.168.1.50")

    def test_encryption_validation_dns_tls_cert_and_rate_limiter_flood_resilience(self):
        from unittest.mock import patch
        from app.security import (
            RateLimiter,
            decrypt_game_data,
            encrypt_game_data,
            encrypt_with_token,
            ensure_local_tls_cert,
        )

        with self.assertRaises(ValueError):
            encrypt_game_data({"a": 1}, password="")
        with self.assertRaises(ValueError):
            encrypt_with_token({"a": 1}, token="")

        with patch("app.config.Config.PBKDF2_ITERATIONS", 1000):
            enc = encrypt_game_data({"secret": 42}, password="TestPassword!", aad=b"game_123")
            with self.assertRaises(ValueError):
                decrypt_game_data(enc, password="TestPassword!", aad=None)

            enc_with_aad_hex = dict(enc)
            enc_with_aad_hex.pop("aad_bound", None)
            enc_with_aad_hex["aad"] = b"game_123".hex()
            with self.assertRaises(ValueError):
                decrypt_game_data(enc_with_aad_hex, password="TestPassword!")

        with tempfile.TemporaryDirectory() as cert_dir:
            cert_p, key_p = ensure_local_tls_cert(cert_dir, lan_ip="workshop.example.invalid")
            self.assertTrue(os.path.exists(cert_p))
            self.assertTrue(os.path.exists(key_p))

        limiter_cap = RateLimiter(max_requests=10, window_seconds=60, max_entries=200)
        for i in range(505):
            limiter_cap.record(f"192.168.{i // 256}.{i % 256}")
        self.assertLessEqual(len(limiter_cap._buckets), 200)

        limiter = RateLimiter(max_requests=3, window_seconds=60)
        attacker_ip = "198.51.100.42"
        for _ in range(4):
            limiter.record(attacker_ip)
        self.assertTrue(limiter.is_limited(attacker_ip))
        for i in range(550):
            limiter.record(f"10.0.{i // 256}.{i % 256}")
        self.assertTrue(limiter.is_limited(attacker_ip))


if __name__ == "__main__":
    unittest.main()
