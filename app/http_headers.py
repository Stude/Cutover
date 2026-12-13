"""HTTP header utilities, structured logging, CORS, CSP and security policies.

Provides helpers for request context, client IP detection, security response headers,
JSON serialization, and exception handling.
"""
from __future__ import annotations

import gzip
import hashlib
from http.server import BaseHTTPRequestHandler
import ipaddress
import json
import logging
import os
import re
import secrets
import ssl
import sys
import time
from typing import Any, Dict, Optional
from urllib.parse import urlparse

from app.config import Config
from app.security import sanitize_log_text
from app.storage.base import StorageUnavailableError

logger = logging.getLogger(__name__)
_LOG_IP_SALT = secrets.token_bytes(16)

MIME_JSON = "application/json"
MIME_SVG = "image/svg+xml"
ERR_FILE_NOT_FOUND = "File not found."
ERR_TOO_MANY_REQUESTS = "Too many requests. Please wait a moment."
ERR_TOO_MANY_AUTH_ATTEMPTS = "Too many authentication attempts. Please wait a moment."
ERR_INVALID_GAME_ID = "Invalid game ID format."
ERR_GAME_NOT_FOUND = "Game not found or has expired."
ERR_INVALID_AUTH = "Invalid password or master token."
ERR_INVALID_PLAYER_TOKEN = "Invalid player token."
ERR_CORRUPTED_PLAYER_PKG = "Corrupted player package."
ERR_INVALID_CONTENT_LENGTH = "Invalid Content-Length header."
PREFIX_API_GAMES = "/api/games/"
PREFIX_STATIC = "/static/"


_PLAYER_PATH_REDACT_RE = re.compile(r"(/player/)(?!triage(?:\b|/|$)|avatar(?:\b|/|$))[^/\s?]+")


def hash_ip_for_log(raw_ip: Any) -> str:
    """Returns a salted SHA-256 prefix for privacy-preserving security event correlation."""
    return hashlib.sha256(_LOG_IP_SALT + str(raw_ip or "").encode("utf-8")).hexdigest()[:16]


def log_security_event(event: str, client_ip: str, **fields: Any) -> None:
    """Logs a structured WARNING security event with salted client_ip_hash and zero secrets."""
    safe_event = sanitize_log_text(event)
    extras = " ".join(
        f"{sanitize_log_text(k)}={sanitize_log_text(v)}"
        for k, v in fields.items()
        if v is not None
    )
    suffix = sanitize_log_text(f" {extras}") if extras else ""
    logger.warning("security_event=%s client_ip_hash=%s%s", safe_event, hash_ip_for_log(client_ip), suffix)


class JsonLogFormatter(logging.Formatter):
    """Structured JSON formatter for application logs."""

    def format(self, record: logging.LogRecord) -> str:
        msg = sanitize_log_text(record.getMessage())
        msg = _PLAYER_PATH_REDACT_RE.sub(r"\1[REDACTED]", msg)
        entry = {
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(record.created)),
            "severity": record.levelname,
            "logger": record.name,
            "message": msg,
        }
        if record.exc_info:
            entry["exception"] = self.formatException(record.exc_info)
        return json.dumps(entry)


def _normalize_ip_str(candidate: str) -> Optional[str]:
    """Parses IP address and unwraps IPv4-mapped IPv6 addresses to canonical IPv4."""
    try:
        ip_obj = ipaddress.ip_address(candidate)
        if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
            return str(ip_obj.ipv4_mapped)
        return str(ip_obj)
    except ValueError:
        return None


def _get_headers(handler: Any) -> Any:
    """Safely returns handler headers or an empty dict before parse_request() runs."""
    headers = getattr(handler, "headers", None)
    return headers if headers is not None else {}


def _extract_forwarded_ip(handler: BaseHTTPRequestHandler) -> Optional[str]:
    """Extracts the rightmost untrusted IP from X-Forwarded-For headers."""
    headers = _get_headers(handler)
    if hasattr(headers, "get_all"):
        xff_headers = headers.get_all("X-Forwarded-For") or []
    else:
        raw_xff = headers.get("X-Forwarded-For")
        xff_headers = [raw_xff] if raw_xff else []
    parts = [p.strip() for header in xff_headers for p in header.split(",") if p.strip()]
    if not parts:
        return None
    hops = max(1, getattr(Config, "TRUSTED_PROXY_HOPS", 1))
    candidate_ip = parts[max(0, len(parts) - hops)]
    return _normalize_ip_str(candidate_ip)


