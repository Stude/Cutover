"""REST API Tests."""
import unittest
from unittest.mock import patch

from app.cards import get_categories
from app.config import Config
from tests.api_test_helpers import BaseAPITestCase


class TestAPIPlayer(BaseAPITestCase):
    """API Player triage, avatar, and timer synchronization tests."""

    def test_player_avatar_change_endpoint(self):
        cats = get_categories()
        create_payload = {
            "name": "Avatar Test Game",
            "password": "TestPassword123",
            "deck_size": 10,
            "allow_server_sync": True,
            "groups": [
                {
                    "name": "Team Fenrir",
                    "categories": [cats[0]],
                    "players": ["Fiona"]
                }
            ]
        }
        _, create_resp = self.client.request("POST", "/api/games", create_payload)
        game_id = create_resp["game_id"]
        p_token = create_resp["player_links"][0]["token"]

        # Change avatar to 'anubis'
        post_status, post_data = self.client.request(
            "POST",
            f"/api/games/{game_id}/player/avatar",
            {"avatar": "anubis"},
            headers={"X-Player-Token": p_token},
        )
        self.assertEqual(post_status, 200)
        self.assertTrue(post_data.get("success"))
        self.assertEqual(post_data.get("avatar"), "anubis")

        # Verify persisted when fetching player view
        get_status, get_data = self.client.request(
            "GET", f"/api/games/{game_id}/player", headers={"X-Player-Token": p_token}
        )
        self.assertEqual(get_status, 200)
        self.assertEqual(get_data.get("avatar"), "anubis")

        # Test invalid avatar ID rejection
        err_status, _ = self.client.request(
            "POST",
            f"/api/games/{game_id}/player/avatar",
            {"avatar": "non_existent_beast"},
            headers={"X-Player-Token": p_token},
        )
        self.assertEqual(err_status, 400)

    def test_mythological_animal_avatars_and_random_assignment(self):
        """
        Verifies that 10 epic mythological animal deity avatars are defined,
        randomly assigned to players during game creation, and integrated across UI.
        """
        from app.avatars import AVATARS, assign_random_avatars
        self.assertEqual(len(AVATARS), 10, "Must define exactly 10 mythological animal avatars")

        avatar_ids = {a["id"] for a in AVATARS}
        expected_ids = {
            "fenrir", "garuda", "anubis", "qilin", "kitsune",
            "quetzalcoatl", "huginn", "phoenix", "baku", "sobek"
        }
        self.assertEqual(avatar_ids, expected_ids)

        for a in AVATARS:
            for lang in ("en", "la"):
                self.assertIn(lang, a["name"])
                self.assertIn(lang, a["mythology"])
                self.assertIn(lang, a["title"])
            self.assertIn("symbol", a)
            self.assertEqual(len(a["colors"]), 2)

        # Test random assignment distribution
        assigned = assign_random_avatars(5)
        self.assertEqual(len(assigned), 5)
        self.assertEqual(len(set(assigned)), 5, "5 players should receive 5 distinct avatars without duplicates")

        # Test API integration in game creation
        from app.cards import get_categories
        create_payload = {
            "name": "Avatar Pantheon Workshop",
            "password": "masterpassword",
            "deck_size": 10,
            "groups": [
                {
                    "name": "Mythology Devs",
                    "categories": [get_categories()[0]],
                    "players": ["Freja", "Thor", "Odin", "Loki"]
                }
            ]
        }
        status, data = self.client.request("POST", "/api/games", data=create_payload)
        self.assertEqual(status, 201)
        player_links = data.get("player_links", [])
        self.assertEqual(len(player_links), 4)
        for pl in player_links:
            self.assertIn("avatar", pl)
            self.assertIn(pl["avatar"], expected_ids)

        # Test player workspace returns assigned avatar
        first_token = player_links[0]["token"]
        p_status, p_data = self.client.request(
            "GET", f"/api/games/{data['game_id']}/player", headers={"X-Player-Token": first_token}
        )
        self.assertEqual(p_status, 200)
        self.assertIn("avatar", p_data)
        self.assertEqual(p_data["avatar"], player_links[0]["avatar"])

    def test_lan_clock_synchronization_api(self):
        """Verifies local network clock synchronization API endpoints."""
        # 1. Create a workshop game
        create_payload = {
            "name": "LAN Sync Workshop",
            "password": "SyncPassword123",
            "deck_size": 20,
            "groups": [
                {
                    "name": "Sync Group",
                    "categories": [get_categories()[0]],
                    "players": ["Alice", "Bob"]
                }
            ]
        }
        status, data = self.client.request("POST", "/api/games", data=create_payload)
        self.assertEqual(status, 201)
        game_id = data["game_id"]
        player_token = data["player_links"][0]["token"]

        # 2. Test GET /api/games/<id>/timer initial state
        status, t_data = self.client.request("GET", f"/api/games/{game_id}/timer")
        self.assertEqual(status, 200)
        self.assertIn("timer_state", t_data)
        self.assertIn("server_time", t_data)
        ts = t_data["timer_state"]
        self.assertEqual(ts["duration_seconds"], 900)
        self.assertEqual(ts["remaining_seconds"], 900)
        self.assertFalse(ts["is_running"])

        # 3. Test unauthorized POST /api/games/<id>/timer
        status, _ = self.client.request("POST", f"/api/games/{game_id}/timer", data={
            "duration_seconds": 600,
            "remaining_seconds": 600,
            "is_running": True
        })
        self.assertEqual(status, 401)

        # 4. Test authorized facilitator POST /api/games/<id>/timer
        update_payload = {
            "password": "SyncPassword123",
            "duration_seconds": 600,
            "remaining_seconds": 600,
            "is_running": True
        }
        status, res = self.client.request("POST", f"/api/games/{game_id}/timer", data=update_payload)
        self.assertEqual(status, 200)
        self.assertEqual(res["status"], "ok")
        self.assertTrue(res["timer_state"]["is_running"])
        self.assertEqual(res["timer_state"]["remaining_seconds"], 600)

        # 5. Verify Player endpoint includes synced timer_state & server_time
        p_status, p_data = self.client.request(
            "GET", f"/api/games/{game_id}/player", headers={"X-Player-Token": player_token}
        )
        self.assertEqual(p_status, 200)
        self.assertIn("timer_state", p_data)
        self.assertIn("server_time", p_data)
        self.assertTrue(p_data["timer_state"]["is_running"])

        # 6. Verify Facilitator dashboard includes timer_state & server_time
        fac_status, fac_data = self.client.request(
            "POST", f"/api/games/{game_id}/unlock", {"password": "SyncPassword123"}
        )
        self.assertEqual(fac_status, 200)
        self.assertIn("timer_state", fac_data)
        self.assertIn("server_time", fac_data)

    def test_server_triage_sync_default_disabled_and_configurable(self):
        """
        Verifies that cloud triage sync is disabled by default for privacy,
        returns 403 on /triage, and works when opted in.
        """
        from app.config import Config
        cats = get_categories()

        # 1. Default creation: no allow_server_sync parameter
        payload = {
            "name": "Zero-Knowledge Workshop",
            "password": "Password123!",
            "deck_size": 10,
            "groups": [{"name": "Auditors", "categories": [cats[0]], "players": ["Eve"]}]
        }
        status, resp = self.client.request("POST", "/api/games", payload)
        self.assertEqual(status, 201)
        self.assertFalse(resp.get("allow_server_sync"))
        game_id = resp["game_id"]
        player_token = resp["player_links"][0]["token"]

        # 2. Player workspace returns allow_server_sync: False
        p_status, p_data = self.client.request(
            "GET", f"/api/games/{game_id}/player", headers={"X-Player-Token": player_token}
        )
        self.assertEqual(p_status, 200)
        self.assertFalse(p_data.get("allow_server_sync"))

        # 3. Attempting to POST triage to server returns 403 Forbidden
        triage_payload = {
            "e2ee": True,
            "aad_bound": True,
            "ciphertext": "ZW5jcnlwdGVkX3RyaWFnZV8xNg==",
            "iv": "dGVzdF9pdl8xMjM0",
        }
        t_status, t_data = self.client.request(
            "POST", f"/api/games/{game_id}/player/triage", triage_payload,
            headers={"X-Player-Token": player_token},
        )
        self.assertEqual(t_status, 403)
        self.assertIn("disabled", t_data.get("error", "").lower())

        # 4. Facilitator dashboard indicates allow_server_sync: False
        f_status, f_data = self.client.request("POST", f"/api/games/{game_id}/unlock", {"password": "Password123!"})
        self.assertEqual(f_status, 200)
        self.assertFalse(f_data.get("allow_server_sync"))

        # 5. Opt-in game creation: explicitly passing allow_server_sync: True
        opt_in_payload = {
            "name": "Cloud Sync Workshop",
            "password": "Password123!",
            "deck_size": 10,
            "allow_server_sync": True,
            "groups": [{"name": "Auditors", "categories": [cats[0]], "players": ["Eve"]}]
        }
        s2, r2 = self.client.request("POST", "/api/games", opt_in_payload)
        self.assertEqual(s2, 201)
        self.assertTrue(r2.get("allow_server_sync"))
        g2_id = r2["game_id"]
        p2_token = r2["player_links"][0]["token"]

        # 6. Triage sync succeeds with 200 when opted in and E2EE encrypted
        t2_status, t2_data = self.client.request(
            "POST", f"/api/games/{g2_id}/player/triage", triage_payload,
            headers={"X-Player-Token": p2_token},
        )
        self.assertEqual(t2_status, 200)
        self.assertEqual(t2_data.get("status"), "saved")

        # 6b. Plaintext triage downgrade attempt is rejected with 400
        downgrade_status, downgrade_data = self.client.request(
            "POST", f"/api/games/{g2_id}/player/triage",
            {"placements": {"1": "b1"}, "orders": {}, "handled": {}, "notes": {}},
            headers={"X-Player-Token": p2_token},
        )
        self.assertEqual(downgrade_status, 400)
        self.assertIn("e2ee", downgrade_data.get("error", "").lower())

        # 7. Global server switch: when Config.ALLOW_SERVER_SYNC is False, triage is denied even if game requested it
        try:
            Config.ALLOW_SERVER_SYNC = False
            s3, r3 = self.client.request("POST", "/api/games", opt_in_payload)
            self.assertEqual(s3, 201)
            self.assertFalse(r3.get("allow_server_sync"))

            # Calling triage on previous game returns 403
            t3_status, _ = self.client.request(
                "POST", f"/api/games/{g2_id}/player/triage", triage_payload,
                headers={"X-Player-Token": p2_token},
            )
            self.assertEqual(t3_status, 403)
        finally:
            Config.ALLOW_SERVER_SYNC = True

    def test_allow_server_sync_environment_variable_enforcement(self):
        """
        Verifies that setting ALLOW_SERVER_SYNC=false completely turns off server triage storage:
        /api/config returns allow_server_sync=false, game creation disables sync, and POST /triage is 403.
        """
        from app.config import Config
        orig_sync = Config.ALLOW_SERVER_SYNC
        try:
            Config.ALLOW_SERVER_SYNC = False

            # 1. Config endpoint reflects disabled state
            c_status, c_data = self.client.request("GET", "/api/config")
            self.assertEqual(c_status, 200)
            self.assertFalse(c_data["allow_server_sync"])

            # 2. Game creation forces allow_server_sync to False even if requested True
            payload = {
                "name": "Forced Zero Knowledge Workshop",
                "password": "Password123!",
                "deck_size": 10,
                "allow_server_sync": True,
                "groups": [{"name": "SecTeam", "categories": [get_categories()[0]], "players": ["Alice"]}]
            }
            g_status, g_data = self.client.request("POST", "/api/games", payload)
            self.assertEqual(g_status, 201)
            self.assertFalse(g_data["allow_server_sync"])
            self.assertFalse(g_data["server_sync_supported"])

            gid = g_data["game_id"]
            ptoken = g_data["player_links"][0]["token"]

            # 3. Triage sync returns 403 Forbidden
            t_status, t_data = self.client.request(
                "POST", f"/api/games/{gid}/player/triage",
                {"e2ee": True, "ciphertext": "ZW5j", "iv": "aXY="},
                headers={"X-Player-Token": ptoken},
            )
            self.assertEqual(t_status, 403)
            self.assertIn("disabled", t_data.get("error", "").lower())

            # 4. Master state sync also returns 403 Forbidden
            m_status, m_data = self.client.request(
                "POST", f"/api/games/{gid}/master-state",
                {"password": "Password123!", "master_state": {"handled": {}, "notes": {}}}
            )
            self.assertEqual(m_status, 403)
            self.assertIn("disabled", m_data.get("error", "").lower())
        finally:
            Config.ALLOW_SERVER_SYNC = orig_sync

    def test_avatar_change_blocked_when_sync_disabled(self):
        """Verifies avatar modification returns 403 when per-game or global server sync is disabled."""
        cats = get_categories()
        payload = {
            "name": "Sync Disabled Avatar Workshop",
            "password": "Password123!",
            "deck_size": 5,
            "allow_server_sync": False,
            "groups": [{"name": "Team", "categories": [cats[0]], "players": ["Eve"]}]
        }
        _, c_data = self.client.request("POST", "/api/games", payload)
        gid = c_data["game_id"]
        ptoken = c_data["player_links"][0]["token"]

        # 1. Per-game allow_server_sync=False blocks avatar change
        status_game, resp_game = self.client.request(
            "POST", f"/api/games/{gid}/player/avatar", {"avatar": "fenrir"},
            headers={"X-Player-Token": ptoken},
        )
        self.assertEqual(status_game, 403)
        self.assertIn("disabled", resp_game.get("error", "").lower())

        # 2. Global Config.ALLOW_SERVER_SYNC=False blocks avatar change even on sync-enabled games
        payload["allow_server_sync"] = True
        _, c_data2 = self.client.request("POST", "/api/games", payload)
        gid2 = c_data2["game_id"]
        ptoken2 = c_data2["player_links"][0]["token"]
        with patch.object(Config, "ALLOW_SERVER_SYNC", False):
            a_status, a_data = self.client.request(
                "POST", f"/api/games/{gid2}/player/avatar", {"avatar": "anubis"},
                headers={"X-Player-Token": ptoken2},
            )
            self.assertEqual(a_status, 403)
            self.assertIn("disabled", a_data.get("error", "").lower())

    def test_player_header_token_auth(self):
        """Verifies header-based player authentication (X-Player-Token) and URL fragments."""
        cats = get_categories()
        status, g_data = self.client.request("POST", "/api/games", {
            "name": "Header Auth Game",
            "password": "Password123!",
            "deck_size": 4,
            "allow_server_sync": True,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}]
        })
        self.assertEqual(status, 201)
        gid = g_data["game_id"]
        pl = g_data["player_links"][0]
        token = pl["token"]

        # Fragment URL check
        self.assertIn(f"/#player:{gid}:{token}", pl["url"])

        # Header-based GET /api/games/{gid}/player
        p_status, p_data = self.client.request(
            "GET", f"/api/games/{gid}/player", headers={"X-Player-Token": token}
        )
        self.assertEqual(p_status, 200)
        self.assertEqual(p_data["player_name"], "Alice")
        self.assertIn("cards", p_data)

        # Missing header -> 401
        m_status, _ = self.client.request("GET", f"/api/games/{gid}/player")
        self.assertEqual(m_status, 401)

        # Invalid token header -> 404 (not found)
        inv_status, _ = self.client.request(
            "GET", f"/api/games/{gid}/player", headers={"X-Player-Token": "bad_token"}
        )
        self.assertEqual(inv_status, 404)

        # Header-based POST /api/games/{gid}/player/triage (E2EE required)
        t_status, _ = self.client.request(
            "POST", f"/api/games/{gid}/player/triage",
            {"e2ee": True, "aad_bound": True, "ciphertext": "ZW5jcnlwdGVkX3BheWxvYWRfMTY=", "iv": "dGVzdF9pdl8xMjM0"},
            headers={"X-Player-Token": token}
        )
        self.assertEqual(t_status, 200)

        # Missing header on triage -> 401
        t_bad_status, _ = self.client.request(
            "POST", f"/api/games/{gid}/player/triage",
            {"e2ee": True, "aad_bound": True, "ciphertext": "ZW5jcnlwdGVkX3BheWxvYWRfMTY=", "iv": "dGVzdF9pdl8xMjM0"}
        )
        self.assertEqual(t_bad_status, 401)

        # Header-based POST /api/games/{gid}/player/avatar
        a_status, _ = self.client.request(
            "POST", f"/api/games/{gid}/player/avatar",
            {"avatar": "anubis"},
            headers={"X-Player-Token": token}
        )
        self.assertEqual(a_status, 200)

        # Legacy path routes containing raw player tokens in URL path must return 404 (prevents GFE log leaks)
        leg_get_status, _ = self.client.request("GET", f"/api/games/{gid}/player/{token}")
        self.assertEqual(leg_get_status, 404)
        leg_post_status, _ = self.client.request(
            "POST", f"/api/games/{gid}/player/{token}/triage",
            {"e2ee": True, "ciphertext": "ZW5j", "iv": "aXY="}
        )
        self.assertEqual(leg_post_status, 404)

    def test_triage_reset_clears_custom_cards_in_cloud_sync(self):
        """Overwriting E2EE triage state replaces previous ciphertext and clears progress counters."""
        cats = get_categories()
        _, c_data = self.client.request("POST", "/api/games", {
            "name": "Custom Card Reset Sync",
            "password": "Password123!",
            "deck_size": 4,
            "allow_server_sync": True,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}]
        })
        gid = c_data["game_id"]
        ptok = c_data["player_links"][0]["token"]

        # 1. Save E2EE triage state with non-zero counts
        add_status, _ = self.client.request(
            "POST", f"/api/games/{gid}/player/triage",
            {
                "e2ee": True,
                "aad_bound": True,
                "ciphertext": "Y3VzdG9tX2NhcmRfY2lwaGVydGV4dA==",
                "iv": "aXZfMTIzNDU2Nzg5",
                "triaged_count": 2,
                "handled_count": 1,
                "notes_count": 1,
            },
            headers={"X-Player-Token": ptok},
        )
        self.assertEqual(add_status, 200)
        _, p_after_add = self.client.request(
            "GET", f"/api/games/{gid}/player", headers={"X-Player-Token": ptok}
        )
        self.assertEqual(p_after_add.get("triaged_count"), 2)
        self.assertEqual(p_after_add["triage_state"]["ciphertext"], "Y3VzdG9tX2NhcmRfY2lwaGVydGV4dA==")

        # 2. Reset triage with zeroed E2EE state
        reset_status, _ = self.client.request(
            "POST", f"/api/games/{gid}/player/triage",
            {
                "e2ee": True,
                "aad_bound": True,
                "ciphertext": "ZW1wdHlfcmVzZXRfY2lwaGVydGV4dA==",
                "iv": "aXZfOTg3NjU0MzIx",
                "triaged_count": 0,
                "handled_count": 0,
                "notes_count": 0,
            },
            headers={"X-Player-Token": ptok},
        )
        self.assertEqual(reset_status, 200)
        _, p_after_reset = self.client.request(
            "GET", f"/api/games/{gid}/player", headers={"X-Player-Token": ptok}
        )
        self.assertEqual(p_after_reset.get("triaged_count"), 0)
        self.assertEqual(p_after_reset["triage_state"]["ciphertext"], "ZW1wdHlfcmVzZXRfY2lwaGVydGV4dA==")

    def test_timer_state_no_double_deduction(self):
        """Verify that timer pause/poll does not double-deduct elapsed time when already 0."""
        cats = get_categories()
        s, data = self.client.request("POST", "/api/games", {
            "name": "Timer Test",
            "password": "valid_password_123",
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["P1"]}],
            "duration_seconds": 10
        })
        self.assertEqual(s, 201)
        gid = data["game_id"]
        mtok = data["master_token"]

        # Fast forward timer to 0
        import time
        from app.storage import get_storage
        storage = get_storage()
        bundle = storage.get_game(gid)
        t_state = bundle["timer_state"]
        t_state["is_running"] = True
        t_state["remaining_seconds"] = 5
        t_state["updated_at"] = time.time() - 100
        storage.save_game(gid, bundle)

        s_t, t_data = self.client.request("GET", f"/api/games/{gid}/timer", headers={"X-Master-Token": mtok})
        self.assertEqual(s_t, 200)
        self.assertEqual(t_data["timer_state"]["remaining_seconds"], 0)
        self.assertFalse(t_data["timer_state"]["is_running"])

        # Second poll should still be 0, no negative or double deduction
        s_t2, t_data2 = self.client.request("GET", f"/api/games/{gid}/timer", headers={"X-Master-Token": mtok})
        self.assertEqual(s_t2, 200)
        self.assertEqual(t_data2["timer_state"]["remaining_seconds"], 0)
        self.assertFalse(t_data2["timer_state"]["is_running"])

    def test_player_data_returns_deck_cards(self):
        """Verify player data bundle includes deck_cards."""
        cats = get_categories()
        s, data = self.client.request("POST", "/api/games", {
            "name": "Deck Cards Test",
            "password": "valid_password_123",
            "deck_size": 5,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["P1"]}]
        })
        self.assertEqual(s, 201)
        gid = data["game_id"]
        ptok = data["player_links"][0]["token"]

        s_p, p_data = self.client.request(
            "GET", f"/api/games/{gid}/player", headers={"X-Player-Token": ptok}
        )
        self.assertEqual(s_p, 200)
        self.assertIn("deck_cards", p_data)
        self.assertIsInstance(p_data["deck_cards"], list)
        self.assertGreater(len(p_data["deck_cards"]), 0)

    def test_merge_master_custom_cards_appends_unique_only(self):
        """_merge_master_custom_cards appends new master custom cards without mutating player cards."""
        from app.facilitator_service import FacilitatorServiceMixin

        svc = FacilitatorServiceMixin()
        decrypted = {"deck_cards": [{"id": 1, "title": "Base", "category": "Sec"}]}
        master_state = {
            "custom_cards": [
                {"id": 1, "title": "Duplicate", "category": "Sec"},
                {"id": 501, "title": "Master Threat", "category": "Sec"},
            ]
        }
        svc._merge_master_custom_cards(decrypted, master_state)
        self.assertEqual([c["id"] for c in decrypted["deck_cards"]], [1, 501])

    def test_live_timer_state_synchronized_across_endpoints(self):
        """Verifies compute_live_timer_state calculates live countdown across timer, dashboard, and player endpoints."""
        s, data = self.client.request("POST", "/api/games", {
            "name": "Live Timer Sync Game",
            "password": "valid_password_123",
            "duration_seconds": 900,
            "groups": [{"name": "G1", "categories": [get_categories()[0]], "players": ["P1"]}]
        })
        self.assertEqual(s, 201)
        game_id = data["game_id"]
        master_token = data["master_token"]
        p1_link = data["player_links"][0]
        p1_token = p1_link["token"]

        # 1. Update timer to is_running: True with updated_at in past (elapsed 60s)
        import time
        from app.runtime import get_game_lock
        from app.storage import get_storage

        now = time.time()
        with get_game_lock(game_id):
            bundle = get_storage().get_game(game_id)
            bundle["timer_state"] = {
                "duration_seconds": 900,
                "remaining_seconds": 900,
                "is_running": True,
                "updated_at": now - 60.0
            }
            get_storage().save_game(game_id, bundle)

        # 2. GET /api/games/{id}/timer
        s_t, d_t = self.client.request("GET", f"/api/games/{game_id}/timer")
        self.assertEqual(s_t, 200)
        t_state = d_t["timer_state"]
        self.assertTrue(t_state["is_running"])
        self.assertLessEqual(t_state["remaining_seconds"], 840)

        # 3. GET /api/games/{id} (facilitator dashboard)
        s_d, d_d = self.client.request(
            "GET", f"/api/games/{game_id}", headers={"X-Master-Token": master_token}
        )
        self.assertEqual(s_d, 200)
        dash_timer = d_d["timer_state"]
        self.assertTrue(dash_timer["is_running"])
        self.assertLessEqual(dash_timer["remaining_seconds"], 840)

        # 4. GET /api/games/{id}/player (player data via X-Player-Token header)
        s_p, d_p = self.client.request(
            "GET", f"/api/games/{game_id}/player", headers={"X-Player-Token": p1_token}
        )
        self.assertEqual(s_p, 200)
        player_timer = d_p["timer_state"]
        self.assertTrue(player_timer["is_running"])
        self.assertLessEqual(player_timer["remaining_seconds"], 840)

    def test_player_index_assignment_and_retrieval(self):
        """Verifies 1-based player_index assignment in player_links and player_data."""
        cats = get_categories()
        s, data = self.client.request("POST", "/api/games", {
            "name": "Player Index Game",
            "password": "valid_password_123",
            "allow_server_sync": True,
            "groups": [
                {"name": "G1", "categories": [cats[0]], "players": ["Alice", "Bob"]},
                {"name": "G2", "categories": [cats[1]], "players": ["Charlie"]}
            ]
        })
        self.assertEqual(s, 201)
        gid = data["game_id"]
        links = data.get("player_links", [])
        self.assertEqual(len(links), 3)
        self.assertEqual(links[0].get("player_index"), 1)
        self.assertEqual(links[1].get("player_index"), 2)
        self.assertEqual(links[2].get("player_index"), 3)

        # Verify GET /api/games/{gid}/player returns matching player_index
        for idx, link in enumerate(links, start=1):
            s_p, p_info = self.client.request(
                "GET", f"/api/games/{gid}/player", headers={"X-Player-Token": link["token"]}
            )
            self.assertEqual(s_p, 200)
            self.assertEqual(p_info.get("player_index"), idx)

    def test_allow_server_sync_unauthenticated_does_not_leak_403(self):
        """Verifies that unauthenticated requests to sync endpoints do not leak sync status with 403."""
        cats = get_categories()[:2]
        payload = {
            "name": "Sync Probe Test",
            "password": "ValidPassword123",
            "categories": cats,
            "allow_server_sync": False,
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["Alice"]}],
        }
        status, body = self.client.request("POST", "/api/games", payload)
        self.assertEqual(status, 201)
        gid = body["game_id"]

        # Master-state with bad token should return 401, not 403
        s_m, _ = self.client.request("POST", f"/api/games/{gid}/master-state", {
            "master_token": "wrong_token",
            "master_state": {}
        })
        self.assertEqual(s_m, 401)

        # Player triage with bad token should return 404 (token not found), not 403
        s_t, _ = self.client.request(
            "POST", f"/api/games/{gid}/player/triage",
            {"e2ee": True, "ciphertext": "ZW5j", "iv": "aXY="},
            headers={"X-Player-Token": "wrong_token"},
        )
        self.assertEqual(s_t, 404)

        # Player avatar with bad token should return 404, not 403
        s_a, _ = self.client.request(
            "POST", f"/api/games/{gid}/player/avatar",
            {"avatar": "fenrir"},
            headers={"X-Player-Token": "wrong_token"},
        )
        self.assertEqual(s_a, 404)

    def test_e2ee_browser_crypto_triage_sync_and_validation(self):
        """Verifies end-to-end encrypted triage payload persistence and note metadata validation."""
        from app.validation import sanitize_notes_dict
        cats = get_categories()

        # 1. Create a game with server sync enabled
        payload = {
            "name": "E2EE Cryptographic Workshop",
            "password": "Password123!",
            "deck_size": 10,
            "allow_server_sync": True,
            "groups": [{"name": "Cryptographers", "categories": [cats[0]], "players": ["Alice"]}]
        }
        status, resp = self.client.request("POST", "/api/games", payload)
        self.assertEqual(status, 201)
        game_id = resp["game_id"]
        player_token = resp["player_links"][0]["token"]
        master_token = resp["master_token"]

        # 2. Post valid E2EE triage payload (with AAD-bound metadata)
        e2ee_payload = {
            "e2ee": True,
            "ciphertext": "ZW5jcnlwdGVkX3BheWxvYWRfMTY=",
            "iv": "dGVzdF9pdl8xMjM0",
            "aad_bound": True,
            "triaged_count": 4,
            "handled_count": 2,
            "notes_count": 1
        }
        t_status, t_resp = self.client.request(
            "POST", f"/api/games/{game_id}/player/triage", e2ee_payload,
            headers={"X-Player-Token": player_token},
        )
        self.assertEqual(t_status, 200)
        self.assertEqual(t_resp.get("status"), "saved")

        # 3. Facilitator fetches data with master token, progress metrics are present
        f_status, f_resp = self.client.request(
            "GET", f"/api/games/{game_id}", headers={"X-Master-Token": master_token}
        )
        self.assertEqual(f_status, 200)
        p_progress = f_resp["player_progress"][0]
        self.assertEqual(p_progress["triaged_count"], 4)
        self.assertEqual(p_progress["handled_count"], 2)
        self.assertEqual(p_progress["notes_count"], 1)
        self.assertTrue(p_progress["triage_state"].get("e2ee"))
        self.assertTrue(p_progress["triage_state"].get("aad_bound"))
        self.assertEqual(p_progress["triage_state"]["ciphertext"], "ZW5jcnlwdGVkX3BheWxvYWRfMTY=")

        # 4. Invalid E2EE payloads and plaintext downgrades are rejected with 400
        inv_status, _ = self.client.request(
            "POST", f"/api/games/{game_id}/player/triage",
            {"e2ee": True, "ciphertext": 12345, "iv": "valid_iv"},
            headers={"X-Player-Token": player_token},
        )
        self.assertEqual(inv_status, 400)
        empty_status, _ = self.client.request(
            "POST", f"/api/games/{game_id}/player/triage",
            {"e2ee": True, "ciphertext": "  ", "iv": "valid_iv"},
            headers={"X-Player-Token": player_token},
        )
        self.assertEqual(empty_status, 400)
        plain_status, _ = self.client.request(
            "POST", f"/api/games/{game_id}/player/triage",
            {"placements": {"1": "b1"}, "orders": {}, "handled": {}, "notes": {}},
            headers={"X-Player-Token": player_token},
        )
        self.assertEqual(plain_status, 400)

        # 5. Note metadata (Priority & Owner) sanitization
        notes_in = {
            "1": [
                {"id": "n1", "text": "Fix vulnerability", "priority": "P1", "owner": "@DevOps"},
                {"id": "n2", "text": "Review architecture", "priority": "p2", "owner": "Alice"},
                {"id": "n3", "text": "Minor typo", "priority": "INVALID", "owner": "x" * 100}
            ]
        }
        clean = sanitize_notes_dict(notes_in)
        self.assertEqual(clean["1"][0]["priority"], "P1")
        self.assertEqual(clean["1"][0]["owner"], "@DevOps")
        self.assertEqual(clean["1"][1]["priority"], "P2")
        self.assertEqual(clean["1"][1]["owner"], "Alice")
        self.assertNotIn("priority", clean["1"][2])
        self.assertEqual(len(clean["1"][2]["owner"]), 64)


if __name__ == "__main__":
    unittest.main()
