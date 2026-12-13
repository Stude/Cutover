#!/usr/bin/env python3
"""Comprehensive static & structural i18n validator for Cutover.

Validates in CI and pre-commit hooks (< 0.2s, Python stdlib only):
- Dynamic discovery of UI locale files (app/static/i18n/*.json) with zero hardcoded language lists.
- 100% key parity, placeholder parity, non-empty string values, 0 HTML tags, and 0 leading/trailing spaces.
- 100% key coverage across app/static/index.html (data-i18n*) and app/static/js/*.js (static calls & registries),
  plus backend error_code -> error_api_* keys; rejects unchecked dynamic translation calls.
- 0 unused (orphan) translation keys in locale files.
- 100% auxiliary data coverage across all discovered UI languages.
- 100% default-language coverage across all decks, >=1 complete deck per extra repo language,
  zero partially translated decks, and cards.csv <-> cards.json sync.
"""
from __future__ import annotations

import csv
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

_REPO_ROOT = Path(__file__).resolve().parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from app.config import Config  # noqa: E402
from app.localization import (  # noqa: E402
    inspect_deck_languages,
    validate_auxiliary_data_files,
    validate_translation_assets,
)

_PLACEHOLDER_RE = re.compile(r"\{([a-zA-Z0-9_]+)\}")
_HTML_TAG_RE = re.compile(r"</?[a-zA-Z][^>]*>")
_HTML_I18N_ATTR_RE = re.compile(
    r'data-i18n(?:-(?:placeholder|title|aria-label|content))?=["\']([^"\']+)["\']'
)
_JS_I18N_ATTR_STATIC_RE = re.compile(
    r'data-i18n(?:-(?:placeholder|title|aria-label|content))?=["\']([a-z0-9_]+)["\']'
)
_JS_DATASET_I18N_RE = re.compile(
    r'\.dataset\.i18n(?:Title|AriaLabel|Placeholder|Content)?\s*=\s*["\']([a-z0-9_]+)["\']'
)
_JS_STATIC_CALL_RE = re.compile(
    r'(?:(?:window\.)?i18n(?:\?)?\.t(?:\?\.)?'
    r'|(?:window\.)?i18n(?:\?)?\.hasTranslation(?:\?\.)?'
    r'|(?:window\.)?i18n(?:\?)?\.matchesAnyTranslation(?:\?\.)?'
    r'|utils(?:\?)?\.t|\b_t|\bt)\(\s*["\']([a-z0-9_]+)["\']'
)
_JS_TERNARY_CALL_RE = re.compile(
    r'(?:(?:window\.)?i18n(?:\?)?\.t|\b_t|\bt)\(\s*[^;{}()]*?\?\s*["\']([a-z0-9_]+)["\']\s*:\s*["\']([a-z0-9_]+)["\']'
)
_JS_REGISTRY_KEY_RE = re.compile(
    r'\b(?:gameKey|toastKey|i18nKey)\s*:\s*["\']([a-z0-9_]+)["\']'
)
_JS_STATUS_ERROR_KEY_RE = re.compile(
    r'\b\d{3}\s*:\s*\{\s*key\s*:\s*["\']([a-z0-9_]+)["\']'
)
_JS_CONFIG_FALLBACK_KEY_RE = re.compile(
    r'\bUNLOCK_ERROR_CONFIG\b[\s\S]*?\|\|\s*\{\s*key\s*:\s*["\']([a-z0-9_]+)["\']'
)
_JS_ANY_I18N_T_INVOCATION_RE = re.compile(r'\bi18n(?:\?)?\.t\s*\(')
_JS_RAW_T_WRAPPER_ALLOWED_RE = re.compile(
    r'^(?:\s*["\'][a-z0-9_]+["\']\s*(?:,|$)|\s*[^;{}]*?\?\s*["\'][a-z0-9_]+["\']\s*:\s*["\'][a-z0-9_]+["\'])',
    re.DOTALL,
)
_PY_ERROR_CODE_RE = re.compile(r'error_code\s*=\s*["\']([a-z0-9_]+)["\']')


