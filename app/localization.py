"""Language-agnostic localization filtering, inspection, and startup asset validation."""
from __future__ import annotations

import hashlib
import json
import os
from typing import Any, Dict, List, Optional, Sequence, Tuple

_DEFAULT_APP_DIR = os.path.dirname(os.path.abspath(__file__))


def compute_etag(payload: Dict[str, Any]) -> str:
    """Computes a deterministic quoted ETag for a JSON-serializable payload."""
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return f'"{hashlib.sha256(raw).hexdigest()[:16]}"'


def fallback_category_name(
    cat: str, default_language: str, supported_languages: Sequence[str]
) -> Dict[str, str]:
    """Builds a fallback category_name map keyed by configured default language when missing."""
    fallback_lang = default_language or (supported_languages[0] if supported_languages else "")
    return {fallback_lang: cat} if fallback_lang else {}


def filter_localized_mapping(value: Any, supported_languages: Sequence[str]) -> Any:
    """Filters a localized dict to configured supported languages, leaving scalars intact."""
    if not isinstance(value, dict):
        return value
    supported_set = set(supported_languages)
    return {k: v for k, v in value.items() if k in supported_set}


def filter_card_languages(
    card: Dict[str, Any], supported_languages: Sequence[str]
) -> Dict[str, Any]:
    """Returns a shallow copy of a card with localized dict fields restricted to supported languages."""
    filtered = dict(card)
    for field in ("title", "description", "category_name"):
        if field in filtered and isinstance(filtered[field], dict):
            filtered[field] = filter_localized_mapping(filtered[field], supported_languages)
    return filtered


def filter_cards_languages(
    cards: Sequence[Dict[str, Any]], supported_languages: Sequence[str]
) -> List[Dict[str, Any]]:
    """Filters localized dict fields across a list of card objects."""
    return [filter_card_languages(c, supported_languages) for c in cards if isinstance(c, dict)]


def _filter_default_category_item(
    cat_item: Any, supported_languages: Sequence[str]
) -> Any:
    """Filters localized category name on a single default_categories entry."""
    if not isinstance(cat_item, dict):
        return cat_item
    cat_copy = dict(cat_item)
    if isinstance(cat_copy.get("name"), dict):
        cat_copy["name"] = filter_localized_mapping(cat_copy["name"], supported_languages)
    return cat_copy


def filter_preset_entry_languages(
    entry: Dict[str, Any], supported_languages: Sequence[str]
) -> Dict[str, Any]:
    """Filters localized fields on a preset metadata entry to supported languages."""
    filtered = dict(entry)
    for field in ("name", "description", "badge"):
        if field in filtered and isinstance(filtered[field], dict):
            filtered[field] = filter_localized_mapping(filtered[field], supported_languages)
    if isinstance(filtered.get("default_categories"), list):
        filtered["default_categories"] = [
            _filter_default_category_item(cat_item, supported_languages)
            for cat_item in filtered["default_categories"]
        ]
    return filtered


def _has_non_empty_lang_str(mapping: Any, lang: str, allow_empty_str: bool = False) -> bool:
    """Checks whether a dict contains a string value (optionally non-empty) for lang."""
    if not isinstance(mapping, dict) or lang not in mapping:
        return False
    val = mapping[lang]
    if not isinstance(val, str):
        return False
    return True if allow_empty_str else bool(val.strip())


def _is_card_valid_for_lang(
    card: Any, lang: str, require_non_empty_desc: bool
) -> bool:
    """Checks whether a single card dict satisfies localized fields for lang."""
    if not isinstance(card, dict):
        return True
    for field in ("title", "category_name"):
        val = card.get(field)
        if isinstance(val, dict) and not _has_non_empty_lang_str(val, lang):
            return False
    desc_val = card.get("description")
    if isinstance(desc_val, dict) and not _has_non_empty_lang_str(
        desc_val, lang, allow_empty_str=not require_non_empty_desc
    ):
        return False
    return True


