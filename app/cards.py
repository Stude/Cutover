"""Card repository loader and query utilities."""
import copy
import json
import os
import logging
import threading
from typing import Any, Dict, List, Optional, Sequence, Tuple

from app.config import Config
from app.localization import (
    compute_etag,
    fallback_category_name,
    filter_card_languages,
    filter_cards_languages,
    filter_localized_mapping,
    inspect_deck_languages,
)

logger = logging.getLogger(__name__)

_CARDS: List[Dict[str, Any]] = []
_CATEGORIES: List[str] = []
_CATEGORIES_METADATA: List[Dict[str, Any]] = []
_CARDS_BY_ID: Dict[int, Dict[str, Any]] = {}
_CARDS_BY_CATEGORY: Dict[str, List[Dict[str, Any]]] = {}
_CATALOG_CACHE: Optional[Tuple[Tuple[str, ...], Dict[str, Any], str]] = None
_CATEGORY_META: Dict[str, Any] = {}
_FACILITATOR_PROMPTS: Dict[str, Any] = {}
_SANDBOX_DEMO: Dict[str, Any] = {}
_CARDS_LOCK = threading.Lock()
_CARD_IMAGES_PREFIX = "/card_assets/images/"
_CARD_IMAGES_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "card_assets",
    "images",
)


def resolve_card_image_url(image_url: Any, images_dir: Optional[str] = None) -> Any:
    """Prefer a sibling .webp illustration when image_url points to a local .png asset."""
    if not isinstance(image_url, str) or not image_url.startswith(_CARD_IMAGES_PREFIX):
        return image_url
    if not image_url.lower().endswith(".png"):
        return image_url
    rel_png = image_url[len(_CARD_IMAGES_PREFIX):]
    if "/" in rel_png or "\\" in rel_png or ".." in rel_png:
        return image_url
    webp_name = rel_png[:-4] + ".webp"
    target_dir = images_dir or _CARD_IMAGES_DIR
    if os.path.isfile(os.path.join(target_dir, webp_name)):
        return _CARD_IMAGES_PREFIX + webp_name
    return image_url


def apply_preferred_webp_urls(cards: List[Dict[str, Any]], images_dir: Optional[str] = None) -> List[Dict[str, Any]]:
    """Updates card dictionaries in-place to prefer existing .webp illustrations."""
    for card in cards:
        if isinstance(card, dict) and "image_url" in card:
            card["image_url"] = resolve_card_image_url(card["image_url"], images_dir=images_dir)
    return cards


def _extract_category_names(card: Dict[str, Any]) -> Dict[str, str]:
    """Extracts sanitized localized category name dictionary for a card."""
    cat = card["category"]
    cat_meta = card.get("category_name", {})
    if isinstance(cat_meta, dict) and cat_meta:
        name_dict = {str(k): str(v) for k, v in cat_meta.items() if v}
        if name_dict:
            return name_dict
    return fallback_category_name(cat, Config.DEFAULT_LANGUAGE, Config.SUPPORTED_LANGUAGES)


def _build_card_indexes(
    cards_list: List[Dict[str, Any]],
) -> Tuple[Dict[int, Dict[str, Any]], Dict[str, List[Dict[str, Any]]], List[Dict[str, Any]]]:
    """Builds ID index, localized category index, and category metadata list."""
    by_id = {c["id"]: c for c in cards_list}
    by_category: Dict[str, List[Dict[str, Any]]] = {}
    categories_metadata: List[Dict[str, Any]] = []
    seen_cats: set = set()

    for c in cards_list:
        cat = c["category"]
        name_dict = _extract_category_names(c)
        by_category.setdefault(cat, []).append(c)

        for loc_cat in name_dict.values():
            if loc_cat and loc_cat != cat:
                by_category.setdefault(loc_cat, []).append(c)

        if cat not in seen_cats:
            seen_cats.add(cat)
            categories_metadata.append({"id": cat, "name": name_dict})

    return by_id, by_category, categories_metadata


