"""Preset deck repositories and metadata for Cutover workshops.

Provides five built-in threat decks (one general-purpose starter example plus four
standards-/regulation-aligned industry presets):
  1. Cutover Core (108 cards - General-purpose Cloud & SaaS Migration starter example)
  2. OWASP Top 10:2025 Web & App Security (60 cards)
  3. OWASP LLM & Agentic AI Security (54 cards, en/fi/la)
  4. DORA Financial Sector Resilience (54 cards)
  5. NIS2 Critical Infrastructure (54 cards)
"""
import copy
import json
import logging
import os
import threading
from typing import Any, Dict, List, Optional, Tuple

from app.cards import apply_preferred_webp_urls, get_all_cards, get_cards_catalog_response
from app.config import Config
from app.security import sanitize_log_text
from app.localization import (
    compute_etag,
    fallback_category_name,
    filter_cards_languages,
    filter_preset_entry_languages,
    inspect_deck_languages,
)

logger = logging.getLogger(__name__)

_PRESETS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "presets")
_PRESETS_METADATA_FILE = os.path.join(_PRESETS_DIR, "presets_metadata.json")
_PRESETS_CACHE: Dict[str, List[Dict[str, Any]]] = {}
_PRESETS_METADATA_CACHE: Optional[List[Dict[str, Any]]] = None
_PRESETS_METADATA_RESPONSE_CACHE: Optional[Tuple[Tuple[str, ...], Dict[str, Any], str]] = None
_PRESETS_RESPONSE_CACHE: Dict[Tuple[Tuple[str, ...], str], Tuple[Dict[str, Any], str]] = {}
_PRESETS_LOCK = threading.Lock()