def get_client_ip(handler: BaseHTTPRequestHandler) -> str:
    """Extracts client IP address respecting trusted proxy configuration and multi-hop XFF headers."""
    if Config.TRUST_PROXY or os.environ.get("K_SERVICE"):
        forwarded_ip = _extract_forwarded_ip(handler)
        if forwarded_ip is not None:
            return forwarded_ip
    raw_addr = handler.client_address[0] if handler.client_address else "127.0.0.1"
    return _normalize_ip_str(raw_addr) or raw_addr


def extract_request_origin(handler: BaseHTTPRequestHandler) -> Optional[str]:
    """Extracts Origin or falls back to Referer scheme+netloc for CSRF checks."""
    headers = _get_headers(handler)
    req_origin = headers.get("Origin")
    if req_origin:
        return req_origin
    referer = headers.get("Referer")
    if not referer:
        return None
    try:
        ref_p = urlparse(referer)
        if ref_p.scheme and ref_p.netloc:
            return f"{ref_p.scheme}://{ref_p.netloc}"
    except ValueError as err:
        logger.debug("Invalid Referer URL %s: %s", sanitize_log_text(referer), sanitize_log_text(err))
    return None


def _effective_port(port: int | None, scheme: str) -> int | None:
    """Normalizes implicit default ports for HTTP/HTTPS."""
    if port is not None:
        return port
    if scheme == "https":
        return 443
    if scheme == "http":
        return 80
    return None


def _origin_matches_host(parsed: Any, host_header: str, is_https: Optional[bool] = None) -> bool:
    """Checks if parsed Origin matches Host header host, port, and transport scheme."""
    if not host_header:
        return False
    if is_https is not None and parsed.scheme != ("https" if is_https else "http"):
        return False
    try:
        host_parsed = urlparse("//" + host_header)
        origin_port = _effective_port(parsed.port, parsed.scheme)
        host_port = _effective_port(host_parsed.port, parsed.scheme)
        return bool(
            host_parsed.hostname
            and parsed.hostname.lower() == host_parsed.hostname.lower()
            and origin_port == host_port
        )
    except ValueError as err:
        logger.debug("Invalid Host header %s: %s", sanitize_log_text(host_header), sanitize_log_text(err))
        return False


def _is_local_dev_origin(origin_host: str, host_header: str) -> bool:
    """Allows local loopbacks during non-Cloud-Run local development."""
    if os.environ.get("K_SERVICE"):
        return False
    try:
        host_parsed = urlparse("//" + host_header) if host_header else None
        host_name = host_parsed.hostname.lower() if (host_parsed and host_parsed.hostname) else ""
    except ValueError as err:
        logger.debug("Invalid Host header %s: %s", sanitize_log_text(host_header), sanitize_log_text(err))
        host_name = ""
    local_hosts = ("localhost", "127.0.0.1", "::1")
    is_local_host = host_name in local_hosts or not host_header
    return is_local_host and origin_host.lower() in local_hosts


def is_origin_allowed(req_origin: str, host_header: str, is_https: Optional[bool] = None) -> bool:
    """Validates Origin header against Host and configured CORS origins for CSRF defense."""
    if not req_origin:
        return True
    try:
        parsed = urlparse(req_origin)
    except ValueError as err:
        logger.debug("Invalid Origin URL %s: %s", sanitize_log_text(req_origin), sanitize_log_text(err))
        return False

    if (
        parsed.scheme not in ("http", "https")
        or parsed.username
        or parsed.password
        or not parsed.hostname
        or any((parsed.path, parsed.params, parsed.query, parsed.fragment))
    ):
        return False

    if _origin_matches_host(parsed, host_header, is_https=is_https):
        return True

    if Config.CORS_ALLOWED_ORIGINS and (
        "*" in Config.CORS_ALLOWED_ORIGINS or req_origin in Config.CORS_ALLOWED_ORIGINS
    ):
        return True

    return _is_local_dev_origin(parsed.hostname, host_header)


