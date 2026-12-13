"""Static file serving, in-memory LRU caching, compression, and asset delivery.

Handles static assets (CSS, JS, images, icons, WebP/PNG card illustrations)
and root metadata routes (robots.txt, favicon, security.txt, health, config).
"""
from __future__ import annotations

import collections
import errno
import gzip
import hashlib
from http.server import BaseHTTPRequestHandler
import json
import logging
import mimetypes
import os
import re
import threading
from typing import Any, Dict, Optional, Tuple

from app import __version__
from app.avatars import get_filtered_avatars
from app.cards import (
    get_cards_catalog_response,
    get_cards_count,
    get_category_meta,
    get_filtered_facilitator_prompts,
    get_filtered_sandbox_demo,
)
from app.config import Config
from app.validation import get_filtered_default_buckets
from app.http_headers import (
    ERR_FILE_NOT_FOUND,
    MIME_SVG,
    PREFIX_STATIC,
    apply_cors_and_sec_headers,
    get_client_ip,
    log_security_event,
    sanitize_log_text,
    is_etag_match,
    send_error_json,
    send_json,
)
from app.presets import (
    get_preset_deck_response,
    get_preset_decks_metadata_response,
)
from app.runtime import static_rate_limiter

_PREFIX_DECK_PRESETS = "/api/decks/presets/"

logger = logging.getLogger(__name__)

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC_DIR = os.path.join(BASE_DIR, "app", "static")
CARD_ASSETS_DIR = os.path.join(BASE_DIR, "card_assets")

# In-memory static cache: (file_path, content_type) -> (mtime, raw_bytes, gz_bytes, etag, content_type, size_bytes)
_StaticCacheEntry = Tuple[float, bytes, Optional[bytes], str, str, int]
_STATIC_FILE_CACHE: "collections.OrderedDict[Tuple[str, Optional[str]], _StaticCacheEntry]" = (
    collections.OrderedDict()
)
_STATIC_FILE_CACHE_LOCK = threading.Lock()
_STATIC_CACHE_BYTES = 0
_STATIC_CACHE_MAX_BYTES = 8 * 1024 * 1024  # 8 MiB max cache size


def _hash_file_into(h: Any, fpath: str) -> None:
    """Updates hash object with file bytes if readable."""
    try:
        with open(fpath, "rb") as fp:
            h.update(fp.read())
    except OSError:
        return


_EXT_WEBP = ".webp"


def _hash_static_subdir(h: Any, sub: str) -> None:
    """Hashes sorted asset files inside a static subdirectory."""
    d = os.path.join(STATIC_DIR, sub)
    if not os.path.isdir(d):
        return
    for fname in sorted(os.listdir(d)):
        if fname.endswith((".js", ".css", ".json", ".svg", _EXT_WEBP, ".png")):
            _hash_file_into(h, os.path.join(d, fname))


def _compute_static_asset_version() -> str:
    """Computes a deterministic short SHA-256 cache-busting token from all static assets."""
    h = hashlib.sha256()
    for sub in ("css", "js", "i18n", "avatars", "logos"):
        _hash_static_subdir(h, sub)
    sprite_path = os.path.join(STATIC_DIR, "icons.svg")
    if os.path.isfile(sprite_path):
        _hash_file_into(h, sprite_path)
    return h.hexdigest()[:10] or "1.0.0"


_STATIC_ASSET_VERSION = _compute_static_asset_version()


def send_cache_headers(handler: BaseHTTPRequestHandler, cache_max_age: int, etag: str) -> None:
    """Sets HTTP caching headers based on max-age and content ETag."""
    handler.send_header("ETag", etag)
    if cache_max_age >= 604800:
        handler.send_header("Cache-Control", f"public, max-age={cache_max_age}, immutable")
    elif cache_max_age > 0:
        handler.send_header(
            "Cache-Control",
            f"public, max-age={cache_max_age}, stale-while-revalidate=86400",
        )
    else:
        handler.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        handler.send_header("Pragma", "no-cache")
        handler.send_header("Expires", "0")