def _deck_supports_language(
    cards: Sequence[Dict[str, Any]], lang: str, require_non_empty_desc: bool
) -> bool:
    """Returns True when every card in the deck provides valid text for lang."""
    return all(_is_card_valid_for_lang(c, lang, require_non_empty_desc) for c in cards)


def inspect_deck_languages(
    cards: Sequence[Dict[str, Any]],
    supported_languages: Sequence[str],
    require_non_empty_desc: bool = False,
) -> Dict[str, Any]:
    """Inspects a card deck for language compatibility against supported_languages."""
    if not cards:
        return {
            "is_language_neutral": False,
            "available_languages": [],
            "missing_languages": list(supported_languages),
            "is_compatible": False,
        }

    has_any_localized_dict = any(
        isinstance(c.get(field), dict)
        for c in cards
        if isinstance(c, dict)
        for field in ("title", "description", "category_name")
    )
    if not has_any_localized_dict:
        return {
            "is_language_neutral": True,
            "available_languages": list(supported_languages),
            "missing_languages": [],
            "is_compatible": True,
        }

    available: List[str] = []
    missing: List[str] = []
    for lang in supported_languages:
        target = available if _deck_supports_language(cards, lang, require_non_empty_desc) else missing
        target.append(lang)

    return {
        "is_language_neutral": False,
        "available_languages": available,
        "missing_languages": missing,
        "is_compatible": len(available) > 0,
    }


def _load_json_asset(path: str, label: str, errors: List[str]) -> Optional[Any]:
    """Loads and decodes a JSON asset file, appending a descriptive error on failure."""
    if not os.path.isfile(path):
        errors.append(f"Missing required translation/data file for {label}: {path}")
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        errors.append(f"Invalid JSON in {label} ({path}): {exc}")
        return None


def _validate_ui_locale_files(
    supported_languages: Sequence[str], app_dir: str, errors: List[str]
) -> None:
    """Verifies every configured language has a valid non-empty static/i18n/<lang>.json file."""
    i18n_dir = os.path.join(app_dir, "static", "i18n")
    for lang in supported_languages:
        locale_path = os.path.join(i18n_dir, f"{lang}.json")
        data = _load_json_asset(locale_path, f"UI locale '{lang}'", errors)
        if data is None:
            continue
        if not isinstance(data, dict) or len(data) == 0:
            errors.append(f"UI locale file must be a non-empty JSON object: {locale_path}")
            continue
        bad_entries = [
            k for k, v in data.items()
            if not isinstance(k, str) or not k.strip() or not isinstance(v, str) or not v.strip()
        ]
        if bad_entries:
            sample = ", ".join(repr(k) for k in bad_entries[:5])
            errors.append(f"UI locale '{lang}' ({locale_path}) has empty or non-string entries: {sample}")


def _validate_single_list_item(
    item: Any,
    idx: int,
    label: str,
    fields: Sequence[str],
    supported_languages: Sequence[str],
    errors: List[str],
) -> None:
    """Validates localized dict fields on a single object within a JSON list."""
    if not isinstance(item, dict):
        errors.append(f"{label}[{idx}] must be an object.")
        return
    item_id = item.get("id", idx)
    for field in fields:
        val = item.get(field)
        for lang in supported_languages:
            if not _has_non_empty_lang_str(val, lang):
                errors.append(f"{label} item '{item_id}' missing non-empty '{field}.{lang}' translation.")


def _validate_localized_list_items(
    items: Any,
    label: str,
    fields: Sequence[str],
    supported_languages: Sequence[str],
    errors: List[str],
) -> None:
    """Validates localized dict fields across every object in a JSON list."""
    if not isinstance(items, list) or len(items) == 0:
        errors.append(f"{label} must be a non-empty JSON list.")
        return
    for idx, item in enumerate(items):
        _validate_single_list_item(item, idx, label, fields, supported_languages, errors)