def load_cards() -> List[Dict[str, Any]]:
    """Loads card definitions from app/data/cards.json into memory caches.

    Returns:
        List of card dictionaries containing id, category, category_name, title, description, and image_url.
    """
    global _CARDS, _CATEGORIES, _CATEGORIES_METADATA, _CARDS_BY_ID, _CARDS_BY_CATEGORY, _CATALOG_CACHE
    if _CARDS:
        return _CARDS

    with _CARDS_LOCK:
        if _CARDS:
            return _CARDS
        _CATALOG_CACHE = None

        base_dir = os.path.dirname(os.path.abspath(__file__))
        cards_path = os.path.join(base_dir, "data", "cards.json")
        if not os.path.exists(cards_path):
            raise FileNotFoundError(f"Cards data file not found at {cards_path}")

        with open(cards_path, "r", encoding="utf-8") as f:
            cards_list = json.load(f)
        if isinstance(cards_list, list):
            apply_preferred_webp_urls(cards_list)

        by_id, by_category, categories_metadata = _build_card_indexes(cards_list)
        _CARDS_BY_ID = by_id
        _CARDS_BY_CATEGORY = by_category
        _CATEGORIES_METADATA = categories_metadata
        _CATEGORIES = sorted([m["id"] for m in categories_metadata])
        _CARDS = cards_list
    return _CARDS


def get_all_cards() -> List[Dict[str, Any]]:
    """Returns a deep copy of the complete list of loaded playing cards."""
    if not _CARDS:
        load_cards()
    return copy.deepcopy(_CARDS)


def get_cards_count() -> int:
    """Returns the number of loaded playing cards without copying."""
    if not _CARDS:
        load_cards()
    return len(_CARDS)


def get_cards_catalog_response() -> Tuple[Dict[str, Any], str]:
    """Returns cached read-only catalog payload and deterministic ETag filtered by supported languages."""
    global _CATALOG_CACHE
    if not _CARDS:
        load_cards()
    langs = tuple(Config.SUPPORTED_LANGUAGES)
    with _CARDS_LOCK:
        if _CATALOG_CACHE is None or _CATALOG_CACHE[0] != langs:
            filtered_cards = filter_cards_languages(_CARDS, langs)
            filtered_cats = [
                {
                    "id": m["id"],
                    "name": filter_localized_mapping(m.get("name", {}), langs),
                }
                for m in _CATEGORIES_METADATA
            ]
            lang_summary = inspect_deck_languages(_CARDS, langs, require_non_empty_desc=True)
            payload: Dict[str, Any] = {
                "total_cards": len(filtered_cards),
                "categories": filtered_cats,
                "cards": filtered_cards,
                "available_languages": lang_summary["available_languages"],
                "missing_languages": lang_summary["missing_languages"],
                "is_compatible": lang_summary["is_compatible"],
            }
            etag = compute_etag(payload)
            _CATALOG_CACHE = (langs, payload, etag)
        return _CATALOG_CACHE[1], _CATALOG_CACHE[2]


def _resolve_category_label(meta: Dict[str, Any], lang: str) -> str:
    """Resolves a category's localized label without leaking unsupported languages."""
    names = meta.get("name", {})
    if names.get(lang):
        return names[lang]
    if Config.DEFAULT_LANGUAGE and names.get(Config.DEFAULT_LANGUAGE):
        return names[Config.DEFAULT_LANGUAGE]
    for code in Config.SUPPORTED_LANGUAGES:
        if names.get(code):
            return names[code]
    return meta["id"]


def get_categories(lang: Optional[str] = None) -> List[Any]:
    """Returns the sorted list of threat categories, optionally localized to lang."""
    if not _CATEGORIES:
        load_cards()
    if lang:
        return sorted(_resolve_category_label(m, lang) for m in _CATEGORIES_METADATA)
    return _CATEGORIES


