#!/usr/bin/env python3
"""Deck Validator for Cutover: The SaaS Migration Threat Game.

Validates custom card decks in JSON or CSV format.
Ensures schema integrity, zero duplicates, non-empty fields, and adequate category distribution.
"""
import argparse
import csv
import json
import os
import re
import sys
from typing import Any, Dict, Iterable, List, Optional, Tuple

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

_SAFE_LOCAL_IMG_RE = re.compile(
    r"^/card_assets/images/[a-z0-9._/-]+\.(?:png|webp|svg|jpg|jpeg)$",
    re.IGNORECASE,
)
_FORBIDDEN_CARD_IDS = frozenset({"__proto__", "constructor", "prototype"})
_MAX_DECK_CARDS = 500


def _get_default_languages() -> Tuple[str, ...]:
    try:
        from app.config import Config
        return tuple(Config.SUPPORTED_LANGUAGES)
    except (ImportError, ValueError):
        return ("en", "fi")


def _validate_localized_dict(
    val: Dict[Any, Any],
    field_name: str,
    idx: int,
    cid: Any,
    errors: List[str],
    warnings: Optional[List[str]],
    langs: Tuple[str, ...],
    check_min_len: bool,
) -> None:
    """Validate a localized language-map dictionary against configured languages."""
    non_empty = {
        str(k).strip().lower(): str(v).strip()
        for k, v in val.items()
        if v is not None and str(v).strip()
    }
    if not non_empty or not any(lang_code in non_empty for lang_code in langs):
        joined = ", ".join(repr(lang) for lang in langs)
        errors.append(
            f"Card #{idx} (id={cid}): '{field_name}' dict must contain at least one configured language ({joined})"
        )
        return
    if warnings is None:
        return
    for lang_code in langs:
        if lang_code not in non_empty:
            warnings.append(f"Card #{idx} (id={cid}): Missing '{lang_code}' {field_name} translation")
    if check_min_len:
        for lang_code, text_str in non_empty.items():
            if 0 < len(text_str) < 15:
                warnings.append(
                    f"Card #{idx} (id={cid}): Very short {field_name} for language "
                    f"'{lang_code}' ({len(text_str)} chars)"
                )


def _validate_localized_field(
    val: Any,
    field_name: str,
    idx: int,
    cid: Any,
    errors: List[str],
    warnings: Optional[List[str]],
    languages: Iterable[str],
    check_min_len: bool = False,
) -> None:
    """Validate a string or localized dict field against configured languages."""
    langs = tuple(languages)
    if not val:
        errors.append(f"Card #{idx} (id={cid}): Missing '{field_name}'")
        return
    if isinstance(val, dict):
        _validate_localized_dict(val, field_name, idx, cid, errors, warnings, langs, check_min_len)
        return
    if isinstance(val, str):
        text_str = val.strip()
        if not text_str:
            errors.append(f"Card #{idx} (id={cid}): '{field_name}' must be a non-empty string or dict")
        elif check_min_len and warnings is not None and len(text_str) < 15:
            warnings.append(f"Card #{idx} (id={cid}): Very short {field_name} ({len(text_str)} chars)")
        return
    errors.append(f"Card #{idx} (id={cid}): '{field_name}' must be a string or dict")


def _validate_title(
    title: Any,
    idx: int,
    cid: Any,
    errors: List[str],
    warnings: Optional[List[str]] = None,
    languages: Optional[Iterable[str]] = None,
) -> None:
    """Validate card title field."""
    langs = tuple(languages) if languages is not None else _get_default_languages()
    _validate_localized_field(title, "title", idx, cid, errors, warnings, langs, check_min_len=False)


def _validate_description(
    desc: Any,
    idx: int,
    cid: Any,
    errors: List[str],
    warnings: List[str],
    languages: Optional[Iterable[str]] = None,
) -> None:
    """Validate card description field."""
    langs = tuple(languages) if languages is not None else _get_default_languages()
    _validate_localized_field(desc, "description", idx, cid, errors, warnings, langs, check_min_len=True)


def _validate_image_url(
    img_url: Any, idx: int, cid: Any, errors: List[str], warnings: Optional[List[str]]
) -> None:
    """Validate image_url format and path safety."""
    if img_url is None:
        return
    if not isinstance(img_url, str) or not img_url.strip():
        errors.append(f"Card #{idx} (id={cid}): 'image_url' must be a non-empty string")
        return
    url_str = img_url.strip()
    if ".." in url_str:
        errors.append(f"Card #{idx} (id={cid}): 'image_url' contains path traversal (..): {url_str}")
    elif url_str.startswith(("http://", "https://")):
        if warnings is not None:
            warnings.append(
                f"Card #{idx} (id={cid}): external 'image_url' ({url_str}) "
                "will be blocked by strict CSP (img-src 'self' data:)"
            )
    elif url_str.startswith("data:"):
        errors.append(f"Card #{idx} (id={cid}): 'image_url' must not use data: URI: {url_str[:40]}")
    elif url_str.startswith("/card_assets/images/"):
        if not _SAFE_LOCAL_IMG_RE.match(url_str):
            errors.append(
                f"Card #{idx} (id={cid}): 'image_url' must be a valid image file under /card_assets/images/: {url_str}"
            )
    else:
        errors.append(
            f"Card #{idx} (id={cid}): 'image_url' must point to /card_assets/images/* or an http(s) URL: {url_str}"
        )


