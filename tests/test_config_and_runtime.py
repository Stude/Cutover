"""Unit tests for app/config.py, app/runtime.py, and app/avatars.py."""
import os
import unittest
from unittest.mock import MagicMock, patch

from app import avatars as avatars_mod
from app import runtime as runtime_mod
from app.avatars import assign_random_avatars, get_avatar_by_id
from app.config import Config, _parse_enabled_presets, _parse_supported_languages, _resolve_default_language


class TestConfigValidation(unittest.TestCase):
    """Tests Config parsing and startup validation boundaries."""

    def test_port_storage_gcs_tls_and_language_validation(self):
        orig_port = Config.PORT
        try:
            for bad_port in (0, 70000):
                Config.PORT = bad_port
                with self.assertRaises(ValueError):
                    Config.validate()
        finally:
            Config.PORT = orig_port

        orig_type = Config.STORAGE_TYPE
        orig_bucket = Config.GCS_BUCKET_NAME
        orig_cert = Config.TLS_CERT_FILE
        orig_key = Config.TLS_KEY_FILE
        try:
            Config.STORAGE_TYPE = "s3"
            with self.assertRaises(ValueError):
                Config.validate()

            Config.STORAGE_TYPE = "gcs"
            Config.GCS_BUCKET_NAME = ""
            with self.assertRaises(ValueError):
                Config.validate()
            Config.STORAGE_TYPE = orig_type
            Config.GCS_BUCKET_NAME = orig_bucket

            Config.TLS_CERT_FILE = "/tmp/cert.pem"
            Config.TLS_KEY_FILE = ""
            with self.assertRaises(ValueError):
                Config.validate()
        finally:
            Config.STORAGE_TYPE = orig_type
            Config.GCS_BUCKET_NAME = orig_bucket
            Config.TLS_CERT_FILE = orig_cert
            Config.TLS_KEY_FILE = orig_key

        orig_langs = Config.SUPPORTED_LANGUAGES
        orig_def = Config.DEFAULT_LANGUAGE
        try:
            self.assertEqual(_parse_supported_languages("la, en, LA"), ("la", "en"))
            self.assertEqual(_resolve_default_language("", ("la", "en")), "la")
            self.assertEqual(_resolve_default_language("", ("en", "la")), "en")
            self.assertEqual(_resolve_default_language("", ("la",)), "la")
            self.assertEqual(_resolve_default_language("", ("la", "xx")), "la")
            self.assertEqual(_resolve_default_language("la", ("la", "en")), "la")
            self.assertEqual(_resolve_default_language("en", ("la", "en")), "en")

            Config.SUPPORTED_LANGUAGES = ()
            with self.assertRaises(ValueError):
                Config.validate()

            Config.SUPPORTED_LANGUAGES = ("la", "bad_code!")
            Config.DEFAULT_LANGUAGE = "la"
            with self.assertRaises(ValueError):
                Config.validate()

            Config.SUPPORTED_LANGUAGES = ("la", "en")
            Config.DEFAULT_LANGUAGE = "zz"
            with self.assertRaises(ValueError):
                Config.validate()
        finally:
            Config.SUPPORTED_LANGUAGES = orig_langs
            Config.DEFAULT_LANGUAGE = orig_def

    def test_numeric_bounds_and_enabled_presets_validation(self):
        self.assertEqual(_parse_enabled_presets(""), ())
        self.assertEqual(_parse_enabled_presets("all"), ())
        self.assertEqual(_parse_enabled_presets("*"), ())
        self.assertEqual(_parse_enabled_presets("core, owasp_llm, core"), ("core", "owasp_llm"))

        orig_presets = Config.ENABLED_PRESETS
        try:
            Config.ENABLED_PRESETS = ("core", "owasp_llm")
            Config._validate_presets()

            Config.ENABLED_PRESETS = ("nonexistent_preset",)
            with self.assertRaises(ValueError):
                Config._validate_presets()
        finally:
            Config.ENABLED_PRESETS = orig_presets

        orig_vals = (
            Config.GAME_TTL_DAYS,
            Config.TRUSTED_PROXY_HOPS,
            Config.MAX_PAYLOAD_BYTES,
            Config.RATE_LIMIT_GAMES_PER_MIN,
            Config.RATE_LIMIT_AUTH_PER_MIN,
            Config.SUPPORTED_LANGUAGES,
            Config.DEFAULT_LANGUAGE,
        )
        try:
            for attr, bad_val in (
                ("GAME_TTL_DAYS", 0),
                ("TRUSTED_PROXY_HOPS", 0),
                ("MAX_PAYLOAD_BYTES", 512),
                ("RATE_LIMIT_GAMES_PER_MIN", 0),
                ("RATE_LIMIT_AUTH_PER_MIN", 0),
            ):
                setattr(Config, attr, bad_val)
                with self.assertRaises(ValueError):
                    Config.validate()
                (
                    Config.GAME_TTL_DAYS,
                    Config.TRUSTED_PROXY_HOPS,
                    Config.MAX_PAYLOAD_BYTES,
                    Config.RATE_LIMIT_GAMES_PER_MIN,
                    Config.RATE_LIMIT_AUTH_PER_MIN,
                ) = orig_vals[:5]

            Config.SUPPORTED_LANGUAGES = ("en", "la")
            Config.DEFAULT_LANGUAGE = "en"
            Config.validate()

            with patch("app.presets.get_preset_decks_metadata", return_value=[]):
                Config._validate_presets()
        finally:
            (
                Config.GAME_TTL_DAYS,
                Config.TRUSTED_PROXY_HOPS,
                Config.MAX_PAYLOAD_BYTES,
                Config.RATE_LIMIT_GAMES_PER_MIN,
                Config.RATE_LIMIT_AUTH_PER_MIN,
                Config.SUPPORTED_LANGUAGES,
                Config.DEFAULT_LANGUAGE,
            ) = orig_vals


