"""Input validation, schema checks, and sanitization routines for Cutover.

Validates game creation payloads, buckets, groups, player structures, custom cards,
and workshop triage notes with defensive character limits and regex matching.
"""
from __future__ import annotations

from http.server import BaseHTTPRequestHandler
import json
import math
import os
import re
import time
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from app.avatars import assign_random_avatars
from app.cards import parse_ascii_int_id
from app.config import Config
from app.localization import filter_localized_mapping
from app.http_headers import (
    ERR_INVALID_CONTENT_LENGTH,
    ERR_TOO_MANY_REQUESTS,
    MIME_JSON,
    _is_https_request,
    extract_request_origin,
    get_client_ip,
    is_origin_allowed,
    log_security_event,
    send_error_json,
)
from app.runtime import session_rate_limiter
from app.security import generate_player_token

_BUCKET_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,50}$")
_HEX_COLOR_RE = re.compile(r"^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")
_IMAGE_URL_RE = re.compile(
    r"^/(?:card_assets/images|static)/[a-z0-9._/-]+\.(?:png|webp|svg|jpg|jpeg)$",
    re.IGNORECASE,
)
FORBIDDEN_JSON_KEYS = frozenset({"__proto__", "constructor", "prototype"})


def _sanitize_card_id(raw_id: Any) -> Optional[Any]:
    """Normalizes and validates a card identifier."""
    parsed_id = parse_ascii_int_id(raw_id)
    if parsed_id is not None:
        return parsed_id
    if isinstance(raw_id, bool) or not isinstance(raw_id, str):
        return None
    cid = raw_id[:64].strip()
    if not cid or cid in FORBIDDEN_JSON_KEYS:
        return None
    return cid


def clean_str(val: Any, max_len: int) -> str:
    """Returns a stripped string bounded to max_len, or '' for non-string inputs."""
    return val.strip()[:max_len] if isinstance(val, str) else ""


def _sanitize_localized_or_str(val: Any, max_len: int) -> Any:
    """Sanitizes text that may be a localized dictionary or flat string with at most 10 language keys."""
    if isinstance(val, dict):
        return {
            clean_str(k, 10): clean_str(v, max_len)
            for i, (k, v) in enumerate(val.items())
            if i < 10 and isinstance(k, str) and clean_str(k, 10) and clean_str(k, 10) not in FORBIDDEN_JSON_KEYS
        }
    return clean_str(val, max_len)


def _sanitize_single_card(c: Any) -> Optional[Dict[str, Any]]:
    """Sanitizes a single custom card object."""
    if not isinstance(c, dict):
        return None
    cid = _sanitize_card_id(c.get("id"))
    if cid is None:
        return None

    card_obj: Dict[str, Any] = {
        "id": cid,
        "title": _sanitize_localized_or_str(c.get("title", ""), 200),
        "description": _sanitize_localized_or_str(c.get("description", ""), 2000),
        "category": clean_str(c.get("category"), 100) or "Custom",
        "custom": True,
        "is_custom": True,
    }
    raw_cat_name = c.get("category_name")
    if raw_cat_name:
        card_obj["category_name"] = _sanitize_localized_or_str(raw_cat_name, 100)
    created_by = clean_str(c.get("created_by"), 100)
    if created_by:
        card_obj["created_by"] = created_by

    img = clean_str(c.get("image_url"), 300)
    if (
        len(img) <= 300
        and _IMAGE_URL_RE.match(img)
        and ".." not in img
    ):
        card_obj["image_url"] = img
    else:
        card_obj["image_url"] = "/card_assets/images/card_back.webp"

    if "severity" in c:
        card_obj["severity"] = clean_str(c["severity"], 50)
    return card_obj


def sanitize_custom_cards(raw_cards: Any, max_cards: int = 50) -> List[Dict[str, Any]]:
    """Sanitizes and caps custom card definitions from client payloads."""
    if not isinstance(raw_cards, list):
        return []
    sanitized: List[Dict[str, Any]] = []
    for c in raw_cards[:max_cards]:
        card = _sanitize_single_card(c)
        if card is not None:
            sanitized.append(card)
    return sanitized