def _load_presets_metadata_raw() -> List[Dict[str, Any]]:
    """Loads raw preset metadata list from presets_metadata.json."""
    global _PRESETS_METADATA_CACHE
    with _PRESETS_LOCK:
        if _PRESETS_METADATA_CACHE is not None:
            return copy.deepcopy(_PRESETS_METADATA_CACHE)

    try:
        with open(_PRESETS_METADATA_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, list):
            with _PRESETS_LOCK:
                _PRESETS_METADATA_CACHE = data
            return copy.deepcopy(data)
    except (OSError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        logger.debug("Failed to load presets metadata from %s: %s", _PRESETS_METADATA_FILE, exc)
    return []


def _extract_default_categories(cards: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Extracts unique category id/name pairs from a preset deck's cards."""
    seen_cats = set()
    default_cats = []
    for c in cards:
        cat = c.get("category")
        if not cat or cat in seen_cats:
            continue
        seen_cats.add(cat)
        cat_name = (
            c.get("category_name")
            if isinstance(c.get("category_name"), dict)
            else fallback_category_name(cat, Config.DEFAULT_LANGUAGE, Config.SUPPORTED_LANGUAGES)
        )
        default_cats.append({"id": cat, "name": cat_name})
    return default_cats


def _build_preset_metadata_entry(
    item: Dict[str, Any], langs: Tuple[str, ...]
) -> Dict[str, Any]:
    """Builds and filters metadata entry for a single preset deck."""
    entry = {k: v for k, v in item.items() if k != "filename"}
    pid = entry.get("id")
    cards = get_preset_deck_cards(pid) or [] if pid else []
    if pid and pid != "core" and "default_categories" not in entry:
        entry["default_categories"] = _extract_default_categories(cards)
    lang_summary = inspect_deck_languages(cards, langs, require_non_empty_desc=True)
    entry["available_languages"] = lang_summary["available_languages"]
    entry["missing_languages"] = lang_summary["missing_languages"]
    entry["is_compatible"] = lang_summary["is_compatible"]
    return filter_preset_entry_languages(entry, langs)


def get_available_preset_ids() -> List[str]:
    """Returns all built-in preset IDs defined in presets_metadata.json."""
    return [
        item["id"]
        for item in _load_presets_metadata_raw()
        if isinstance(item, dict) and item.get("id")
    ]


def is_preset_enabled(preset_id: str) -> bool:
    """Returns True if preset_id is permitted by Config.ENABLED_PRESETS (empty = all)."""
    enabled = tuple(Config.ENABLED_PRESETS)
    return not enabled or preset_id in enabled


def get_preset_decks_metadata() -> List[Dict[str, Any]]:
    """Returns metadata for enabled built-in deck presets filtered to configured supported languages."""
    raw = _load_presets_metadata_raw()
    langs = tuple(Config.SUPPORTED_LANGUAGES)
    return [
        _build_preset_metadata_entry(item, langs)
        for item in raw
        if is_preset_enabled(str(item.get("id", "")))
    ]


def get_preset_deck_cards(preset_id: str) -> Optional[List[Dict[str, Any]]]:
    """Retrieves a deep copy of the card list for a specific preset ID."""
    if preset_id == "core":
        return get_all_cards()

    with _PRESETS_LOCK:
        if preset_id in _PRESETS_CACHE:
            return copy.deepcopy(_PRESETS_CACHE[preset_id])

    filename = next(
        (item.get("filename") for item in _load_presets_metadata_raw() if item.get("id") == preset_id),
        None,
    )
    if not filename:
        return None

    filepath = os.path.join(_PRESETS_DIR, filename)
    if not os.path.exists(filepath):
        return None

    try:
        with open(filepath, "r", encoding="utf-8") as f:
            cards = json.load(f)
        if isinstance(cards, list):
            apply_preferred_webp_urls(cards)
        with _PRESETS_LOCK:
            _PRESETS_CACHE[preset_id] = cards
        return copy.deepcopy(cards)
    except (OSError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        logger.debug(
            "Failed to load preset deck '%s' from %s: %s",
            sanitize_log_text(preset_id),
            sanitize_log_text(filepath),
            sanitize_log_text(exc),
        )
        return None


def get_preset_decks_metadata_response() -> Tuple[Dict[str, Any], str]:
    """Returns cached read-only presets metadata payload and ETag without deepcopy."""
    global _PRESETS_METADATA_RESPONSE_CACHE
    langs = tuple(Config.SUPPORTED_LANGUAGES)
    enabled = tuple(Config.ENABLED_PRESETS)
    cache_key = (langs, enabled)
    with _PRESETS_LOCK:
        if _PRESETS_METADATA_RESPONSE_CACHE is not None and _PRESETS_METADATA_RESPONSE_CACHE[0] == cache_key:
            return _PRESETS_METADATA_RESPONSE_CACHE[1], _PRESETS_METADATA_RESPONSE_CACHE[2]
    presets = get_preset_decks_metadata()
    payload: Dict[str, Any] = {"presets": presets}
    res = (cache_key, payload, compute_etag(payload))
    with _PRESETS_LOCK:
        _PRESETS_METADATA_RESPONSE_CACHE = res
    return res[1], res[2]


def get_preset_deck_response(preset_id: str) -> Optional[Tuple[Dict[str, Any], str]]:
    """Returns cached read-only preset deck payload and ETag filtered by supported languages."""
    if not is_preset_enabled(preset_id):
        return None
    langs = tuple(Config.SUPPORTED_LANGUAGES)
    cache_key = (langs, preset_id)
    with _PRESETS_LOCK:
        if cache_key in _PRESETS_RESPONSE_CACHE:
            return _PRESETS_RESPONSE_CACHE[cache_key]

    if preset_id == "core":
        catalog = get_cards_catalog_response()[0]
        filtered_cards = catalog["cards"]
        lang_summary = {
            "available_languages": catalog["available_languages"],
            "missing_languages": catalog["missing_languages"],
            "is_compatible": catalog["is_compatible"],
        }
    else:
        raw_cards = get_preset_deck_cards(preset_id)
        if raw_cards is None:
            return None
        filtered_cards = filter_cards_languages(raw_cards, langs)
        lang_summary = inspect_deck_languages(raw_cards, langs, require_non_empty_desc=True)

    payload: Dict[str, Any] = {
        "preset_id": preset_id,
        "total_cards": len(filtered_cards),
        "cards": filtered_cards,
        "available_languages": lang_summary["available_languages"],
        "missing_languages": lang_summary["missing_languages"],
        "is_compatible": lang_summary["is_compatible"],
    }
    res = (payload, compute_etag(payload))
    with _PRESETS_LOCK:
        _PRESETS_RESPONSE_CACHE[cache_key] = res
    return res


def _send_preset_error(handler: Optional[Any], message: str, *, error_code: str) -> None:
    """Sends a 400 JSON error response when an HTTP handler is provided."""
    if handler is not None:
        from app.http_headers import send_error_json
        send_error_json(handler, 400, message, error_code=error_code)


def _resolve_preset_deck(
    preset_id: Any, handler: Optional[Any]
) -> Tuple[bool, Optional[List[Dict[str, Any]]]]:
    """Validates preset_id and loads its deck cards when specified."""
    if preset_id is not None and not isinstance(preset_id, str):
        _send_preset_error(handler, "preset_id must be a string.", error_code="invalid_preset_id")
        return False, None
    if preset_id and not is_preset_enabled(preset_id):
        _send_preset_error(handler, "Selected preset deck is not enabled.", error_code="preset_disabled")
        return False, None
    if not preset_id or preset_id == "core":
        return True, None
    loaded = get_preset_deck_cards(preset_id)
    if loaded is None:
        _send_preset_error(handler, "Unknown preset_id.", error_code="unknown_preset_id")
        return False, None
    lang_summary = inspect_deck_languages(loaded, Config.SUPPORTED_LANGUAGES)
    if not lang_summary["is_compatible"]:
        _send_preset_error(
            handler,
            "Selected preset deck does not contain any configured supported language.",
            error_code="deck_no_supported_languages",
        )
        return False, None
    return True, filter_cards_languages(loaded, Config.SUPPORTED_LANGUAGES)


def _validate_and_filter_custom_cards(
    data: Dict[str, Any], handler: Optional[Any]
) -> Tuple[bool, Optional[List[Dict[str, Any]]]]:
    """Validates, sanitizes, and language-filters custom_cards from request data."""
    from app.validation import sanitize_custom_cards, validate_submitted_custom_cards

    custom_cards = data.get("custom_cards")
    if custom_cards is None:
        return True, None
    if handler is not None and not validate_submitted_custom_cards(handler, custom_cards):
        return False, None
    custom_cards = sanitize_custom_cards(custom_cards, max_cards=500)
    lang_summary = inspect_deck_languages(custom_cards, Config.SUPPORTED_LANGUAGES)
    if custom_cards and not lang_summary["is_compatible"]:
        _send_preset_error(
            handler,
            "Custom deck does not contain any configured supported language.",
            error_code="deck_no_supported_languages",
        )
        return False, None
    return True, filter_cards_languages(custom_cards, Config.SUPPORTED_LANGUAGES)


def _validate_core_deck_allowed(handler: Optional[Any]) -> bool:
    """Validates that the core deck preset is enabled and language-compatible."""
    if not is_preset_enabled("core"):
        _send_preset_error(
            handler,
            "Selected preset deck is not enabled.",
            error_code="preset_disabled",
        )
        return False
    if not get_cards_catalog_response()[0]["is_compatible"]:
        _send_preset_error(
            handler,
            "Core deck does not contain any configured supported language.",
            error_code="deck_no_supported_languages",
        )
        return False
    return True


def resolve_preset_or_custom_cards(
    data: Dict[str, Any],
    handler: Optional[Any] = None,
) -> Optional[Tuple[Optional[List[Dict[str, Any]]], Optional[str]]]:
    """Resolves custom cards or preset deck based on request parameters."""
    preset_id = data.get("preset_id")
    ok, loaded_preset = _resolve_preset_deck(preset_id, handler)
    if not ok:
        return None

    custom_ok, custom_cards = _validate_and_filter_custom_cards(data, handler)
    if not custom_ok:
        return None

    if not custom_cards and loaded_preset is not None:
        return loaded_preset, preset_id
    if not custom_cards and (not preset_id or preset_id == "core"):
        if not _validate_core_deck_allowed(handler):
            return None

    return custom_cards, preset_id
