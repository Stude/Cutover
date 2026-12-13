"""Unit tests for card loading and multilingual dataset integrity."""
import json
import os
import unittest
from app.cards import load_cards, get_all_cards, get_categories, get_card_by_id, get_cards_by_category
from app.config import Config
from scripts.validate_deck import validate_deck


class TestCards(unittest.TestCase):
    def setUp(self):
        load_cards()

    def test_total_cards_matches_dataset_and_passes_validation(self):
        base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        cards_json_path = os.path.join(base_dir, "app", "data", "cards.json")
        with open(cards_json_path, "r", encoding="utf-8") as f:
            raw_cards = json.load(f)
        cards = get_all_cards()
        self.assertGreater(len(cards), 0, "Core deck must not be empty")
        self.assertEqual(len(cards), len(raw_cards), "Loaded cards must match app/data/cards.json")
        self.assertTrue(validate_deck(cards_json_path, verbose=False), "Core deck failed validate_deck")

    def test_categories_cover_all_cards(self):
        cards = get_all_cards()
        categories = get_categories()
        self.assertGreater(len(categories), 0, "Core deck must define at least one category")
        expected_cats = {c["category"] for c in cards}
        self.assertEqual(set(categories), expected_cats)
        total_by_cat = 0
        for cat in categories:
            cards_in_cat = get_cards_by_category(cat)
            self.assertGreater(len(cards_in_cat), 0, f"Category {cat} must contain at least one card")
            total_by_cat += len(cards_in_cat)
        self.assertEqual(total_by_cat, len(cards))

    def test_all_cards_have_unique_ids_multilingual_content_and_images(self):
        base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        cards = get_all_cards()
        seen_ids = set()
        for c in cards:
            cid = c.get("id")
            self.assertIsInstance(cid, int)
            self.assertGreater(cid, 0)
            self.assertNotIn(cid, seen_ids, f"Duplicate card ID detected: {cid}")
            seen_ids.add(cid)

            for lang in Config.SUPPORTED_LANGUAGES:
                title_val = c.get("title", {}).get(lang, "")
                self.assertGreater(len(title_val), 0, f"Card #{cid} missing '{lang}' title")

                desc_val = c.get("description", {}).get(lang, "")
                self.assertGreater(len(desc_val), 10, f"Card #{cid} missing '{lang}' description")

            # Verify image file exists on disk (supports .png and migrated .webp)
            img_url = c.get("image_url", "")
            img_filename = os.path.basename(img_url) if img_url else f"card_{cid:03d}.webp"
            img_path = os.path.join(base_dir, "card_assets", "images", img_filename)
            self.assertTrue(os.path.exists(img_path), f"Illustration image missing: {img_path}")

    def test_card_by_id_lookup(self):
        first_card = get_all_cards()[0]
        looked_up = get_card_by_id(first_card["id"])
        self.assertIsNotNone(looked_up)
        self.assertEqual(looked_up["id"], first_card["id"])
        self.assertEqual(looked_up["category"], first_card["category"])

        c_none = get_card_by_id(999999)
        self.assertIsNone(c_none)

    def test_cards_by_category(self):
        first_cat = get_categories()[0]
        cat_cards = get_cards_by_category(first_cat)
        self.assertGreater(len(cat_cards), 0)
        # Test localized category alias lookup dynamically from card metadata
        alt_lang = next((lang for lang in Config.SUPPORTED_LANGUAGES if lang != "en"), "en")
        alt_cat_name = cat_cards[0]["category_name"][alt_lang]
        cat_cards_alt = get_cards_by_category(alt_cat_name)
        self.assertEqual(len(cat_cards_alt), len(cat_cards))
        self.assertEqual([c["id"] for c in cat_cards], [c["id"] for c in cat_cards_alt])

    def test_multilingual_categories_support(self):
        cats_en = get_categories(lang="en")
        self.assertGreater(len(cats_en), 0)

        alt_lang = next((lang for lang in Config.SUPPORTED_LANGUAGES if lang != "en"), "en")
        cats_alt = get_categories(lang=alt_lang)
        self.assertEqual(len(cats_alt), len(cats_en))

        cards = get_all_cards()
        for c in cards:
            cid = c.get("id")
            cat_name = c.get("category_name", {})
            for lang in Config.SUPPORTED_LANGUAGES:
                self.assertIn(lang, cat_name, f"Card #{cid} missing '{lang}' category_name")
                self.assertGreater(len(cat_name[lang]), 0)

    def test_custom_deck_templates_validation(self):
        """Verify that the official custom deck examples in examples/ are valid."""
        base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        json_template = os.path.join(base_dir, "examples", "custom_deck_template.json")
        csv_template = os.path.join(base_dir, "examples", "custom_deck_template.csv")

        self.assertTrue(os.path.exists(json_template), f"Missing {json_template}")
        self.assertTrue(os.path.exists(csv_template), f"Missing {csv_template}")

        self.assertTrue(validate_deck(json_template, verbose=False), "JSON custom deck template failed validation")
        self.assertTrue(validate_deck(csv_template, verbose=False), "CSV custom deck template failed validation")

    def test_categories_fallback_fuzzy_matching_and_deepcopy_immutability(self):
        from app.cards import _find_core_cards_by_category, get_cards_catalog_response

        en_cats = get_categories("en")
        alt_lang = next((lang for lang in Config.SUPPORTED_LANGUAGES if lang != "en"), "en")
        alt_cats = get_categories(alt_lang)
        self.assertEqual(len(alt_cats), len(en_cats))
        self.assertNotEqual(alt_cats, en_cats)

        cat_resp, etag = get_cards_catalog_response()
        self.assertEqual(len(cat_resp["categories"]), len(en_cats))
        self.assertTrue(etag.startswith('"'))

        # Partial and case-insensitive category matching using dynamic category token (>= 4 chars)
        first_cat = en_cats[0]
        token = next(w for w in first_cat.split() if len(w) >= 4)
        self.assertGreater(len(_find_core_cards_by_category(token)), 0)
        self.assertEqual(_find_core_cards_by_category("ab"), [])
        self.assertGreater(len(get_cards_by_category(first_cat.lower())), 0)
        self.assertEqual(_find_core_cards_by_category("NonexistentXYZ"), [])
        self.assertEqual(get_cards_by_category("Totally Nonexistent Category"), [])

        cats_default = get_categories(None)
        self.assertEqual(len(cats_default), len(en_cats))

        # Language fallback to Config.DEFAULT_LANGUAGE for arbitrary unsupported language
        orig_langs = Config.SUPPORTED_LANGUAGES
        orig_def = Config.DEFAULT_LANGUAGE
        try:
            self.assertEqual(get_categories("de"), en_cats)
            Config.SUPPORTED_LANGUAGES = (alt_lang, "en")
            Config.DEFAULT_LANGUAGE = alt_lang
            self.assertEqual(get_categories("de"), get_categories(alt_lang))
        finally:
            Config.SUPPORTED_LANGUAGES = orig_langs
            Config.DEFAULT_LANGUAGE = orig_def

        # get_all_cards returns an independent deep copy
        c1 = get_all_cards()
        c1[0]["title"] = "MUTATED_TEST_TITLE"
        self.assertNotEqual(get_all_cards()[0]["title"], "MUTATED_TEST_TITLE")

    def test_resolve_card_image_url_prefers_existing_webp(self):
        import tempfile
        from app.cards import apply_preferred_webp_urls, resolve_card_image_url

        with tempfile.TemporaryDirectory() as tmp_dir:
            with open(os.path.join(tmp_dir, "card_001.webp"), "wb") as f:
                f.write(b"RIFFwebp")

            self.assertEqual(
                resolve_card_image_url("/card_assets/images/card_001.png", images_dir=tmp_dir),
                "/card_assets/images/card_001.webp",
            )
            self.assertEqual(
                resolve_card_image_url("/card_assets/images/card_002.png", images_dir=tmp_dir),
                "/card_assets/images/card_002.png",
            )
            self.assertEqual(
                resolve_card_image_url("/card_assets/images/../evil.png", images_dir=tmp_dir),
                "/card_assets/images/../evil.png",
            )
            self.assertEqual(
                resolve_card_image_url("https://example.com/card.png", images_dir=tmp_dir),
                "https://example.com/card.png",
            )

            cards = [
                {"id": 1, "image_url": "/card_assets/images/card_001.png"},
                {"id": 2, "image_url": "/card_assets/images/card_002.png"},
            ]
            apply_preferred_webp_urls(cards, images_dir=tmp_dir)
            self.assertEqual(cards[0]["image_url"], "/card_assets/images/card_001.webp")
            self.assertEqual(cards[1]["image_url"], "/card_assets/images/card_002.png")

    def test_lazy_loading_invalid_ids_and_corrupt_metadata_guards(self):
        from unittest.mock import MagicMock, patch
        import app.cards as cards_mod

        expected_count = len(get_all_cards())
        expected_cats = len(get_categories("en"))
        first_card = get_all_cards()[0]
        first_id = str(first_card["id"])
        first_cat = first_card["category"]

        # Non-ASCII, oversized, negative, and missing card IDs
        self.assertIsNone(get_card_by_id("²"))
        self.assertIsNone(get_card_by_id("9" * 5000))
        self.assertIsNone(get_card_by_id(-999999))
        self.assertIsNone(get_card_by_id("missing_id_9999"))
        self.assertIsNone(cards_mod.get_filtered_card_by_id(999999))
        self.assertEqual(cards_mod.parse_ascii_int_id("42"), 42)
        self.assertIsInstance(cards_mod._extract_category_names({"category": "Sec"}), dict)
        self.assertEqual(
            cards_mod._resolve_category_label({"id": "Custom", "name": {"de": "Deutsch"}}, "en"),
            "Custom",
        )

        # Lazy reloads when module caches are cleared
        try:
            cards_mod._CARDS = []
            cards_mod._CATEGORIES = []
            cards_mod._CARDS_BY_ID = {}
            cards_mod._CARDS_BY_CATEGORY = {}
            self.assertEqual(len(cards_mod.get_all_cards()), expected_count)
            cards_mod._CARDS = []
            cards_mod._CATEGORIES = []
            self.assertEqual(len(cards_mod.get_categories("en")), expected_cats)
            cards_mod._CARDS = []
            cards_mod._CARDS_BY_ID = {}
            self.assertIsNotNone(cards_mod.get_card_by_id(first_id))

            with patch.object(cards_mod, "_CARDS", []):
                self.assertGreater(cards_mod.get_cards_count(), 0)
            with patch.object(cards_mod, "_CARDS", []):
                self.assertGreater(len(cards_mod.get_all_cards()), 0)
            with patch.object(cards_mod, "_CARDS", []):
                self.assertIsNotNone(cards_mod.get_card_by_id(first_card["id"]))
            with patch.object(cards_mod, "_CARDS", []):
                self.assertGreater(len(cards_mod.get_categories()), 0)
            with patch.object(cards_mod, "_CARDS", []):
                self.assertGreater(len(cards_mod.get_cards_by_category(first_cat)), 0)

            cards_mod._CARDS = []
            cards_mod._CARDS_BY_CATEGORY = {}
            self.assertEqual(cards_mod.get_cards_by_category("ab"), [])

            # Missing cards.json raises FileNotFoundError
            with patch.object(cards_mod, "_CARDS", []), patch("os.path.exists", return_value=False):
                with self.assertRaises(FileNotFoundError):
                    cards_mod.load_cards()

            # Invalid JSON root types raise ValueError for category_meta, prompts, and sandbox_demo
            cards_mod._CATEGORY_META = {}
            cards_mod._FACILITATOR_PROMPTS = {}
            cards_mod._SANDBOX_DEMO = {}
            with patch("builtins.open", MagicMock()), patch("json.load", return_value=[]):
                with self.assertRaises(ValueError):
                    cards_mod.get_category_meta()
                with self.assertRaises(ValueError):
                    cards_mod.get_facilitator_prompts()
                with self.assertRaises(ValueError):
                    cards_mod.get_sandbox_demo()
            with patch("builtins.open", MagicMock()), patch("json.load", return_value={"Sec": "bad_entry"}):
                self.assertEqual(cards_mod.get_facilitator_prompts(), {"Sec": "bad_entry"})
        finally:
            cards_mod._CARDS = []
            cards_mod._CATEGORIES = []
            cards_mod._CARDS_BY_ID = {}
            cards_mod._CARDS_BY_CATEGORY = {}
            cards_mod._CATALOG_CACHE = None
            cards_mod._CATEGORY_META = {}
            cards_mod._FACILITATOR_PROMPTS = {}
            cards_mod._SANDBOX_DEMO = {}
            cards_mod.load_cards()


if __name__ == "__main__":
    unittest.main()
