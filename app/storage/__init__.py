"""Storage backend initialization and factory."""
import threading
from app.config import Config
from app.storage.base import StorageBackend, StorageUnavailableError
from app.storage.local import LocalFileStorage
from app.storage.gcs import GoogleCloudStorage

__all__ = [
    "StorageBackend",
    "StorageUnavailableError",
    "LocalFileStorage",
    "GoogleCloudStorage",
    "get_storage",
    "set_storage",
]

_STORAGE_INSTANCE = None
_STORAGE_LOCK = threading.Lock()


def get_storage() -> StorageBackend:
    global _STORAGE_INSTANCE
    if _STORAGE_INSTANCE is not None:
        return _STORAGE_INSTANCE

    with _STORAGE_LOCK:
        if _STORAGE_INSTANCE is not None:
            return _STORAGE_INSTANCE
        if Config.STORAGE_TYPE == "gcs":
            _STORAGE_INSTANCE = GoogleCloudStorage(Config.GCS_BUCKET_NAME)
        else:
            _STORAGE_INSTANCE = LocalFileStorage(Config.LOCAL_STORAGE_DIR)
        return _STORAGE_INSTANCE


def set_storage(storage: StorageBackend):
    """Allows setting storage backend directly, useful for tests."""
    global _STORAGE_INSTANCE
    with _STORAGE_LOCK:
        _STORAGE_INSTANCE = storage