def _validate_prompt_list_for_lang(
    cat_key: str, prompts_map: Any, lang: str, errors: List[str]
) -> None:
    """Validates non-empty string list of prompts for one category and language."""
    lang_prompts = prompts_map.get(lang) if isinstance(prompts_map, dict) else None
    if (
        not isinstance(lang_prompts, list)
        or len(lang_prompts) == 0
        or not all(isinstance(p, str) and p.strip() for p in lang_prompts)
    ):
        errors.append(
            f"data/facilitator_prompts.json['{cat_key}'] missing non-empty 'prompts.{lang}' list."
        )


def _validate_prompt_framework_for_lang(
    cat_key: str, framework_map: Any, lang: str, errors: List[str]
) -> None:
    """Validates localized framework text for one category and language."""
    if isinstance(framework_map, dict):
        if not _has_non_empty_lang_str(framework_map, lang):
            errors.append(
                f"data/facilitator_prompts.json['{cat_key}'] missing non-empty 'framework.{lang}' text."
            )
    elif not (isinstance(framework_map, str) and framework_map.strip()):
        errors.append(
            f"data/facilitator_prompts.json['{cat_key}'] missing valid 'framework' field."
        )


def _validate_facilitator_prompts_asset(
    prompts_data: Any, supported_languages: Sequence[str], errors: List[str]
) -> None:
    """Validates facilitator_prompts.json entries for every supported language."""
    if not isinstance(prompts_data, dict) or len(prompts_data) == 0:
        errors.append("data/facilitator_prompts.json must be a non-empty JSON object.")
        return
    for cat_key, entry in prompts_data.items():
        if not isinstance(entry, dict):
            errors.append(f"data/facilitator_prompts.json['{cat_key}'] must be an object.")
            continue
        prompts_map = entry.get("prompts")
        framework_map = entry.get("framework")
        for lang in supported_languages:
            _validate_prompt_list_for_lang(cat_key, prompts_map, lang, errors)
            _validate_prompt_framework_for_lang(cat_key, framework_map, lang, errors)


def _validate_sandbox_demo_asset(
    demo_data: Any, supported_languages: Sequence[str], errors: List[str]
) -> None:
    """Validates sandbox_demo.json cards and buckets for every supported language."""
    if not isinstance(demo_data, dict):
        errors.append("data/sandbox_demo.json must be a JSON object.")
        return
    _validate_localized_list_items(
        demo_data.get("fallback_cards"),
        "data/sandbox_demo.json:fallback_cards",
        ("title", "description", "category_name"),
        supported_languages,
        errors,
    )
    _validate_localized_list_items(
        demo_data.get("buckets"),
        "data/sandbox_demo.json:buckets",
        ("name",),
        supported_languages,
        errors,
    )


def _validate_auxiliary_data_files(
    supported_languages: Sequence[str], app_dir: str, errors: List[str]
) -> Optional[List[Dict[str, Any]]]:
    """Validates buckets, avatars, prompts, sandbox demo, and presets metadata; returns presets metadata."""
    data_dir = os.path.join(app_dir, "data")

    buckets = _load_json_asset(os.path.join(data_dir, "default_buckets.json"), "default_buckets.json", errors)
    if buckets is not None:
        _validate_localized_list_items(buckets, "data/default_buckets.json", ("name",), supported_languages, errors)

    avatars = _load_json_asset(os.path.join(data_dir, "avatars.json"), "avatars.json", errors)
    if avatars is not None:
        _validate_localized_list_items(
            avatars, "data/avatars.json", ("name", "mythology", "title", "description"), supported_languages, errors
        )

    prompts = _load_json_asset(
        os.path.join(data_dir, "facilitator_prompts.json"), "facilitator_prompts.json", errors
    )
    if prompts is not None:
        _validate_facilitator_prompts_asset(prompts, supported_languages, errors)

    demo = _load_json_asset(os.path.join(data_dir, "sandbox_demo.json"), "sandbox_demo.json", errors)
    if demo is not None:
        _validate_sandbox_demo_asset(demo, supported_languages, errors)

    presets_meta = _load_json_asset(
        os.path.join(data_dir, "presets", "presets_metadata.json"), "presets_metadata.json", errors
    )
    if presets_meta is not None:
        _validate_localized_list_items(
            presets_meta,
            "data/presets/presets_metadata.json",
            ("name", "description", "badge"),
            supported_languages,
            errors,
        )
        return presets_meta if isinstance(presets_meta, list) else None
    return None