def validate_card_dict(
    c: Any, idx: int, languages: Optional[Iterable[str]] = None
) -> Tuple[List[str], List[str]]:
    """Validate single card schema dictionary."""
    if not isinstance(c, dict):
        return [f"Card #{idx}: Card entry must be a JSON object"], []
    errors: List[str] = []
    warnings: List[str] = []
    langs = tuple(languages) if languages is not None else _get_default_languages()

    cid = c.get("id")
    if isinstance(cid, bool):
        errors.append(f"Card #{idx}: Invalid 'id' (boolean not allowed)")
    elif cid is None or str(cid).strip() == "":
        errors.append(f"Card #{idx}: Missing 'id'")
    elif str(cid).strip() in _FORBIDDEN_CARD_IDS:
        errors.append(f"Card #{idx}: Forbidden card 'id': {cid!r}")

    cat = c.get("category")
    if not cat or not str(cat).strip():
        errors.append(f"Card #{idx} (id={cid}): Missing or empty 'category'")

    if c.get("category_name") is not None:
        _validate_localized_field(
            c.get("category_name"), "category_name", idx, cid, errors, warnings, langs, check_min_len=False
        )
    _validate_localized_field(c.get("title"), "title", idx, cid, errors, warnings, langs, check_min_len=False)
    _validate_localized_field(
        c.get("description"), "description", idx, cid, errors, warnings, langs, check_min_len=True
    )
    _validate_image_url(c.get("image_url"), idx, cid, errors, warnings)

    return errors, warnings


def _parse_json_deck(file_path: str) -> List[Dict[str, Any]]:
    """Parse JSON deck file."""
    with open(file_path, "r", encoding="utf-8-sig") as f:
        data = json.load(f)
        if not isinstance(data, list):
            raise ValueError("JSON deck must be a top-level list of card objects")
        return data


def _extract_prefixed_langs(
    nrow: Dict[str, str], prefix: str, fallback: str, langs: Tuple[str, ...]
) -> Dict[str, str]:
    out: Dict[str, str] = {}
    for col, val in nrow.items():
        if col.startswith(prefix) and len(col) > len(prefix) and val:
            out[col[len(prefix):]] = val
    if not out and fallback:
        for lang in langs:
            out[lang] = fallback
    return out


def _parse_csv_row(row: Dict[str, Any], langs: Tuple[str, ...]) -> Dict[str, Any]:
    """Normalize and parse single CSV row into canonical card dictionary."""
    nrow = {
        k.strip().lower(): (v.strip() if isinstance(v, str) else "")
        for k, v in row.items()
        if isinstance(k, str)
    }
    raw_id = nrow.get("id")
    raw_cat = nrow.get("category") or ""
    cat_dict = _extract_prefixed_langs(nrow, "category_", raw_cat, langs)
    title_dict = _extract_prefixed_langs(nrow, "title_", nrow.get("title") or "", langs)
    desc_dict = _extract_prefixed_langs(nrow, "description_", nrow.get("description") or "", langs)
    img_url = nrow.get("image_url") or "/card_assets/images/card_back.webp"

    cid: Any = None
    if raw_id:
        cid = int(raw_id) if raw_id.isdigit() else raw_id

    default_lang = langs[0] if langs else ""
    fallback_cat = (cat_dict.get(default_lang) if default_lang else None) or next(iter(cat_dict.values()), None)
    return {
        "id": cid,
        "category": raw_cat if raw_cat else fallback_cat,
        "category_name": cat_dict,
        "title": title_dict if title_dict else None,
        "description": desc_dict if desc_dict else None,
        "image_url": img_url,
    }