def _strip_js_comments(source: str) -> str:
    """Strips // and /* ... */ comments outside string/template literals."""
    out: List[str] = []
    i = 0
    n = len(source)
    in_quote: Optional[str] = None
    while i < n:
        ch = source[i]
        nxt = source[i + 1] if i + 1 < n else ""
        if in_quote:
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(source[i + 1])
                i += 2
                continue
            if ch == in_quote:
                in_quote = None
            i += 1
            continue
        if ch in ('"', "'", "`"):
            in_quote = ch
            out.append(ch)
            i += 1
            continue
        if ch == "/" and nxt == "/":
            while i < n and source[i] != "\n":
                i += 1
            continue
        if ch == "/" and nxt == "*":
            end = source.find("*/", i + 2)
            if end == -1:
                break
            out.append(" " * (end + 2 - i))
            i = end + 2
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def _extract_balanced_call_args(text: str, open_paren_idx: int) -> str:
    """Extracts the argument substring starting right after '(' up to matching ')'."""
    depth = 1
    i = open_paren_idx + 1
    n = len(text)
    in_quote: Optional[str] = None
    while i < n and depth > 0:
        ch = text[i]
        if in_quote:
            if ch == "\\" and i + 1 < n:
                i += 2
                continue
            if ch == in_quote:
                in_quote = None
        else:
            if ch in ('"', "'", "`"):
                in_quote = ch
            elif ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0:
                    return text[open_paren_idx + 1:i]
        i += 1
    return text[open_paren_idx + 1:]


def discover_ui_languages(i18n_dir: Path) -> List[str]:
    """Discovers all UI language codes dynamically from app/static/i18n/*.json."""
    if not i18n_dir.is_dir():
        return []
    return sorted(p.stem for p in i18n_dir.glob("*.json") if p.is_file())


def load_and_validate_locales(
    i18n_dir: Path,
    langs: Sequence[str],
    errors: List[str],
) -> Dict[str, Dict[str, str]]:
    """Loads locale dictionaries and checks parity, placeholders, HTML tags, and whitespace."""
    locales: Dict[str, Dict[str, str]] = {}
    if not langs:
        errors.append(f"No UI locale files found under {i18n_dir}.")
        return locales

    for lang in langs:
        path = i18n_dir / f"{lang}.json"
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"Locale file {path.name} is invalid JSON: {exc}")
            continue
        if not isinstance(data, dict):
            errors.append(f"Locale file {path.name} must contain a JSON object.")
            continue
        clean: Dict[str, str] = {}
        for k, v in data.items():
            if not isinstance(v, str) or not v.strip():
                errors.append(f"Locale {path.name} key '{k}' must be a non-empty string.")
                continue
            if _HTML_TAG_RE.search(v):
                errors.append(f"Locale {path.name} key '{k}' contains forbidden HTML tags: {v!r}")
            # Markdown templates (*_md) intentionally contain leading/trailing newlines for formatting,
            # while regular UI strings must not carry accidental leading/trailing spaces or tabs.
            is_markdown_tpl = str(k).endswith("_md") or "_md_" in str(k)
            has_bad_ws = (v != v.strip(" \t")) if is_markdown_tpl else (v != v.strip())
            if has_bad_ws:
                errors.append(f"Locale {path.name} key '{k}' has leading or trailing whitespace: {v!r}")
            clean[str(k)] = v
        locales[lang] = clean

    if not locales:
        return locales

    baseline_lang = "en" if "en" in locales else next(iter(locales))
    baseline = locales[baseline_lang]
    baseline_keys = set(baseline.keys())

    for lang, mapping in locales.items():
        if lang == baseline_lang:
            continue
        keys = set(mapping.keys())
        missing = sorted(baseline_keys - keys)
        extra = sorted(keys - baseline_keys)
        if missing:
            errors.append(f"Locale {lang}.json is missing keys vs {baseline_lang}.json: {', '.join(missing)}")
        if extra:
            errors.append(f"Locale {lang}.json has extra keys not in {baseline_lang}.json: {', '.join(extra)}")
        for k in sorted(baseline_keys & keys):
            base_ph = sorted(_PLACEHOLDER_RE.findall(baseline[k]))
            lang_ph = sorted(_PLACEHOLDER_RE.findall(mapping[k]))
            if base_ph != lang_ph:
                errors.append(
                    f"Placeholder mismatch for key '{k}' in {lang}.json "
                    f"({lang_ph}) vs {baseline_lang}.json ({base_ph})."
                )
    return locales