def _normalize_note_timestamp(raw_ts: Any) -> Any:
    """Normalizes a note timestamp to a finite number, bounded string, or current epoch."""
    if isinstance(raw_ts, (int, float)) and not isinstance(raw_ts, bool) and math.isfinite(raw_ts):
        return raw_ts
    if isinstance(raw_ts, str) and raw_ts.strip():
        return raw_ts.strip()[:64]
    return time.time()


def _sanitize_single_note_item(item: Any) -> Any:
    """Sanitizes a single note entry (dict or string)."""
    if not isinstance(item, dict):
        return str(item)[:5000] if isinstance(item, str) else None

    c_item: Dict[str, Any] = {
        "text": clean_str(item.get("text"), 5000),
        "author": clean_str(item.get("author"), 100),
        "timestamp": _normalize_note_timestamp(item.get("timestamp")),
    }
    if "id" in item:
        c_item["id"] = clean_str(item["id"], 50)
    raw_priority = clean_str(item.get("priority"), 10).upper()
    if raw_priority in ("P1", "P2", "P3"):
        c_item["priority"] = raw_priority
    raw_owner = clean_str(item.get("owner"), 64)
    if raw_owner:
        c_item["owner"] = raw_owner
    return c_item


def _sanitize_card_notes(val: Any) -> Any:
    """Sanitizes the note value for a given card (list, dict, or scalar)."""
    if isinstance(val, list):
        clean_list = []
        for item in val[:100]:
            clean_item = _sanitize_single_note_item(item)
            if clean_item is not None:
                clean_list.append(clean_item)
        return clean_list
    if isinstance(val, dict):
        return {
            clean_str(k, 50): clean_str(v, 5000)
            for k, v in list(val.items())[:50]
            if isinstance(k, str) and clean_str(k, 50) and clean_str(k, 50) not in FORBIDDEN_JSON_KEYS
        }
    if isinstance(val, str):
        return val[:5000]
    return ""


def sanitize_notes_dict(raw_notes: Any) -> Dict[str, Any]:
    """Sanitizes notes mapping ensuring max 200 cards and max 5000 chars per note."""
    if not isinstance(raw_notes, dict):
        return {}
    clean_notes = {}
    for cid, val in list(raw_notes.items())[:200]:
        key = str(cid)[:50]
        if key not in FORBIDDEN_JSON_KEYS:
            clean_notes[key] = _sanitize_card_notes(val)
    return clean_notes


def parse_content_length(handler: BaseHTTPRequestHandler) -> Optional[int]:
    """Parses and validates Content-Length header against max payload size limits."""
    content_length_str = handler.headers.get("Content-Length")
    if not content_length_str:
        send_error_json(handler, 400, "Missing Content-Length header.")
        return None
    try:
        content_length = int(content_length_str)
    except ValueError:
        send_error_json(handler, 400, ERR_INVALID_CONTENT_LENGTH)
        return None

    if content_length < 0:
        send_error_json(handler, 400, ERR_INVALID_CONTENT_LENGTH)
        return None

    if content_length > Config.MAX_PAYLOAD_BYTES:
        send_error_json(
            handler, 413, f"Payload exceeds maximum allowed size of {Config.MAX_PAYLOAD_BYTES} bytes."
        )
        return None
    return content_length


def _reject_json_constant(constant: str) -> None:
    raise ValueError(f"Invalid JSON constant: {constant}")


def _step_json_depth(ch: str, state: List[Any]) -> bool:
    """Updates [depth, in_string, escaped, max_depth] for one char; True if depth exceeded."""
    if state[2]:
        state[2] = False
        return False
    if ch == "\\" and state[1]:
        state[2] = True
        return False
    if ch == '"':
        state[1] = not state[1]
        return False
    if not state[1] and ch in "{[":
        state[0] += 1
        return state[0] > state[3]
    if not state[1] and ch in "}]":
        state[0] = max(0, state[0] - 1)
    return False


def _parse_finite_float(value: str) -> float:
    """Rejects overflowing JSON floats such as 1e309 that evaluate to +/-Infinity."""
    parsed = float(value)
    if not math.isfinite(parsed):
        raise ValueError("Non-finite float value is not permitted in JSON")
    return parsed