def _parse_csv_deck(file_path: str, langs: Tuple[str, ...]) -> List[Dict[str, Any]]:
    """Parse CSV deck file."""
    cards: List[Dict[str, Any]] = []
    with open(file_path, "r", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        for row in reader:
            cards.append(_parse_csv_row(row, langs))
    return cards


def parse_deck_file(file_path: str, languages: Optional[Iterable[str]] = None) -> List[Dict[str, Any]]:
    """Parse deck file based on extension (.json or .csv)."""
    if not os.path.exists(file_path):
        raise FileNotFoundError(f"File not found: {file_path}")

    langs = tuple(languages) if languages is not None else _get_default_languages()
    ext = os.path.splitext(file_path)[1].lower()
    if ext == ".json":
        return _parse_json_deck(file_path)
    if ext == ".csv":
        return _parse_csv_deck(file_path, langs)
    raise ValueError(f"Unsupported file format: {ext} (must be .json or .csv)")


def _check_deck_balance(total_cards: int, total_categories: int, warnings: List[str]) -> None:
    """Verify minimum card count and category diversity."""
    if total_cards < 10:
        warnings.append(
            f"Deck size is very small ({total_cards} cards). "
            "Recommended minimum is 20-54 cards for multi-player workshops."
        )
    if total_categories < 3:
        warnings.append(
            f"Only {total_categories} categories present. "
            "For balanced team distribution, at least 4-6 categories is recommended."
        )


def _print_validation_results(
    total_cards: int,
    category_counts: Dict[str, int],
    warnings: List[str],
    errors: List[str],
) -> None:
    """Print user-facing validation breakdown and alerts."""
    print("\n--- Validation Summary ---")
    print(f"Total Cards:      {total_cards}")
    print(f"Total Categories: {len(category_counts)}")
    print("Categories Breakdown:")
    for cat, count in category_counts.items():
        print(f"  • {cat}: {count} cards")

    if warnings:
        print(f"\nWarnings ({len(warnings)}):")
        for w in warnings[:15]:
            print(f"  [!] {w}")
        if len(warnings) > 15:
            print(f"  ... and {len(warnings) - 15} more warnings")

    if errors:
        print(f"\nERRORS DETECTED ({len(errors)}):")
        for err in errors[:20]:
            print(f"  [X] {err}")
        if len(errors) > 20:
            print(f"  ... and {len(errors) - 20} more errors")
        print("\nResult: INVALID DECK ❌")
    else:
        print("\nResult: VALID DECK ✅ (Ready for Cutover workshop gameplay)")


def _track_card_identity(
    card: Dict[str, Any], seen_ids: set, category_counts: Dict[str, int], errors: List[str]
) -> None:
    cid = card.get("id")
    if not isinstance(cid, bool) and cid is not None and str(cid).strip() != "":
        norm_cid = str(cid).strip()
        if norm_cid in seen_ids:
            errors.append(f"Duplicate card id detected: #{cid}")
        else:
            seen_ids.add(norm_cid)
    cat = card.get("category", "Uncategorized")
    cat_key = cat if isinstance(cat, str) and cat else "Uncategorized"
    category_counts[cat_key] = category_counts.get(cat_key, 0) + 1


def validate_deck(
    file_path: str, verbose: bool = True, languages: Optional[Iterable[str]] = None
) -> bool:
    """Validate deck file and print detailed diagnostics."""
    langs = tuple(languages) if languages is not None else _get_default_languages()
    if verbose:
        print(f"Validating deck file: {file_path}")
    try:
        cards = parse_deck_file(file_path, languages=langs)
    except Exception as e:
        if verbose:
            print(f"FAILED TO PARSE: {e}")
        return False

    all_errors: List[str] = []
    all_warnings: List[str] = []
    seen_ids = set()
    category_counts: Dict[str, int] = {}

    if len(cards) == 0:
        all_errors.append("Deck is empty (0 cards). A deck must contain at least one card.")
        if verbose:
            _print_validation_results(0, {}, all_warnings, all_errors)
        return False
    if len(cards) > _MAX_DECK_CARDS:
        all_errors.append(f"Deck exceeds maximum allowed size ({len(cards)} > {_MAX_DECK_CARDS} cards).")

    for idx, card in enumerate(cards, start=1):
        errors, warnings = validate_card_dict(card, idx, languages=langs)
        all_errors.extend(errors)
        all_warnings.extend(warnings)
        if isinstance(card, dict):
            _track_card_identity(card, seen_ids, category_counts, all_errors)

    _check_deck_balance(len(cards), len(category_counts), all_warnings)

    if verbose:
        _print_validation_results(len(cards), category_counts, all_warnings, all_errors)

    return len(all_errors) == 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Validate Cutover Card Deck")
    parser.add_argument("file", help="Path to custom deck (.json or .csv)")
    parser.add_argument(
        "--languages",
        default="",
        help="Comma-separated language codes to check for completeness (defaults to SUPPORTED_LANGUAGES)",
    )
    args = parser.parse_args()

    cli_langs = tuple(x.strip().lower() for x in args.languages.split(",") if x.strip()) or None
    success = validate_deck(args.file, languages=cli_langs)
    sys.exit(0 if success else 1)