def _is_allowed_dynamic_i18n_call(rel_path: str, arg_text: str) -> bool:
    """Allows known checked wrapper/registry translation expressions and rejects ad-hoc template keys."""
    stripped = arg_text.strip()
    if _JS_RAW_T_WRAPPER_ALLOWED_RE.match(stripped):
        return True
    first_arg = stripped.split(",", 1)[0].strip()
    allowed_exact = {
        ("app/static/js/utils.js", "key"),
        ("app/static/js/workshop_summary.js", "key"),
        ("app/static/js/dnd_storage.js", "key"),
        ("app/static/js/wizard_presets.js", "profile.gameKey"),
        ("app/static/js/wizard_presets.js", "profile.toastKey"),
        ("app/static/js/facilitator_auth.js", "cfg.key"),
        ("app/static/js/facilitator_showcase.js", "k"),
        ("app/static/js/card_component.js", "k"),
    }
    return (rel_path, first_arg) in allowed_exact


def _collect_error_api_keys(repo_root: Path) -> Tuple[Set[str], Set[str]]:
    """Collects backend error_code values and frontend utils.js statusMap error codes."""
    backend_codes: Set[str] = set()
    app_dir = repo_root / "app"
    for py_path in sorted(app_dir.rglob("*.py")):
        content = py_path.read_text(encoding="utf-8")
        for match in _PY_ERROR_CODE_RE.finditer(content):
            backend_codes.add(match.group(1))

    # Extract statusMap values + generic fallback from utils.js
    utils_path = repo_root / "app" / "static" / "js" / "utils.js"
    frontend_codes: Set[str] = {"generic"}
    if utils_path.is_file():
        u_txt = utils_path.read_text(encoding="utf-8")
        sm = re.search(r"const\s+statusMap\s*=\s*\{([\s\S]*?)\};", u_txt)
        if sm:
            for code in re.findall(r':\s*["\']([a-z0-9_]+)["\']', sm.group(1)):
                frontend_codes.add(code)

    backend_keys = {f"error_api_{c}" for c in backend_codes}
    all_api_keys = backend_keys | {f"error_api_{c}" for c in frontend_codes}
    return backend_keys, all_api_keys


def collect_used_ui_keys(
    repo_root: Path,
    errors: List[str],
) -> Tuple[Set[str], Set[str]]:
    """Scans index.html, app/static/js/*.js, and API error codes for translation keys.

    Returns (static_required_keys, all_used_keys_including_error_status_map).
    """
    required_keys: Set[str] = set()
    static_dir = repo_root / "app" / "static"
    index_path = static_dir / "index.html"
    if not index_path.is_file():
        errors.append(f"Missing HTML file: {index_path}")
        return required_keys, set()

    html = index_path.read_text(encoding="utf-8")
    for match in _HTML_I18N_ATTR_RE.finditer(html):
        required_keys.add(match.group(1))

    js_dir = static_dir / "js"
    for js_path in sorted(js_dir.glob("*.js")):
        rel_path = js_path.relative_to(repo_root).as_posix()
        raw = js_path.read_text(encoding="utf-8")
        clean = _strip_js_comments(raw)

        for pattern in (
            _JS_STATIC_CALL_RE,
            _JS_I18N_ATTR_STATIC_RE,
            _JS_DATASET_I18N_RE,
            _JS_REGISTRY_KEY_RE,
            _JS_STATUS_ERROR_KEY_RE,
            _JS_CONFIG_FALLBACK_KEY_RE,
        ):
            for m in pattern.finditer(clean):
                required_keys.add(m.group(1))

        for m in _JS_TERNARY_CALL_RE.finditer(clean):
            required_keys.add(m.group(1))
            required_keys.add(m.group(2))

        for m in _JS_ANY_I18N_T_INVOCATION_RE.finditer(clean):
            open_paren = m.end() - 1
            arg_text = _extract_balanced_call_args(clean, open_paren)
            if not _is_allowed_dynamic_i18n_call(rel_path, arg_text):
                errors.append(
                    f"Unchecked dynamic i18n.t(...) call in {rel_path}: i18n.t({arg_text.strip()!r})"
                )

    backend_api_keys, all_api_keys = _collect_error_api_keys(repo_root)
    required_keys |= backend_api_keys
    all_used = required_keys | all_api_keys
    return required_keys, all_used


