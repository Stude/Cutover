"""Tests for scripts/validate_i18n.py and localization fail-fast / Latin runtime behavior."""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from scripts import validate_i18n
from scripts.validate_i18n import validate_repository

_REPO_ROOT = Path(__file__).resolve().parent.parent


def _copy_minimal_repo(tmp_dir: str) -> Path:
    """Copies the minimal repository directories needed by validate_repository into a temp tree."""
    dst = Path(tmp_dir) / "repo"
    shutil.copytree(_REPO_ROOT / "app", dst / "app")
    shutil.copytree(_REPO_ROOT / "scripts", dst / "scripts")
    shutil.copy2(_REPO_ROOT / "cards.csv", dst / "cards.csv")
    return dst


class TestValidateI18nScript(unittest.TestCase):
    def test_real_repository_passes_with_zero_errors(self):
        result = validate_repository(_REPO_ROOT)
        self.assertTrue(result["ok"], f"Expected repo i18n validation to pass, got: {result['errors']}")
        self.assertEqual(result["errors"], [])
        self.assertEqual(result["stats"]["languages"], ["en", "fi", "la"])
        self.assertEqual(result["stats"]["locale_keys"], result["stats"]["used_keys"])

    def test_cli_invocation_succeeds(self):
        proc = subprocess.run(
            [sys.executable, "-B", "scripts/validate_i18n.py"],
            cwd=str(_REPO_ROOT),
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("i18n validation PASSED", proc.stdout)

    def test_missing_key_in_locale_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _copy_minimal_repo(tmp)
            la_path = repo / "app" / "static" / "i18n" / "la.json"
            la_data = json.loads(la_path.read_text(encoding="utf-8"))
            removed_key = next(iter(la_data))
            del la_data[removed_key]
            la_path.write_text(json.dumps(la_data, ensure_ascii=False, indent=2), encoding="utf-8")

            res = validate_repository(repo)
            self.assertFalse(res["ok"])
            joined = "\n".join(res["errors"])
            self.assertIn(removed_key, joined)
            self.assertIn("la.json", joined)

    def test_orphan_unused_key_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _copy_minimal_repo(tmp)
            for lang in ("en", "fi", "la"):
                p = repo / "app" / "static" / "i18n" / f"{lang}.json"
                data = json.loads(p.read_text(encoding="utf-8"))
                data["orphan_unused_test_key"] = "Orphan"
                p.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

            res = validate_repository(repo)
            self.assertFalse(res["ok"])
            self.assertIn("orphan_unused_test_key", "\n".join(res["errors"]))

    def test_placeholder_mismatch_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _copy_minimal_repo(tmp)
            la_path = repo / "app" / "static" / "i18n" / "la.json"
            la_data = json.loads(la_path.read_text(encoding="utf-8"))
            target_key = next(k for k, v in la_data.items() if "{" in v)
            la_data[target_key] = "No placeholder anymore"
            la_path.write_text(json.dumps(la_data, ensure_ascii=False, indent=2), encoding="utf-8")

            res = validate_repository(repo)
            self.assertFalse(res["ok"])
            self.assertIn("Placeholder mismatch", "\n".join(res["errors"]))

    def test_html_tag_in_translation_value_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _copy_minimal_repo(tmp)
            en_path = repo / "app" / "static" / "i18n" / "en.json"
            en_data = json.loads(en_path.read_text(encoding="utf-8"))
            first_key = next(iter(en_data))
            en_data[first_key] = "<b>Bold</b> value"
            en_path.write_text(json.dumps(en_data, ensure_ascii=False, indent=2), encoding="utf-8")

            res = validate_repository(repo)
            self.assertFalse(res["ok"])
            self.assertIn("forbidden HTML tags", "\n".join(res["errors"]))

    def test_leading_or_trailing_whitespace_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _copy_minimal_repo(tmp)
            en_path = repo / "app" / "static" / "i18n" / "en.json"
            en_data = json.loads(en_path.read_text(encoding="utf-8"))
            ui_key = next(k for k in en_data if not k.endswith("_md") and "_md_" not in k)
            en_data[ui_key] = f" {en_data[ui_key]}"
            en_path.write_text(json.dumps(en_data, ensure_ascii=False, indent=2), encoding="utf-8")

            res = validate_repository(repo)
            self.assertFalse(res["ok"])
            self.assertIn("leading or trailing whitespace", "\n".join(res["errors"]))

    def test_partially_translated_deck_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _copy_minimal_repo(tmp)
            llm_path = repo / "app" / "data" / "presets" / "owasp_llm_top10.json"
            cards = json.loads(llm_path.read_text(encoding="utf-8"))
            del cards[0]["title"]["la"]
            llm_path.write_text(json.dumps(cards, ensure_ascii=False, indent=2), encoding="utf-8")

            res = validate_repository(repo)
            self.assertFalse(res["ok"])
            self.assertIn("incomplete/partial translations", "\n".join(res["errors"]))

    def test_unchecked_dynamic_i18n_call_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = _copy_minimal_repo(tmp)
            js_path = repo / "app" / "static" / "js" / "utils.js"
            js_path.write_text(
                js_path.read_text(encoding="utf-8") + '\nfunction _bad(x) { return window.i18n.t(`bad_${x}`); }\n',
                encoding="utf-8",
            )

            res = validate_repository(repo)
            self.assertFalse(res["ok"])
            self.assertIn("Unchecked dynamic i18n.t", "\n".join(res["errors"]))

    def test_fail_fast_startup_and_latin_only_config(self):
        env_bad = dict(os.environ)
        env_bad["SUPPORTED_LANGUAGES"] = "xx"
        env_bad["DEFAULT_LANGUAGE"] = "xx"
        proc_bad = subprocess.run(
            [sys.executable, "-B", "-m", "app.main"],
            cwd=str(_REPO_ROOT),
            env=env_bad,
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertNotEqual(proc_bad.returncode, 0)
        self.assertIn("xx.json", proc_bad.stderr)

        env_la = dict(os.environ)
        env_la["SUPPORTED_LANGUAGES"] = "la"
        env_la["DEFAULT_LANGUAGE"] = "la"
        proc_la = subprocess.run(
            [
                sys.executable,
                "-B",
                "-c",
                (
                    "import json; from app.config import Config; "
                    "from app.presets import get_preset_decks_metadata, get_preset_deck_response; "
                    "Config.validate(); "
                    "presets = {p['id']: p for p in get_preset_decks_metadata()}; "
                    "llm_resp, _ = get_preset_deck_response('owasp_llm'); "
                    "print(json.dumps({'langs': list(Config.SUPPORTED_LANGUAGES), "
                    "'default': Config.DEFAULT_LANGUAGE, "
                    "'owasp_badge': presets['owasp_llm']['badge'], "
                    "'llm_title_keys': list(llm_resp['cards'][0]['title'].keys())}))"
                ),
            ],
            cwd=str(_REPO_ROOT),
            env=env_la,
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertEqual(proc_la.returncode, 0, proc_la.stderr)
        payload = json.loads(proc_la.stdout.strip())
        self.assertEqual(payload["langs"], ["la"])
        self.assertEqual(payload["default"], "la")
        self.assertIn("la", payload["owasp_badge"])
        self.assertEqual(payload["llm_title_keys"], ["la"])

    def test_csv_json_sync_and_deck_coverage_error_detection(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            errs = []
            validate_i18n._check_csv_json_sync(root, errs)
            self.assertTrue(errs)

            (root / "app" / "data").mkdir(parents=True)
            (root / "cards.csv").write_text(
                "ID,Category,Title_EN,Description_EN,Category_EN\n1,Sec,T1,D1,C1\n",
                encoding="utf-8",
            )
            (root / "app" / "data" / "cards.json").write_text("{bad", encoding="utf-8")
            errs2 = []
            validate_i18n._check_csv_json_sync(root, errs2)
            self.assertTrue(errs2)

            (root / "app" / "data" / "cards.json").write_text("[]", encoding="utf-8")
            errs3 = []
            validate_i18n._check_csv_json_sync(root, errs3)
            self.assertTrue(errs3)

            bad_card = {
                "id": 1,
                "category": "Other",
                "title": {"en": "X"},
                "description": {"en": "Y"},
                "category_name": {"en": "Z"},
            }
            (root / "app" / "data" / "cards.json").write_text(json.dumps([bad_card]), encoding="utf-8")
            errs4 = []
            validate_i18n._check_csv_json_sync(root, errs4)
            self.assertGreaterEqual(len(errs4), 4)

            (root / "app" / "data" / "cards.json").write_text(
                json.dumps([{"id": 99, "category": "Sec"}]), encoding="utf-8"
            )
            errs5 = []
            validate_i18n._check_csv_json_sync(root, errs5)
            self.assertTrue(any("missing from app/data/cards.json" in e for e in errs5))

            # Extra trailing comma (None column key) and invalid ID do not crash
            (root / "cards.csv").write_text(
                "ID,Category,Title_EN,Description_EN\nbad,Sec,T1,D1,EXTRA\n",
                encoding="utf-8",
            )
            errs6 = []
            validate_i18n._check_csv_json_sync(root, errs6)
            self.assertTrue(any("Invalid or missing card ID" in e for e in errs6))

            d_errs = []
            validate_i18n._validate_decks_coverage(root, ["en"], ["en"], d_errs)
            self.assertTrue(d_errs)

            # Non-dict card entry and partial deck language coverage
            repo = root / "i18n_repo"
            data_dir = repo / "app" / "data"
            presets_dir = data_dir / "presets"
            i18n_dir = repo / "app" / "static" / "i18n"
            presets_dir.mkdir(parents=True)
            i18n_dir.mkdir(parents=True)
            for lang in ("en", "la"):
                (i18n_dir / f"{lang}.json").write_text('{"k": "v"}', encoding="utf-8")
            (data_dir / "default_buckets.json").write_text(
                json.dumps([{"id": "b1", "name": {"en": "B", "la": "B"}}]), encoding="utf-8"
            )
            (data_dir / "avatars.json").write_text(
                '[{"id": "a1", "name": {"en": "A", "la": "A"}}]', encoding="utf-8"
            )
            (data_dir / "facilitator_prompts.json").write_text(
                '{"Sec": {"en": ["p"], "la": ["p"]}}', encoding="utf-8"
            )
            s_card = {
                "id": 1,
                "category": "Sec",
                "title": {"en": "T", "la": "T"},
                "description": {"en": "D", "la": "D"},
                "category_name": {"en": "S", "la": "S"},
            }
            (data_dir / "sandbox_demo.json").write_text(json.dumps([s_card]), encoding="utf-8")
            (presets_dir / "presets_metadata.json").write_text(
                json.dumps([{"id": "p1", "filename": "p1.json", "name": {"en": "P", "la": "P"}}]),
                encoding="utf-8",
            )
            c_card = {
                "id": 1,
                "category": "Sec",
                "title": {"en": "T"},
                "description": {"en": "D"},
                "category_name": {"en": "S"},
            }
            (data_dir / "cards.json").write_text(json.dumps([c_card]), encoding="utf-8")
            (presets_dir / "p1.json").write_text("{bad", encoding="utf-8")
            cov_errs = []
            validate_i18n._validate_decks_coverage(repo, ["en", "la"], ["en", "la"], cov_errs)
            self.assertTrue(cov_errs)

            (data_dir / "cards.json").write_text('["not_a_dict"]', encoding="utf-8")
            cov_errs2 = []
            validate_i18n._validate_decks_coverage(repo, ["en"], ["en"], cov_errs2)
            self.assertTrue(cov_errs2)

    def test_locale_validation_helpers_and_cli_exit_codes(self):
        self.assertEqual(validate_i18n.discover_ui_languages(Path("/nonexistent_dir_xyz")), [])
        self.assertEqual(validate_i18n._strip_js_comments("abc/* unclosed comment"), "abc")
        self.assertEqual(validate_i18n._extract_balanced_call_args("t('a\\'b', 1)", 1), "'a\\'b', 1")
        self.assertEqual(validate_i18n._extract_balanced_call_args("t('unclosed'", 1), "'unclosed'")

        errs_empty = []
        validate_i18n.load_and_validate_locales(Path("/nonexistent_dir_xyz"), [], errs_empty)
        self.assertTrue(errs_empty)

        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)

            # HTML tag, placeholder mismatch, whitespace, extra key, corrupt JSON
            i18n_dir = tpath / "app" / "static" / "i18n"
            i18n_dir.mkdir(parents=True)
            (i18n_dir / "en.json").write_text(
                json.dumps({"hello": "Hi {name}", "tag": "<b>bad</b>", "empty": "", "ws": " ok "}),
                encoding="utf-8",
            )
            (i18n_dir / "la.json").write_text(
                json.dumps({"hello": "Salve {other}", "extra": "y"}),
                encoding="utf-8",
            )
            errs = []
            validate_i18n.load_and_validate_locales(i18n_dir, ["en", "la"], errs)
            self.assertGreaterEqual(len(errs), 3)

            (i18n_dir / "bad.json").write_text("{bad", encoding="utf-8")
            (i18n_dir / "list.json").write_text("[]", encoding="utf-8")
            errs_bad = []
            validate_i18n.load_and_validate_locales(i18n_dir, ["bad", "list"], errs_bad)
            self.assertGreaterEqual(len(errs_bad), 2)

            miss_errs = []
            validate_i18n.load_and_validate_locales(tpath / "no_such_dir", ["en"], miss_errs)
            self.assertTrue(miss_errs)

            # Broken repository structure fails validate_repository cleanly
            repo = tpath / "broken_repo"
            r_i18n = repo / "app" / "static" / "i18n"
            r_presets = repo / "app" / "data" / "presets"
            r_i18n.mkdir(parents=True)
            r_presets.mkdir(parents=True)
            (r_i18n / "en.json").write_text('{"a": "A"}', encoding="utf-8")
            (repo / "app" / "data" / "default_buckets.json").write_text("{bad", encoding="utf-8")
            (repo / "app" / "data" / "category_meta.json").write_text("{}", encoding="utf-8")
            (repo / "app" / "data" / "sandbox_demo.json").write_text("{}", encoding="utf-8")
            (r_presets / "presets_metadata.json").write_text(
                '[{"id": "missing_deck", "file": "missing.json"}]', encoding="utf-8"
            )
            (repo / "app" / "data" / "cards.json").write_text("{bad", encoding="utf-8")
            self.assertFalse(validate_i18n.validate_repository(repo)["ok"])

        with patch("builtins.print"):
            self.assertEqual(validate_i18n.main(), 0)
            ok_res = {
                "ok": True,
                "errors": [],
                "stats": {"languages": ["en"], "locale_keys": 1, "used_keys": 1, "required_keys": 1},
            }
            fail_res = {
                "ok": False,
                "errors": ["err1"],
                "stats": {"languages": ["en"], "locale_keys": 1, "used_keys": 1, "required_keys": 1},
            }
            with patch.object(validate_i18n, "validate_repository", return_value=ok_res):
                self.assertEqual(validate_i18n.main(), 0)
            with patch.object(validate_i18n, "validate_repository", return_value=fail_res):
                self.assertEqual(validate_i18n.main(), 1)


if __name__ == "__main__":
    unittest.main()
