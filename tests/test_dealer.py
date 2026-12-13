"""Unit tests for the card dealing algorithm."""
import unittest
from app.cards import load_cards, get_all_cards, get_categories, get_card_by_id, get_cards_by_category
from app.dealer import deal_cards, DealerError


class TestDealer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        load_cards()
        cls.categories = get_categories()

    def test_deal_even_distribution_no_duplicates(self):
        cats = self.categories
        mid = max(1, len(cats) // 2)
        g1_cats = cats[:mid]
        g2_cats = cats[mid:] or cats[:mid]
        groups = [
            {
                "id": "g_devs",
                "name": "Developers",
                "categories": g1_cats,
                "players": [{"id": "p1", "name": "Alice"}, {"id": "p2", "name": "Bob"}]
            },
            {
                "id": "g_pms",
                "name": "Project Managers",
                "categories": g2_cats,
                "players": [{"id": "p3", "name": "Carol"}, {"id": "p4", "name": "Dave"}]
            }
        ]

        total_cards = len(get_all_cards())
        target_size = max(4, min(54, total_cards // 2))
        result = deal_cards(groups, deck_size=target_size, seed=12345)
        self.assertIn("player_cards", result)
        player_cards = result["player_cards"]

        # Check total cards dealt
        all_dealt = [cid for cards in player_cards.values() for cid in cards]
        self.assertEqual(len(all_dealt), len(set(all_dealt)), "Duplicate cards found across deal!")

        # Verify group category scoping: every card dealt to a player must belong to their group's categories
        for p in groups[0]["players"]:
            for cid in player_cards[p["id"]]:
                card = get_card_by_id(cid)
                self.assertIn(card["category"], groups[0]["categories"])

        for p in groups[1]["players"]:
            for cid in player_cards[p["id"]]:
                card = get_card_by_id(cid)
                self.assertIn(card["category"], groups[1]["categories"])

    def test_deal_full_deck(self):
        # 2 groups covering all categories
        cats = self.categories
        total_cards = len(get_all_cards())
        groups = [
            {
                "id": "g1",
                "name": "Team 1",
                "categories": cats,
                "players": [{"id": "p1", "name": "P1"}, {"id": "p2", "name": "P2"}]
            },
            {
                "id": "g2",
                "name": "Team 2",
                "categories": cats,
                "players": [{"id": "p3", "name": "P3"}, {"id": "p4", "name": "P4"}]
            }
        ]

        result = deal_cards(groups, deck_size=total_cards, seed=42)
        all_dealt = [cid for cards in result["player_cards"].values() for cid in cards]
        self.assertEqual(len(all_dealt), total_cards)
        self.assertEqual(len(set(all_dealt)), total_cards, "All dealt cards in full deck must be unique")

    def test_deal_with_forced_must_triage_cards(self):
        cats = self.categories
        all_cards = get_all_cards()
        forced_a = all_cards[0]["id"]
        forced_b = all_cards[-1]["id"]
        mid = max(1, len(cats) // 2)
        groups = [
            {
                "id": "g1",
                "name": "Cloud Architects",
                "categories": cats[:mid],
                "players": [{"id": "p1", "name": "P1"}, {"id": "p2", "name": "P2"}],
                "forced_card_ids": [forced_a, forced_b]
            },
            {
                "id": "g2",
                "name": "SecOps",
                "categories": cats[mid:] or cats[:mid],
                "players": [{"id": "p3", "name": "P3"}, {"id": "p4", "name": "P4"}]
            }
        ]

        result = deal_cards(groups, deck_size=min(20, len(all_cards)), seed=777)
        player_cards = result["player_cards"]

        # Both forced cards must be dealt to Group 1 players (p1 or p2)
        g1_cards = set(player_cards["p1"] + player_cards["p2"])
        self.assertIn(forced_a, g1_cards, f"Must-triage card {forced_a} must be dealt to Group 1")
        self.assertIn(forced_b, g1_cards, f"Must-triage card {forced_b} must be dealt to Group 1")

        # Zero duplicates across all players
        all_dealt = [cid for cards in player_cards.values() for cid in cards]
        self.assertEqual(len(all_dealt), len(set(all_dealt)), "Zero duplicates allowed")

    def test_deal_exhausted_category_graceful_handling(self):
        # A group assigned only 1 category that has N cards, but requesting more than N cards
        cat = self.categories[0]
        expected_count = len(get_cards_by_category(cat))
        groups = [
            {
                "id": "g1",
                "name": "Single Category Group",
                "categories": [cat],
                "players": [{"id": "p1", "name": "Solo"}]
            }
        ]
        result = deal_cards(groups, deck_size=expected_count + 20, seed=1)
        # Should deal all available cards for that category without throwing or crashing
        player_cards = result["player_cards"]["p1"]
        self.assertEqual(len(player_cards), expected_count)
        self.assertEqual(len(set(player_cards)), expected_count)

    def test_unused_group_quota_moves_to_groups_with_remaining_cards(self):
        by_size = sorted(self.categories, key=lambda c: len(get_cards_by_category(c)))
        small_cat, other_cats = by_size[0], by_size[1:]
        total = sum(len(get_cards_by_category(c)) for c in self.categories)
        self.assertLess(len(get_cards_by_category(small_cat)), total // 2)
        groups = [
            {"id": "g_large", "categories": other_cats, "players": [{"id": "p1"}, {"id": "p2"}]},
            {"id": "g_small", "categories": [small_cat], "players": [{"id": "p3"}, {"id": "p4"}]},
        ]

        result = deal_cards(groups, deck_size=total, seed=3)
        player_cards = result["player_cards"]
        all_dealt = [cid for cards in player_cards.values() for cid in cards]
        self.assertEqual(result["total_dealt"], total)
        self.assertEqual(len(set(all_dealt)), total)
        for cid in player_cards["p3"] + player_cards["p4"]:
            self.assertEqual(get_card_by_id(cid)["category"], small_cat)

    def test_invalid_configurations_throw_dealer_error(self):
        # Empty groups
        with self.assertRaises(DealerError):
            deal_cards([], 54)

        # Group without categories
        with self.assertRaises(DealerError):
            deal_cards([{"id": "g1", "categories": [], "players": [{"id": "p1"}]}], 54)

        # Group without players
        with self.assertRaises(DealerError):
            deal_cards([{"id": "g1", "categories": [self.categories[0]], "players": []}], 54)

        # Zero or negative deck size
        with self.assertRaises(DealerError):
            deal_cards([{"id": "g1", "categories": [self.categories[0]], "players": [{"id": "p1"}]}], 0)

    def test_deck_size_smaller_than_total_players_distributes_without_starvation(self):
        """When deck_size < total_players (10 cards, 12 players), no group is starved and total equals deck_size."""
        preset_cards = [{"id": f"LLM-{i:02d}", "category": "OWASP LLM"} for i in range(1, 11)]
        groups = [
            {
                "id": "g1",
                "categories": ["OWASP LLM"],
                "players": [{"id": f"p1_{i}", "name": f"P1_{i}"} for i in range(1, 7)]
            },
            {
                "id": "g2",
                "categories": ["OWASP LLM"],
                "players": [{"id": f"p2_{i}", "name": f"P2_{i}"} for i in range(1, 7)]
            }
        ]
        result = deal_cards(groups, deck_size=10, available_cards=preset_cards, seed=42)
        self.assertEqual(result["total_dealt"], 10)
        # Verify neither group was starved to 0 cards
        g1_count = sum(len(result["player_cards"][f"p1_{i}"]) for i in range(1, 7))
        g2_count = sum(len(result["player_cards"][f"p2_{i}"]) for i in range(1, 7))
        self.assertGreater(g1_count, 0)
        self.assertGreater(g2_count, 0)
        self.assertEqual(g1_count + g2_count, 10)

    def test_forced_card_ids_mixed_int_and_str_no_duplicates(self):
        """Forced card IDs parsed as int must block duplicate dealing of string-ID cards from custom decks."""
        custom_cards = [
            {"id": str(i), "category": "CustomCat"} for i in range(1, 11)
        ]
        groups = [
            {
                "id": "g1",
                "categories": ["CustomCat"],
                "players": [{"id": "p1", "name": "Alice"}],
                "forced_card_ids": [5, "3"]
            },
            {
                "id": "g2",
                "categories": ["CustomCat"],
                "players": [{"id": "p2", "name": "Bob"}],
                "forced_card_ids": ["5"]
            }
        ]
        result = deal_cards(groups, deck_size=10, available_cards=custom_cards, seed=7)
        all_dealt = result["player_cards"]["p1"] + result["player_cards"]["p2"]
        str_ids = [str(cid) for cid in all_dealt]
        self.assertEqual(len(str_ids), len(set(str_ids)), f"Duplicate cards dealt: {all_dealt}")
        self.assertEqual(len(str_ids), 10)

    def test_dealer_fallback_pool_and_validation_errors(self):
        """Verifies fallback dealing pool for custom cards and DealerError validation paths."""
        with self.assertRaises(DealerError):
            deal_cards([], deck_size=10)
        with self.assertRaises(DealerError):
            deal_cards([{"id": "g1", "categories": ["Sec"], "players": [{"id": "p1"}]}], deck_size=0)
        with self.assertRaises(DealerError):
            deal_cards([{"id": "g1", "categories": [], "players": [{"id": "p1"}]}], deck_size=5)
        with self.assertRaises(DealerError):
            deal_cards([{"id": "g1", "categories": ["Sec"], "players": []}], deck_size=5)

        custom_cards = [
            {"id": i, "category": "Primary", "category_name": {"la": "Primaria", "en": "Primary"}}
            for i in range(1, 3)
        ] + [
            {"id": i, "category": "FallbackCat", "category_name": "FallbackCat"}
            for i in range(3, 7)
        ]
        groups = [
            {
                "id": "g1",
                "categories": ["Primary"],
                "players": [{"id": "p1", "name": "Alice"}, {"id": "p2", "name": "Bob"}],
            }
        ]
        res = deal_cards(groups, deck_size=6, seed=99, available_cards=custom_cards)
        self.assertEqual(res["total_dealt"], 6)
        self.assertGreater(res["group_stats"]["g1"].get("FallbackCat", 0), 0)

    def test_dealer_non_numeric_forced_id_and_quota_exhaustion(self):
        """Verifies non-numeric custom card IDs, already-full group quotas, and empty pool redistribution."""
        custom_cards = [
            {"id": "SEC-10", "category": "Sec", "title": "Custom Sec"},
            {"id": "SEC-11", "category": "Sec", "title": "Custom Sec 2"},
            {"id": "OPS-1", "category": "Ops", "title": "Ops Card"},
        ]
        groups = [
            {
                "id": "g1",
                "categories": ["Sec"],
                "forced_card_ids": ["SEC-10", "SEC-11"],
                "players": [{"id": "p1", "name": "Alice"}],
            },
            {
                "id": "g2",
                "categories": ["Ops"],
                "players": [{"id": "p2", "name": "Bob"}],
            },
        ]
        res = deal_cards(groups, deck_size=3, seed=7, available_cards=custom_cards)
        self.assertEqual(len(res["player_cards"]["p1"]), 2)
        self.assertEqual(len(res["player_cards"]["p2"]), 1)

        # Single group asking for more cards than available triggers pool exhaustion cleanly
        res2 = deal_cards(
            [{"id": "g1", "categories": ["Sec"], "players": [{"id": "p1"}, {"id": "p2"}]}],
            deck_size=10,
            seed=7,
            available_cards=[{"id": "SEC-10", "category": "Sec"}],
        )
        self.assertEqual(res2["total_dealt"], 1)

        # Edge cases: empty category, non-str localized category_name, short category ("AI")
        res3 = deal_cards(
            [
                {"id": "g1", "categories": ["AI"], "players": [{"id": "p1"}]},
                {"id": "g2", "categories": ["Sec"], "players": [{"id": "p2"}]},
            ],
            deck_size=1,
            seed=1,
            available_cards=[
                {"id": "A1", "category": "", "category_name": {"en": "AI", "la": 123}},
                {"id": "A2", "category": "AI"},
                {"id": "S1", "category": "Sec"},
            ],
        )
        self.assertEqual(res3["total_dealt"], 1)

        # Short unknown category (<4 chars) and forced_card_ids exceeding group quota
        res4 = deal_cards(
            [{"id": "g1", "categories": ["X"], "forced_card_ids": ["A1", "A2"], "players": [{"id": "p1"}]}],
            deck_size=1,
            seed=1,
            available_cards=[
                {"id": "A1", "category": "LongCategoryName"},
                {"id": "A2", "category": "LongCategoryName"},
            ],
        )
        self.assertEqual(len(res4["player_cards"]["p1"]), 1)

    def test_validate_groups_and_category_index_helpers(self):
        from app.dealer import (
            _build_custom_category_index,
            _calculate_group_quotas,
            _extract_card_category_keys,
            _find_card_by_id_or_obj,
            _get_category_cards,
            _validate_groups,
        )

        with self.assertRaises(DealerError) as ctx1:
            _validate_groups([], 10)
        self.assertIn("At least one group", str(ctx1.exception))

        with self.assertRaises(DealerError) as ctx2:
            _validate_groups([{"id": "g1", "categories": ["Cat"]}], 0)
        self.assertIn("Deck size must be a positive integer", str(ctx2.exception))

        with self.assertRaises(DealerError) as ctx3:
            _validate_groups([{"id": "g1", "categories": []}], 10)
        self.assertIn("has no categories", str(ctx3.exception))

        with self.assertRaises(DealerError) as ctx4:
            _validate_groups([{"id": "g1", "categories": ["Cat"], "players": []}], 10)
        self.assertIn("has no players", str(ctx4.exception))

        card = {
            "id": 1,
            "category": "Cloud Security",
            "category_name": {"la": "Securitas Nubis", "en": "Cloud Security"},
        }
        keys = _extract_card_category_keys(card)
        self.assertIn("Cloud Security", keys)
        self.assertIn("securitas nubis", keys)

        card_str_meta = {"id": 2, "category": "AI", "category_name": "Intelligentia Artificialis"}
        self.assertIn("intelligentia artificialis", _extract_card_category_keys(card_str_meta))

        idx = _build_custom_category_index([card, card_str_meta])
        self.assertIn(card, _get_category_cards("cloud", idx))
        self.assertIn(card_str_meta, _get_category_cards("intelligentia", idx))
        self.assertEqual(_get_category_cards("unknown_nonexistent_cat", idx), [])

        custom_cards = [
            {"id": "CC-1", "category": "CustomCat", "title": "C1"},
            {"id": "CC-2", "category": "OtherCat", "title": "C2"},
            {"id": "CC-3", "category": "OtherCat", "title": "C3"},
        ]
        found = _find_card_by_id_or_obj("CC-1", custom_cards)
        self.assertIsNotNone(found)
        self.assertEqual(found["id"], "CC-1")
        self.assertIsNone(_find_card_by_id_or_obj("CC-99", custom_cards))

        groups = [{"id": "g1", "categories": ["CustomCat"], "players": [{"id": "p1", "name": "P1"}]}]
        res = deal_cards(groups=groups, deck_size=2, available_cards=custom_cards, seed=42)
        self.assertEqual(len(res["player_cards"]["p1"]), 2)

        quota_groups = [
            {
                "id": "g1",
                "name": "Team 1",
                "categories": ["AI"],
                "players": [{"id": "p1"}, {"id": "p2"}],
                "forced_card_ids": ["C_1"],
            },
            {
                "id": "g2",
                "name": "Team 2",
                "categories": ["AI"],
                "players": [{"id": "p3"}],
                "forced_card_ids": ["C_2"],
            },
        ]
        quotas = _calculate_group_quotas(quota_groups, [0, 1], deck_size=7, total_players=3)
        self.assertEqual(sum(quotas.values()), 7)

        ai_cards = [
            {"id": f"C_{i}", "category": "AI", "title": f"Card {i}", "description": "Desc"}
            for i in range(1, 10)
        ]
        res_forced = deal_cards(quota_groups, deck_size=4, available_cards=ai_cards)
        dealt_ids = [cid for p_cards in res_forced["player_cards"].values() for cid in p_cards]
        self.assertIn("C_1", dealt_ids)
        self.assertIn("C_2", dealt_ids)

    def test_hand_size_variance_with_forced_cards(self):
        cards = [
            {"id": i, "category": f"Cat{i % 4}", "title": f"Card {i}", "description": "desc"}
            for i in range(25)
        ]
        groups = [
            {
                "id": "g1",
                "name": "Group 1",
                "categories": ["Cat0", "Cat1"],
                "forced_card_ids": [0, 1],
                "players": [{"id": "p1", "name": "Alice"}, {"id": "p2", "name": "Bob"}],
            }
        ]
        res = deal_cards(groups, deck_size=10, available_cards=cards)
        p1_cards = len(res["player_cards"]["p1"])
        p2_cards = len(res["player_cards"]["p2"])
        self.assertLessEqual(abs(p1_cards - p2_cards), 1)


if __name__ == "__main__":
    unittest.main()
