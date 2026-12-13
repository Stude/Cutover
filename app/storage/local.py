"""Local filesystem storage backend."""
import os
import json
import time
import logging
import tempfile
import threading
from typing import Dict, Any, Optional
from app.storage.base import StorageBackend, StorageUnavailableError, build_storage_record
from app.config import Config
from app.security import sanitize_log_text, validate_game_id

logger = logging.getLogger(__name__)


class LocalFileStorage(StorageBackend):
    def __init__(self, storage_dir: str):
        self.storage_dir = os.path.realpath(os.path.abspath(storage_dir))
        os.makedirs(self.storage_dir, mode=0o700, exist_ok=True)
        try:
            os.chmod(self.storage_dir, 0o700)
        except OSError as err:
            logger.debug("Could not chmod storage dir %s: %s", self.storage_dir, err)
        self._last_cleanup = time.time()
        self._cleanup_lock = threading.Lock()
        self.cleanup_expired()

    def _file_path(self, game_id: str) -> str:
        safe_id = validate_game_id(game_id)
        base_prefix = self.storage_dir.rstrip(os.sep) + os.sep
        path = os.path.normpath(os.path.realpath(os.path.join(self.storage_dir, f"{safe_id}.json")))
        if not path.startswith(base_prefix):
            raise ValueError("Path traversal attempt detected.")
        return path

    def save_game(self, game_id: str, data: Dict[str, Any], ttl_seconds: Optional[int] = None) -> bool:
        if ttl_seconds is None:
            ttl_seconds = Config.GAME_TTL_DAYS * 86400
        # Periodic cleanup of expired games
        now = time.time()
        if now - getattr(self, "_last_cleanup", 0.0) > 300:
            self._last_cleanup = now
            self.cleanup_expired()

        safe_id = validate_game_id(game_id)
        record = build_storage_record(safe_id, data, ttl_seconds, now)
        path = self._file_path(safe_id)
        temp_path = None
        try:
            os.makedirs(self.storage_dir, mode=0o700, exist_ok=True)
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=self.storage_dir,
                delete=False,
                prefix=".tmp_game_",
                suffix=".json"
            ) as f:
                temp_path = f.name
                json.dump(record, f, ensure_ascii=False, separators=(",", ":"))
                f.flush()
                os.fsync(f.fileno())
            os.replace(temp_path, path)
            return True
        except (OSError, TypeError, ValueError) as err:
            logger.debug("Failed saving game %s: %s", sanitize_log_text(safe_id), sanitize_log_text(err))
            if temp_path and os.path.exists(temp_path):
                try:
                    os.remove(temp_path)
                except OSError as rm_err:
                    logger.debug("Could not remove temp file %s: %s", temp_path, rm_err)
            return False

    def get_game(self, game_id: str, bypass_cache: bool = False) -> Optional[Dict[str, Any]]:
        path = self._file_path(game_id)
        if not os.path.exists(path):
            return None
        try:
            with open(path, "r", encoding="utf-8") as f:
                record = json.load(f)
            # Check expiry
            if time.time() > record.get("expires_at", 0):
                self.delete_game(game_id)
                return None
            return record.get("payload")
        except (json.JSONDecodeError, UnicodeDecodeError) as err:
            logger.debug("Failed decoding game %s: %s", sanitize_log_text(game_id), sanitize_log_text(err))
            return None
        except OSError as err:
            logger.warning("Failed reading local game %s: %s", sanitize_log_text(game_id), sanitize_log_text(err))
            raise StorageUnavailableError("Local storage read failed.") from err

    def delete_game(self, game_id: str) -> bool:
        path = self._file_path(game_id)
        if os.path.exists(path):
            try:
                os.remove(path)
                return True
            except OSError:
                return False
        return False

    def _cleanup_orphan_tmp(self, fname: str, now: float) -> None:
        """Clean up orphaned temporary files older than 1 hour."""
        fpath = os.path.join(self.storage_dir, fname)
        try:
            if now - os.path.getmtime(fpath) > 3600:
                os.remove(fpath)
        except OSError as err:
            logger.debug("Could not clean orphan tmp %s: %s", fpath, err)

    def _cleanup_expired_game(self, fname: str, now: float) -> None:
        """Remove game file if its expires_at timestamp has passed."""
        if not fname.endswith(".json"):
            return
        fpath = os.path.join(self.storage_dir, fname)
        try:
            with open(fpath, "r", encoding="utf-8") as f:
                data = json.load(f)
            if now > data.get("expires_at", 0):
                os.remove(fpath)
        except (OSError, json.JSONDecodeError, UnicodeDecodeError) as err:
            logger.debug("Error checking expired game %s: %s", fpath, err)

    def cleanup_expired(self):
        """Scans and removes all expired game files non-blockingly, skipping active .tmp_ files."""
        if not self._cleanup_lock.acquire(blocking=False):
            return
        now = time.time()
        try:
            for fname in os.listdir(self.storage_dir):
                if fname.startswith(".tmp_"):
                    self._cleanup_orphan_tmp(fname, now)
                else:
                    self._cleanup_expired_game(fname, now)
        except OSError as err:
            logger.debug("Could not list storage dir %s: %s", self.storage_dir, err)
        finally:
            self._cleanup_lock.release()
