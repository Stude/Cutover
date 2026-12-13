"""Unit tests for built-in preset deck loading, caching, and custom card resolution."""
import unittest
from unittest.mock import MagicMock, patch

from app import presets as presets_mod
from app.cards import get_all_cards
from app.config import Config
from app.presets import (
    get_preset_deck_cards,
    get_preset_deck_response,
    get_preset_decks_metadata,
    resolve_preset_or_custom_cards,
)


class TestPresets(unittest.TestCase):
    """Tests preset metadata, card resolution, error resilience, and language checks."""

    def test_presets_metadata_and_dynamic_card_counts(self):
        meta = get_preset_decks_metadata()
        preset_ids = {m["id"] for m in meta}
        self.assertTrue({"core", "owasp_top10", "owasp_llm", "dora", "nis2"}.issubset(preset_ids))

        core_count = len(get_all_cards())
        self.assertGreater(core_count, 0)

        for entry in meta:
            pid = entry["id"]
            cards = get_preset_deck_cards(pid)
            self.assertIsNotNone(cards)
            self.assertGreater(len(cards), 0)
            self.assertEqual(len(cards), entry["card_count"])
            if pid == "core":
                self.assertEqual(len(cards), core_count)

        self.assertIsNone(get_preset_deck_cards("unknown_preset_xyz"))

    def test_preset_core_response_and_resolve_guards(self):
        orig_langs = Config.SUPPORTED_LANGUAGES
        try:
            Config.SUPPORTED_LANGUAGES = ("en",)
            core_resp, core_etag = get_preset_deck_response("core")
            self.assertEqual(core_resp["preset_id"], "core")
            self.assertTrue(core_etag.startswith('"'))

            Config.SUPPORTED_LANGUAGES = ("zz",)
            self.assertIsNone(resolve_preset_or_custom_cards({"preset_id": "owasp_llm"}, handler=None))
            self.assertIsNone(resolve_preset_or_custom_cards({"preset_id": "core"}, handler=None))
        finally:
            Config.SUPPORTED_LANGUAGES = orig_langs

        mock_handler = MagicMock()
        self.assertIsNone(resolve_preset_or_custom_cards({"custom_cards": "not_list"}, handler=mock_handler))
        self.assertEqual(resolve_preset_or_custom_cards({"custom_cards": []}, handler=mock_handler), ([], None))
        self.assertIsNone(
            resolve_preset_or_custom_cards({"custom_cards": [{} for _ in range(201)]}, handler=mock_handler)
        )

    def test_preset_missing_corrupt_and_non_list_files(self):
        orig_meta_cache = presets_mod._PRESETS_METADATA_CACHE
        orig_cards_cache = dict(presets_mod._PRESETS_CACHE)
        try:
            presets_mod._PRESETS_CACHE.clear()
            with patch("os.path.exists", return_value=False):
                self.assertIsNone(get_preset_deck_cards("owasp_llm"))

            presets_mod._PRESETS_METADATA_CACHE = None
            presets_mod._PRESETS_CACHE.clear()
            with patch("builtins.open", side_effect=OSError("io fail")):
                self.assertEqual(presets_mod._load_presets_metadata_raw(), [])
                self.assertIsNone(get_preset_deck_cards("owasp_llm"))

            presets_mod._PRESETS_METADATA_CACHE = None
            presets_mod._PRESETS_CACHE.clear()
            with patch("builtins.open", MagicMock()), patch("json.load", return_value={}):
                self.assertEqual(presets_mod._load_presets_metadata_raw(), [])
                self.assertIsNone(get_preset_deck_cards("owasp_llm"))
        finally:
            presets_mod._PRESETS_METADATA_CACHE = orig_meta_cache
            presets_mod._PRESETS_CACHE.clear()
            presets_mod._PRESETS_CACHE.update(orig_cards_cache)


if __name__ == "__main__":
    unittest.main()
