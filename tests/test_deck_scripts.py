"""Unit tests for deck validation and CSV-to-JSON card generation scripts."""
import csv
import json
import os
import tempfile
import unittest
from unittest.mock import patch

from scripts import generate_cards_json, validate_deck
from scripts.validate_deck import (
    _check_deck_balance,
    _print_validation_results,
    _validate_description,
    _validate_image_url,
    _validate_title,
    parse_deck_file,
    validate_card_dict,
)


class TestValidateDeckScript(unittest.TestCase):
    """Tests schema rules, parsing, diagnostics, and URL checks in scripts/validate_deck.py."""

    def test_validate_title_and_description_rules(self):
        errs, warns = [], []
        _validate_title("", 1, "c1", errs)
        self.assertTrue(any("Missing 'title'" in e for e in errs))

        errs.clear()
        _validate_title(123, 1, "c1", errs)
        self.assertEqual(len(errs), 1)

        errs.clear()
        _validate_title({"other": "Text"}, 1, "c1", errs)
        self.assertTrue(any("must contain at least one configured language" in e for e in errs))

        errs.clear()
        _validate_description({"en": "Short"}, 1, "c1", errs, warns)
        self.assertTrue(any("Very short description" in w for w in warns))

    def test_validate_card_dict_missing_fields_and_deck_balance(self):
        errs, _ = validate_card_dict({}, 1)
        self.assertTrue(any("Missing 'id'" in e for e in errs))
        self.assertTrue(any("Missing or empty 'category'" in e for e in errs))

        self.assertGreater(len(validate_card_dict({"title": {"en": ""}, "description": {"en": ""}}, 0)), 0)
        errs_empty_id, _ = validate_card_dict({"id": "", "category": "Sec", "title": "T", "description": "D"}, 0)
        self.assertTrue(errs_empty_id)

        warns = []
        _check_deck_balance(total_cards=5, total_categories=2, warnings=warns)
        self.assertEqual(len(warns), 2)

    def test_parse_deck_file_formats_and_errors(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            json_file = os.path.join(tmp_dir, "test.json")
            with open(json_file, "w", encoding="utf-8") as f:
                json.dump([{"id": 1, "category": "Sec", "title": "T", "description": "D"}], f)
            self.assertEqual(len(parse_deck_file(json_file)), 1)

            csv_file = os.path.join(tmp_dir, "test.csv")
            with open(csv_file, "w", encoding="utf-8") as f:
                f.write("id,category,title,description\n1,Sec,T,D\n")
            self.assertEqual(len(parse_deck_file(csv_file)), 1)

            bad_json = os.path.join(tmp_dir, "bad.json")
            with open(bad_json, "w", encoding="utf-8") as f:
                f.write("{bad")
            with self.assertRaises(ValueError):
                parse_deck_file(bad_json)

            txt_file = os.path.join(tmp_dir, "test.txt")
            with open(txt_file, "w", encoding="utf-8") as f:
                f.write("text")
            with self.assertRaises(ValueError):
                parse_deck_file(txt_file)

            with self.assertRaises(FileNotFoundError):
                parse_deck_file(os.path.join(tmp_dir, "nonexistent.json"))

    def test_validate_deck_diagnostics_duplicates_and_empty_decks(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            valid_file = os.path.join(tmp_dir, "valid.json")
            with open(valid_file, "w", encoding="utf-8") as f:
                json.dump(
                    [
                        {"id": 1, "category": "Sec", "title": "T1", "description": "D1"},
                        {"id": 2, "category": "Sec", "title": "T2", "description": "D2"},
                        {"id": 3, "category": "AI", "title": "T3", "description": "D3"},
                    ],
                    f,
                )
            with patch("builtins.print"):
                self.assertTrue(validate_deck.validate_deck(valid_file, verbose=True))

            dup_file = os.path.join(tmp_dir, "dup.json")
            with open(dup_file, "w", encoding="utf-8") as f:
                json.dump(
                    [
                        {"id": 1, "category": "Sec", "title": "T1", "description": "D1"},
                        {"id": 1, "category": "Sec", "title": "T2", "description": "D2"},
                    ],
                    f,
                )
            with patch("builtins.print"):
                self.assertFalse(validate_deck.validate_deck(dup_file, verbose=True))

            bad_cards_json = os.path.join(tmp_dir, "bad_cards.json")
            with open(bad_cards_json, "w", encoding="utf-8") as f:
                json.dump([{"id": "", "category": "", "title": "", "description": ""}], f)
            with patch("builtins.print"):
                self.assertFalse(validate_deck.validate_deck(bad_cards_json, verbose=True))

            obj_json = os.path.join(tmp_dir, "obj.json")
            with open(obj_json, "w", encoding="utf-8") as f:
                f.write("{}")
            self.assertFalse(validate_deck.validate_deck(obj_json, verbose=False))

            empty_file = os.path.join(tmp_dir, "empty.json")
            with open(empty_file, "w", encoding="utf-8") as f:
                json.dump([], f)
            self.assertFalse(validate_deck.validate_deck(empty_file, verbose=False))
            with patch("builtins.print"):
                self.assertFalse(validate_deck.validate_deck(empty_file, verbose=True))

            bad_file = os.path.join(tmp_dir, "bad.txt")
            with open(bad_file, "w", encoding="utf-8") as f:
                f.write("not a json or csv")
            with patch("builtins.print"):
                self.assertFalse(validate_deck.validate_deck(bad_file, verbose=True))

            with patch("builtins.print"):
                _print_validation_results(
                    total_cards=1,
                    category_counts={"Sec": 1},
                    warnings=[f"Warn {i}" for i in range(18)],
                    errors=[f"Err {i}" for i in range(25)],
                )

    def test_validate_image_url_security_and_warnings(self):
        errs, warns = [], []
        _validate_image_url("/card_assets/images/../../evil.png", 1, 1, errs, warns)
        self.assertTrue(any("path traversal" in e for e in errs))

        errs.clear()
        _validate_image_url("/unsafe/path/test.png", 1, 1, errs, warns)
        self.assertTrue(any("must point to" in e for e in errs))

        errs.clear()
        _validate_image_url("/static/../secret.png", 1, 1, errs, warns)
        self.assertTrue(errs)

        errs.clear()
        warns.clear()
        _validate_image_url("   ", 1, 1, errs, warns)
        _validate_image_url("https://evil.example.com/x.png", 1, 1, errs, warns)
        _validate_image_url("https://example.com/x.png", 1, 1, errs, warns)
        _validate_image_url("data:image/png;base64,abc", 1, 1, errs, warns)
        _validate_image_url("relative/img.png", 1, 1, errs, warns)
        self.assertGreaterEqual(len(errs), 2)
        self.assertGreaterEqual(len(warns), 2)

        errs.clear()
        _validate_image_url("/card_assets/images/valid.webp", 1, 1, errs, warns)
        _validate_image_url("/card_assets/images/ok.webp", 1, 1, errs, None)
        _validate_image_url("https://example.com/ok.png", 1, 1, errs, None)
        self.assertEqual(len(errs), 0)

        for bad_url in (
            "javascript:alert(1)",
            "file:///etc/passwd",
            "/card_assets/images/evil.html",
        ):
            errs.clear()
            _validate_image_url(bad_url, 1, 1, errs, warns)
            self.assertTrue(errs, f"Expected error for {bad_url!r}")

    def test_validate_deck_security_limits_category_name_and_monolingual_csv(self):
        self.assertTrue(any("JSON object" in e for e in validate_card_dict("not_a_dict", 1)[0]))
        for bad_id in (True, "__proto__", "constructor", "prototype"):
            errs, _ = validate_card_dict(
                {"id": bad_id, "category": "Sec", "title": "T", "description": "Valid description."},
                1,
                languages=("en",),
            )
            self.assertTrue(errs, f"Expected error for id={bad_id!r}")

        cat_errs, _ = validate_card_dict(
            {
                "id": 1,
                "category": "Sec",
                "category_name": {"de": "Sicherheit"},
                "title": {"en": "T"},
                "description": {"en": "Valid description."},
            },
            1,
            languages=("en",),
        )
        self.assertTrue(any("category_name" in e for e in cat_errs))

        with tempfile.TemporaryDirectory() as tmp_dir:
            non_dict_json = os.path.join(tmp_dir, "nondict.json")
            with open(non_dict_json, "w", encoding="utf-8") as f:
                json.dump(["str_item"], f)
            self.assertFalse(validate_deck.validate_deck(non_dict_json, verbose=False))

            oversized_json = os.path.join(tmp_dir, "oversized.json")
            with open(oversized_json, "w", encoding="utf-8") as f:
                oversized_cards = [
                    {"id": i, "category": "Sec", "title": f"T{i}", "description": "Valid description."}
                    for i in range(1, 502)
                ]
                json.dump(oversized_cards, f)
            self.assertFalse(validate_deck.validate_deck(oversized_json, verbose=False))

            mono_csv = os.path.join(tmp_dir, "mono_la.csv")
            with open(mono_csv, "w", encoding="utf-8") as f:
                f.write("id,category,title,description\n1,Securitas,Titulus,Descriptio satis longa pro probatione.\n")
            self.assertTrue(validate_deck.validate_deck(mono_csv, verbose=False, languages=("la",)))


class TestGenerateCardsJsonScript(unittest.TestCase):
    """Tests CSV parsing and cards.json generation in scripts/generate_cards_json.py."""

    def test_generate_cards_json_multilingual_and_extensions(self):
        self.assertEqual(generate_cards_json._detect_languages(["Title_EN", "Title_EN", "Title_LA"]), ["en", "la"])

        with tempfile.TemporaryDirectory() as tmp_dir:
            csv_path = os.path.join(tmp_dir, "sample.csv")
            out_json = os.path.join(tmp_dir, "cards.json")
            with open(csv_path, "w", encoding="utf-8") as f:
                f.write(
                    "ID,Category,Category_LA,Category_EN,Title_LA,Title_EN,"
                    "Description_LA,Description_EN,Image_Prompt\n"
                    "1,Sec,Securitas,Security,Clavis,Key,Descriptio LA,Desc EN,Prompt\n"
                )
            with patch("builtins.print"):
                generate_cards_json.generate_cards_json(csv_path=csv_path, out_path=out_json)
            self.assertTrue(os.path.exists(out_json))
            with open(out_json, "rb") as f:
                self.assertTrue(f.read().endswith(b"\n"))
            with open(out_json, "r", encoding="utf-8") as f:
                data = json.load(f)
            self.assertEqual(len(data), 1)
            self.assertEqual(data[0]["id"], 1)
            self.assertEqual(data[0]["title"]["la"], "Clavis")

            # BOM-prefixed CSV without 'en' column uses Category cleanly
            bom_csv = os.path.join(tmp_dir, "bom_la.csv")
            with open(bom_csv, "wb") as f:
                f.write(
                    b"\xef\xbb\xbfID,Category,Category_LA,Title_LA,Description_LA,Image_Prompt\n"
                    b"7,Securitas,Securitas,Clavis,Descriptio LA,Prompt\n"
                )
            bom_out = os.path.join(tmp_dir, "bom_out.json")
            with patch("builtins.print"):
                bom_cards = generate_cards_json.generate_cards_json(csv_path=bom_csv, out_path=bom_out)
            self.assertEqual(bom_cards[0]["category"], "Securitas")

            # Custom png extension and nested output directory creation
            nested_out = os.path.join(tmp_dir, "app", "data", "cards.json")
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                writer = csv.writer(f)
                writer.writerow(["ID", "Category", "Title_EN", "Description_EN", "Image_Prompt"])
                writer.writerow(["1", "Access", "Test", "Valid description", "prompt"])
            with patch("builtins.print"):
                cards = generate_cards_json.generate_cards_json(csv_path=csv_path, out_path=nested_out, img_ext="png")
            self.assertTrue(os.path.isfile(nested_out))
            self.assertEqual(cards[0]["image_url"], "/card_assets/images/card_001.png")

            # Format 'auto' resolves to existing .webp or fallback, and explicit 'webp' uses .webp
            auto_out = os.path.join(tmp_dir, "auto_out.json")
            with patch("builtins.print"):
                auto_cards = generate_cards_json.generate_cards_json(
                    csv_path=csv_path, out_path=auto_out, img_ext="auto"
                )
            self.assertEqual(auto_cards[0]["image_url"], "/card_assets/images/card_001.webp")

            webp_out = os.path.join(tmp_dir, "webp_out.json")
            with patch("builtins.print"):
                webp_cards = generate_cards_json.generate_cards_json(
                    csv_path=csv_path, out_path=webp_out, img_ext="webp"
                )
            self.assertEqual(webp_cards[0]["image_url"], "/card_assets/images/card_001.webp")

    def test_generate_cards_json_error_paths(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            out_path = os.path.join(tmp_dir, "out.json")
            with self.assertRaises(FileNotFoundError):
                generate_cards_json.generate_cards_json(os.path.join(tmp_dir, "nope.csv"), out_path)

            csv_path = os.path.join(tmp_dir, "incomplete.csv")
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                writer = csv.writer(f)
                writer.writerow(["ID", "Category", "Title_EN", "Description_EN", "Image_Prompt"])
                writer.writerow(["2", "Access", "Test", "", "prompt"])
            with self.assertRaises(ValueError):
                generate_cards_json.generate_cards_json(csv_path=csv_path, out_path=out_path)

            no_lang_csv = os.path.join(tmp_dir, "no_lang.csv")
            with open(no_lang_csv, "w", encoding="utf-8", newline="") as f:
                csv.writer(f).writerow(["ID", "Category", "Image_Prompt"])
            with self.assertRaises(ValueError):
                generate_cards_json.generate_cards_json(csv_path=no_lang_csv, out_path=out_path)

            empty_title_csv = os.path.join(tmp_dir, "empty_title.csv")
            with open(empty_title_csv, "w", encoding="utf-8", newline="") as f:
                w = csv.writer(f)
                w.writerow(["ID", "Category", "Title_EN", "Description_EN", "Image_Prompt"])
                w.writerow(["2", "Access", "", "Valid description", "prompt"])
            with self.assertRaises(ValueError):
                generate_cards_json.generate_cards_json(csv_path=empty_title_csv, out_path=out_path)

            dup_id_csv = os.path.join(tmp_dir, "dup_id.csv")
            with open(dup_id_csv, "w", encoding="utf-8", newline="") as f:
                w = csv.writer(f)
                w.writerow(["ID", "Category", "Title_EN", "Description_EN", "Image_Prompt"])
                w.writerow(["2", "Access", "T1", "Desc 1", "prompt"])
                w.writerow(["2", "Access", "T2", "Desc 2", "prompt"])
            with self.assertRaises(ValueError):
                generate_cards_json.generate_cards_json(csv_path=dup_id_csv, out_path=out_path)

        with patch("builtins.open", side_effect=FileNotFoundError("no csv")):
            with self.assertRaises(FileNotFoundError):
                generate_cards_json.generate_cards_json()


if __name__ == "__main__":
    unittest.main()