def _apply_cors_headers(handler: BaseHTTPRequestHandler, vary_parts: list) -> None:
    """Applies configured CORS response headers and updates Vary parts."""
    if not Config.CORS_ALLOWED_ORIGINS:
        return
    req_origin = _get_headers(handler).get("Origin")
    if "*" in Config.CORS_ALLOWED_ORIGINS:
        handler.send_header("Access-Control-Allow-Origin", "*")
    else:
        vary_parts.append("Origin")
        allowed_origin = next(
            (origin for origin in Config.CORS_ALLOWED_ORIGINS if origin == req_origin),
            None,
        )
        if allowed_origin is None:
            return
        safe_origin = allowed_origin.replace("\r", "").replace("\n", "")
        handler.send_header("Access-Control-Allow-Origin", safe_origin)
    handler.send_header("Access-Control-Allow-Methods", "GET, POST, HEAD, OPTIONS")
    handler.send_header(
        "Access-Control-Allow-Headers",
        "Content-Type, X-Master-Token, X-Player-Token, If-None-Match",
    )
    handler.send_header("Access-Control-Expose-Headers", "ETag")


def _is_https_request(handler: BaseHTTPRequestHandler) -> bool:
    """Determines whether the current request arrived over HTTPS or TLS proxy."""
    conn = getattr(handler, "connection", None)
    is_ssl_socket = hasattr(ssl, "SSLSocket") and isinstance(conn, ssl.SSLSocket)
    proto = _get_headers(handler).get("X-Forwarded-Proto", "").lower()
    is_proxy_https = (proto == "https" and Config.TRUST_PROXY) or bool(os.environ.get("K_SERVICE"))
    return is_ssl_socket or is_proxy_https or bool(Config.TLS_ENABLED and Config.TLS_CERT_FILE)


def _extract_host_without_port(host_header: str) -> str:
    host = (host_header or "").strip().lower()
    if not host:
        return ""
    if host.startswith("["):
        end = host.find("]")
        return host[1:end] if end != -1 else host.strip("[]")
    if host.count(":") == 1:
        return host.split(":", 1)[0]
    return host


def _should_send_hsts(handler: BaseHTTPRequestHandler) -> bool:
    """Suppress HSTS for self-signed local/LAN TLS or private/loopback hosts."""
    if Config.TLS_ENABLED and not Config.TLS_CERT_FILE:
        return False
    host = _extract_host_without_port(_get_headers(handler).get("Host", ""))
    if not host or host in ("localhost", "127.0.0.1", "::1"):
        return False
    try:
        ip_obj = ipaddress.ip_address(host)
        if ip_obj.is_loopback or ip_obj.is_private or ip_obj.is_link_local:
            return False
    except ValueError:
        pass
    return True


def apply_cors_and_sec_headers(handler: BaseHTTPRequestHandler, vary_accept_encoding: bool = False) -> None:
    """Applies defense-in-depth security, CSP, HSTS, and CORS headers to the response."""
    vary_parts = ["Accept-Encoding"] if vary_accept_encoding else []
    _apply_cors_headers(handler, vary_parts)
    if vary_parts:
        handler.send_header("Vary", ", ".join(vary_parts))

    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.send_header("X-Frame-Options", "DENY")
    handler.send_header("Referrer-Policy", "no-referrer")
    handler.send_header("X-Robots-Tag", "noindex, nofollow, noarchive")

    csp_parts = [
        "default-src 'self'",
        "script-src 'self'",
        "script-src-elem 'self'",
        "script-src-attr 'none'",
        "style-src 'self'",
        "style-src-elem 'self'",
        "style-src-attr 'none'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "media-src 'self' data: blob:",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
    ]
    if _is_https_request(handler):
        csp_parts.append("upgrade-insecure-requests")
        if _should_send_hsts(handler):
            handler.send_header("Strict-Transport-Security", "max-age=31536000; includeSubDomains")

    handler.send_header("Content-Security-Policy", "; ".join(csp_parts) + ";")
    handler.send_header(
        "Permissions-Policy",
        "geolocation=(), microphone=(), camera=(), payment=(), usb=(), "
        "browsing-topics=(), autoplay=(), display-capture=()"
    )
    handler.send_header("Cross-Origin-Opener-Policy", "same-origin")
    handler.send_header("Cross-Origin-Embedder-Policy", "require-corp")
    handler.send_header("Cross-Origin-Resource-Policy", "same-origin")