def _exceeds_json_depth(raw_text: str, max_depth: int = 16) -> bool:
    """Checks JSON bracket/brace nesting depth in linear O(n) time outside strings."""
    state: List[Any] = [0, False, False, max_depth]
    return any(_step_json_depth(ch, state) for ch in raw_text)


def read_and_parse_json(
    handler: BaseHTTPRequestHandler,
    content_length: int,
    timeout_seconds: float = 5.0,
) -> Optional[Dict[str, Any]]:
    """Reads payload bytes from the request socket with a total deadline and parses as a JSON object."""
    read_fn = getattr(handler.rfile, "read1", handler.rfile.read)
    deadline = time.monotonic() + timeout_seconds
    chunks = []
    remaining = content_length
    try:
        while remaining > 0:
            if time.monotonic() > deadline:
                handler.close_connection = True
                send_error_json(handler, 408, "Request body read timeout.")
                return None
            chunk = read_fn(min(16384, remaining))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
    except OSError:
        handler.close_connection = True
        send_error_json(handler, 408, "Request body read timeout.")
        return None

    if remaining > 0:
        handler.close_connection = True
        send_error_json(handler, 400, "Incomplete request body.")
        return None

    raw_data = b"".join(chunks)
    try:
        raw_text = raw_data.decode("utf-8")
        if _exceeds_json_depth(raw_text, max_depth=16):
            send_error_json(handler, 400, "JSON payload exceeds maximum nesting depth.")
            return None
        parsed = json.loads(raw_text, parse_constant=_reject_json_constant, parse_float=_parse_finite_float)
        if not isinstance(parsed, dict):
            send_error_json(handler, 400, "JSON payload must be an object.")
            return None
        return parsed
    except (ValueError, RecursionError):
        send_error_json(handler, 400, "Invalid JSON payload.")
        return None


def parse_json_body(handler: BaseHTTPRequestHandler, session_limiter: Any = None) -> Optional[Dict[str, Any]]:
    """Enforces Content-Type application/json, validates Origin for CSRF, and parses JSON body."""
    content_type = handler.headers.get("Content-Type", "")
    if not content_type.lower().startswith(MIME_JSON):
        send_error_json(handler, 415, "Content-Type must be application/json.")
        return None

    client_ip = get_client_ip(handler)
    req_origin = extract_request_origin(handler)
    host_header = handler.headers.get("Host", "")
    if req_origin and not is_origin_allowed(req_origin, host_header, is_https=_is_https_request(handler)):
        log_security_event("csrf_origin_rejected", client_ip)
        send_error_json(handler, 403, "Untrusted Origin rejected.")
        return None

    if session_limiter and Config.RATE_LIMIT_ENABLED and not session_limiter.is_allowed(client_ip):
        log_security_event("session_rate_limited", client_ip)
        send_error_json(handler, 429, ERR_TOO_MANY_REQUESTS)
        return None

    content_length = parse_content_length(handler)
    if content_length is None:
        return None
    return read_and_parse_json(handler, content_length)


def _validate_game_password(handler: BaseHTTPRequestHandler, raw_pw: Any) -> Optional[str]:
    """Validates facilitator master password type and length bounds."""
    if not isinstance(raw_pw, str):
        send_error_json(handler, 400, "Password must be a string.")
        return None
    if len(raw_pw) < 8 or not raw_pw.strip():
        send_error_json(handler, 400, "Password must be at least 8 characters long.")
        return None
    if len(raw_pw) > 128:
        send_error_json(handler, 400, "Password exceeds maximum length of 128 characters.")
        return None
    return raw_pw


