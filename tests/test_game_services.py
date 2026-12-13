"""Service-layer tests for app/facilitator_service.py and app/game_service.py."""
import base64
import io
import unittest
from unittest.mock import MagicMock, patch

from app.cards import get_categories
from app.config import Config
from app.facilitator_service import FacilitatorServiceMixin
from app.game_service import GameServiceMixin
from app.runtime import (
    auth_rate_limiter,
    clear_unknown_game,
    game_auth_rate_limiter,
    session_rate_limiter,
    timer_rate_limiter,
)
from app.security import hash_token
from app.storage import get_storage
from tests.api_test_helpers import BaseAPITestCase


class _SampleGameMixin:
    def _create_sample_game(self, allow_sync=True):
        cats = get_categories()
        status, data = self.client.request(
            "POST",
            "/api/games",
            {
                "name": "Service Test Workshop",
                "password": "StrongPassword!123",
                "deck_size": 10,
                "allow_server_sync": allow_sync,
                "groups": [{"name": "Dev", "categories": [cats[0]], "players": ["Alice"]}],
            },
        )
        self.assertEqual(status, 201)
        return data


class TestFacilitatorService(_SampleGameMixin, BaseAPITestCase):
    """Verifies facilitator auth, master-state sync, delete, and rate-limit handling."""

    def test_unlock_and_facilitator_auth_errors_and_etag(self):
        status, data = self.client.request("POST", "/api/games/bad..id/unlock", {"password": "x"})
        self.assertEqual(status, 400)
        self.assertEqual(data.get("error_code"), "invalid_game_id")

        game = self._create_sample_game()
        gid = game["game_id"]
        mtok = game["master_token"]

        status, data = self.client.request("GET", f"/api/games/{gid}")
        self.assertEqual(status, 401)
        self.assertEqual(data.get("error_code"), "invalid_credentials")

        status, data = self.client.request(
            "GET", f"/api/games/{gid}", headers={"X-Master-Token": "wrong_token"}
        )
        self.assertEqual(status, 401)
        self.assertEqual(data.get("error_code"), "invalid_credentials")

        status, _, headers = self.client.request_full(
            "GET", f"/api/games/{gid}", headers={"X-Master-Token": mtok}
        )
        self.assertEqual(status, 200)
        etag = headers.get("etag")
        self.assertTrue(etag)
        status304, _, _ = self.client.request_full(
            "GET",
            f"/api/games/{gid}",
            headers={"X-Master-Token": mtok, "If-None-Match": etag},
        )
        self.assertEqual(status304, 304)

        # Corrupted bundle missing encrypted master records -> 500
        storage = get_storage()
        bundle = storage.get_game(gid, bypass_cache=True)
        orig_enc = bundle.pop("encrypted_master")
        orig_tok = bundle.pop("encrypted_master_token")
        storage.save_game(gid, bundle)
        status_pw, data_pw = self.client.request(
            "POST", f"/api/games/{gid}/unlock", {"password": "StrongPassword!123"}
        )
        self.assertEqual(status_pw, 500)
        self.assertEqual(data_pw.get("error_code"), "corrupted_record")

        status_tk, data_tk = self.client.request(
            "POST", f"/api/games/{gid}/unlock", {"master_token": mtok}
        )
        self.assertEqual(status_tk, 500)
        self.assertEqual(data_tk.get("error_code"), "corrupted_record")

        bundle["encrypted_master"] = orig_enc
        bundle["encrypted_master_token"] = orig_tok
        storage.save_game(gid, bundle)

    def test_pbkdf2_semaphore_returns_crypto_busy(self):
        game = self._create_sample_game()
        gid = game["game_id"]

        mock_sem = MagicMock()
        mock_sem.acquire.return_value = False
        with patch("app.facilitator_service._PBKDF2_SEMAPHORE", mock_sem), patch(
            "app.game_service._PBKDF2_SEMAPHORE", mock_sem
        ):
            status, data = self.client.request(
                "POST", f"/api/games/{gid}/unlock", {"password": "StrongPassword!123"}
            )
            self.assertEqual(status, 429)
            self.assertEqual(data.get("error_code"), "crypto_busy")

            cats = get_categories()
            status2, data2 = self.client.request(
                "POST",
                "/api/games",
                {
                    "name": "Busy",
                    "password": "StrongPassword!123",
                    "deck_size": 10,
                    "groups": [{"name": "Dev", "categories": [cats[0]], "players": ["Bob"]}],
                },
            )
            self.assertEqual(status2, 429)
            self.assertEqual(data2.get("error_code"), "crypto_busy")

            status3, data3 = self.client.request(
                "POST", f"/api/games/{gid}/delete", {"password": "StrongPassword!123"}
            )
            self.assertEqual(status3, 429)
            self.assertEqual(data3.get("error_code"), "crypto_busy")

    def test_master_state_validation_and_sync_disabled(self):
        game = self._create_sample_game(allow_sync=False)
        gid = game["game_id"]
        mtok = game["master_token"]

        status, data = self.client.request(
            "POST",
            f"/api/games/{gid}/master-state",
            {"master_token": mtok, "master_state": {"handled": {}}},
        )
        self.assertEqual(status, 403)
        self.assertEqual(data.get("error_code"), "server_sync_disabled")

        game2 = self._create_sample_game(allow_sync=True)
        gid2 = game2["game_id"]
        mtok2 = game2["master_token"]

        s1, _ = self.client.request(
            "POST",
            f"/api/games/{gid2}/master-state",
            {"master_token": mtok2, "master_state": "not_a_dict"},
        )
        self.assertEqual(s1, 400)

        s2, _ = self.client.request(
            "POST",
            f"/api/games/{gid2}/master-state",
            {"master_token": mtok2, "master_state": {"handled": "bad"}},
        )
        self.assertEqual(s2, 400)

        too_many = {f"c_{i}": True for i in range(201)}
        s3, _ = self.client.request(
            "POST",
            f"/api/games/{gid2}/master-state",
            {"master_token": mtok2, "master_state": {"handled": too_many}},
        )
        self.assertEqual(s3, 400)

        with patch.object(Config, "ALLOW_SERVER_SYNC", False):
            s4, d4 = self.client.request(
                "POST",
                f"/api/games/{gid2}/master-state",
                {"master_token": mtok2, "master_state": {"handled": {}}},
            )
            self.assertEqual(s4, 403)
            self.assertEqual(d4.get("error_code"), "server_sync_disabled")

    def test_facilitator_rate_limits(self):
        game = self._create_sample_game(allow_sync=True)
        gid = game["game_id"]
        mtok = game["master_token"]

        with patch.object(Config, "RATE_LIMIT_ENABLED", True):
            with patch.object(auth_rate_limiter, "is_limited", return_value=True):
                rl1, _ = self.client.request(
                    "GET", f"/api/games/{gid}", headers={"X-Master-Token": mtok}
                )
                self.assertEqual(rl1, 429)
                rl2, _ = self.client.request(
                    "POST", f"/api/games/{gid}/delete", {"master_token": mtok}
                )
                self.assertEqual(rl2, 429)

            with patch.object(auth_rate_limiter, "is_limited", return_value=False), patch.object(
                session_rate_limiter, "is_allowed", return_value=False
            ):
                rl3, _ = self.client.request(
                    "GET", f"/api/games/{gid}", headers={"X-Master-Token": mtok}
                )
                self.assertEqual(rl3, 429)

            with patch.object(auth_rate_limiter, "is_allowed", return_value=False):
                rl4, _ = self.client.request(
                    "POST", f"/api/games/{gid}/unlock", {"password": "x"}
                )
                self.assertEqual(rl4, 429)
                rl5, _ = self.client.request(
                    "POST", f"/api/games/{gid}/delete", {"password": "x"}
                )
                self.assertEqual(rl5, 429)

            with patch.object(game_auth_rate_limiter, "is_allowed", return_value=False):
                rl6, _ = self.client.request(
                    "POST", f"/api/games/{gid}/unlock", {"password": "x"}
                )
                self.assertEqual(rl6, 429)
                rl7, _ = self.client.request(
                    "POST", f"/api/games/{gid}/delete", {"password": "x"}
                )
                self.assertEqual(rl7, 429)

    def test_delete_and_storage_failure_paths(self):
        game = self._create_sample_game()
        gid = game["game_id"]
        mtok = game["master_token"]

        s_bad, _ = self.client.request("POST", "/api/games/bad..id/delete", {"master_token": mtok})
        self.assertEqual(s_bad, 400)

        s_nocred, _ = self.client.request("POST", f"/api/games/{gid}/delete", {})
        self.assertEqual(s_nocred, 401)

        storage = get_storage()
        with patch.object(storage, "delete_game", return_value=False):
            s_fail, _ = self.client.request(
                "POST", f"/api/games/{gid}/delete", {"master_token": mtok}
            )
            self.assertEqual(s_fail, 500)

        with patch.object(storage, "save_game", return_value=False), patch.object(
            storage, "consume_save_conflict", create=True, return_value=False
        ):
            s_save_fail, _ = self.client.request(
                "POST",
                f"/api/games/{gid}/master-state",
                {"master_token": mtok, "master_state": {"handled": {}}},
            )
            self.assertEqual(s_save_fail, 500)

    def test_oversized_master_state_and_missing_state_unlock(self):
        self.assertEqual(self.client.request("GET", "/api/games/bad..id")[0], 400)
        st2, g2 = self.client.request(
            "POST",
            "/api/games",
            {
                "name": "Oversized Master State Test",
                "password": "ValidPassword123!",
                "custom_cards": [{"id": 1, "category": "Sec", "title": "C1", "description": "D1"}],
                "groups": [{"name": "G1", "categories": ["Sec"], "players": ["Alice"]}],
            },
        )
        self.assertEqual(st2, 201)

        g_rec = get_storage().get_game(g2["game_id"])
        g_rec.pop("encrypted_master_state", None)
        get_storage().save_game(g2["game_id"], g_rec)
        self.assertEqual(
            self.client.request(
                "POST", f"/api/games/{g2['game_id']}/unlock", {"master_token": g2["master_token"]}
            )[0],
            200,
        )
        self.assertEqual(self.client.request("POST", f"/api/games/{g2['game_id']}/player/unknown", {})[0], 404)
        with patch("app.facilitator_service.json.dumps", return_value="x" * (2 * 1024 * 1024 + 10)):
            st_m413, _ = self.client.request(
                "POST",
                f"/api/games/{g2['game_id']}/master-state",
                {"master_token": g2["master_token"], "master_state": {"handled": {}}},
            )
            self.assertEqual(st_m413, 413)