def is_etag_match(handler: BaseHTTPRequestHandler, etag: Optional[str]) -> bool:
    """Checks whether the request If-None-Match header matches the given ETag."""
    if not etag:
        return False
    client_etags = [
        t.strip() for t in (_get_headers(handler).get("If-None-Match") or "").split(",") if t.strip()
    ]
    norm_etag = etag.strip()
    norm_etag_unquoted = norm_etag.strip('"')
    for ce in client_etags:
        clean_ce = ce[2:] if ce.startswith("W/") else ce
        if ce == "*" or clean_ce == norm_etag or clean_ce.strip('"') == norm_etag_unquoted:
            return True
    return False


def _send_json_not_modified(
    handler: BaseHTTPRequestHandler,
    etag: str,
    no_cache: bool,
    cache_max_age: Optional[int],
) -> None:
    """Sends an HTTP 304 Not Modified response for a conditional JSON request."""
    handler.send_response(304)
    handler.send_header("ETag", etag)
    _set_json_cache_headers(handler, no_cache, cache_max_age)
    handler.send_header("Content-Length", "0")
    if getattr(handler, "close_connection", False):
        handler.send_header("Connection", "close")
    apply_cors_and_sec_headers(handler)
    handler.end_headers()


def _set_json_cache_headers(
    handler: BaseHTTPRequestHandler, no_cache: bool, cache_max_age: Optional[int]
) -> None:
    """Sets Cache-Control, Pragma, and Expires headers on a JSON response."""
    if no_cache:
        handler.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        handler.send_header("Pragma", "no-cache")
        handler.send_header("Expires", "0")
    elif cache_max_age is not None:
        handler.send_header("Cache-Control", f"public, max-age={cache_max_age}")


def send_json(
    handler: BaseHTTPRequestHandler,
    status_code: int,
    data: Dict[str, Any],
    no_cache: bool = True,
    etag: Optional[str] = None,
    cache_max_age: Optional[int] = None,
) -> None:
    """Serializes data to JSON, optionally compresses with gzip, and sends HTTP response."""
    if etag and is_etag_match(handler, etag):
        _send_json_not_modified(handler, etag, no_cache, cache_max_age)
        return

    body = json.dumps(data, ensure_ascii=False).encode("utf-8")
    encoding_header = None
    if len(body) > 1024 and "gzip" in _get_headers(handler).get("Accept-Encoding", "").lower():
        body = gzip.compress(body, compresslevel=6)
        encoding_header = "gzip"

    handler.send_response(status_code)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    if etag:
        handler.send_header("ETag", etag)
    if encoding_header:
        handler.send_header("Content-Encoding", encoding_header)
    handler.send_header("Content-Length", str(len(body)))
    _set_json_cache_headers(handler, no_cache, cache_max_age)
    if getattr(handler, "close_connection", False):
        handler.send_header("Connection", "close")
    apply_cors_and_sec_headers(handler, vary_accept_encoding=bool(encoding_header))
    handler.end_headers()
    if getattr(handler, "command", None) != "HEAD":
        handler.wfile.write(body)


_STATUS_ERROR_CODES: Dict[int, str] = {
    400: "bad_request",
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    408: "request_timeout",
    409: "conflict_retry",
    413: "payload_too_large",
    415: "unsupported_media_type",
    429: "rate_limited",
    500: "internal_error",
}


def send_error_json(
    handler: BaseHTTPRequestHandler,
    status_code: int,
    message: str,
    error_code: Optional[str] = None,
) -> None:
    """Sends a standardized JSON error response with a machine-readable error_code."""
    if status_code >= 400:
        handler.close_connection = True
    resolved_code = error_code or _STATUS_ERROR_CODES.get(status_code, "api_error")
    send_json(handler, status_code, {"error": message, "error_code": resolved_code})