def _prepare_static_content(
    file_path: str, content_type: str, raw_content: bytes
) -> Tuple[bytes, Optional[bytes], str]:
    """Applies HTML cache-busting, computes ETag, and creates optional gzip payload."""
    if os.path.basename(file_path) == "index.html" and content_type.startswith("text/html"):
        ver_bytes = _STATIC_ASSET_VERSION.encode("utf-8")
        raw_content = re.sub(
            rb'(href|src)=["\'](/static/[^"\'?]+)(?:\?v=[A-Za-z0-9._-]+)?["\']',
            rb'\1="\2?v=' + ver_bytes + b'"',
            raw_content,
        )
    etag = f'"{hashlib.sha256(raw_content).hexdigest()[:16]}"'
    gz_content = None
    if len(raw_content) > 1024 and (not content_type.startswith("image/") or content_type == MIME_SVG):
        gz_content = gzip.compress(raw_content, compresslevel=6)
    return raw_content, gz_content, etag


def _store_static_cache_entry(
    cache_key: Tuple[str, Optional[str]], entry: _StaticCacheEntry
) -> None:
    """Stores an entry in the LRU static file cache while enforcing the 8 MiB cap."""
    global _STATIC_CACHE_BYTES
    entry_size = entry[5]
    with _STATIC_FILE_CACHE_LOCK:
        if cache_key in _STATIC_FILE_CACHE:
            old = _STATIC_FILE_CACHE.pop(cache_key)
            _STATIC_CACHE_BYTES -= old[5]
        if entry_size > _STATIC_CACHE_MAX_BYTES:
            return
        while _STATIC_CACHE_BYTES + entry_size > _STATIC_CACHE_MAX_BYTES and _STATIC_FILE_CACHE:
            _, evicted = _STATIC_FILE_CACHE.popitem(last=False)
            _STATIC_CACHE_BYTES -= evicted[5]
        _STATIC_FILE_CACHE[cache_key] = entry
        _STATIC_CACHE_BYTES += entry_size


def load_and_cache_file(
    handler: BaseHTTPRequestHandler,
    file_path: str,
    mtime: float,
    content_type: Optional[str]
) -> Optional[_StaticCacheEntry]:
    """Loads a static file from disk into memory, computes ETag, pre-compresses gzip, and updates cache."""
    resolved_type = content_type or mimetypes.guess_type(file_path)[0] or "application/octet-stream"
    try:
        with open(file_path, "rb") as f:
            raw_content = f.read()
    except OSError as err:
        logger.warning("Error reading file %s: %s", sanitize_log_text(file_path), sanitize_log_text(err))
        send_error_json(handler, 500, "Internal server error.")
        return None

    raw_content, gz_content, etag = _prepare_static_content(file_path, resolved_type, raw_content)
    entry_size = len(raw_content) + (len(gz_content) if gz_content else 0)
    entry: _StaticCacheEntry = (mtime, raw_content, gz_content, etag, resolved_type, entry_size)
    _store_static_cache_entry((file_path, resolved_type), entry)
    return entry


def _get_cached_static_entry(
    handler: BaseHTTPRequestHandler, file_path: str, mtime: float, content_type: str
):
    """Fetches valid LRU static cache entry or loads and caches file from disk."""
    cache_key = (file_path, content_type)
    with _STATIC_FILE_CACHE_LOCK:
        cached = _STATIC_FILE_CACHE.get(cache_key)
        if cached and cached[0] == mtime:
            _STATIC_FILE_CACHE.move_to_end(cache_key)
            return cached
    return load_and_cache_file(handler, file_path, mtime, content_type)