class TestGameService(_SampleGameMixin, BaseAPITestCase):
    """Verifies game creation, timer sync, player endpoints, and E2EE payload validation."""

    def test_timer_endpoint_validation_etag_cache_and_rate_limits(self):
        game = self._create_sample_game(allow_sync=True)
        gid = game["game_id"]
        mtok = game["master_token"]

        st0, _ = self.client.request("GET", "/api/games/bad..id/timer")
        self.assertEqual(st0, 400)

        missing_gid = "game_missing_12345678901234"
        clear_unknown_game(missing_gid)
        self.assertEqual(self.client.request("GET", f"/api/games/{missing_gid}/timer")[0], 404)
        # Second call hits unknown game negative cache
        self.assertEqual(self.client.request("GET", f"/api/games/{missing_gid}/timer")[0], 404)

        st_ok, _, hdrs = self.client.request_full("GET", f"/api/games/{gid}/timer")
        self.assertEqual(st_ok, 200)
        st_304, _, _ = self.client.request_full(
            "GET", f"/api/games/{gid}/timer", headers={"If-None-Match": hdrs.get("etag", "")}
        )
        self.assertEqual(st_304, 304)

        st_bool, _ = self.client.request(
            "POST", f"/api/games/{gid}/timer", {"master_token": mtok, "remaining_seconds": True}
        )
        self.assertEqual(st_bool, 400)
        st_upd, upd_data = self.client.request(
            "POST",
            f"/api/games/{gid}/timer",
            {"master_token": mtok, "remaining_seconds": "bad", "duration_seconds": "bad", "is_running": True},
        )
        self.assertEqual(st_upd, 200)
        self.assertEqual(upd_data["timer_state"]["remaining_seconds"], 900)

        with patch.object(Config, "RATE_LIMIT_ENABLED", True):
            with patch.object(auth_rate_limiter, "is_limited", return_value=True):
                self.assertEqual(self.client.request("GET", f"/api/games/{gid}/timer")[0], 429)
            with patch.object(auth_rate_limiter, "is_limited", return_value=False), patch.object(
                timer_rate_limiter, "is_allowed", return_value=False
            ):
                self.assertEqual(self.client.request("GET", f"/api/games/{gid}/timer")[0], 429)

    def test_player_get_and_triage_validation_and_e2ee_bounds(self):
        game = self._create_sample_game(allow_sync=True)
        gid = game["game_id"]
        ptok = game["player_links"][0]["token"]
        missing_gid = "game_missing_12345678901234"
        clear_unknown_game(missing_gid)

        self.assertEqual(
            self.client.request("GET", "/api/games/bad..id/player", headers={"X-Player-Token": ptok})[0],
            400,
        )
        self.assertEqual(self.client.request("GET", f"/api/games/{gid}/player")[0], 401)
        self.assertEqual(
            self.client.request("GET", f"/api/games/{missing_gid}/player", headers={"X-Player-Token": ptok})[0],
            404,
        )

        with patch.object(Config, "RATE_LIMIT_ENABLED", True):
            with patch.object(auth_rate_limiter, "is_limited", return_value=True):
                self.assertEqual(
                    self.client.request("GET", f"/api/games/{gid}/player", headers={"X-Player-Token": ptok})[0],
                    429,
                )
            with patch.object(auth_rate_limiter, "is_limited", return_value=False), patch.object(
                session_rate_limiter, "is_allowed", return_value=False
            ):
                self.assertEqual(
                    self.client.request("GET", f"/api/games/{gid}/player", headers={"X-Player-Token": ptok})[0],
                    429,
                )

        self.assertEqual(
            self.client.request("POST", "/api/games/bad..id/player/triage", {}, headers={"X-Player-Token": ptok})[0],
            400,
        )
        self.assertEqual(self.client.request("POST", f"/api/games/{gid}/player/triage", {})[0], 401)
        self.assertEqual(
            self.client.request(
                "POST", f"/api/games/{missing_gid}/player/triage", {"e2ee": True}, headers={"X-Player-Token": ptok}
            )[0],
            404,
        )
        self.assertEqual(
            self.client.request(
                "POST",
                f"/api/games/{gid}/player/triage",
                {"e2ee": True, "aad_bound": True, "ciphertext": "", "iv": ""},
                headers={"X-Player-Token": ptok},
            )[0],
            400,
        )
        self.assertEqual(
            self.client.request(
                "POST",
                f"/api/games/{gid}/player/triage",
                {
                    "e2ee": True,
                    "aad_bound": True,
                    "ciphertext": "A" * 65537,
                    "iv": base64.b64encode(b"1" * 12).decode(),
                },
                headers={"X-Player-Token": ptok},
            )[0],
            413,
        )
        self.assertEqual(
            self.client.request(
                "POST",
                f"/api/games/{gid}/player/triage",
                {"e2ee": True, "aad_bound": True, "ciphertext": "not_base64!!!", "iv": "short"},
                headers={"X-Player-Token": ptok},
            )[0],
            400,
        )

    def test_preset_validation_and_create_game_rate_limit(self):
        cats = get_categories()
        st_unk, unk_data = self.client.request(
            "POST",
            "/api/games",
            {
                "name": "Bad Preset",
                "password": "StrongPassword!123",
                "preset_id": "nonexistent_preset",
                "groups": [{"name": "Dev", "categories": [cats[0]], "players": ["Alice"]}],
            },
        )
        self.assertEqual(st_unk, 400)
        self.assertEqual(unk_data.get("error_code"), "unknown_preset_id")

        with patch("app.presets.is_preset_enabled", return_value=False):
            st_dis, _ = self.client.request(
                "POST",
                "/api/games",
                {
                    "name": "Disabled Preset",
                    "password": "StrongPassword!123",
                    "preset_id": "owasp_top10",
                    "groups": [{"name": "Dev", "categories": [cats[0]], "players": ["Alice"]}],
                },
            )
            self.assertIn(st_dis, (400, 403))

        with patch.object(Config, "RATE_LIMIT_ENABLED", True), patch(
            "app.game_service.rate_limiter.is_allowed", return_value=False
        ):
            st_rl, _ = self.client.request(
                "POST",
                "/api/games",
                {
                    "name": "RL Game",
                    "password": "StrongPassword!123",
                    "deck_size": 10,
                    "groups": [{"name": "Dev", "categories": [cats[0]], "players": ["Alice"]}],
                },
            )
            self.assertEqual(st_rl, 429)

    def test_oversized_bundle_and_storage_save_failure_on_create(self):
        cats = get_categories()
        with patch("app.game_service.json.dumps", return_value="x" * (2 * 1024 * 1024 + 10)):
            st_413, _ = self.client.request(
                "POST",
                "/api/games",
                {
                    "name": "Huge Bundle",
                    "password": "ValidPassword123!",
                    "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
                },
            )
            self.assertEqual(st_413, 413)

        with patch.object(get_storage(), "save_game", return_value=False):
            st_500, _ = self.client.request(
                "POST",
                "/api/games",
                {
                    "name": "Save Fail",
                    "password": "ValidPassword123!",
                    "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
                },
            )
            self.assertEqual(st_500, 500)

    def test_avatar_validation_and_unknown_actions(self):
        game = self._create_sample_game(allow_sync=True)
        gid = game["game_id"]
        mtok = game["master_token"]
        ptok = game["player_links"][0]["token"]
        missing_gid = "game_missing_12345678901234"
        clear_unknown_game(missing_gid)

        self.assertEqual(
            self.client.request(
                "POST",
                f"/api/games/{gid}/player/avatar",
                {"avatar": "nonexistent_avatar_xyz"},
                headers={"X-Player-Token": ptok},
            )[0],
            400,
        )
        self.assertEqual(
            self.client.request(
                "POST", "/api/games/bad..id/master-state", {"master_token": mtok, "master_state": {}}
            )[0],
            400,
        )
        self.assertEqual(self.client.request("POST", f"/api/games/{gid}/unknown_action", {})[0], 404)
        self.assertEqual(
            self.client.request(
                "POST",
                f"/api/games/{missing_gid}/master-state",
                {"master_token": mtok, "master_state": {"handled": {}}},
            )[0],
            404,
        )
        self.assertEqual(
            self.client.request(
                "POST",
                f"/api/games/{missing_gid}/timer",
                {"master_token": mtok, "remaining_seconds": 60},
            )[0],
            404,
        )

    def test_endpoints_with_rate_limiting_disabled(self):
        cats = get_categories()
        with patch.object(Config, "RATE_LIMIT_ENABLED", False):
            st, g = self.client.request(
                "POST",
                "/api/games",
                {
                    "name": "No Rate Limit Workshop",
                    "password": "ValidPassword123!",
                    "allow_server_sync": True,
                    "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
                },
            )
            self.assertEqual(st, 201)
            gid = g["game_id"]
            mtok = g["master_token"]
            ptok = g["player_links"][0]["token"]

            self.assertEqual(
                self.client.request("GET", f"/api/games/{gid}/player", headers={"X-Player-Token": "wrong_tok"})[0],
                404,
            )
            self.assertEqual(
                self.client.request("GET", f"/api/games/{gid}/player", headers={"X-Player-Token": ptok})[0],
                200,
            )
            self.assertEqual(
                self.client.request(
                    "POST", f"/api/games/{gid}/player/avatar", {"avatar": "fenrir"}, headers={"X-Player-Token": ptok}
                )[0],
                200,
            )
            e2ee_body = {
                "e2ee": True,
                "aad_bound": True,
                "ciphertext": "ZW5jcnlwdGVkX3BheWxvYWRfMTY=",
                "iv": "dGVzdF9pdl8xMjM0",
            }
            self.assertEqual(
                self.client.request(
                    "POST", f"/api/games/{gid}/player/triage", e2ee_body, headers={"X-Player-Token": ptok}
                )[0],
                200,
            )
            self.assertEqual(self.client.request("GET", f"/api/games/{gid}/timer")[0], 200)
            self.assertEqual(
                self.client.request(
                    "POST", f"/api/games/{gid}/timer", {"master_token": mtok, "remaining_seconds": 300}
                )[0],
                200,
            )
            self.assertEqual(
                self.client.request("GET", f"/api/games/{gid}", headers={"X-Master-Token": mtok})[0],
                200,
            )
            self.assertEqual(
                self.client.request(
                    "POST",
                    f"/api/games/{gid}/master-state",
                    {"master_token": mtok, "master_state": {"handled": {}}},
                )[0],
                200,
            )
            self.assertEqual(
                self.client.request("GET", f"/api/games/{gid}/ppkg/bad_t", headers={"X-Player-Token": ptok})[0], 404
            )
            self.assertEqual(self.client.request("GET", "/api/games/game_missing_123456789012/timer")[0], 404)
            self.assertEqual(self.client.request("GET", f"/api/games/{gid}/player")[0], 401)
            self.assertEqual(
                self.client.request(
                    "GET", "/api/games/game_missing_123456789012/player", headers={"X-Player-Token": ptok}
                )[0],
                404,
            )
            self.assertEqual(self.client.request("POST", f"/api/games/{gid}/player/triage", {})[0], 401)
            self.assertEqual(
                self.client.request(
                    "POST", "/api/games/game_missing_123456789012/player/triage", {}, headers={"X-Player-Token": ptok}
                )[0],
                404,
            )
            self.assertEqual(
                self.client.request(
                    "POST", f"/api/games/{gid}/player/triage", "not-json", headers={"X-Player-Token": ptok}
                )[0],
                400,
            )
            self.assertEqual(self.client.request("POST", f"/api/games/{gid}/unlock", {})[0], 401)
            self.assertEqual(self.client.request("POST", f"/api/games/{gid}/unlock", "not-json")[0], 400)
            self.assertEqual(self.client.request("POST", f"/api/games/{gid}/timer", {"remaining_seconds": 10})[0], 401)
            self.assertEqual(self.client.request("POST", f"/api/games/{gid}/delete", {})[0], 401)
            self.assertEqual(self.client.request("POST", f"/api/games/{gid}/delete", "not-json")[0], 400)
            self.assertEqual(self.client.request("POST", f"/api/games/{gid}/unlock", {"password": "x" * 129})[0], 401)
            self.assertEqual(self.client.request("POST", f"/api/games/{gid}/unlock", {"password": "wrong"})[0], 401)
            self.assertEqual(
                self.client.request("GET", f"/api/games/{gid}", headers={"X-Master-Token": "wrong"})[0], 401
            )
            self.assertEqual(
                self.client.request(
                    "POST",
                    f"/api/games/{gid}/master-state",
                    {"master_token": "wrong", "master_state": {"handled": {}}},
                )[0],
                401,
            )
            self.assertEqual(
                self.client.request(
                    "POST", f"/api/games/{gid}/timer", {"master_token": "wrong", "remaining_seconds": 10}
                )[0],
                401,
            )
            self.assertEqual(
                self.client.request("POST", f"/api/games/{gid}/delete", {"master_token": "wrong"})[0],
                401,
            )
            self.assertEqual(
                self.client.request("POST", f"/api/games/{gid}/delete", {"master_token": mtok})[0],
                200,
            )


