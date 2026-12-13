"""REST API Tests."""
import json
import os

from app.cards import get_all_cards, get_categories
from app.presets import get_preset_deck_cards
from tests.api_test_helpers import BaseAPITestCase


class TestAPIGames(BaseAPITestCase):
    """API Game lifecycle, preset decks and custom cards tests."""

    def test_health_endpoint(self):
        status, data = self.client.request("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(data.get("status"), "healthy")

    def test_cards_endpoint(self):
        expected_cards = get_all_cards()
        expected_categories = get_categories()
        status, data = self.client.request("GET", "/api/cards")
        self.assertEqual(status, 200)
        self.assertGreater(data.get("total_cards", 0), 0)
        self.assertEqual(data.get("total_cards"), len(expected_cards))
        self.assertEqual(len(data.get("cards", [])), len(expected_cards))
        self.assertEqual(len(data.get("categories", [])), len(expected_categories))

    def test_preset_decks_endpoint_and_creation(self):
        # 1. Test preset list metadata
        status, data = self.client.request("GET", "/api/decks/presets")
        self.assertEqual(status, 200)
        presets = data.get("presets", [])
        preset_ids = [p["id"] for p in presets]
        self.assertIn("core", preset_ids)
        self.assertIn("owasp_top10", preset_ids)
        self.assertIn("owasp_llm", preset_ids)
        self.assertIn("dora", preset_ids)
        self.assertIn("nis2", preset_ids)

        # 2. Test fetching specific preset cards dynamically against preset data
        expected_owasp_llm = get_preset_deck_cards("owasp_llm")
        status, owasp_data = self.client.request("GET", "/api/decks/presets/owasp_llm")
        self.assertEqual(status, 200)
        self.assertGreater(len(expected_owasp_llm), 0)
        self.assertEqual(owasp_data.get("total_cards"), len(expected_owasp_llm))
        self.assertEqual(len(owasp_data.get("cards", [])), len(expected_owasp_llm))

        expected_owasp_web = get_preset_deck_cards("owasp_top10")
        status, web_data = self.client.request("GET", "/api/decks/presets/owasp_top10")
        self.assertEqual(status, 200)
        self.assertGreater(len(expected_owasp_web), 0)
        self.assertEqual(web_data.get("total_cards"), len(expected_owasp_web))
        self.assertEqual(len(web_data.get("cards", [])), len(expected_owasp_web))

        # 3. Create game using preset_id 'owasp_llm' with dynamically resolved categories
        owasp_cats = list(dict.fromkeys(c["category"] for c in expected_owasp_llm))
        selected_owasp_cats = owasp_cats[:2]
        selected_pool_size = sum(1 for c in expected_owasp_llm if c["category"] in selected_owasp_cats)
        owasp_deal_size = min(12, (selected_pool_size // 2) * 2)
        create_payload = {
            "name": "LLM Security Workshop",
            "password": "Password123!",
            "preset_id": "owasp_llm",
            "deck_size": owasp_deal_size,
            "groups": [
                {
                    "name": "AI Red Team",
                    "categories": selected_owasp_cats,
                    "players": ["Carol", "Dave"]
                }
            ]
        }
        create_status, create_resp = self.client.request("POST", "/api/games", create_payload)
        self.assertEqual(create_status, 201)
        game_id = create_resp["game_id"]
        p1_token = create_resp["player_links"][0]["token"]

        # Fetch player data to verify preset cards were dealt
        p_status, p_data = self.client.request(
            "GET", f"/api/games/{game_id}/player", headers={"X-Player-Token": p1_token}
        )
        self.assertEqual(p_status, 200)
        self.assertEqual(len(p_data.get("cards", [])), owasp_deal_size // 2)
        self.assertIn(p_data["cards"][0]["category"], set(selected_owasp_cats))

        # 4. Create game using Latin localized category names from the wizard
        from unittest.mock import patch
        from app.config import Config
        owasp_la_cats = list(dict.fromkeys(
            c["category_name"]["la"] for c in expected_owasp_llm
            if isinstance(c.get("category_name"), dict) and c["category_name"].get("la")
        ))[:2]
        la_pool_size = sum(
            1 for c in expected_owasp_llm
            if isinstance(c.get("category_name"), dict) and c["category_name"].get("la") in owasp_la_cats
        )
        la_deal_size = min(10, (la_pool_size // 2) * 2)
        la_payload = {
            "name": "Latin LLM Workshop",
            "password": "Password123!",
            "preset_id": "owasp_llm",
            "deck_size": la_deal_size,
            "groups": [
                {
                    "name": "AI Team",
                    "categories": owasp_la_cats,
                    "players": ["Alice", "Bob"]
                }
            ]
        }
        with patch.object(Config, "SUPPORTED_LANGUAGES", ("en", "la")):
            la_status, la_resp = self.client.request("POST", "/api/games", la_payload)
        self.assertEqual(la_status, 201)
        la_game_id = la_resp["game_id"]
        la_p1_token = la_resp["player_links"][0]["token"]

        la_p_status, la_p_data = self.client.request(
            "GET", f"/api/games/{la_game_id}/player", headers={"X-Player-Token": la_p1_token}
        )
        self.assertEqual(la_p_status, 200)
        # Verify cards were dealt despite Latin category names in group
        owasp_ids = {c["id"] for c in expected_owasp_llm}
        self.assertEqual(len(la_p_data.get("cards", [])), la_deal_size // 2)
        self.assertIn(la_p_data["cards"][0]["id"], owasp_ids)

        # 5. Verify get_preset_deck_cards resolves preset cards for all specialized presets
        for pid in ("owasp_llm", "dora", "nis2", "owasp_top10"):
            pcards = get_preset_deck_cards(pid)
            self.assertIsNotNone(pcards)
            self.assertGreater(len(pcards), 0)
            self.assertEqual(len(pcards), len({c["id"] for c in pcards}))

        # 6. Test multi-group dealing for DORA, NIS2, and OWASP Top 10:2025
        for preset_id in ("dora", "nis2", "owasp_top10"):
            pcards = get_preset_deck_cards(preset_id)
            deal_target = min(24, (len(pcards) // 4) * 4)
            mg_payload = {
                "name": f"Multi-group {preset_id}",
                "password": "Password123!",
                "preset_id": preset_id,
                "deck_size": deal_target,
                "groups": [
                    {
                        "name": "Devs",
                        "categories": ["General"],
                        "players": ["Alex", "Jordan"]
                    },
                    {
                        "name": "Ops",
                        "categories": ["General"],
                        "players": ["Sam", "Taylor"]
                    }
                ]
            }
            s, r = self.client.request("POST", "/api/games", mg_payload)
            self.assertEqual(s, 201)
            gid = r["game_id"]
            self.assertEqual(r["total_dealt"], deal_target)
            for pl in r["player_links"]:
                ps, pdata = self.client.request(
                    "GET", f"/api/games/{gid}/player", headers={"X-Player-Token": pl["token"]}
                )
                self.assertEqual(ps, 200)
                cards = pdata.get("cards", [])
                self.assertGreater(
                    len(cards), 0, f"Player {pl['player_name']} must receive cards in preset {preset_id}"
                )
                self.assertEqual(len(cards), deal_target // 4)

        # 7. Test oversized deck_size clamping against actual preset card pool size
        preset_pool_len = len(expected_owasp_llm)
        split_idx = max(1, len(owasp_cats) // 2)
        clamp_payload = {
            "name": "Clamped OWASP",
            "password": "Password123!",
            "preset_id": "owasp_llm",
            "deck_size": min(200, preset_pool_len + 50),
            "groups": [
                {
                    "name": "Group A",
                    "categories": owasp_cats[:split_idx],
                    "players": ["P1", "P2"]
                },
                {
                    "name": "Group B",
                    "categories": owasp_cats[split_idx:] or owasp_cats[:split_idx],
                    "players": ["P3", "P4"]
                }
            ]
        }
        cs, cr = self.client.request("POST", "/api/games", clamp_payload)
        self.assertEqual(cs, 201)
        cgid = cr["game_id"]
        self.assertEqual(cr["total_dealt"], preset_pool_len)
        for pl in cr["player_links"]:
            cps, cpdata = self.client.request(
                "GET", f"/api/games/{cgid}/player", headers={"X-Player-Token": pl["token"]}
            )
            self.assertEqual(cps, 200)
            self.assertGreater(
                len(cpdata.get("cards", [])), 0,
                f"Player {pl['player_name']} must receive cards when clamped"
            )

        # 8. Omitting preset_id with only preset categories returns 400 (no 0-card games)
        auto_payload = {
            "name": "Missing Preset ID",
            "password": "Password123!",
            "deck_size": 10,
            "groups": [
                {
                    "name": "Group A",
                    "categories": ["AI & LLM Risks"],
                    "players": ["Player A"]
                }
            ]
        }
        as_status, _ = self.client.request("POST", "/api/games", auto_payload)
        self.assertEqual(as_status, 400)

        # Non-string or unknown preset_id must return 400 (never 500)
        for bad_pid in (["list"], {"obj": 1}, "nonexistent_preset"):
            bad_payload = dict(auto_payload, preset_id=bad_pid)
            bs_status, _ = self.client.request("POST", "/api/games", bad_payload)
            self.assertEqual(bs_status, 400)

    def test_full_game_lifecycle_api(self):
        cats = get_categories()
        create_payload = {
            "name": "Cloud Security Workshop 2026",
            "password": "SecurePassword123",
            "deck_size": 20,
            "allow_server_sync": True,
            "categories": [cats[0], cats[1]],
            "buckets": [
                {"id": "b1", "name": {"en": "Testing", "la": "Probatio"}, "color": "#3B82F6"},
                {"id": "b2", "name": {"en": "Code", "la": "Codex"}, "color": "#10B981"}
            ],
            "groups": [
                {
                    "name": "DevOps Engineers",
                    "categories": [cats[0], cats[1]],
                    "players": ["Alice", "Bob"]
                }
            ]
        }

        status, create_resp = self.client.request("POST", "/api/games", create_payload)
        self.assertEqual(status, 201)
        self.assertIn("game_id", create_resp)
        self.assertIn("master_token", create_resp)
        self.assertIn("player_links", create_resp)

        game_id = create_resp["game_id"]
        master_token = create_resp["master_token"]
        player_links = create_resp["player_links"]
        self.assertEqual(len(player_links), 2)

        p1_link = player_links[0]
        p1_token = p1_link["token"]
        self.assertEqual(p1_link["player_name"], "Alice")

        # 2. Player Dedicated View Access
        p_status, p_data = self.client.request(
            "GET", f"/api/games/{game_id}/player", headers={"X-Player-Token": p1_token}
        )
        self.assertEqual(p_status, 200)
        self.assertEqual(p_data["player_name"], "Alice")
        self.assertEqual(p_data["group_name"], "DevOps Engineers")
        self.assertGreater(len(p_data["cards"]), 0)
        self.assertEqual(len(p_data["buckets"]), 2)

        # 3. Facilitator Unlock with Wrong Password -> 401
        u_status, _ = self.client.request("POST", f"/api/games/{game_id}/unlock", {"password": "wrong"})
        self.assertEqual(u_status, 401)

        # 4. Facilitator Unlock with Correct Password -> 200
        u_status, u_data = self.client.request(
            "POST", f"/api/games/{game_id}/unlock", {"password": "SecurePassword123"}
        )
        self.assertEqual(u_status, 200)
        self.assertEqual(u_data["game_id"], game_id)
        self.assertEqual(u_data["game_name"], "Cloud Security Workshop 2026")
        self.assertEqual(len(u_data["player_links"]), 2)
        self.assertIn("player_progress", u_data)

        # 4b. Facilitator Unlock using Master Token without password
        mt_status, mt_data = self.client.request(
            "GET", f"/api/games/{game_id}", headers={"X-Master-Token": master_token}
        )
        self.assertEqual(mt_status, 200)
        self.assertEqual(mt_data["game_id"], game_id)

        # 5. Player Syncs E2EE Triage State
        triage_payload = {
            "e2ee": True,
            "ciphertext": "ZW5jcnlwdGVkX3RyaWFnZV9ibG9iXzIwMjY=",
            "iv": "dGVzdF9pdl8xMjM0",
            "aad_bound": True,
            "triaged_count": 1,
            "handled_count": 1,
            "notes_count": 2,
        }
        t_status, t_resp = self.client.request(
            "POST", f"/api/games/{game_id}/player/triage", triage_payload,
            headers={"X-Player-Token": p1_token},
        )
        self.assertEqual(t_status, 200)
        self.assertEqual(t_resp.get("status"), "saved")

        # 6. Verify Encryption at Rest in Storage File
        storage_file = os.path.join(self.temp_dir, f"{game_id}.json")
        self.assertTrue(os.path.exists(storage_file))
        with open(storage_file, "r", encoding="utf-8") as f:
            raw_storage = json.load(f)

        payload_obj = raw_storage.get("payload", {})
        # Player token must NOT be stored as cleartext keys
        self.assertNotIn(p1_token, payload_obj.get("player_packages", {}))
        # E2EE ciphertext must NOT appear unencrypted in server storage envelope
        raw_text = json.dumps(raw_storage)
        self.assertNotIn("ZW5jcnlwdGVkX3RyaWFnZV9ibG9iXzIwMjY=", raw_text)

        # 7. Facilitator sees updated player progress and E2EE envelope via unlock
        u_status2, u_data2 = self.client.request(
            "POST", f"/api/games/{game_id}/unlock", {"password": "SecurePassword123"}
        )
        self.assertEqual(u_status2, 200)
        prog = [p for p in u_data2["player_progress"] if p["token"] == p1_token][0]
        self.assertEqual(prog["triaged_count"], 1)
        self.assertEqual(prog["handled_count"], 1)
        self.assertEqual(prog["notes_count"], 2)
        self.assertTrue(prog["triage_state"].get("e2ee"))
        self.assertEqual(prog["triage_state"]["ciphertext"], "ZW5jcnlwdGVkX3RyaWFnZV9ibG9iXzIwMjY=")

        # 8. Facilitator Saves Master Handled State
        ms_payload = {
            "password": "SecurePassword123",
            "master_state": {
                "handled": {"1": True, "2": False}
            }
        }
        ms_status, ms_resp = self.client.request("POST", f"/api/games/{game_id}/master-state", ms_payload)
        self.assertEqual(ms_status, 200)
        self.assertEqual(ms_resp.get("status"), "saved")

        # Verify master_state is encrypted at rest in storage file
        with open(storage_file, "r", encoding="utf-8") as f:
            updated_storage = json.load(f)
        up_payload = updated_storage.get("payload", {})
        self.assertIn("encrypted_master_state", up_payload)
        self.assertNotIn("master_state", up_payload)

        # 9. Facilitator unlocks and sees master_state persisted
        u_status3, u_data3 = self.client.request(
            "POST", f"/api/games/{game_id}/unlock", {"password": "SecurePassword123"}
        )
        self.assertEqual(u_status3, 200)
        self.assertTrue(u_data3["master_state"]["handled"]["1"])

    def test_custom_deck_creation(self):
        custom_cards = [
            {
                "id": 901,
                "category": "Custom AI",
                "title": {"en": "Custom Threat 1", "la": "Minatio Propria 1"},
                "description": {"en": "Desc 1", "la": "Descriptio 1"}
            },
            {
                "id": 902,
                "category": "Custom AI",
                "title": {"en": "Custom Threat 2", "la": "Minatio Propria 2"},
                "description": {"en": "Desc 2", "la": "Descriptio 2"}
            }
        ]

        payload = {
            "name": "Custom Deck Game",
            "password": "Password123",
            "deck_size": 2,
            "custom_cards": custom_cards,
            "buckets": [{"id": "b1", "name": "B1", "color": "#3B82F6"}],
            "groups": [
                {
                    "name": "Group AI",
                    "categories": ["Custom AI"],
                    "players": ["Tester"]
                }
            ]
        }

        status, resp = self.client.request("POST", "/api/games", payload)
        self.assertEqual(status, 201)
        self.assertEqual(resp["total_dealt"], 2)

        ptoken = resp["player_links"][0]["token"]
        p_status, p_data = self.client.request(
            "GET", f"/api/games/{resp['game_id']}/player", headers={"X-Player-Token": ptoken}
        )
        self.assertEqual(p_status, 200)
        self.assertEqual(len(p_data["cards"]), 2)
        self.assertEqual(p_data["cards"][0]["id"], 901)

    def test_optimized_card_ids_storage(self):
        cats = get_categories()
        payload = {
            "name": "Storage Optimization Game",
            "password": "Password123",
            "deck_size": 10,
            "allow_server_sync": True,
            "categories": [cats[0]],
            "groups": [
                {
                    "name": "Test Group",
                    "categories": [cats[0]],
                    "players": ["Player1"]
                }
            ]
        }
        status, resp = self.client.request("POST", "/api/games", payload)
        self.assertEqual(status, 201)
        game_id = resp["game_id"]
        ptoken = resp["player_links"][0]["token"]

        # Verify player endpoint expands card_ids into full card objects
        p_status, p_data = self.client.request(
            "GET", f"/api/games/{game_id}/player", headers={"X-Player-Token": ptoken}
        )
        self.assertEqual(p_status, 200)
        self.assertIn("cards", p_data)
        self.assertGreater(len(p_data["cards"]), 0)
        self.assertIn("title", p_data["cards"][0])
        self.assertIn("description", p_data["cards"][0])

        # Verify facilitator endpoint expands deck_card_ids and player progress cards
        f_status, f_data = self.client.request("POST", f"/api/games/{game_id}/unlock", {"password": "Password123"})
        self.assertEqual(f_status, 200)
        self.assertIn("deck_cards", f_data)
        self.assertGreater(len(f_data["deck_cards"]), 0)
        self.assertIn("title", f_data["deck_cards"][0])
        self.assertGreater(len(f_data["player_progress"][0]["cards"]), 0)

    def test_custom_threat_creation_by_player_and_facilitator(self):
        cats = get_categories()
        payload = {
            "name": "Live Custom Threats Workshop",
            "password": "MasterPassword123",
            "deck_size": 10,
            "allow_server_sync": True,
            "categories": [cats[0]],
            "groups": [
                {
                    "name": "SecOps",
                    "categories": [cats[0]],
                    "players": ["Alice"]
                }
            ]
        }
        status, resp = self.client.request("POST", "/api/games", payload)
        self.assertEqual(status, 201)
        game_id = resp["game_id"]
        ptoken = resp["player_links"][0]["token"]

        # 1. Player syncs E2EE triage state containing custom threat
        triage_payload = {
            "e2ee": True,
            "aad_bound": True,
            "ciphertext": "ZW5jX2N1c3RvbV90aHJlYXQ=",
            "iv": "dGVzdF9pdl8xMjM0",
            "triaged_count": 1,
            "handled_count": 0,
            "notes_count": 1,
        }
        t_status, _ = self.client.request(
            "POST", f"/api/games/{game_id}/player/triage", triage_payload,
            headers={"X-Player-Token": ptoken},
        )
        self.assertEqual(t_status, 200)

        # Verify player GET endpoint returns the E2EE triage state
        p_status, p_data = self.client.request(
            "GET", f"/api/games/{game_id}/player", headers={"X-Player-Token": ptoken}
        )
        self.assertEqual(p_status, 200)
        self.assertTrue(p_data["triage_state"].get("e2ee"))

        # 2. Facilitator unlocks and sees player's synced E2EE metrics
        f_status, f_data = self.client.request(
            "POST", f"/api/games/{game_id}/unlock", {"password": "MasterPassword123"}
        )
        self.assertEqual(f_status, 200)
        self.assertEqual(f_data["player_progress"][0]["triaged_count"], 1)

        # 3. Facilitator creates a custom threat card and adds a master note
        fac_custom_card = {
            "id": 502,
            "title": {"en": "DNS switch delayed", "la": "Commutatio DNS tardata"},
            "category": get_categories()[0],
            "description": {"en": "TTL too high", "la": "TTL nimis altum"},
            "is_custom": True,
            "created_by": "Facilitator"
        }
        master_payload = {
            "password": "MasterPassword123",
            "master_state": {
                "handled": {501: True},
                "notes": {501: [{"id": "fn1", "author": "Facilitator", "text": "Approved mitigation"}]},
                "custom_cards": [fac_custom_card]
            }
        }
        m_status, _ = self.client.request("POST", f"/api/games/{game_id}/master-state", master_payload)
        self.assertEqual(m_status, 200)

        # Facilitator unlocks again and verifies facilitator custom card and master note are present
        f_status2, f_data2 = self.client.request(
            "POST", f"/api/games/{game_id}/unlock", {"password": "MasterPassword123"}
        )
        self.assertEqual(f_status2, 200)
        deck_ids2 = [c["id"] for c in f_data2["deck_cards"]]
        self.assertIn(502, deck_ids2)
        self.assertTrue(f_data2["master_state"]["handled"]["501"])
        self.assertEqual(f_data2["master_state"]["notes"]["501"][0]["text"], "Approved mitigation")

    def test_all_preset_decks_validity(self):
        """Verifies that all shipped preset decks and template decks pass scripts/validate_deck.py."""
        from scripts.validate_deck import validate_deck
        self.assertTrue(validate_deck("cards.csv", verbose=False))
        self.assertTrue(validate_deck("app/data/cards.json", verbose=False))
        self.assertTrue(validate_deck("app/data/presets/owasp_top10.json", verbose=False))
        self.assertTrue(validate_deck("app/data/presets/owasp_llm_top10.json", verbose=False))
        self.assertTrue(validate_deck("app/data/presets/dora_resilience.json", verbose=False))
        self.assertTrue(validate_deck("app/data/presets/nis2_infrastructure.json", verbose=False))
        self.assertTrue(validate_deck("examples/custom_deck_template.json", verbose=False))
        self.assertTrue(validate_deck("examples/custom_deck_template.csv", verbose=False))

    def test_string_card_id_support(self):
        """Verifies games with custom alphanumeric card IDs (e.g. 'CARD-01') deal and render properly."""
        custom_deck = [
            {"id": "CARD-01", "title": "API Key Exposure", "category": "Security"},
            {"id": "CARD-02", "title": "SSRF in Webhook", "category": "Security"},
        ]
        create_payload = {
            "name": "Custom String ID Game",
            "password": "Password123!",
            "deck_size": 2,
            "custom_cards": custom_deck,
            "groups": [
                {
                    "name": "Red Team",
                    "categories": ["Security"],
                    "forced_card_ids": ["CARD-01"],
                    "players": ["Alice"]
                }
            ]
        }
        status, resp = self.client.request("POST", "/api/games", create_payload)
        self.assertEqual(status, 201)
        gid = resp["game_id"]
        token = resp["player_links"][0]["token"]

        p_status, p_data = self.client.request(
            "GET", f"/api/games/{gid}/player", headers={"X-Player-Token": token}
        )
        self.assertEqual(p_status, 200)
        cids = [str(c["id"]) for c in p_data.get("cards", [])]
        self.assertIn("CARD-01", cids)

    def test_facilitator_unlock_returns_master_token(self):
        """Verifies that unlocking a game returns a valid master_token for subsequent lightweight polling."""
        payload = {
            "name": "Token Unlock Test",
            "password": "UnlockPassword123!",
            "deck_size": 5,
            "groups": [{"name": "Ops", "categories": [get_categories()[0]], "players": ["Bob"]}]
        }
        _, c_data = self.client.request("POST", "/api/games", payload)
        gid = c_data["game_id"]

        u_status, u_data = self.client.request(
            "POST", f"/api/games/{gid}/unlock", {"password": "UnlockPassword123!"}
        )
        self.assertEqual(u_status, 200)
        self.assertIn("master_token", u_data)
        self.assertGreater(len(u_data["master_token"]), 20)

    def test_create_game_malformed_inputs_handled_with_400(self):
        """Verifies that non-list players, bad categories, invalid custom cards, and bad colors return 400."""
        cats = get_categories()
        # 1. Non-list players in group
        s, data = self.client.request("POST", "/api/games", {
            "name": "Bad Players",
            "password": "valid_password_123",
            "groups": [{"name": "G1", "categories": [cats[0]], "players": 123}]
        })
        self.assertEqual(s, 400)
        self.assertIn("Group players must be a list", data.get("error", ""))

        # 2. Non-string items in categories
        s, data = self.client.request("POST", "/api/games", {
            "name": "Bad Categories",
            "password": "valid_password_123",
            "groups": [{"name": "G1", "categories": [123, 456], "players": ["P1"]}]
        })
        self.assertEqual(s, 400)
        self.assertIn("must contain only strings", data.get("error", ""))

        # 3. Custom cards missing id or category
        s, data = self.client.request("POST", "/api/games", {
            "name": "Bad Custom Cards",
            "password": "valid_password_123",
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["P1"]}],
            "custom_cards": [{"title": "No ID"}]
        })
        self.assertEqual(s, 400)
        self.assertIn("Each custom card must have a valid non-empty 'id'", data.get("error", ""))

        s, data = self.client.request("POST", "/api/games", {
            "name": "Bad Custom Cards Category",
            "password": "valid_password_123",
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["P1"]}],
            "custom_cards": [{"id": "c1", "title": "Card 1"}]
        })
        self.assertEqual(s, 400)
        self.assertIn("Each custom card must have a valid non-empty 'category'", data.get("error", ""))

        # 3b. Duplicate custom card IDs rejected with 400 Bad Request
        s, data = self.client.request("POST", "/api/games", {
            "name": "Duplicate Custom Card IDs",
            "password": "valid_password_123",
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["P1"]}],
            "custom_cards": [
                {"id": "501", "title": "Card 1", "category": cats[0]},
                {"id": "501", "title": "Card 2", "category": cats[0]}
            ]
        })
        self.assertEqual(s, 400)
        self.assertIn("Duplicate card ID", data.get("error", ""))

        # 4. Invalid bucket color falls back to #0072B2
        s, data = self.client.request("POST", "/api/games", {
            "name": "Invalid Bucket Color",
            "password": "valid_password_123",
            "groups": [{"name": "G1", "categories": [cats[0]], "players": ["P1"]}],
            "buckets": [
                {"id": "b1", "name": "B1", "color": "not_a_hex_color"}
            ]
        })
        self.assertEqual(s, 201)
        gid = data["game_id"]
        mtok = data["master_token"]
        s_dash, dash_data = self.client.request("GET", f"/api/games/{gid}", headers={"X-Master-Token": mtok})
        self.assertEqual(s_dash, 200)
        self.assertEqual(dash_data["buckets"][0]["color"], "#0072B2")

    def test_game_locks_striped_behavior_and_concurrency(self):
        """Verifies that striped game locks return consistent re-entrant locks and support concurrency."""
        import threading
        from app.runtime import get_game_lock, _GAME_LOCK_STRIPES
        self.assertEqual(len(_GAME_LOCK_STRIPES), 256)
        lock_a = get_game_lock("game_stripe_test_a")
        lock_a_ref = get_game_lock("game_stripe_test_a")
        self.assertIs(lock_a, lock_a_ref)

        results = []

        def worker(gid):
            with get_game_lock(gid):
                results.append(gid)

        threads = [threading.Thread(target=worker, args=(f"game_stripe_{i % 5}",)) for i in range(15)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(len(results), 15)

    def test_validate_deck_utf8_bom_handling(self):
        """Verifies that scripts/validate_deck.py handles UTF-8 BOM transparently for JSON and CSV."""
        from scripts.validate_deck import parse_deck_file
        import tempfile
        with tempfile.NamedTemporaryFile("w", encoding="utf-8-sig", suffix=".json", delete=False) as f:
            f.write('[{"id": 1, "category": "Test", "title": "T1", "description": "Long enough description text"}]')
            tmp_json = f.name
        with tempfile.NamedTemporaryFile("w", encoding="utf-8-sig", suffix=".csv", delete=False) as f:
            f.write('id,category,title,description\n1,Test,T1,Long enough description text\n')
            tmp_csv = f.name

        try:
            cards_json = parse_deck_file(tmp_json)
            self.assertEqual(len(cards_json), 1)
            self.assertEqual(cards_json[0]["id"], 1)

            cards_csv = parse_deck_file(tmp_csv)
            self.assertEqual(len(cards_csv), 1)
            self.assertEqual(cards_csv[0]["id"], 1)
        finally:
            if os.path.exists(tmp_json):
                os.remove(tmp_json)
            if os.path.exists(tmp_csv):
                os.remove(tmp_csv)

    def test_custom_deck_encrypted_at_rest_and_no_core_fallback(self):
        """Custom deck cards are encrypted at rest (not plaintext in bundle) and forced IDs don't leak core."""
        from app.storage import get_storage
        custom_deck = [
            {"id": 1001, "title": "Secret Custom 1", "category": "ZeroTrust", "description": "Confidential 1"},
            {"id": 1002, "title": "Secret Custom 2", "category": "ZeroTrust", "description": "Confidential 2"}
        ]
        s, data = self.client.request("POST", "/api/games", {
            "name": "Encrypted Custom Deck",
            "password": "valid_password_123",
            "deck_size": 2,
            "custom_cards": custom_deck,
            "groups": [{
                "name": "G1",
                "categories": ["ZeroTrust"],
                "players": ["Alice"],
                "forced_card_ids": [1]  # ID 1 is in Core deck, NOT in custom_deck -> must NOT leak!
            }]
        })
        self.assertEqual(s, 201)
        gid = data["game_id"]
        ptok = data["player_links"][0]["token"]

        # 1. Verify raw storage bundle has NO plaintext deck_cards or confidential titles
        raw_bundle = get_storage().get_game(gid)
        self.assertNotIn("deck_cards", raw_bundle)
        raw_json = json.dumps(raw_bundle)
        self.assertNotIn("Secret Custom 1", raw_json)
        self.assertNotIn("Confidential 1", raw_json)

        # 2. Verify player endpoint decrypts deck_cards and no core card #1 leaked
        s_p, p_data = self.client.request(
            "GET", f"/api/games/{gid}/player", headers={"X-Player-Token": ptok}
        )
        self.assertEqual(s_p, 200)
        self.assertNotIn("deck_key", p_data)
        self.assertEqual(len(p_data["deck_cards"]), 2)
        dealt_ids = [c["id"] for c in p_data["cards"]]
        self.assertNotIn(1, dealt_ids)
        self.assertCountEqual(dealt_ids, [1001, 1002])

    def test_dealer_ignores_invalid_forced_cards_and_respects_group_quotas(self):
        """Dealer deals available cards and respects group quotas even if forced cards are invalid."""
        from app.dealer import deal_cards
        cats = get_categories()
        groups = [{
            "id": "g1",
            "name": "G1",
            "categories": [cats[0]],
            "players": [{"id": "A", "name": "A"}, {"id": "B", "name": "B"}],
            "forced_card_ids": [999999, 999998]
        }]
        deck = deal_cards(
            groups=groups,
            deck_size=4
        )
        self.assertEqual(len(deck["player_cards"]["A"]), 2)
        self.assertEqual(len(deck["player_cards"]["B"]), 2)
        self.assertNotIn(999999, deck["player_cards"]["A"])
        self.assertNotIn(999998, deck["player_cards"]["B"])

    def test_create_game_custom_timer_seconds(self):
        """Game creation respects custom duration_seconds / timer_seconds payload clamped to 1..86400."""
        s, data = self.client.request("POST", "/api/games", {
            "name": "Custom Timer Game",
            "password": "valid_password_123",
            "duration_seconds": 1800,
            "groups": [{"name": "G1", "categories": [get_categories()[0]], "players": ["P1"]}]
        })
        self.assertEqual(s, 201)
        game_id = data["game_id"]
        s_timer, d_timer = self.client.request("GET", f"/api/games/{game_id}/timer")
        self.assertEqual(s_timer, 200)
        self.assertEqual(d_timer["timer_state"]["duration_seconds"], 1800)
        self.assertEqual(d_timer["timer_state"]["remaining_seconds"], 1800)

    def test_delete_game_endpoint_gdpr_erasure(self):
        """Verifies immediate permanent game deletion via POST /api/games/{id}/delete (GDPR Art. 17)."""
        # Create game
        cat0 = get_categories()[0]
        status, data = self.client.request("POST", "/api/games", {
            "game_name": "GDPR Deletion Test",
            "password": "MasterPassword123!",
            "categories": [cat0],
            "buckets": [{"id": "b1", "name": {"en": "B1", "la": "B1"}}],
            "groups": [{
                "name": "Devs",
                "categories": [cat0],
                "players": ["Alice"]
            }]
        })
        self.assertEqual(status, 201)
        game_id = data["game_id"]
        master_token = data["master_token"]

        # Legacy DELETE /api/games/{id} is removed -> 501
        del_legacy, _ = self.client.request("DELETE", f"/api/games/{game_id}", {"master_token": master_token})
        self.assertIn(del_legacy, (405, 501))

        # Attempt delete with wrong password -> 401
        del_bad, _ = self.client.request("POST", f"/api/games/{game_id}/delete", {"password": "WrongPassword!"})
        self.assertEqual(del_bad, 401)

        # Attempt delete with missing auth -> 401
        del_empty, _ = self.client.request("POST", f"/api/games/{game_id}/delete", {})
        self.assertEqual(del_empty, 401)

        # Delete with master token via POST /api/games/{id}/delete -> 200
        del_ok, del_body = self.client.request(
            "POST", f"/api/games/{game_id}/delete", {"master_token": master_token}
        )
        self.assertEqual(del_ok, 200)
        self.assertEqual(del_body["status"], "deleted")
        self.assertEqual(del_body["game_id"], game_id)

        # Verify game is gone -> 404
        get_gone, _ = self.client.request("GET", f"/api/games/{game_id}", headers={"X-Master-Token": master_token})
        self.assertEqual(get_gone, 404)

        # Create another game to test POST /delete with password
        status2, data2 = self.client.request("POST", "/api/games", {
            "game_name": "GDPR POST Delete Test",
            "password": "MasterPassword123!",
            "categories": [cat0],
            "buckets": [{"id": "b1", "name": {"en": "B1", "la": "B1"}}],
            "groups": [{"name": "Devs", "categories": [cat0], "players": ["Bob"]}]
        })
        self.assertEqual(status2, 201)
        game_id2 = data2["game_id"]

        del2, del2_body = self.client.request(
            "POST",
            f"/api/games/{game_id2}/delete",
            {"password": "MasterPassword123!"},
        )
        self.assertEqual(del2, 200)
        self.assertEqual(del2_body["status"], "deleted")

    def test_custom_deck_preserves_card_ids_in_facilitator_view(self):
        """Custom deck games preserve original card IDs [1, 2] without duplicating deck_cards."""
        status, data = self.client.request("POST", "/api/games", {
            "name": "Custom Deck ID Preservation",
            "password": "MasterPassword123!",
            "custom_cards": [
                {"id": 1, "category": "Sec", "title": "Custom Threat 1", "description": "Desc 1"},
                {"id": 2, "category": "Sec", "title": "Custom Threat 2", "description": "Desc 2"},
            ],
            "groups": [{"name": "SecOps", "categories": ["Sec"], "players": ["Alice"]}],
        })
        self.assertEqual(status, 201)
        game_id = data["game_id"]
        master_token = data["master_token"]

        f_status, f_data = self.client.request(
            "GET", f"/api/games/{game_id}", headers={"X-Master-Token": master_token}
        )
        self.assertEqual(f_status, 200)
        self.assertEqual(len(f_data["deck_cards"]), 2)
        self.assertEqual([c["id"] for c in f_data["deck_cards"]], [1, 2])
        player_card_ids = [c["id"] for c in f_data["player_progress"][0]["cards"]]
        self.assertEqual(sorted(player_card_ids), [1, 2])

    def test_polling_etag_304_not_modified(self):
        """Verifies /api/games/{id}/timer and /api/games/{id} return ETag and honor If-None-Match with 304."""
        cat0 = get_categories()[0]
        status, data = self.client.request("POST", "/api/games", {
            "game_name": "ETag Test Workshop",
            "password": "MasterPassword123!",
            "categories": [cat0],
            "groups": [{"name": "SecOps", "categories": [cat0], "players": ["Alice"]}]
        })
        self.assertEqual(status, 201)
        gid = data["game_id"]
        mtok = data["master_token"]

        s1, _, h1 = self.client.request_full("GET", f"/api/games/{gid}/timer")
        self.assertEqual(s1, 200)
        etag1 = h1.get("ETag") or h1.get("etag")
        self.assertTrue(etag1)

        s2, body2, _ = self.client.request_full("GET", f"/api/games/{gid}/timer", headers={"If-None-Match": etag1})
        self.assertEqual(s2, 304)
        self.assertEqual(body2, {})

        d1, _, dh1 = self.client.request_full("GET", f"/api/games/{gid}", headers={"X-Master-Token": mtok})
        self.assertEqual(d1, 200)
        detag = dh1.get("ETag") or dh1.get("etag")
        self.assertTrue(detag)

        d2, dbody2, _ = self.client.request_full(
            "GET", f"/api/games/{gid}", headers={"X-Master-Token": mtok, "If-None-Match": detag}
        )
        self.assertEqual(d2, 304)
        self.assertEqual(dbody2, {})

    def test_facilitator_name_persistence_and_update(self):
        """Verifies facilitator_name configuration and master-state update persistence on backend."""
        create_payload = {
            "name": "Facilitator Metadata Workshop",
            "password": "masterpassword",
            "deck_size": min(10, len(get_all_cards())),
            "allow_server_sync": True,
            "facilitator_name": "Lead Facilitator",
            "groups": [
                {
                    "name": "Core Team",
                    "categories": [get_categories()[0]],
                    "players": ["Carol"]
                }
            ]
        }
        status, resp_data = self.client.request("POST", "/api/games", create_payload)
        self.assertEqual(status, 201)
        game_id = resp_data["game_id"]

        u_status, u_data = self.client.request("POST", f"/api/games/{game_id}/unlock", {"password": "masterpassword"})
        self.assertEqual(u_status, 200)
        self.assertEqual(u_data.get("facilitator_name"), "Lead Facilitator")

        m_status, _ = self.client.request(
            "POST",
            f"/api/games/{game_id}/master-state",
            {
                "password": "masterpassword",
                "master_state": {
                    "handled": {},
                    "notes": {},
                    "facilitator_name": "Updated Facilitator"
                }
            }
        )
        self.assertEqual(m_status, 200)

        u2_status, u2_data = self.client.request("POST", f"/api/games/{game_id}/unlock", {"password": "masterpassword"})
        self.assertEqual(u2_status, 200)
        self.assertEqual(u2_data["master_state"].get("facilitator_name"), "Updated Facilitator")

    def test_validation_null_player_name_too_many_cats_bearer_auth_and_cards_304(self):
        """Verifies null player name safety, group category cap, Bearer password auth, and 304 Cache-Control."""
        # 1. players: [{"name": null}] does not cause HTTP 500
        s, data = self.client.request("POST", "/api/games", {
            "name": "Null Player Name Game",
            "password": "valid_password_123",
            "groups": [{"name": "G1", "categories": [get_categories()[0]], "players": [{"name": None}]}]
        })
        self.assertEqual(s, 201)
        self.assertIn("game_id", data)

        # 2. > 50 categories in a group returns 400
        s_cats, _ = self.client.request("POST", "/api/games", {
            "name": "Too Many Cats",
            "password": "valid_password_123",
            "groups": [{"name": "G1", "categories": [f"Cat{i}" for i in range(51)], "players": ["P1"]}]
        })
        self.assertEqual(s_cats, 400)

        # 3. /api/cards 304 preserves Cache-Control: public, max-age=86400
        s1, _, h1 = self.client.request_full("GET", "/api/cards")
        self.assertEqual(s1, 200)
        etag = h1.get("ETag") or h1.get("etag")
        self.assertTrue(etag)

        s2, _, h2 = self.client.request_full("GET", "/api/cards", headers={"If-None-Match": etag})
        self.assertEqual(s2, 304)
        cc_hdr = h2.get("Cache-Control") or h2.get("cache-control")
        self.assertEqual(cc_hdr, "public, max-age=86400")

    def test_config_etag_and_304(self):
        """GET /api/config returns an ETag and responds with 304 no-store on If-None-Match."""
        s1, _, h1 = self.client.request_full("GET", "/api/config")
        self.assertEqual(s1, 200)
        etag = h1.get("ETag") or h1.get("etag")
        self.assertTrue(etag)

        s2, _, h2 = self.client.request_full("GET", "/api/config", headers={"If-None-Match": etag})
        self.assertEqual(s2, 304)
        cc_hdr = h2.get("Cache-Control") or h2.get("cache-control")
        self.assertIn("no-store", cc_hdr)

    def test_language_filtering_metadata_and_custom_deck_language_rejection(self):
        """Verifies catalog/config filter out unsupported languages and reject 0-supported-lang custom decks."""
        st_cfg, cfg = self.client.request("GET", "/api/config")
        self.assertEqual(st_cfg, 200)
        self.assertEqual(cfg["supported_languages"], ["en", "fi"])
        self.assertEqual(cfg["default_language"], "en")
        for b in cfg["default_buckets"]:
            self.assertEqual(set(b["name"].keys()), {"en", "fi"})
        for p in cfg["presets"]:
            self.assertIsInstance(p["badge"], dict)
            self.assertEqual(set(p["badge"].keys()), {"en", "fi"})
            self.assertEqual(p["available_languages"], ["en", "fi"])
            self.assertTrue(p["is_compatible"])
            self.assertNotIn("(", p["name"]["en"])

        st_cards, cards_payload = self.client.request("GET", "/api/cards")
        self.assertEqual(st_cards, 200)
        self.assertEqual(cards_payload["available_languages"], ["en", "fi"])
        self.assertEqual(set(cards_payload["cards"][0]["title"].keys()), {"en", "fi"})

        # Custom deck with only unsupported language 'de' must be rejected with deck_no_supported_languages
        st_bad, err_bad = self.client.request("POST", "/api/games", {
            "name": "Unsupported Language Deck",
            "password": "valid_password_123",
            "custom_cards": [
                {
                    "id": 1,
                    "category": "Sec",
                    "category_name": {"de": "Sicherheit"},
                    "title": {"de": "Deutscher Titel"},
                    "description": {"de": "Deutsche Beschreibung"}
                }
            ],
            "groups": [{"name": "G1", "categories": ["Sec"], "players": ["Alice"]}]
        })
        self.assertEqual(st_bad, 400)
        self.assertEqual(err_bad.get("error_code"), "deck_no_supported_languages")

    def test_enabled_presets_config_filters_catalog_and_rejects_disabled_presets(self):
        """Verifies ENABLED_PRESETS filters /api/decks/presets, /api/config, and rejects disabled presets."""
        from unittest.mock import patch
        from app.config import Config

        with patch.object(Config, "ENABLED_PRESETS", ("owasp_llm",)):
            st_cfg, cfg = self.client.request("GET", "/api/config")
            self.assertEqual(st_cfg, 200)
            self.assertEqual([p["id"] for p in cfg["presets"]], ["owasp_llm"])

            st_list, list_data = self.client.request("GET", "/api/decks/presets")
            self.assertEqual(st_list, 200)
            self.assertEqual([p["id"] for p in list_data["presets"]], ["owasp_llm"])

            st_ok, _ = self.client.request("GET", "/api/decks/presets/owasp_llm")
            self.assertEqual(st_ok, 200)

            st_disabled, _ = self.client.request("GET", "/api/decks/presets/dora")
            self.assertEqual(st_disabled, 404)

            st_post_disabled, err_post = self.client.request("POST", "/api/games", {
                "name": "Disabled Preset Game",
                "password": "valid_password_123",
                "preset_id": "dora",
                "groups": [{"name": "G1", "categories": ["Sec"], "players": ["Alice"]}],
            })
            self.assertEqual(st_post_disabled, 400)
            self.assertEqual(err_post.get("error_code"), "preset_disabled")

            st_post_core, err_core = self.client.request("POST", "/api/games", {
                "name": "Disabled Core Game",
                "password": "valid_password_123",
                "groups": [{"name": "G1", "categories": ["Sec"], "players": ["Alice"]}],
            })
            self.assertEqual(st_post_core, 400)
            self.assertEqual(err_core.get("error_code"), "preset_disabled")