def _extract_present_deck_languages(cards: Sequence[Dict[str, Any]]) -> Set[str]:
    """Collects all language codes present in any localized card field."""
    present: Set[str] = set()
    for card in cards:
        if not isinstance(card, dict):
            continue
        for field in ("title", "description", "category_name"):
            val = card.get(field)
            if isinstance(val, dict):
                present.update(str(k) for k in val.keys())
    return present


def _check_csv_row_sync(
    row: Dict[str, Any],
    by_id: Dict[int, Dict[str, Any]],
    errors: List[str],
) -> None:
    """Validates synchronization of a single cards.csv row against cards.json."""
    raw_id = (row.get("ID") or "").strip()
    if not raw_id or not raw_id.isdigit():
        errors.append(f"Invalid or missing card ID {raw_id!r} in cards.csv.")
        return
    cid = int(raw_id)
    card = by_id.get(cid)
    if not card:
        errors.append(f"Card ID {cid} in cards.csv missing from app/data/cards.json.")
        return
    if (row.get("Category") or "").strip() != card.get("category"):
        errors.append(f"Card ID {cid} category mismatch between cards.csv and cards.json.")
    field_prefixes = (
        ("Title_", "title"),
        ("Description_", "description"),
        ("Category_", "category_name"),
    )
    for col, val in row.items():
        if not isinstance(col, str):
            continue
        clean_val = (val or "").strip()
        for prefix, json_field in field_prefixes:
            if col.startswith(prefix):
                lang = col[len(prefix):].lower()
                if card.get(json_field, {}).get(lang) != clean_val:
                    errors.append(
                        f"Card ID {cid} {json_field}_{lang} out of sync between cards.csv and cards.json."
                    )
                break


def _check_csv_json_sync(repo_root: Path, errors: List[str]) -> None:
    """Verifies cards.csv and app/data/cards.json are synchronized."""
    csv_path = repo_root / "cards.csv"
    json_path = repo_root / "app" / "data" / "cards.json"
    if not csv_path.is_file() or not json_path.is_file():
        errors.append("Missing cards.csv or app/data/cards.json for sync check.")
        return

    try:
        cards_json = json.loads(json_path.read_text(encoding="utf-8"))
    except Exception as exc:
        errors.append(f"Failed to parse {json_path}: {exc}")
        return

    with csv_path.open("r", encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))

    if len(rows) != len(cards_json):
        errors.append(f"cards.csv ({len(rows)} rows) and app/data/cards.json ({len(cards_json)} cards) count mismatch.")
        return

    by_id = {int(c["id"]): c for c in cards_json}
    for row in rows:
        _check_csv_row_sync(row, by_id, errors)