def validate_create_game_basics(
    handler: BaseHTTPRequestHandler, data: Dict[str, Any]
) -> Optional[Tuple[str, str, int]]:
    """Validates game name, password, and deck size."""
    raw_name = data.get("name")
    if raw_name is not None and not isinstance(raw_name, str):
        send_error_json(handler, 400, "Game name must be a string.")
        return None
    game_name = (raw_name if raw_name is not None else "SaaS Migration Threat Model").strip()[:100]
    password = _validate_game_password(handler, data.get("password"))
    if password is None:
        return None

    raw_deck_size = data.get("deck_size", 54)
    if isinstance(raw_deck_size, bool):
        send_error_json(handler, 400, "Deck size must be a valid integer.")
        return None
    try:
        deck_size = int(raw_deck_size)
    except (ValueError, TypeError, OverflowError):
        send_error_json(handler, 400, "Deck size must be a valid integer.")
        return None
    if deck_size < 1 or deck_size > 200:
        send_error_json(handler, 400, "Deck size must be between 1 and 200 cards.")
        return None
    return game_name, password, deck_size


def validate_categories_field(
    handler: BaseHTTPRequestHandler, raw_categories: Any
) -> Optional[List[str]]:
    """Validates top-level categories field as None or a bounded list of strings."""
    if raw_categories is None:
        return []
    if not isinstance(raw_categories, list) or len(raw_categories) > 50 or not all(
        isinstance(c, str) for c in raw_categories
    ):
        send_error_json(handler, 400, "categories must be a list of strings.")
        return None
    return [c[:100] for c in raw_categories]


def _load_default_buckets() -> List[Dict[str, Any]]:
    """Loads default triage bucket definitions from app/data/default_buckets.json."""
    buckets_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "default_buckets.json")
    with open(buckets_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, list):
        raise ValueError("default_buckets.json must contain a list of bucket objects.")
    return data


_DEFAULT_BUCKETS: List[Dict[str, Any]] = _load_default_buckets()


def get_filtered_default_buckets(supported_languages: Sequence[str]) -> List[Dict[str, Any]]:
    """Returns default buckets with localized names filtered to supported_languages."""
    out: List[Dict[str, Any]] = []
    for bucket in _DEFAULT_BUCKETS:
        item = dict(bucket)
        item["name"] = filter_localized_mapping(item.get("name"), supported_languages)
        out.append(item)
    return out