class TestServiceMixinHelpers(unittest.TestCase):
    """Unit tests for GameServiceMixin and FacilitatorServiceMixin internal helpers."""

    def test_custom_card_lookup_and_timer_duration_parsing(self):
        gsvc = GameServiceMixin()
        lookup = {}
        gsvc._register_custom_card_keys(lookup, {"bad": "card"})
        self.assertEqual(lookup, {})
        gsvc._register_custom_card_keys(lookup, {"id": 501, "title": "Custom"})
        self.assertEqual(gsvc._resolve_card_by_id("501", lookup)["id"], 501)
        self.assertIsNone(gsvc._resolve_card_by_id("not_an_int", lookup))
        self.assertIsNone(gsvc._resolve_card_by_id("999999", lookup))
        self.assertEqual(gsvc._parse_create_game_timer({"duration_seconds": float("nan")}), 900)
        self.assertEqual(gsvc._parse_create_game_timer({"duration_seconds": object()}), 900)

    def test_decrypt_helpers_and_master_state_payload_parsing(self):
        svc = FacilitatorServiceMixin()
        svc.send_error_json = MagicMock()
        self.assertEqual(
            svc._extract_ppkg_from_bundle("g1", {"t1": {"ciphertext": "bad", "iv": "bad"}}, "t1", "tok1"),
            {},
        )
        self.assertEqual(
            svc._decrypt_master_state("g1", {"encrypted_master_state": {"ciphertext": "bad", "iv": "bad"}}, "mtok"),
            {},
        )
        self.assertIsNone(svc._parse_master_state_payload({"handled": None}))
        self.assertIsNone(svc._parse_master_state_payload({}))

    def test_atomic_update_conflict_exhaustion_and_custom_card_merge(self):
        class _DummySvc(FacilitatorServiceMixin):
            def __init__(self):
                self.sent = []

            def send_error_json(self, code, msg, error_code=None):
                self.sent.append((code, msg, error_code))

        svc = _DummySvc()
        mock_st = MagicMock()
        mock_st.get_game.return_value = {"a": 1}
        mock_st.save_game.return_value = False
        mock_st.consume_save_conflict.return_value = True
        with patch("app.facilitator_service.get_storage", return_value=mock_st):
            res = svc._atomic_update_game("game_1234567890123456789012", lambda b: {"ok": True}, "err")
            self.assertIsNone(res)
            self.assertTrue(svc.sent)

        dec = {"deck_cards": [{"id": "c1", "title": "A"}], "custom_cards": [{"id": "c1", "title": "A"}]}
        FacilitatorServiceMixin()._merge_master_custom_cards(
            dec,
            {"custom_cards": [{"id": "c1", "title": "A"}, {"id": "c2", "title": "B"}]},
        )
        self.assertEqual(len(dec["deck_cards"]), 2)

    def test_load_player_package_corrupted_record_and_avatar_guards(self):
        class _GameDummy(GameServiceMixin):
            def __init__(self):
                self.errors = []

            def send_error_json(self, code, msg, error_code=None):
                self.errors.append((code, error_code))

            def get_client_ip(self):
                return "127.0.0.1"

        gd = _GameDummy()
        th = hash_token("tok123")
        res = gd._load_player_package(
            {"player_packages": {th: "not_a_dict"}},
            "game_1234567890123456789012",
            "tok123",
            "127.0.0.1",
        )
        self.assertIsNone(res)
        self.assertEqual(gd.errors[0][1], "corrupted_record")

        gs = GameServiceMixin()
        gs.headers = {}
        gs.rfile = io.BytesIO(b"{}")
        gs.wfile = io.BytesIO()
        gs.send_error_json = MagicMock()
        gs.get_client_ip = lambda: "127.0.0.1"
        gs.parse_json_body = lambda: {"avatar": "fenrir"}
        gs.handle_save_player_avatar("bad..id", "tok")
        gs.handle_save_player_avatar("game_1234567890123456789012", "")
        self.assertEqual(gs.send_error_json.call_count, 2)


if __name__ == "__main__":
    unittest.main()