def _send_304_static_response(
    handler: BaseHTTPRequestHandler, cache_max_age: int, etag: str, has_gz: bool
) -> None:
    """Sends a 304 Not Modified response for a static asset."""
    handler.send_response(304)
    send_cache_headers(handler, cache_max_age, etag)
    handler.send_header("Content-Length", "0")
    if getattr(handler, "close_connection", False):
        handler.send_header("Connection", "close")
    apply_cors_and_sec_headers(handler, vary_accept_encoding=has_gz)
    handler.end_headers()


def _send_200_static_response(
    handler: BaseHTTPRequestHandler,
    resolved_type: str,
    body: bytes,
    cache_max_age: int,
    etag: str,
    use_gzip: bool,
    has_gz: bool,
) -> None:
    """Sends a 200 OK response with headers and optional body for a static asset."""
    handler.send_response(200)
    safe_type = resolved_type.replace("\r", "").replace("\n", "")
    handler.send_header("Content-Type", safe_type)
    send_cache_headers(handler, cache_max_age, etag)
    if use_gzip:
        handler.send_header("Content-Encoding", "gzip")
    handler.send_header("Content-Length", str(len(body)))
    if getattr(handler, "close_connection", False):
        handler.send_header("Connection", "close")
    apply_cors_and_sec_headers(handler, vary_accept_encoding=has_gz)
    handler.end_headers()
    if handler.command != "HEAD":
        handler.wfile.write(body)


def serve_file(
    handler: BaseHTTPRequestHandler,
    file_path: str,
    content_type: Optional[str] = None,
    cache_max_age: int = 3600
) -> None:
    """Delivers a cached or on-disk static file supporting conditional 304 and gzip negotiation."""
    if not os.path.exists(file_path) or os.path.isdir(file_path):
        send_error_json(handler, 404, ERR_FILE_NOT_FOUND)
        return

    try:
        mtime = os.path.getmtime(file_path)
    except OSError:
        send_error_json(handler, 404, ERR_FILE_NOT_FOUND)
        return

    resolved_type = content_type or mimetypes.guess_type(file_path)[0] or "application/octet-stream"
    if resolved_type == "application/json":
        resolved_type = "application/json; charset=utf-8"
    cached = _get_cached_static_entry(handler, file_path, mtime, resolved_type)
    if cached is None:
        return

    _, raw_content, gz_content, etag, resolved_type, _ = cached
    if is_etag_match(handler, etag):
        _send_304_static_response(handler, cache_max_age, etag, bool(gz_content))
        return

    use_gzip = bool(gz_content and "gzip" in handler.headers.get("Accept-Encoding", "").lower())
    body = gz_content if use_gzip else raw_content
    _send_200_static_response(handler, resolved_type, body, cache_max_age, etag, use_gzip, bool(gz_content))


def serve_safe_path(
    handler: BaseHTTPRequestHandler,
    base_dir: str,
    rel_path: str,
    content_type: Optional[str] = None,
    cache_max_age: int = 0
) -> None:
    """Prevents directory traversal and null-byte injection before delegating to serve_file."""
    try:
        if "\0" in rel_path:
            send_error_json(handler, 404, ERR_FILE_NOT_FOUND)
            return
        parts = rel_path.strip("/").split("/")
        for part in parts:
            if part.startswith(".") and part != ".well-known":
                send_error_json(handler, 404, ERR_FILE_NOT_FOUND)
                return
        real_base = os.path.realpath(base_dir)
        base_prefix = real_base.rstrip(os.sep) + os.sep
        target = os.path.normpath(os.path.realpath(os.path.join(real_base, rel_path.lstrip("/"))))
        if not target.startswith(base_prefix):
            send_error_json(handler, 404, ERR_FILE_NOT_FOUND)
            return
        if not os.path.exists(target) or os.path.isdir(target):
            send_error_json(handler, 404, ERR_FILE_NOT_FOUND)
            return
        serve_file(handler, target, content_type=content_type, cache_max_age=cache_max_age)
    except (OSError, ValueError) as e:
        if getattr(e, "errno", None) == errno.ENAMETOOLONG:
            send_error_json(handler, 404, ERR_FILE_NOT_FOUND)
            return
        logger.warning("Error serving safe path %s: %s", sanitize_log_text(rel_path), sanitize_log_text(e))
        send_error_json(handler, 500, "Internal server error.")