class TestRuntimeHelpers(unittest.TestCase):
    """Tests unknown-game LRU caching, LAN IP detection, and timer normalization."""

    def test_unknown_games_cache_lan_ip_detection_and_timer_defaults(self):
        runtime_mod._UNKNOWN_GAMES_CACHE.clear()
        for i in range(1002):
            runtime_mod.mark_unknown_game(f"g_lru_{i}", float(i))
        self.assertLessEqual(len(runtime_mod._UNKNOWN_GAMES_CACHE), 1000)
        runtime_mod._UNKNOWN_GAMES_CACHE.clear()

        with patch.dict(os.environ, {"K_SERVICE": "cutover-svc"}):
            self.assertEqual(runtime_mod.get_lan_ip(), "127.0.0.1")

        fake_sock = MagicMock()
        fake_sock.__enter__.return_value = fake_sock
        fake_sock.getsockname.return_value = ("192.168.1.42", 0)
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("K_SERVICE", None)
            with patch.object(Config, "STORAGE_TYPE", "local"), patch.object(Config, "TRUST_PROXY", False, create=True):
                runtime_mod._CACHED_LAN_IP = ""
                runtime_mod._CACHED_LAN_IP_TIME = 0.0
                with patch("socket.socket", return_value=fake_sock):
                    self.assertEqual(runtime_mod.get_lan_ip(), "192.168.1.42")

                runtime_mod._CACHED_LAN_IP = ""
                runtime_mod._CACHED_LAN_IP_TIME = 0.0
                with patch("socket.socket", side_effect=OSError("no net")), patch(
                    "socket.gethostname", return_value="host"
                ), patch("socket.gethostbyname", return_value="10.0.0.5"):
                    self.assertEqual(runtime_mod.get_lan_ip(), "10.0.0.5")

                runtime_mod._CACHED_LAN_IP = ""
                runtime_mod._CACHED_LAN_IP_TIME = 0.0
                with patch("socket.socket", side_effect=OSError("no net")), patch(
                    "socket.gethostname", return_value="host"
                ), patch("socket.gethostbyname", return_value="127.0.0.1"):
                    self.assertEqual(runtime_mod.get_lan_ip(), "127.0.0.1")

                runtime_mod._CACHED_LAN_IP = ""
                runtime_mod._CACHED_LAN_IP_TIME = 0.0

        self.assertEqual(runtime_mod.compute_live_timer_state(None, 100.0)["duration_seconds"], 900)


class TestAvatars(unittest.TestCase):
    """Tests avatar lookup, pool-refill random assignment, and language filtering."""

    def test_avatar_lookup_assignment_and_filtering(self):
        self.assertIsNone(get_avatar_by_id(None))
        self.assertIsNone(get_avatar_by_id(""))
        self.assertEqual(len(assign_random_avatars(0)), 0)
        self.assertEqual(len(assign_random_avatars(-5)), 0)
        self.assertEqual(len(assign_random_avatars(15)), 15)
        self.assertGreater(len(avatars_mod.get_filtered_avatars(["en"])), 0)


if __name__ == "__main__":
    unittest.main()