def log_request_message(handler: BaseHTTPRequestHandler, format: str, *args: Any) -> None:
    """Logs an accepted request, redacting 128-bit player tokens and secrets from the path."""
    try:
        msg = sanitize_log_text(format % args)
        if '"GET /api/health ' in msg and ' 200 ' in msg:
            return
        if ('"GET /static/' in msg or '"GET /card_assets/' in msg) and (' 200 ' in msg or ' 304 ' in msg):
            return
        msg = _PLAYER_PATH_REDACT_RE.sub(r"\1[REDACTED]", msg)
        if Config.LOG_FORMAT == "json":
            ip_hash = hash_ip_for_log(get_client_ip(handler))
            log_entry = {
                "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "severity": "INFO",
                "client_ip_hash": ip_hash,
                "message": msg,
            }
            sys.stderr.write(json.dumps(log_entry) + "\n")
        else:
            sys.stderr.write("%s - - [%s] %s\n" % (handler.address_string(), handler.log_date_time_string(), msg))
    except (ValueError, TypeError, OSError) as err:
        logger.debug("Failed logging HTTP message: %s", err)


def handle_unhandled_exception(handler: BaseHTTPRequestHandler, exc: Exception) -> None:
    """Catches unexpected exceptions during request handling and returns a clean HTTP 500 or 503 JSON."""
    if isinstance(exc, StorageUnavailableError):
        logger.warning("Storage backend unavailable: %s", exc)
        try:
            if not getattr(handler, "_headers_sent", False):
                send_error_json(
                    handler,
                    503,
                    "Storage backend temporarily unavailable.",
                    error_code="storage_unavailable",
                )
        except (OSError, ValueError) as err:
            logger.debug("Failed sending 503 error JSON: %s", err)
        return
    logger.exception("Unhandled server exception processing request: %s", exc)
    try:
        if not getattr(handler, "_headers_sent", False):
            send_error_json(handler, 500, "Internal server error.")
    except (OSError, ValueError) as err:
        logger.debug("Failed sending 500 error JSON: %s", err)


class HttpHeadersMixin:
    """Request and response lifecycle, logging, and security headers mixin."""

    def setup(self):
        self._headers_sent = False
        super().setup()
        self.headers = {}
        self.command = ""
        if hasattr(self.connection, "do_handshake"):
            try:
                self.connection.settimeout(10.0)
                self.connection.do_handshake()
                self.connection.settimeout(getattr(self, "timeout", 5.0))
            except Exception as e:
                self.close_connection = True
                raise e

    def send_response(self, code: int, message: Optional[str] = None) -> None:
        self._headers_sent = True
        srv = getattr(self, "server", None)
        if srv is not None and getattr(srv, "is_under_load", lambda: False)():
            self.close_connection = True
        super().send_response(code, message)

    def _handle_unhandled_exception(self, exc: Exception) -> None:
        handle_unhandled_exception(self, exc)

    def log_message(self, format: str, *args: Any) -> None:
        log_request_message(self, format, *args)

    def log_error(self, format: str, *args: Any) -> None:
        if isinstance(format, str) and format.startswith("Request timed out:") and not getattr(self, "command", ""):
            logger.debug("Idle keep-alive connection closed after timeout: %s", args[0] if args else "")
            return
        self.log_message(format, *args)

    def get_client_ip(self) -> str:
        return get_client_ip(self)

    def _apply_cors_and_sec_headers(self, vary_accept_encoding: bool = False) -> None:
        apply_cors_and_sec_headers(self, vary_accept_encoding=vary_accept_encoding)

    def send_json(
        self,
        status_code: int,
        data: Dict[str, Any],
        no_cache: bool = True,
        etag: Optional[str] = None,
    ) -> None:
        send_json(self, status_code, data, no_cache=no_cache, etag=etag)

    def send_error(
        self,
        code: int,
        message: Optional[str] = None,
        explain: Optional[str] = None,
    ) -> None:
        _ = (message, explain)
        if getattr(self, "_headers_sent", False):
            return
        responses = getattr(self, "responses", {})
        short_msg = responses.get(code, ("Error",))[0]
        send_error_json(self, code, short_msg)

    def send_error_json(
        self,
        status_code: int,
        message: str,
        error_code: Optional[str] = None,
    ) -> None:
        send_error_json(self, status_code, message, error_code=error_code)