def parse_ascii_int_id(value: Any) -> Optional[int]:
    """Parses an ASCII non-negative integer card ID safely (<= 18 digits), or returns None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.isascii() and value.isdigit() and len(value) <= 18:
        return int(value)
    return None


def get_card_by_id(card_id: Any) -> Optional[Dict[str, Any]]:
    """Retrieves a single card by its integer or string ID, or None if not found."""
    if not _CARDS_BY_ID:
        load_cards()
    c = _CARDS_BY_ID.get(card_id)
    if c is not None:
        return c
    parsed_id = parse_ascii_int_id(card_id)
    if parsed_id is not None:
        return _CARDS_BY_ID.get(parsed_id)
    return None


def get_filtered_card_by_id(card_id: Any) -> Optional[Dict[str, Any]]:
    """Retrieves a single core card filtered to configured supported languages."""
    card = get_card_by_id(card_id)
    if card is None:
        return None
    return filter_card_languages(card, Config.SUPPORTED_LANGUAGES)


def _find_partial_category_match(cat_lower: str) -> List[Dict[str, Any]]:
    """Finds core cards matching a category substring when exact lookup misses."""
    if len(cat_lower) < 4:
        return []
    for k, v in _CARDS_BY_CATEGORY.items():
        kl = k.strip().lower()
        if cat_lower in kl or kl in cat_lower:
            return v
    return []


def _find_core_cards_by_category(category: str) -> List[Dict[str, Any]]:
    """Retrieve cards matching category from core deck with case-insensitive fallback."""
    res = _CARDS_BY_CATEGORY.get(category, [])
    if res:
        return res
    cat_lower = str(category).strip().lower()
    for k, v in _CARDS_BY_CATEGORY.items():
        if k.strip().lower() == cat_lower:
            return v
    return _find_partial_category_match(cat_lower)


def get_cards_by_category(category: str) -> List[Dict[str, Any]]:
    """Retrieves all cards belonging to a specific category from the core deck."""
    if not _CARDS_BY_CATEGORY:
        load_cards()
    return _find_core_cards_by_category(category)


def get_category_meta() -> Dict[str, Any]:
    """Loads and caches category visual metadata from app/data/category_meta.json."""
    global _CATEGORY_META
    with _CARDS_LOCK:
        if not _CATEGORY_META:
            meta_path = os.path.join(
                os.path.dirname(os.path.abspath(__file__)), "data", "category_meta.json"
            )
            with open(meta_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict):
                raise ValueError("category_meta.json must contain a JSON object.")
            _CATEGORY_META = data
        return copy.deepcopy(_CATEGORY_META)


def get_facilitator_prompts() -> Dict[str, Any]:
    """Loads and caches facilitator category prompts from app/data/facilitator_prompts.json."""
    global _FACILITATOR_PROMPTS
    with _CARDS_LOCK:
        if not _FACILITATOR_PROMPTS:
            prompts_path = os.path.join(
                os.path.dirname(os.path.abspath(__file__)), "data", "facilitator_prompts.json"
            )
            with open(prompts_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict):
                raise ValueError("facilitator_prompts.json must contain a JSON object.")
            _FACILITATOR_PROMPTS = data
        return copy.deepcopy(_FACILITATOR_PROMPTS)


def get_filtered_facilitator_prompts(supported_languages: Sequence[str]) -> Dict[str, Any]:
    """Returns facilitator prompts restricted to supported_languages."""
    prompts = get_facilitator_prompts()
    out: Dict[str, Any] = {}
    for cat_key, entry in prompts.items():
        if not isinstance(entry, dict):
            continue
        out[cat_key] = {
            "prompts": filter_localized_mapping(entry.get("prompts", {}), supported_languages),
            "framework": filter_localized_mapping(entry.get("framework", {}), supported_languages),
        }
    return out


def get_sandbox_demo() -> Dict[str, Any]:
    """Loads and caches sandbox demo fallback cards and buckets from app/data/sandbox_demo.json."""
    global _SANDBOX_DEMO
    with _CARDS_LOCK:
        if not _SANDBOX_DEMO:
            demo_path = os.path.join(
                os.path.dirname(os.path.abspath(__file__)), "data", "sandbox_demo.json"
            )
            with open(demo_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict):
                raise ValueError("sandbox_demo.json must contain a JSON object.")
            fallback = data.get("fallback_cards")
            if isinstance(fallback, list):
                apply_preferred_webp_urls(fallback)
            _SANDBOX_DEMO = data
        return copy.deepcopy(_SANDBOX_DEMO)


def get_filtered_sandbox_demo(supported_languages: Sequence[str]) -> Dict[str, Any]:
    """Returns sandbox demo cards and buckets filtered to supported_languages."""
    demo = get_sandbox_demo()
    filtered_buckets = []
    for b in demo.get("buckets", []):
        if isinstance(b, dict):
            b_copy = dict(b)
            b_copy["name"] = filter_localized_mapping(b_copy.get("name"), supported_languages)
            filtered_buckets.append(b_copy)
    return {
        "fallback_cards": filter_cards_languages(demo.get("fallback_cards", []), supported_languages),
        "buckets": filtered_buckets,
    }
