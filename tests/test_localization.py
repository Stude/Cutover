"""Unit tests for language-agnostic localization validation, startup fail-fast, and API filtering."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from app.config import Config
from app.localization import (
    filter_cards_languages,
    inspect_deck_languages,
    validate_translation_assets,
)


def _create_synthetic_app_tree(root: str, langs=("xx", "yy"), deck_langs_map=None) -> str:
    """Creates a minimal synthetic app directory tree for arbitrary language testing."""
    app_dir = os.path.join(root, "app")
    i18n_dir = os.path.join(app_dir, "static", "i18n")
    data_dir = os.path.join(app_dir, "data")
    presets_dir = os.path.join(data_dir, "presets")
    os.makedirs(i18n_dir, exist_ok=True)
    os.makedirs(presets_dir, exist_ok=True)

    for code in langs:
        with open(os.path.join(i18n_dir, f"{code}.json"), "w", encoding="utf-8") as f:
            json.dump({"nav_app_title": f"Cutover {code}", "confirm": f"OK {code}"}, f)

    with open(os.path.join(data_dir, "default_buckets.json"), "w", encoding="utf-8") as f:
        json.dump(
            [{"id": "b1", "name": {c: f"Bucket {c}" for c in langs}, "color": "#0072B2"}],
            f,
        )

    with open(os.path.join(data_dir, "avatars.json"), "w", encoding="utf-8") as f:
        json.dump(
            [
                {
                    "id": "fenrir",
                    "name": {c: f"Fenrir {c}" for c in langs},
                    "mythology": {c: f"Myth {c}" for c in langs},
                    "title": {c: f"Title {c}" for c in langs},
                    "description": {c: f"Description {c}" for c in langs},
                }
            ],
            f,
        )

    with open(os.path.join(data_dir, "facilitator_prompts.json"), "w", encoding="utf-8") as f:
        json.dump(
            {
                "sec": {
                    "prompts": {c: [f"Prompt {c}"] for c in langs},
                    "framework": {c: f"Framework {c}" for c in langs},
                }
            },
            f,
        )

    with open(os.path.join(data_dir, "sandbox_demo.json"), "w", encoding="utf-8") as f:
        json.dump(
            {
                "fallback_cards": [
                    {
                        "id": 1,
                        "category": "Sec",
                        "category_name": {c: f"Cat {c}" for c in langs},
                        "title": {c: f"Title {c}" for c in langs},
                        "description": {c: f"Desc {c}" for c in langs},
                    }
                ],
                "buckets": [{"id": "b1", "name": {c: f"Bucket {c}" for c in langs}}],
            },
            f,
        )

    with open(os.path.join(presets_dir, "presets_metadata.json"), "w", encoding="utf-8") as f:
        json.dump(
            [
                {
                    "id": "core",
                    "name": {c: f"Core {c}" for c in langs},
                    "description": {c: f"Core desc {c}" for c in langs},
                    "badge": {c: f"Std {c}" for c in langs},
                    "card_count": 1,
                },
                {
                    "id": "extra",
                    "filename": "extra.json",
                    "name": {c: f"Extra {c}" for c in langs},
                    "description": {c: f"Extra desc {c}" for c in langs},
                    "badge": {c: f"Ext {c}" for c in langs},
                    "card_count": 1,
                },
            ],
            f,
        )

    core_langs = (deck_langs_map or {}).get("core", langs)
    with open(os.path.join(data_dir, "cards.json"), "w", encoding="utf-8") as f:
        json.dump(
            [
                {
                    "id": 1,
                    "category": "Sec",
                    "category_name": {c: f"Cat {c}" for c in core_langs},
                    "title": {c: f"Core Card {c}" for c in core_langs},
                    "description": {c: f"Core Desc {c}" for c in core_langs},
                }
            ],
            f,
        )

    extra_langs = (deck_langs_map or {}).get("extra", langs)
    with open(os.path.join(presets_dir, "extra.json"), "w", encoding="utf-8") as f:
        json.dump(
            [
                {
                    "id": 100,
                    "category": "Extra",
                    "category_name": {c: f"Extra Cat {c}" for c in extra_langs},
                    "title": {c: f"Extra Card {c}" for c in extra_langs},
                    "description": {c: f"Extra Desc {c}" for c in extra_langs},
                }
            ],
            f,
        )
    return app_dir


class TestLocalizationValidation(unittest.TestCase):
    """Tests language-agnostic translation checks, filtering, and startup fail-fast."""

    def test_synthetic_languages_pass_without_builtin_locales(self):
        with tempfile.TemporaryDirectory() as tmp:
            app_dir = _create_synthetic_app_tree(tmp, langs=("xx", "yy"))
            warnings = validate_translation_assets(("xx", "yy"), app_dir=app_dir)
            self.assertEqual(warnings, [])

    def test_partial_deck_coverage_warns_when_another_deck_covers_language(self):
        with tempfile.TemporaryDirectory() as tmp:
            app_dir = _create_synthetic_app_tree(
                tmp,
                langs=("xx", "yy"),
                deck_langs_map={"core": ("xx",), "extra": ("xx", "yy")},
            )
            warnings = validate_translation_assets(("xx", "yy"), app_dir=app_dir)
            self.assertEqual(len(warnings), 1)
            self.assertIn("core", warnings[0])
            self.assertIn("yy", warnings[0])

    def test_missing_ui_locale_or_auxiliary_or_deck_raises_value_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            app_dir = _create_synthetic_app_tree(tmp, langs=("xx",))
            with self.assertRaises(ValueError) as ctx:
                validate_translation_assets(("xx", "zz"), app_dir=app_dir)
            msg = str(ctx.exception)
            self.assertIn("zz.json", msg)
            self.assertIn("default_buckets.json", msg)
            self.assertIn("avatars.json", msg)
            self.assertIn("facilitator_prompts.json", msg)
            self.assertIn("sandbox_demo.json", msg)
            self.assertIn("presets_metadata.json", msg)

        with tempfile.TemporaryDirectory() as tmp:
            app_dir = _create_synthetic_app_tree(
                tmp,
                langs=("xx", "yy"),
                deck_langs_map={"core": ("xx",), "extra": ("xx",)},
            )
            with self.assertRaises(ValueError) as ctx:
                validate_translation_assets(("xx", "yy"), app_dir=app_dir)
            self.assertIn("No complete built-in card deck", str(ctx.exception))

    def test_invalid_json_in_ui_locale_fails_fast(self):
        with tempfile.TemporaryDirectory() as tmp:
            app_dir = _create_synthetic_app_tree(tmp, langs=("xx",))
            bad_locale = os.path.join(app_dir, "static", "i18n", "xx.json")
            with open(bad_locale, "w", encoding="utf-8") as f:
                f.write("{invalid json")
            with self.assertRaises(ValueError) as ctx:
                validate_translation_assets(("xx",), app_dir=app_dir)
            self.assertIn("Invalid JSON", str(ctx.exception))

    def test_config_validate_fails_on_missing_translation_files(self):
        with mock.patch.multiple(Config, SUPPORTED_LANGUAGES=("zz",), DEFAULT_LANGUAGE="zz"):
            with self.assertRaises(ValueError) as ctx:
                Config.validate()
            self.assertIn("zz.json", str(ctx.exception))

    def test_inspect_and_filter_deck_languages(self):
        cards = [
            {
                "id": 1,
                "category": "Sec",
                "category_name": {"en": "Security", "la": "Securitas", "zz": "Unsupported"},
                "title": {"en": "Leak", "la": "Effluvium", "zz": "Unsupported"},
                "description": {"en": "Desc EN", "la": "Descriptio LA", "zz": "Unsupported"},
            }
        ]
        filtered = filter_cards_languages(cards, ("en", "la"))
        self.assertEqual(set(filtered[0]["title"].keys()), {"en", "la"})
        self.assertNotIn("zz", filtered[0]["title"])

        ok_summary = inspect_deck_languages(cards, ("en", "la"))
        self.assertTrue(ok_summary["is_compatible"])
        self.assertEqual(ok_summary["available_languages"], ["en", "la"])
        self.assertEqual(ok_summary["missing_languages"], [])

        partial_summary = inspect_deck_languages(cards, ("en", "la", "xx"))
        self.assertTrue(partial_summary["is_compatible"])
        self.assertEqual(partial_summary["missing_languages"], ["xx"])

        none_summary = inspect_deck_languages(cards, ("xx", "yy"))
        self.assertFalse(none_summary["is_compatible"])
        self.assertEqual(none_summary["available_languages"], [])

        neutral = [{"id": 1, "category": "Sec", "title": "Plain", "description": "Text"}]
        neutral_summary = inspect_deck_languages(neutral, ("la",))
        self.assertTrue(neutral_summary["is_language_neutral"])
        self.assertTrue(neutral_summary["is_compatible"])

    def test_server_startup_exits_nonzero_when_translation_files_missing(self):
        env = dict(os.environ)
        env["SUPPORTED_LANGUAGES"] = "zz"
        env["DEFAULT_LANGUAGE"] = "zz"
        proc = subprocess.run(
            [sys.executable, "-B", "-m", "app.main"],
            env=env,
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("zz.json", proc.stderr)

    def test_localization_malformed_inputs_and_empty_decks(self):
        """Verifies localization helpers and asset validators handle malformed types and empty dicts/lists."""
        from app.localization import (
            _filter_default_category_item,
            filter_card_languages,
            _is_card_valid_for_lang,
            validate_translation_assets,
        )

        self.assertEqual(_filter_default_category_item("raw_cat", ("en",)), "raw_cat")
        self.assertEqual(filter_card_languages({"id": 1, "title": "T"}, ("en",))["title"], "T")
        self.assertFalse(
            _is_card_valid_for_lang({"id": 1, "title": {"en": 123}, "description": {"en": "D"}}, "en", True)
        )
        self.assertTrue(_is_card_valid_for_lang("not_a_dict", "en", True))
        self.assertFalse(
            _is_card_valid_for_lang({"id": 1, "title": {"en": "T"}, "description": {"en": ""}}, "en", True)
        )

        with tempfile.TemporaryDirectory() as tmp:
            app_dir = _create_synthetic_app_tree(tmp, langs=("xx",))
            # Empty UI locale {}
            with open(os.path.join(app_dir, "static", "i18n", "xx.json"), "w", encoding="utf-8") as f:
                f.write("{}")
            # Non-dict auxiliary item and non-dict facilitator prompt entry
            with open(os.path.join(app_dir, "data", "default_buckets.json"), "w", encoding="utf-8") as f:
                f.write('["not_an_object"]')
            with open(os.path.join(app_dir, "data", "facilitator_prompts.json"), "w", encoding="utf-8") as f:
                f.write('{"Sec": "not_an_object"}')
            # Empty built-in deck []
            with open(os.path.join(app_dir, "data", "cards.json"), "w", encoding="utf-8") as f:
                f.write("[]")

            with self.assertRaises(ValueError) as ctx:
                validate_translation_assets(("xx",), app_dir=app_dir)
            msg = str(ctx.exception)
            self.assertIn("non-empty JSON object", msg)
            self.assertIn("default_buckets.json[0] must be an object", msg)
            self.assertIn("facilitator_prompts.json['Sec'] must be an object", msg)
            self.assertIn("non-empty JSON list", msg)

        from app.localization import filter_card_languages, filter_cards_languages
        self.assertEqual(filter_cards_languages([{"id": "c1"}], ["en"]), [{"id": "c1"}])
        self.assertEqual(filter_card_languages({"id": 1}, ["en"]), {"id": 1})
        self.assertEqual(filter_card_languages({"id": 2, "framework_map": "   "}, ["en"])["id"], 2)

    def test_low_level_localization_validators_and_mapping_fallbacks(self):
        from app.localization import (
            _inspect_single_built_in_deck,
            _validate_facilitator_prompts_asset,
            _validate_ui_locale_files,
            filter_localized_mapping,
        )

        self.assertEqual(filter_localized_mapping("raw", ["en"]), "raw")
        self.assertEqual(filter_localized_mapping({"xx": "Salve"}, ["en"]), {})

        with tempfile.TemporaryDirectory() as tmp:
            errors = []
            _validate_ui_locale_files(["en"], tmp, errors)
            self.assertTrue(errors)

            i18n_dir = os.path.join(tmp, "static", "i18n")
            os.makedirs(i18n_dir, exist_ok=True)
            with open(os.path.join(i18n_dir, "en.json"), "w", encoding="utf-8") as f:
                json.dump({"hello": "  "}, f)
            errors2 = []
            _validate_ui_locale_files(["en"], tmp, errors2)
            self.assertTrue(errors2)

            p_errors = []
            _validate_facilitator_prompts_asset({}, ["en"], p_errors)
            self.assertTrue(p_errors)

            d_errors = []
            d_warnings = []
            _inspect_single_built_in_deck("test_deck", os.path.join(tmp, "missing.json"), ["en"], d_errors, d_warnings)
            self.assertTrue(d_errors)


if __name__ == "__main__":
    unittest.main()