def _sanitize_single_bucket(handler: BaseHTTPRequestHandler, b: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Validates and normalizes a single triage bucket object."""
    raw_id = b.get("id")
    raw_id_str = raw_id.strip() if isinstance(raw_id, str) else ""
    if not _BUCKET_ID_RE.match(raw_id_str) or raw_id_str in FORBIDDEN_JSON_KEYS:
        send_error_json(handler, 400, f"Invalid bucket id '{raw_id_str[:20]}' (must match ^[a-zA-Z0-9_-]{{1,50}}$).")
        return None

    clean_name = _sanitize_localized_or_str(b.get("name"), 80)
    b_color = b.get("color", "").strip() if isinstance(b.get("color"), str) else ""
    clean_bucket: Dict[str, Any] = {
        "id": raw_id_str,
        "name": clean_name,
        "color": b_color if _HEX_COLOR_RE.match(b_color) else "#0072B2",
    }
    if isinstance(b.get("symbol"), str):
        clean_bucket["symbol"] = b["symbol"][:10].strip()
    return clean_bucket


def process_create_game_buckets(
    handler: BaseHTTPRequestHandler, buckets_input: Any
) -> Optional[List[Dict[str, Any]]]:
    """Validates and normalizes workshop triage buckets."""
    if not isinstance(buckets_input, list) or len(buckets_input) == 0:
        return get_filtered_default_buckets(Config.SUPPORTED_LANGUAGES)
    if len(buckets_input) > 15:
        send_error_json(handler, 400, "Maximum of 15 triage categories/buckets allowed.")
        return None
    if not all(isinstance(b, dict) for b in buckets_input):
        send_error_json(handler, 400, "Each bucket must be an object.")
        return None

    sanitized_buckets = []
    for b in buckets_input:
        clean_bucket = _sanitize_single_bucket(handler, b)
        if clean_bucket is None:
            return None
        sanitized_buckets.append(clean_bucket)
    return sanitized_buckets


def parse_forced_card_ids(handler: BaseHTTPRequestHandler, raw_forced: Any, gname: str) -> Optional[List[Any]]:
    """Parses and sanitizes forced card IDs for a group."""
    if raw_forced is None:
        return []
    if not isinstance(raw_forced, list):
        send_error_json(handler, 400, f"Forced card IDs for group '{gname}' must be a list.")
        return None
    clean_forced_ids = []
    for fc in raw_forced[:200]:
        if fc is None or isinstance(fc, bool) or not isinstance(fc, (int, str)):
            continue
        clean_id_str = str(fc).strip().lstrip("#")[:64]
        if not clean_id_str:
            continue
        try:
            clean_forced_ids.append(int(clean_id_str))
        except ValueError:
            clean_forced_ids.append(clean_id_str)
    return clean_forced_ids


def _validate_group_categories(
    handler: BaseHTTPRequestHandler, g: Dict[str, Any], gname: str
) -> Optional[List[str]]:
    """Validates and returns a group's categories list, or None after sending 400."""
    cats = g.get("categories", [])
    if not isinstance(cats, list):
        send_error_json(handler, 400, f"Categories for group '{gname}' must be a list.")
        return None
    if len(cats) > 50:
        send_error_json(handler, 400, f"Too many categories for group '{gname}' (max 50).")
        return None
    if not all(isinstance(c, str) for c in cats):
        send_error_json(handler, 400, f"Categories for group '{gname}' must contain only strings.")
        return None
    if any(len(c.strip()) > 100 for c in cats):
        send_error_json(handler, 400, f"Category name in group '{gname}' is too long (max 100).")
        return None
    return cats


def _build_group_players(
    players_input: List[Any],
    gid: str,
    gname: str,
    assigned_avatars: List[str],
    avatar_cursor: List[int],
    player_token_map: Dict[str, Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Normalizes player objects for a group and populates player_token_map."""
    proc_players = []
    for p_idx, p in enumerate(players_input):
        pname = clean_str(p.get("name"), 80) if isinstance(p, dict) else clean_str(p, 80)
        pname = pname or f"Player {p_idx+1}"
        pid = f"p_{gid}_{p_idx+1}"
        ptoken = generate_player_token()
        cur = avatar_cursor[0]
        avatar_cursor[0] += 1
        avatar_id = assigned_avatars[cur] if cur < len(assigned_avatars) else "fenrir"
        player_meta = {
            "player_id": pid,
            "player_name": pname,
            "group_id": gid,
            "group_name": gname,
            "avatar": avatar_id,
            "player_index": cur + 1,
        }
        proc_players.append({
            "id": pid,
            "name": pname,
            "token": ptoken,
            "avatar": avatar_id,
            "player_index": cur + 1,
        })
        player_token_map[ptoken] = player_meta
    return proc_players


def process_single_group(
    handler: BaseHTTPRequestHandler,
    g_idx: int,
    g: Dict[str, Any],
    assigned_avatars: List[str],
    avatar_cursor: List[int],
    player_token_map: Dict[str, Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    """Processes one group and its assigned players."""
    if not isinstance(g, dict):
        send_error_json(handler, 400, "Each group must be an object.")
        return None
    gid = f"g_{g_idx+1}"
    gname = clean_str(g.get("name"), 80) or f"Group {g_idx+1}"
    cats = _validate_group_categories(handler, g, gname)
    if cats is None:
        return None
    players_input = g.get("players", [])
    if not isinstance(players_input, list) or not players_input:
        send_error_json(handler, 400, f"Group '{gname}' has no players.")
        return None

    proc_players = _build_group_players(
        players_input, gid, gname, assigned_avatars, avatar_cursor, player_token_map
    )

    clean_forced_ids = parse_forced_card_ids(handler, g.get("forced_card_ids"), gname)
    if clean_forced_ids is None:
        return None

    return {
        "id": gid,
        "name": gname,
        "categories": cats,
        "players": proc_players,
        "forced_card_ids": clean_forced_ids,
    }


def _count_total_players(handler: BaseHTTPRequestHandler, groups_input: List[Any]) -> Optional[int]:
    """Validates group objects and counts total players across all groups."""
    total_players_count = 0
    for g in groups_input:
        if not isinstance(g, dict):
            send_error_json(handler, 400, "Each group must be an object.")
            return None
        p_in = g.get("players", [])
        if not isinstance(p_in, list):
            send_error_json(handler, 400, "Group players must be a list.")
            return None
        total_players_count += len(p_in)
    return total_players_count


def process_create_game_groups(
    handler: BaseHTTPRequestHandler, groups_input: Any
) -> Optional[Tuple[List[Dict[str, Any]], Dict[str, Dict[str, Any]]]]:
    """Validates groups structure and assigns avatars and tokens."""
    if not isinstance(groups_input, list) or len(groups_input) == 0:
        send_error_json(handler, 400, "At least one group with players is required.")
        return None
    if len(groups_input) > 20:
        send_error_json(handler, 400, "Maximum of 20 groups allowed per workshop.")
        return None

    total_players_count = _count_total_players(handler, groups_input)
    if total_players_count is None:
        return None
    if total_players_count > 100:
        send_error_json(handler, 400, "Maximum of 100 players allowed across all groups.")
        return None

    assigned_avatars = assign_random_avatars(total_players_count)
    avatar_cursor = [0]
    processed_groups = []
    player_token_map: Dict[str, Dict[str, Any]] = {}

    for g_idx, g in enumerate(groups_input):
        proc_g = process_single_group(
            handler, g_idx, g, assigned_avatars, avatar_cursor, player_token_map
        )
        if proc_g is None:
            return None
        processed_groups.append(proc_g)
    return processed_groups, player_token_map


def validate_single_custom_card_payload(
    handler: BaseHTTPRequestHandler, c: Dict[str, Any], seen_custom_ids: Set[str]
) -> bool:
    """Validates ID, category, title, and description of a single custom card."""
    if (
        "id" not in c
        or isinstance(c["id"], bool)
        or not isinstance(c["id"], (int, str))
        or not str(c["id"]).strip()
    ):
        send_error_json(handler, 400, "Each custom card must have a valid non-empty 'id'.")
        return False
    cid_str = str(c["id"]).strip()
    if len(cid_str) > 64:
        send_error_json(handler, 400, "Custom card ID exceeds maximum length of 64 characters.")
        return False
    if cid_str in FORBIDDEN_JSON_KEYS:
        send_error_json(handler, 400, "Invalid custom card ID.")
        return False
    if cid_str in seen_custom_ids:
        send_error_json(handler, 400, f"Duplicate card ID '{cid_str}' found in custom_cards.")
        return False
    seen_custom_ids.add(cid_str)
    if "category" not in c or not isinstance(c["category"], str) or not c["category"].strip():
        send_error_json(handler, 400, "Each custom card must have a valid non-empty 'category'.")
        return False
    return True


def validate_submitted_custom_cards(handler: BaseHTTPRequestHandler, custom_cards: Any) -> bool:
    """Validates payload custom card definitions."""
    if not isinstance(custom_cards, list):
        send_error_json(handler, 400, "custom_cards must be a list of card objects.")
        return False
    if len(custom_cards) > 500:
        send_error_json(handler, 400, "Maximum of 500 custom cards allowed per deck.")
        return False
    if not all(isinstance(c, dict) for c in custom_cards):
        send_error_json(handler, 400, "Each item in custom_cards must be an object.")
        return False
    seen_custom_ids: Set[str] = set()
    for c in custom_cards:
        if not validate_single_custom_card_payload(handler, c, seen_custom_ids):
            return False
    return True


class ValidationMixin:
    """Request payload validation and data normalization mixin."""

    def parse_json_body(self) -> Optional[Dict[str, Any]]:
        return parse_json_body(self, session_limiter=session_rate_limiter)

    def _validate_create_game_basics(self, data: Dict[str, Any]) -> Optional[Tuple[str, str, int]]:
        return validate_create_game_basics(self, data)

    def _process_create_game_buckets(self, buckets_input: Any) -> Optional[List[Dict[str, Any]]]:
        return process_create_game_buckets(self, buckets_input)

    def _process_create_game_groups(
        self, groups_input: Any
    ) -> Optional[Tuple[List[Dict[str, Any]], Dict[str, Dict[str, Any]]]]:
        return process_create_game_groups(self, groups_input)
