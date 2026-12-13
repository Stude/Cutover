"""Google Cloud Storage backend with zero-cost design, 3s in-memory TTL cache, and lifecycle TTL."""
import collections
import copy
import json
import logging
import time
import threading
from typing import Dict, Any, Optional
from app.storage.base import StorageBackend, StorageUnavailableError, build_storage_record
from app.config import Config
from app.security import sanitize_log_text, validate_game_id

try:
    from google.api_core.exceptions import NotFound as GcsNotFound, PreconditionFailed as GcsPreconditionFailed
except ImportError:
    class GcsNotFound(Exception):  # type: ignore
        pass

    class GcsPreconditionFailed(Exception):  # type: ignore
        pass

logger = logging.getLogger(__name__)


class GoogleCloudStorage(StorageBackend):
    def __init__(self, bucket_name: str, credentials=None):
        self.bucket_name = bucket_name
        self._cache: "collections.OrderedDict[str, tuple[float, Dict[str, Any], int]]" = collections.OrderedDict()
        self._neg_cache: "collections.OrderedDict[str, float]" = collections.OrderedDict()
        self._neg_cache_max_items = 500
        self._cache_lock = threading.Lock()
        self._cache_ttl = 3.0  # 3-second in-memory write-through cache
        self._cache_max_items = 100
        self._cache_max_bytes = 16 * 1024 * 1024  # 16 MiB max in-memory cache limit
        self._cache_approx_bytes = 0
        self._generations: "collections.OrderedDict[str, int]" = collections.OrderedDict()
        self._generations_max_items = 1000
        self._generations_lock = threading.Lock()
        self._thread_local = threading.local()

        if not self.bucket_name:
            raise ValueError("GCS_BUCKET_NAME must be specified for GCS storage backend.")

        try:
            from google.cloud import storage  # type: ignore
            self._gcs_client = storage.Client(credentials=credentials)
            self._bucket = self._gcs_client.bucket(self.bucket_name)
        except Exception as e:
            self._gcs_client = None
            self._bucket = None
            raise RuntimeError(f"Failed to initialize Google Cloud Storage client: {e}")

    def _estimate_size(self, item: Any) -> int:
        if item is None:
            return 64
        try:
            return len(json.dumps(item))
        except (TypeError, ValueError):
            return len(str(item))

    def _set_generation(self, safe_id: str, generation: int) -> None:
        """Stores bounded LRU generation number for optimistic locking."""
        with self._generations_lock:
            if safe_id in self._generations:
                self._generations.move_to_end(safe_id)
            self._generations[safe_id] = generation
            while len(self._generations) > self._generations_max_items:
                self._generations.popitem(last=False)

    def _cache_invalidate(self, safe_id: str) -> None:
        """Removes item from cache (updating byte count) and clears stale generation."""
        with self._cache_lock:
            popped = self._cache.pop(safe_id, None)
            if popped:
                self._cache_approx_bytes = max(0, self._cache_approx_bytes - popped[2])
            self._neg_cache.pop(safe_id, None)
        with self._generations_lock:
            self._generations.pop(safe_id, None)

    def _cache_put_negative(self, safe_id: str, now: float) -> None:
        """Records a negative cache entry (404 miss) with bounded LRU eviction."""
        with self._cache_lock:
            self._neg_cache[safe_id] = now
            self._neg_cache.move_to_end(safe_id)
            while len(self._neg_cache) > self._neg_cache_max_items:
                self._neg_cache.popitem(last=False)

    def _evict_positive_cache_entry(self, safe_id: str) -> None:
        """Removes any existing positive and negative cache entries for safe_id (caller holds lock)."""
        self._neg_cache.pop(safe_id, None)
        popped = self._cache.pop(safe_id, None)
        if popped:
            self._cache_approx_bytes = max(0, self._cache_approx_bytes - popped[2])

    def _cache_put(
        self, safe_id: str, item: Any, now: float, item_bytes: Optional[int] = None
    ) -> None:
        """Store item in LRU cache with eviction if max items or 16 MiB limit is reached."""
        if item is None:
            self._cache_put_negative(safe_id, now)
            return
        if item_bytes is None:
            item_bytes = self._estimate_size(item)
        if item_bytes > self._cache_max_bytes:
            with self._cache_lock:
                self._evict_positive_cache_entry(safe_id)
            return
        with self._cache_lock:
            self._evict_positive_cache_entry(safe_id)
            while self._cache and (
                len(self._cache) >= self._cache_max_items
                or (self._cache_approx_bytes + item_bytes > self._cache_max_bytes)
            ):
                _, (_, _, evicted_bytes) = self._cache.popitem(last=False)
                self._cache_approx_bytes -= evicted_bytes

            self._cache[safe_id] = (now, item, item_bytes)
            self._cache_approx_bytes += item_bytes

    def _cache_get(self, safe_id: str, now: float) -> tuple[bool, Optional[Dict[str, Any]]]:
        """Retrieve item from cache if present and not expired (hit, value)."""
        with self._cache_lock:
            neg_ts = self._neg_cache.get(safe_id)
            if neg_ts is not None and (now - neg_ts < self._cache_ttl):
                self._neg_cache.move_to_end(safe_id)
                return True, None
            cached = self._cache.get(safe_id)
            if cached and (now - cached[0] < self._cache_ttl):
                self._cache.move_to_end(safe_id)
                val = copy.deepcopy(cached[1]) if cached[1] is not None else None
                return True, val
        return False, None

    def consume_save_conflict(self) -> bool:
        """Returns and clears the thread-local optimistic-lock conflict flag."""
        was_conflict = bool(getattr(self._thread_local, "last_conflict", False))
        self._thread_local.last_conflict = False
        return was_conflict

    @staticmethod
    def _is_precondition_failed(exc: Exception) -> bool:
        """Returns True if exc represents a GCS 412 precondition failure."""
        if isinstance(exc, GcsPreconditionFailed):
            return True
        err_str = str(exc).lower()
        return "precondition" in err_str or "412" in err_str

    @staticmethod
    def _is_not_found(exc: Exception) -> bool:
        """Returns True if exc represents a GCS 404 not-found error."""
        if isinstance(exc, GcsNotFound):
            return True
        err_str = str(exc).lower()
        return "not found" in err_str or "404" in err_str

    def save_game(self, game_id: str, data: Dict[str, Any], ttl_seconds: Optional[int] = None) -> bool:
        if ttl_seconds is None:
            ttl_seconds = Config.GAME_TTL_DAYS * 86400
        self._thread_local.last_conflict = False
        safe_id = validate_game_id(game_id)
        now = time.time()
        record = build_storage_record(safe_id, data, ttl_seconds, now)
        blob_name = f"games/{safe_id}.json"
        body_bytes = json.dumps(record, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

        with self._generations_lock:
            gen = self._generations.get(safe_id)

        try:
            blob = self._bucket.blob(blob_name)
            if gen is not None:
                blob.upload_from_string(
                    body_bytes, content_type="application/json", if_generation_match=gen, timeout=10
                )
            else:
                blob.upload_from_string(body_bytes, content_type="application/json", timeout=10)
            if blob.generation is not None:
                self._set_generation(safe_id, blob.generation)
            self._cache_put(safe_id, copy.deepcopy(data), now, item_bytes=len(body_bytes))
            return True
        except Exception as e:
            if self._is_precondition_failed(e):
                logger.warning("GCS precondition failed for %s: %s", sanitize_log_text(safe_id), sanitize_log_text(e))
                self._thread_local.last_conflict = True
                self._cache_invalidate(safe_id)
                return False
            logger.warning("Error saving to GCS: %s", sanitize_log_text(e))
            raise StorageUnavailableError("Storage backend write failed.") from e

    def get_game(self, game_id: str, bypass_cache: bool = False) -> Optional[Dict[str, Any]]:
        safe_id = validate_game_id(game_id)
        now = time.time()

        if not bypass_cache:
            hit, val = self._cache_get(safe_id, now)
            if hit:
                return val

        blob_name = f"games/{safe_id}.json"
        try:
            blob = self._bucket.blob(blob_name)
            data_str = blob.download_as_text(timeout=10)
            if blob.generation is not None:
                self._set_generation(safe_id, blob.generation)
            record = json.loads(data_str)
            if now > record.get("expires_at", 0):
                self.delete_game(safe_id)
                self._cache_put(safe_id, None, now)
                return None
            payload = record.get("payload")
            self._cache_put(safe_id, payload, now, item_bytes=len(data_str.encode("utf-8")))
            return copy.deepcopy(payload) if payload else payload
        except StorageUnavailableError:
            raise
        except Exception as e:
            if self._is_not_found(e):
                self._cache_put(safe_id, None, now)
                with self._generations_lock:
                    self._generations.pop(safe_id, None)
                return None
            logger.warning("Error reading from GCS: %s", e)
            raise StorageUnavailableError("Storage backend read failed.") from e

    def delete_game(self, game_id: str) -> bool:
        safe_id = validate_game_id(game_id)
        self._cache_invalidate(safe_id)
        with self._generations_lock:
            self._generations.pop(safe_id, None)

        blob_name = f"games/{safe_id}.json"
        try:
            blob = self._bucket.blob(blob_name)
            blob.delete(timeout=10)
            self._cache_put(safe_id, None, time.time())
            return True
        except StorageUnavailableError:
            raise
        except Exception as e:
            if self._is_not_found(e):
                self._cache_put(safe_id, None, time.time())
                return True
            logger.warning("Error deleting from GCS: %s", e)
            raise StorageUnavailableError("Storage backend delete failed.") from e
