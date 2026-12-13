"""Abstract base class for game storage backends."""
from abc import ABC, abstractmethod
from typing import Dict, Any, Optional


class StorageUnavailableError(RuntimeError):
    """Raised when a storage backend experiences a transient I/O or service failure."""


class StorageBackend(ABC):
    @abstractmethod
    def save_game(self, game_id: str, data: Dict[str, Any], ttl_seconds: Optional[int] = None) -> bool:
        """Saves encrypted game payload with a TTL (defaults to Config.GAME_TTL_DAYS * 86400)."""
        pass

    @abstractmethod
    def get_game(self, game_id: str, bypass_cache: bool = False) -> Optional[Dict[str, Any]]:
        """Retrieves encrypted game payload by ID. Returns None if not found or expired."""
        pass

    @abstractmethod
    def delete_game(self, game_id: str) -> bool:
        """Deletes game payload by ID."""
        pass

    def consume_save_conflict(self) -> bool:
        """Returns True if the most recent save_game on this thread hit a concurrency conflict."""
        return False


def build_storage_record(
    safe_id: str, data: Dict[str, Any], ttl_seconds: int, now: float
) -> Dict[str, Any]:
    """Builds the canonical storage envelope with created_at and expires_at metadata."""
    raw_created = data.get("created_at") if isinstance(data, dict) else None
    created_at = (
        int(raw_created)
        if isinstance(raw_created, (int, float)) and not isinstance(raw_created, bool) and raw_created > 0
        else int(now)
    )
    expires_at = (int(now) + ttl_seconds) if ttl_seconds <= 0 else (created_at + ttl_seconds)
    return {
        "game_id": safe_id,
        "created_at": created_at,
        "expires_at": expires_at,
        "payload": data,
    }