def _is_static_rate_limited(handler: BaseHTTPRequestHandler, static_limiter: Any) -> bool:
    """Checks static endpoint rate limiter and sends HTTP 429 when exceeded."""
    client_ip = get_client_ip(handler)
    if static_limiter and Config.RATE_LIMIT_ENABLED and not static_limiter.is_allowed(client_ip):
        log_security_event("static_rate_limited", client_ip)
        send_error_json(handler, 429, "Too many requests. Please try again later.")
        return True
    return False


def _route_get_static_meta(handler: BaseHTTPRequestHandler, path: str) -> bool:
    """Serves root static metadata files (favicon, robots, security.txt)."""
    if path in ("/favicon.ico", "/favicon.svg"):
        serve_safe_path(handler, STATIC_DIR, "favicon.svg", MIME_SVG, cache_max_age=86400 * 30)
        return True
    if path in ("/robots.txt", "/robot.txt"):
        serve_safe_path(handler, STATIC_DIR, "robots.txt", "text/plain; charset=utf-8", cache_max_age=86400)
        return True
    if path in ("/.well-known/security.txt", "/security.txt"):
        serve_safe_path(
            handler, STATIC_DIR, ".well-known/security.txt", "text/plain; charset=utf-8", cache_max_age=86400
        )
        return True
    return False


_CONFIG_CACHE: Dict[Tuple[Any, ...], Tuple[Dict[str, Any], str]] = {}
_CONFIG_CACHE_LOCK = threading.Lock()


def _build_cached_config_payload() -> Tuple[Dict[str, Any], str]:
    """Builds and caches /api/config payload and ETag keyed by active config."""
    langs = Config.SUPPORTED_LANGUAGES
    catalog_payload, _ = get_cards_catalog_response()
    cache_key = (
        Config.ALLOW_SERVER_SYNC,
        Config.DEFAULT_SERVER_SYNC,
        Config.GAME_TTL_DAYS,
        tuple(langs),
        Config.DEFAULT_LANGUAGE,
        tuple(Config.ENABLED_PRESETS),
        _STATIC_ASSET_VERSION,
        catalog_payload.get("total_cards", 0),
    )
    with _CONFIG_CACHE_LOCK:
        cached = _CONFIG_CACHE.get(cache_key)
        if cached is not None:
            return cached

    payload: Dict[str, Any] = {
        "asset_version": _STATIC_ASSET_VERSION,
        "allow_server_sync": Config.ALLOW_SERVER_SYNC,
        "default_server_sync": Config.DEFAULT_SERVER_SYNC,
        "game_ttl_days": Config.GAME_TTL_DAYS,
        "supported_languages": list(langs),
        "default_language": Config.DEFAULT_LANGUAGE,
        "total_cards": catalog_payload.get("total_cards", 0),
        "avatars": get_filtered_avatars(langs),
        "default_buckets": get_filtered_default_buckets(langs),
        "standard_categories": catalog_payload.get("categories", []),
        "category_meta": get_category_meta(),
        "facilitator_prompts": get_filtered_facilitator_prompts(langs),
        "sandbox_demo": get_filtered_sandbox_demo(langs),
        "presets": get_preset_decks_metadata_response()[0]["presets"],
    }
    encoded = json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
    etag = f'"{hashlib.sha256(encoded).hexdigest()[:16]}"'
    with _CONFIG_CACHE_LOCK:
        if len(_CONFIG_CACHE) >= 16:
            _CONFIG_CACHE.clear()
        _CONFIG_CACHE[cache_key] = (payload, etag)
    return payload, etag