def _collect_deck_specs(
    data_dir: str, presets_meta: Optional[List[Dict[str, Any]]]
) -> List[Tuple[str, str]]:
    """Builds list of (deck_id, path) tuples for core and preset decks."""
    deck_specs: List[Tuple[str, str]] = [("core", os.path.join(data_dir, "cards.json"))]
    if not presets_meta:
        return deck_specs
    for item in presets_meta:
        if isinstance(item, dict) and item.get("filename") and item.get("id"):
            deck_specs.append(
                (str(item["id"]), os.path.join(data_dir, "presets", str(item["filename"])))
            )
    return deck_specs


def _inspect_single_built_in_deck(
    deck_id: str,
    deck_path: str,
    supported_languages: Sequence[str],
    errors: List[str],
    warnings: List[str],
) -> Sequence[str]:
    """Loads and inspects a single built-in deck, returning its available languages."""
    cards = _load_json_asset(deck_path, f"deck '{deck_id}'", errors)
    if cards is None:
        return ()
    if not isinstance(cards, list) or len(cards) == 0:
        errors.append(f"Built-in deck '{deck_id}' ({deck_path}) must be a non-empty JSON list.")
        return ()
    summary = inspect_deck_languages(cards, supported_languages, require_non_empty_desc=True)
    if summary["missing_languages"]:
        warnings.append(
            f"Built-in deck '{deck_id}' lacks translations for supported language(s): "
            f"{', '.join(summary['missing_languages'])}"
        )
    return summary["available_languages"]


def _validate_built_in_decks(
    supported_languages: Sequence[str],
    app_dir: str,
    presets_meta: Optional[List[Dict[str, Any]]],
    errors: List[str],
    warnings: List[str],
) -> None:
    """Checks built-in decks: each supported language needs >= 1 complete deck; warns on partial deck coverage."""
    data_dir = os.path.join(app_dir, "data")
    deck_specs = _collect_deck_specs(data_dir, presets_meta)

    languages_with_complete_deck = set()
    for deck_id, deck_path in deck_specs:
        languages_with_complete_deck.update(
            _inspect_single_built_in_deck(
                deck_id, deck_path, supported_languages, errors, warnings
            )
        )

    uncovered = [lang for lang in supported_languages if lang not in languages_with_complete_deck]
    if uncovered:
        errors.append(
            "No complete built-in card deck available for supported language(s): "
            + ", ".join(uncovered)
        )


def validate_auxiliary_data_files(
    supported_languages: Sequence[str], app_dir: Optional[str] = None
) -> Tuple[List[str], Optional[List[Dict[str, Any]]]]:
    """Public wrapper validating buckets, avatars, prompts, demo, and presets metadata."""
    errors: List[str] = []
    presets_meta = _validate_auxiliary_data_files(supported_languages, app_dir or _DEFAULT_APP_DIR, errors)
    return errors, presets_meta


def validate_translation_assets(
    supported_languages: Sequence[str],
    app_dir: Optional[str] = None,
) -> List[str]:
    """Validates all required UI locale files, auxiliary data, and built-in decks.

    Raises ValueError on missing/invalid required translation files, and returns non-fatal warnings.
    """
    base = app_dir or _DEFAULT_APP_DIR
    errors: List[str] = []
    warnings: List[str] = []

    _validate_ui_locale_files(supported_languages, base, errors)
    presets_meta = _validate_auxiliary_data_files(supported_languages, base, errors)
    _validate_built_in_decks(supported_languages, base, presets_meta, errors, warnings)

    if errors:
        raise ValueError(
            "Missing or invalid required translation files for configured SUPPORTED_LANGUAGES "
            f"{tuple(supported_languages)}:\n- " + "\n- ".join(errors)
        )
    return warnings