def _validate_decks_coverage(
    repo_root: Path,
    ui_langs: Sequence[str],
    default_langs: Sequence[str],
    errors: List[str],
) -> None:
    """Validates auxiliary assets, built-in decks, partial translations, and extra UI language coverage."""
    app_dir = repo_root / "app"
    data_dir = app_dir / "data"

    # 1. Auxiliary assets & built-in validation against ALL discovered UI languages' auxiliary requirements:
    #    Note: validate_translation_assets validates 100% aux data coverage for every passed lang,
    #    and ensures at least 1 complete deck for the set — which fails for extra langs (like 'la') only
    #    covered in a subset of presets unless checked per language / deck directly.
    try:
        validate_translation_assets(default_langs, app_dir=str(app_dir))
    except ValueError as exc:
        errors.append(str(exc))

    # Auxiliary files must cover ALL discovered repo UI languages (100% parity)
    aux_files = [
        data_dir / "default_buckets.json",
        data_dir / "avatars.json",
        data_dir / "facilitator_prompts.json",
        data_dir / "sandbox_demo.json",
        data_dir / "presets" / "presets_metadata.json",
    ]
    for aux_path in aux_files:
        if not aux_path.is_file():
            errors.append(f"Missing auxiliary data file: {aux_path.relative_to(repo_root)}")
            continue
        try:
            json.loads(aux_path.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"Invalid JSON in {aux_path.relative_to(repo_root)}: {exc}")
            continue

    try:
        aux_errors, presets_meta = validate_auxiliary_data_files(ui_langs, str(app_dir))
        errors.extend(aux_errors)
    except Exception as exc:
        errors.append(f"Failed auxiliary data check: {exc}")
        presets_meta = []

    # 2. Check every built-in deck (core + presets)
    deck_entries: List[Tuple[str, Path]] = [("core", data_dir / "cards.json")]
    if isinstance(presets_meta, list):
        for p in presets_meta:
            pid = p.get("id")
            rel_file = p.get("filename") or p.get("file")
            if pid and pid != "core" and rel_file:
                deck_path = data_dir / "presets" / str(rel_file)
                if not deck_path.is_file():
                    deck_path = data_dir / str(rel_file)
                deck_entries.append((str(pid), deck_path))

    fully_covered_decks_by_lang: Dict[str, Set[str]] = {lang: set() for lang in ui_langs}

    for deck_id, deck_path in deck_entries:
        if not deck_path.is_file():
            errors.append(f"Built-in deck '{deck_id}' missing file: {deck_path.relative_to(repo_root)}")
            continue
        try:
            cards = json.loads(deck_path.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"Invalid JSON in deck '{deck_id}': {exc}")
            continue

        # Every default language must be 100% present in every built-in deck
        def_summary = inspect_deck_languages(cards, default_langs)
        if def_summary["missing_languages"]:
            errors.append(
                f"Built-in deck '{deck_id}' is missing required default language(s): "
                + ", ".join(def_summary["missing_languages"])
            )

        # No deck may have partially translated languages for any language it declares
        present = sorted(_extract_present_deck_languages(cards))
        if present:
            all_present_summary = inspect_deck_languages(cards, present)
            if all_present_summary["missing_languages"]:
                errors.append(
                    f"Built-in deck '{deck_id}' has incomplete/partial translations for language(s): "
                    + ", ".join(all_present_summary["missing_languages"])
                )
            for lang in all_present_summary["available_languages"]:
                if lang in fully_covered_decks_by_lang:
                    fully_covered_decks_by_lang[lang].add(deck_id)

    for lang in ui_langs:
        if not fully_covered_decks_by_lang.get(lang):
            errors.append(
                f"UI language '{lang}' has zero complete built-in or preset decks."
            )

    _check_csv_json_sync(repo_root, errors)


def validate_repository(
    repo_root: Optional[Path] = None,
    default_languages: Sequence[str] = Config.SUPPORTED_LANGUAGES,
) -> Dict[str, Any]:
    """Runs all repository i18n checks and returns {'ok': bool, 'errors': [...], 'stats': {...}}."""
    root = Path(repo_root) if repo_root else _REPO_ROOT
    errors: List[str] = []

    i18n_dir = root / "app" / "static" / "i18n"
    ui_langs = discover_ui_languages(i18n_dir)
    locales = load_and_validate_locales(i18n_dir, ui_langs, errors)

    required_keys, all_used_keys = collect_used_ui_keys(root, errors)

    if locales:
        for lang, mapping in locales.items():
            defined = set(mapping.keys())
            missing = sorted(required_keys - defined)
            if missing:
                errors.append(
                    f"Keys used in code/HTML missing from {lang}.json: {', '.join(missing)}"
                )
            unused = sorted(defined - all_used_keys)
            if unused:
                errors.append(
                    f"Unused (orphan) keys in {lang}.json: {', '.join(unused)}"
                )

    _validate_decks_coverage(root, ui_langs, default_languages, errors)

    baseline_count = len(next(iter(locales.values()), {}))
    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "stats": {
            "languages": ui_langs,
            "locale_keys": baseline_count,
            "used_keys": len(all_used_keys),
            "required_keys": len(required_keys),
        },
    }


def main() -> int:
    result = validate_repository(_REPO_ROOT)
    stats = result["stats"]
    if not result["ok"]:
        print(f"i18n validation FAILED ({len(result['errors'])} error(s)):", file=sys.stderr)
        for err in result["errors"]:
            print(f"  [X] {err}", file=sys.stderr)
        return 1
    print(
        f"i18n validation PASSED: languages={','.join(stats['languages'])}, "
        f"keys={stats['locale_keys']}, used={stats['used_keys']}, required={stats['required_keys']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