def _route_get_catalog_api(handler: BaseHTTPRequestHandler, path: str, static_limiter: Any) -> bool:
    """Serves read-only health, config, cards catalog, and preset deck endpoints."""
    if path == "/api/health":
        send_json(handler, 200, {
            "status": "healthy",
            "storage": Config.STORAGE_TYPE,
            "cards_loaded": get_cards_count(),
            "version": __version__,
            "allow_server_sync": Config.ALLOW_SERVER_SYNC,
            "default_server_sync": Config.DEFAULT_SERVER_SYNC,
        })
        return True
    if _is_static_rate_limited(handler, static_limiter):
        return True
    if path == "/api/config":
        payload, etag = _build_cached_config_payload()
        send_json(handler, 200, payload, no_cache=True, etag=etag)
        return True
    if path == "/api/cards":
        payload, etag = get_cards_catalog_response()
        send_json(handler, 200, payload, no_cache=False, etag=etag, cache_max_age=86400)
        return True
    if path == "/api/decks/presets":
        payload, etag = get_preset_decks_metadata_response()
        send_json(handler, 200, payload, no_cache=False, etag=etag, cache_max_age=86400)
        return True
    if path.startswith(_PREFIX_DECK_PRESETS):
        preset_id = path[len(_PREFIX_DECK_PRESETS):].strip()
        res = get_preset_deck_response(preset_id)
        if res is None:
            send_error_json(handler, 404, "Preset deck not found.", error_code="preset_not_found")
            return True
        payload, etag = res
        send_json(handler, 200, payload, no_cache=False, etag=etag, cache_max_age=86400)
        return True
    return False


def route_get_metadata(handler: BaseHTTPRequestHandler, path: str, static_limiter: Any = None) -> bool:
    """Handles static metadata routes like health, config, favicon, and preset decks."""
    if _route_get_static_meta(handler, path):
        return True
    if (
        path == "/api/health"
        or path in ("/api/config", "/api/cards", "/api/decks/presets")
        or path.startswith(_PREFIX_DECK_PRESETS)
    ):
        return _route_get_catalog_api(handler, path, static_limiter)
    return False


def route_get_static(
    handler: BaseHTTPRequestHandler,
    path: str,
    query_str: str,
    static_limiter: Any = None
) -> None:
    """Serves card illustrations, static files, or SPA index fallback."""
    if _is_static_rate_limited(handler, static_limiter):
        return

    if path.startswith("/card_assets/"):
        rel_path = path[len("/card_assets/"):].lstrip("/")
        ext = os.path.splitext(rel_path)[1].lower()
        if ext not in (".png", _EXT_WEBP):
            send_error_json(handler, 404, ERR_FILE_NOT_FOUND)
            return
        content_type = "image/webp" if ext == _EXT_WEBP else "image/png"
        serve_safe_path(handler, CARD_ASSETS_DIR, rel_path, content_type, cache_max_age=86400 * 7)
        return

    if path.startswith(PREFIX_STATIC):
        rel_path = path[len(PREFIX_STATIC):].lstrip("/")
        cache_age = 604800 if "v=" in query_str else 0
        serve_safe_path(handler, STATIC_DIR, rel_path, cache_max_age=cache_age)
        return

    if path.startswith("/api/"):
        send_error_json(handler, 404, "API endpoint not found.", error_code="endpoint_not_found")
        return

    serve_safe_path(handler, STATIC_DIR, "index.html", "text/html; charset=utf-8", cache_max_age=0)


class StaticFilesMixin:
    """Static assets, card illustration delivery, and metadata routes mixin."""

    def _route_get_metadata(self, path: str) -> bool:
        return route_get_metadata(self, path, static_limiter=static_rate_limiter)

    def _route_get_static(self, path: str, query_str: str) -> None:
        route_get_static(self, path, query_str, static_limiter=static_rate_limiter)
