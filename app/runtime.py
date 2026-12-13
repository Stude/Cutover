"""Shared runtime primitives: rate limiters, striped game locks, PBKDF2 semaphore,
negative lookup cache, LAN IP detection, and live timer computation.

Extracted into a leaf module to prevent circular imports between main, service,
validation, and static file modules.
"""
from __future__ import annotations

import collections
import logging
import os
import socket
import threading
import time
from typing import Any, Dict, Optional
import zlib

from app.config import Config
from app.security import RateLimiter

logger = logging.getLogger(__name__)

# Striped locks to prevent read-modify-write race conditions without unbounded memory or LRU eviction races
_GAME_LOCK_STRIPES = [threading.RLock() for _ in range(256)]


def get_game_lock(game_id: str) -> threading.RLock:
    """Returns a deterministic striped lock for a given game identifier."""
    return _GAME_LOCK_STRIPES[zlib.crc32(game_id.encode("utf-8")) & 0xFF]


rate_limiter = RateLimiter(
    max_requests=Config.RATE_LIMIT_GAMES_PER_MIN,
    window_seconds=60,
)
auth_rate_limiter = RateLimiter(
    max_requests=Config.RATE_LIMIT_AUTH_PER_MIN,
    window_seconds=60,
)
game_auth_rate_limiter = RateLimiter(
    max_requests=30,
    window_seconds=60,
)
global_game_creation_limiter = RateLimiter(
    max_requests=60,
    window_seconds=60,
)
timer_rate_limiter = RateLimiter(
    max_requests=240,
    window_seconds=60,
)
session_rate_limiter = RateLimiter(
    max_requests=240,
    window_seconds=60,
)
static_rate_limiter = RateLimiter(
    max_requests=300,
    window_seconds=60,
)

_PBKDF2_SEMAPHORE = threading.BoundedSemaphore(4)

# Negative cache for non-existent game IDs: game_id -> timestamp (max 1000 items, 30s TTL)
_UNKNOWN_GAMES_CACHE: "collections.OrderedDict[str, float]" = collections.OrderedDict()
_UNKNOWN_GAMES_LOCK = threading.Lock()


def is_unknown_game(game_id: str, now: float) -> bool:
    """Returns True if game_id is in the 30-second negative cache."""
    with _UNKNOWN_GAMES_LOCK:
        neg_time = _UNKNOWN_GAMES_CACHE.get(game_id)
        return bool(neg_time and (now - neg_time < 30.0))


def mark_unknown_game(game_id: str, now: float) -> None:
    """Records game_id in the negative cache with bounded LRU eviction."""
    with _UNKNOWN_GAMES_LOCK:
        _UNKNOWN_GAMES_CACHE[game_id] = now
        if len(_UNKNOWN_GAMES_CACHE) > 1000:
            _UNKNOWN_GAMES_CACHE.popitem(last=False)


def clear_unknown_game(game_id: str) -> None:
    """Removes game_id from the negative cache if present."""
    with _UNKNOWN_GAMES_LOCK:
        _UNKNOWN_GAMES_CACHE.pop(game_id, None)


_CACHED_LAN_IP: Optional[str] = None
_CACHED_LAN_IP_TIME = 0.0
_LAN_IP_LOCK = threading.Lock()


def get_lan_ip() -> str:
    """Detects local LAN IPv4 address safely without external DNS probing or subprocesses."""
    global _CACHED_LAN_IP, _CACHED_LAN_IP_TIME
    if os.environ.get("K_SERVICE") or Config.STORAGE_TYPE == "gcs" or Config.TRUST_PROXY:
        return "127.0.0.1"

    now = time.time()
    with _LAN_IP_LOCK:
        if _CACHED_LAN_IP and (now - _CACHED_LAN_IP_TIME < 300):
            return _CACHED_LAN_IP

        ip = "127.0.0.1"
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                s.connect((socket.inet_ntoa(b"\x08\x08\x08\x08"), 80))
                ip = s.getsockname()[0]
        except (socket.error, OSError) as err:
            try:
                hostname = socket.gethostname()
                cand = socket.gethostbyname(hostname)
                if cand and not cand.startswith("127."):
                    ip = cand
            except (socket.error, OSError) as host_err:
                logger.debug("Failed getting LAN IP: %s (direct socket error: %s)", host_err, err)

        _CACHED_LAN_IP = ip
        _CACHED_LAN_IP_TIME = now
        return ip


def compute_live_timer_state(t_state: Any, now: float) -> Dict[str, Any]:
    """Computes real-time remaining countdown seconds and running status for a timer state."""
    if not t_state or not isinstance(t_state, dict):
        return {
            "duration_seconds": 15 * 60,
            "remaining_seconds": 15 * 60,
            "is_running": False,
            "updated_at": now,
        }
    rem = int(t_state.get("remaining_seconds", 900))
    is_running = bool(t_state.get("is_running", False))
    up_at = float(t_state.get("updated_at", now))

    if is_running:
        elapsed = now - up_at
        rem = max(0, int(rem - elapsed))
        up_at = now
        if rem == 0:
            is_running = False

    return {
        "duration_seconds": int(t_state.get("duration_seconds", 900)),
        "remaining_seconds": rem,
        "is_running": is_running,
        "updated_at": up_at,
    }
