"""Unit tests for storage backends and TTL expiration."""
import json
import os
import shutil
import sys
import tempfile
import time
import unittest
from unittest.mock import MagicMock, patch
from app.storage import StorageUnavailableError
from app.storage.local import LocalFileStorage


class TestStorage(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.mkdtemp()
        self.storage = LocalFileStorage(self.temp_dir)

    def tearDown(self):
        shutil.rmtree(self.temp_dir, ignore_errors=True)

    def test_save_and_retrieve_game(self):
        game_id = "test_game_001"
        payload = {"title": "Workshop 1", "data": [1, 2, 3]}

        saved = self.storage.save_game(game_id, payload, ttl_seconds=3600)
        self.assertTrue(saved)

        retrieved = self.storage.get_game(game_id)
        self.assertEqual(retrieved, payload)

    def test_non_existent_game_returns_none(self):
        self.assertIsNone(self.storage.get_game("non_existent_id"))

    def test_delete_game(self):
        game_id = "to_delete"
        self.storage.save_game(game_id, {"key": "val"})
        self.assertIsNotNone(self.storage.get_game(game_id))

        deleted = self.storage.delete_game(game_id)
        self.assertTrue(deleted)
        self.assertIsNone(self.storage.get_game(game_id))

    def test_ttl_expiration(self):
        game_id = "short_lived"
        # Immediate expiration with negative TTL
        self.storage.save_game(game_id, {"alive": True}, ttl_seconds=-1)
        self.assertIsNone(self.storage.get_game(game_id), "Expired game should return None")

    def test_created_at_anchors_ttl_expiration_across_updates(self):
        """Verifies that original created_at timestamp anchors expires_at across subsequent game updates."""
        import json

        game_id = "test_game_anchored_ttl"
        created_time = 1700000000
        ttl_seconds = 7 * 86400
        payload = {"created_at": created_time, "title": "Initial Workshop"}

        self.storage.save_game(game_id, payload, ttl_seconds=ttl_seconds)

        file_path = self.storage._file_path(game_id)
        with open(file_path, "r", encoding="utf-8") as f:
            record1 = json.load(f)

        self.assertEqual(record1["created_at"], created_time)
        self.assertEqual(record1["expires_at"], created_time + ttl_seconds)

        # Update game state at a later time
        payload["title"] = "Updated Workshop"
        self.storage.save_game(game_id, payload, ttl_seconds=ttl_seconds)

        with open(file_path, "r", encoding="utf-8") as f:
            record2 = json.load(f)

        # expires_at must remain anchored to created_time + ttl_seconds, not drifted forward
        self.assertEqual(record2["created_at"], created_time)
        self.assertEqual(record2["expires_at"], created_time + ttl_seconds)

    def test_storage_dir_permissions_and_tmp_file_skipping(self):
        """Verifies 0o700 directory mode and that cleanup_expired preserves active .tmp_ files."""
        import os

        # Verify storage dir permission is 0o700
        mode = os.stat(self.temp_dir).st_mode & 0o777
        self.assertEqual(mode, 0o700)

        # 1. Active in-flight temporary file (< 1 hour old) must be preserved
        active_tmp = os.path.join(self.temp_dir, ".tmp_active_write")
        with open(active_tmp, "w") as f:
            f.write("in-flight partial write")

        # 2. Stale temporary file (> 1 hour old) must be cleaned up
        stale_tmp = os.path.join(self.temp_dir, ".tmp_stale_abandoned")
        with open(stale_tmp, "w") as f:
            f.write("abandoned partial write")
        old_time = os.path.getmtime(stale_tmp) - 7200
        os.utime(stale_tmp, (old_time, old_time))

        # Run cleanup_expired
        self.storage.cleanup_expired()

        # Active tmp file still exists; stale tmp file was purged
        self.assertTrue(os.path.exists(active_tmp))
        self.assertFalse(os.path.exists(stale_tmp))


class _FakeGCSBlob:
    def __init__(self, store, name):
        self._store = store
        self._name = name
        self.generation = 1

    def upload_from_string(self, data, content_type=None, **kwargs):
        self._store["uploads"] += 1
        self._store.setdefault("timeouts", []).append(("upload", kwargs.get("timeout")))
        self._store["blobs"][self._name] = data.decode("utf-8") if isinstance(data, bytes) else data
        self.generation += 1

    def download_as_text(self, **kwargs):
        self._store["downloads"] += 1
        self._store.setdefault("timeouts", []).append(("download", kwargs.get("timeout")))
        if self._name not in self._store["blobs"]:
            raise RuntimeError("404 Not Found")
        return self._store["blobs"][self._name]

    def delete(self, **kwargs):
        self._store["deletes"] += 1
        self._store.setdefault("timeouts", []).append(("delete", kwargs.get("timeout")))
        if self._name not in self._store["blobs"]:
            raise RuntimeError("404 Not Found")
        del self._store["blobs"][self._name]


class _FakeGCSBucket:
    def __init__(self, store):
        self._store = store

    def blob(self, name):
        return _FakeGCSBlob(self._store, name)


class TestGoogleCloudStorageMocked(unittest.TestCase):
    def _make_storage(self):
        import sys
        import types
        from app.storage.gcs import GoogleCloudStorage

        store = {"blobs": {}, "uploads": 0, "downloads": 0, "deletes": 0}
        fake_bucket = _FakeGCSBucket(store)

        class _FakeClient:
            def __init__(self, credentials=None):
                pass

            def bucket(self, name):
                return fake_bucket

        fake_storage_mod = types.ModuleType("google.cloud.storage")
        fake_storage_mod.Client = _FakeClient
        fake_cloud_mod = types.ModuleType("google.cloud")
        fake_cloud_mod.storage = fake_storage_mod
        fake_google_mod = types.ModuleType("google")
        fake_google_mod.cloud = fake_cloud_mod

        saved_modules = {
            k: sys.modules.get(k) for k in ("google", "google.cloud", "google.cloud.storage")
        }
        try:
            sys.modules["google"] = fake_google_mod
            sys.modules["google.cloud"] = fake_cloud_mod
            sys.modules["google.cloud.storage"] = fake_storage_mod
            gcs = GoogleCloudStorage("test-cutover-bucket")
        finally:
            for k, v in saved_modules.items():
                if v is None:
                    sys.modules.pop(k, None)
                else:
                    sys.modules[k] = v
        return gcs, store

    def test_write_through_cache_deepcopy_and_compact_json(self):
        gcs, store = self._make_storage()
        payload = {"title": "Cloud Game", "nested": {"count": 1}}

        self.assertTrue(gcs.save_game("game_gcs_01", payload, ttl_seconds=3600))
        self.assertEqual(store["uploads"], 1)
        # Compact JSON serialization (no pretty-printed indent=2)
        raw_blob = store["blobs"]["games/game_gcs_01.json"]
        self.assertNotIn("\n  ", raw_blob)

        # Read within 3s cache window must NOT hit GCS download
        fetched = gcs.get_game("game_gcs_01")
        self.assertEqual(fetched, payload)
        self.assertEqual(store["downloads"], 0)

        # Mutating returned object must NOT corrupt cached copy (deepcopy isolation)
        fetched["nested"]["count"] = 999
        fetched2 = gcs.get_game("game_gcs_01")
        self.assertEqual(fetched2["nested"]["count"], 1)
        self.assertEqual(store["downloads"], 0)

    def test_lru_cache_cap_and_404_and_ttl_expiration(self):
        gcs, store = self._make_storage()
        # 404 returns None cleanly
        self.assertIsNone(gcs.get_game("game_missing_999"))
        self.assertTrue(gcs.delete_game("game_missing_999"))

        # Verify 100-item LRU cap bounds memory
        for i in range(115):
            gcs.save_game(f"game_lru_{i:03d}", {"idx": i}, ttl_seconds=3600)
        self.assertEqual(len(gcs._cache), 100)
        self.assertNotIn("game_lru_000", gcs._cache)
        self.assertIn("game_lru_114", gcs._cache)

        # Expired game returns None after cache expiry and deletes blob
        gcs.save_game("game_exp_01", {"alive": False}, ttl_seconds=-10)
        gcs._cache.clear()
        self.assertIsNone(gcs.get_game("game_exp_01"))
        self.assertNotIn("games/game_exp_01.json", store["blobs"])

    def test_precondition_failed_clears_cache_bytes_and_generation(self):
        """Verifies HTTP 412 precondition failure decrements _cache_approx_bytes and evicts stale generation."""
        gcs, _ = self._make_storage()
        gcs.save_game("game_412_01", {"step": 1}, ttl_seconds=3600)
        self.assertIn("game_412_01", gcs._cache)
        self.assertIn("game_412_01", gcs._generations)
        self.assertGreater(gcs._cache_approx_bytes, 0)

        def _fail_412(*args, **kwargs):
            raise RuntimeError("412 PreconditionFailed")

        orig_blob = gcs._bucket.blob

        def _mock_blob(name):
            b = orig_blob(name)
            b.upload_from_string = _fail_412
            return b

        gcs._bucket.blob = _mock_blob
        self.assertFalse(gcs.save_game("game_412_01", {"step": 2}, ttl_seconds=3600))
        self.assertTrue(gcs.consume_save_conflict())
        self.assertFalse(gcs.consume_save_conflict())
        self.assertNotIn("game_412_01", gcs._cache)
        self.assertNotIn("game_412_01", gcs._generations)
        self.assertEqual(gcs._cache_approx_bytes, 0)

    def test_precondition_failed_retry_recovers_and_409_on_persistent_conflict(self):
        """Simulates 412 PreconditionFailed -> successful 2nd attempt and 409 on persistent conflict."""
        import json
        import time
        from unittest.mock import patch
        from app.game_service import GameServiceMixin
        from app.security import encrypt_with_token, generate_player_token, hash_token

        gcs, store = self._make_storage()
        game_id = "game_retry_01"
        master_token = "master_tok_1234567890"
        player_token = generate_player_token()
        thash = hash_token(player_token)
        ppkg = {
            "player_id": "p1",
            "player_name": "Alice",
            "group_id": "g1",
            "group_name": "Sec",
            "game_id": game_id,
            "game_name": "Retry Test",
            "buckets": [],
            "triage_state": {},
            "card_ids": [1],
        }
        from app.security import make_envelope_aad
        bundle = {
            "game_id": game_id,
            "created_at": int(time.time()),
            "allow_server_sync": True,
            "encrypted_master_token": encrypt_with_token(
                {"master_token": master_token}, master_token, aad=make_envelope_aad(game_id, "master_token")
            ),
            "encrypted_master_state": encrypt_with_token(
                {"handled": {}, "notes": {}}, master_token, aad=make_envelope_aad(game_id, "master_state")
            ),
            "player_packages": {
                thash: encrypt_with_token(
                    ppkg, player_token, aad=make_envelope_aad(game_id, f"player:{thash}")
                )
            },
            "timer_state": {
                "duration_seconds": 900,
                "remaining_seconds": 900,
                "is_running": False,
                "updated_at": time.time(),
            },
        }
        self.assertTrue(gcs.save_game(game_id, bundle, ttl_seconds=3600))

        # 1. Simulate GCS returning 412 on first upload, then succeeding on 2nd attempt
        upload_attempts = {"count": 0}
        orig_blob = gcs._bucket.blob

        def _transient_412_blob(name):
            b = orig_blob(name)
            orig_upload = b.upload_from_string

            def _wrapped_upload(data, content_type=None, **kwargs):
                upload_attempts["count"] += 1
                if upload_attempts["count"] == 1:
                    # Simulate concurrent writer updating blob on GCS before our 1st save lands
                    rec = json.loads(store["blobs"][name])
                    rec["payload"]["concurrent_marker"] = "preserved"
                    store["blobs"][name] = json.dumps(rec)
                    raise RuntimeError("412 PreconditionFailed")
                return orig_upload(data, content_type=content_type, **kwargs)

            b.upload_from_string = _wrapped_upload
            return b

        gcs._bucket.blob = _transient_412_blob

        class _FakeHandler(GameServiceMixin):
            def __init__(self, body):
                self._body = body
                self.headers = {}
                self.responses = []

            def get_client_ip(self):
                return "127.0.0.1"

            def parse_json_body(self):
                return self._body

            def send_json(self, code, payload, etag=None):
                self.responses.append((code, payload))

            def send_error_json(self, code, msg, error_code=None):
                self.responses.append((code, {"error": msg, "error_code": error_code}))

        with patch("app.game_service.get_storage", return_value=gcs), patch(
            "app.facilitator_service.get_storage", return_value=gcs
        ):
            handler = _FakeHandler({
                "e2ee": True,
                "aad_bound": True,
                "ciphertext": "ZW5jcnlwdGVkX3BheWxvYWRfMTY=",
                "iv": "dGVzdF9pdl8xMjM0",
                "triaged_count": 1,
                "handled_count": 0,
                "notes_count": 0,
            })
            handler.handle_save_player_triage(game_id, player_token)
            self.assertEqual(upload_attempts["count"], 2)
            self.assertEqual(handler.responses, [(200, {"status": "saved"})])
            updated = gcs.get_game(game_id, bypass_cache=True)
            self.assertEqual(updated.get("concurrent_marker"), "preserved")

            # 2. Persistent 412 across all retries returns HTTP 409 Conflict
            def _always_412_blob(name):
                b = orig_blob(name)

                def _always_fail(*args, **kwargs):
                    raise RuntimeError("412 PreconditionFailed")

                b.upload_from_string = _always_fail
                return b

            gcs._bucket.blob = _always_412_blob
            handler_409 = _FakeHandler({
                "master_token": master_token,
                "remaining_seconds": 600,
                "duration_seconds": 900,
                "is_running": True,
            })
            handler_409.handle_update_game_timer(game_id)
            self.assertEqual(handler_409.responses[0][0], 409)

            # 3. Non-conflict failure raises StorageUnavailableError (mapped to HTTP 503) without conflict retry
            from app.storage import StorageUnavailableError

            def _non_conflict_blob(name):
                b = orig_blob(name)

                def _io_fail(*args, **kwargs):
                    raise RuntimeError("503 backend unavailable")

                b.upload_from_string = _io_fail
                return b

            gcs._bucket.blob = _non_conflict_blob
            handler_503 = _FakeHandler({
                "master_token": master_token,
                "master_state": {"handled": {"1": True}},
            })
            with self.assertRaises(StorageUnavailableError):
                handler_503.handle_save_master_state(game_id)

    def test_gcs_cache_put_skips_oversized_item_without_evicting(self):
        """_cache_put skips items larger than _cache_max_bytes without evicting cached games."""
        import collections
        import threading
        import time
        from app.storage.gcs import GoogleCloudStorage

        gcs = object.__new__(GoogleCloudStorage)
        gcs._cache = collections.OrderedDict()
        gcs._neg_cache = collections.OrderedDict()
        gcs._neg_cache_max_items = 500
        gcs._cache_lock = threading.Lock()
        gcs._cache_ttl = 3.0
        gcs._cache_max_items = 100
        gcs._cache_max_bytes = 1024
        gcs._cache_approx_bytes = 0

        now = time.time()
        gcs._cache_put("game_small", {"ok": True}, now, item_bytes=128)
        self.assertIn("game_small", gcs._cache)

        gcs._cache_put("game_huge", {"huge": "x" * 2048}, now, item_bytes=2048)
        self.assertIn("game_small", gcs._cache)
        self.assertNotIn("game_huge", gcs._cache)
        self.assertEqual(gcs._cache_approx_bytes, 128)

    def test_gcs_operations_pass_explicit_timeout(self):
        gcs, store = self._make_storage()
        self.assertTrue(gcs.save_game("timeout_game_01", {"k": "v"}))
        self.assertEqual(gcs.get_game("timeout_game_01", bypass_cache=True), {"k": "v"})
        self.assertTrue(gcs.delete_game("timeout_game_01"))
        self.assertIn(("upload", 10), store["timeouts"])
        self.assertIn(("download", 10), store["timeouts"])
        self.assertIn(("delete", 10), store["timeouts"])

    def test_gcs_delete_failure_raises_unavailable_and_does_not_negative_cache(self):
        """delete_game raises StorageUnavailableError and skips negative cache when blob.delete() fails."""
        from app.storage import StorageUnavailableError
        gcs, store = self._make_storage()
        gcs.save_game("del_fail_game_01", {"k": "v"})
        orig_blob = gcs._bucket.blob

        def _failing_blob(name):
            b = orig_blob(name)
            b.delete = lambda timeout=10: (_ for _ in ()).throw(RuntimeError("GCS delete timeout"))
            return b

        gcs._bucket.blob = _failing_blob
        with self.assertRaises(StorageUnavailableError):
            gcs.delete_game("del_fail_game_01")
        self.assertNotIn("del_fail_game_01", gcs._neg_cache)

    def test_storage_base_local_symlink_and_gcs_lru_and_exceptions(self):
        """Verifies base consume_save_conflict, get_storage GCS init, local symlink traversal, and GCS LRU/errors."""
        import os
        import shutil
        import sys
        import tempfile
        from unittest.mock import MagicMock, patch
        import app.storage as storage_mod
        from app.config import Config
        from app.storage import StorageUnavailableError
        from app.storage.local import LocalFileStorage

        # 1. Base consume_save_conflict and symlink traversal on LocalFileStorage
        tmp_dir = tempfile.mkdtemp()
        outside_dir = tempfile.mkdtemp()
        try:
            local_store = LocalFileStorage(tmp_dir)
            self.assertFalse(local_store.consume_save_conflict())
            outside_file = os.path.join(outside_dir, "escape.json")
            with open(outside_file, "w", encoding="utf-8") as f:
                f.write("{}")
            link_path = os.path.join(tmp_dir, "escape_link.json")
            os.symlink(outside_file, link_path)
            with self.assertRaises(ValueError):
                local_store._file_path("escape_link")
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)
            shutil.rmtree(outside_dir, ignore_errors=True)

        # 3. get_storage() initializes GoogleCloudStorage when STORAGE_TYPE == "gcs"
        orig_inst = storage_mod._STORAGE_INSTANCE
        orig_type = Config.STORAGE_TYPE
        orig_bucket = Config.GCS_BUCKET_NAME
        try:
            storage_mod._STORAGE_INSTANCE = None
            Config.STORAGE_TYPE = "gcs"
            Config.GCS_BUCKET_NAME = "unit-test-bucket"
            with patch("app.storage.GoogleCloudStorage", return_value="mock_gcs") as mock_cls:
                self.assertEqual(storage_mod.get_storage(), "mock_gcs")
                mock_cls.assert_called_once_with("unit-test-bucket")
        finally:
            storage_mod._STORAGE_INSTANCE = orig_inst
            Config.STORAGE_TYPE = orig_type
            Config.GCS_BUCKET_NAME = orig_bucket

        # 4. GCS _estimate_size, LRU evictions, exception type checks, and re-raise paths
        gcs, store = self._make_storage()
        self.assertEqual(gcs._estimate_size(None), 64)
        self.assertGreater(gcs._estimate_size({1, 2, 3}), 0)

        gcs._generations_max_items = 2
        gcs._neg_cache_max_items = 2
        gcs._set_generation("g1", 1)
        gcs._set_generation("g2", 2)
        gcs._set_generation("g3", 3)
        self.assertNotIn("g1", gcs._generations)

        import time
        gcs._cache_put_negative("n1", time.time())
        gcs._cache_put_negative("n2", time.time())
        gcs._cache_put_negative("n3", time.time())
        self.assertNotIn("n1", gcs._neg_cache)

        class _FakePrecondition(Exception):
            pass

        class _FakeNotFound(Exception):
            pass

        from app.storage.gcs import GcsNotFound, GcsPreconditionFailed
        self.assertTrue(gcs._is_precondition_failed(GcsPreconditionFailed("412")))
        self.assertTrue(gcs._is_not_found(GcsNotFound("404")))

        g_exc_mod = MagicMock(PreconditionFailed=_FakePrecondition, NotFound=_FakeNotFound)
        with patch.dict(sys.modules, {"google.api_core.exceptions": g_exc_mod}):
            self.assertTrue(gcs._is_precondition_failed(_FakePrecondition("412")))
            self.assertTrue(gcs._is_not_found(_FakeNotFound("404")))

        orig_blob = gcs._bucket.blob

        def _failing_upload_blob(name):
            b = orig_blob(name)
            b.upload_from_string = lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("upload down"))
            return b

        gcs._bucket.blob = _failing_upload_blob
        with self.assertRaises(StorageUnavailableError):
            gcs.save_game("upload_fail_01", {"k": "v"})

        def _failing_download_blob(name):
            b = orig_blob(name)
            b.download_as_text = lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("download down"))
            return b

        gcs._bucket.blob = _failing_download_blob
        with self.assertRaises(StorageUnavailableError):
            gcs.get_game("download_fail_01")


class TestStorageFactoryAndErrors(unittest.TestCase):
    """Tests storage factory switching, local cleanup/OS error handling, and GCS init guards."""

    def test_get_storage_factory_local_custom_and_abstract_base(self):
        from app.config import Config
        from app.storage import get_storage, set_storage
        from app.storage.base import StorageBackend

        self.assertIsNone(StorageBackend.save_game(None, "g", {}))
        self.assertIsNone(StorageBackend.get_game(None, "g"))
        self.assertIsNone(StorageBackend.delete_game(None, "g"))

        with patch.object(Config, "STORAGE_TYPE", "local"):
            try:
                set_storage(None)
                storage1 = get_storage()
                self.assertIsInstance(storage1, LocalFileStorage)

                class CustomBackend(StorageBackend):
                    def save_game(self, game_id, data, ttl_seconds=86400):
                        return True

                    def get_game(self, game_id):
                        return {"custom": True}

                    def delete_game(self, game_id):
                        return True

                set_storage(CustomBackend())
                self.assertEqual(get_storage().get_game("any"), {"custom": True})
            finally:
                set_storage(None)

    def test_local_storage_corrupt_expired_cleanup_and_os_errors(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            with patch("os.chmod", side_effect=OSError("chmod")):
                storage = LocalFileStorage(tmp_dir)

            # Expired game deletion on get
            gid = "game_exp_1234567890123456789012"
            storage.save_game(gid, {"test": "data"}, ttl_seconds=-10)
            self.assertIsNone(storage.get_game(gid))

            # Corrupted JSON returns None
            corrupt_gid = "game_cor_1234567890123456789012"
            with open(os.path.join(tmp_dir, f"{corrupt_gid}.json"), "w", encoding="utf-8") as f:
                f.write("{invalid json content")
            self.assertIsNone(storage.get_game(corrupt_gid))
            self.assertFalse(storage.delete_game("game_non_1234567890123456789012"))

            # Expired game file and orphaned temp file cleaned up
            exp_file = os.path.join(tmp_dir, "game_old_1234567890123456789012.json")
            with open(exp_file, "w", encoding="utf-8") as f:
                json.dump({"game_id": "game_old", "expires_at": 100, "payload": {}}, f)
            tmp_file = os.path.join(tmp_dir, ".tmp_orphan_123.json")
            with open(tmp_file, "w", encoding="utf-8") as f:
                f.write("{}")
            old_time = time.time() - 4000
            os.utime(tmp_file, (old_time, old_time))

            storage.cleanup_expired()
            self.assertFalse(os.path.exists(exp_file))
            self.assertFalse(os.path.exists(tmp_file))

            with self.assertRaises(ValueError):
                storage._file_path("invalid!id!chars")

            # Periodic cleanup on save, unserializable payload, read/delete/list errors, lock busy
            storage._last_cleanup = time.time() - 400
            self.assertTrue(storage.save_game("game_cleanup_test", {"created_at": time.time()}))
            self.assertGreater(storage._last_cleanup, time.time() - 5)
            self.assertFalse(storage.save_game("game_bad", {"unserializable": object()}))

            with patch("builtins.open", side_effect=OSError("read err")):
                with self.assertRaises(StorageUnavailableError):
                    storage.get_game("game_cleanup_test")
            with patch("os.remove", side_effect=OSError("Disk locked")):
                self.assertFalse(storage.delete_game("game_cleanup_test"))

            storage._cleanup_lock.acquire()
            storage.cleanup_expired()
            storage._cleanup_lock.release()
            with patch("os.listdir", side_effect=OSError("list err")):
                storage.cleanup_expired()

    def test_gcs_initialization_validation_lru_and_transient_errors(self):
        import types
        from app.storage.gcs import GoogleCloudStorage

        with self.assertRaises(ValueError):
            GoogleCloudStorage("")

        with patch.dict(sys.modules, {"google.cloud.storage": None, "google.cloud": None, "google": None}):
            with self.assertRaises(RuntimeError):
                GoogleCloudStorage("cutover-bucket")

        fake_storage_mod = types.ModuleType("google.cloud.storage")
        fake_cloud_mod = types.ModuleType("google.cloud")
        fake_cloud_mod.storage = fake_storage_mod
        fake_google_mod = types.ModuleType("google")
        fake_google_mod.cloud = fake_cloud_mod

        mock_bucket = MagicMock()

        class _FakeClient:
            def __init__(self, credentials=None):
                pass

            def bucket(self, name):
                return mock_bucket

        fake_storage_mod.Client = _FakeClient
        saved = {k: sys.modules.get(k) for k in ("google", "google.cloud", "google.cloud.storage")}
        try:
            sys.modules["google"] = fake_google_mod
            sys.modules["google.cloud"] = fake_cloud_mod
            sys.modules["google.cloud.storage"] = fake_storage_mod

            gcs = GoogleCloudStorage("cutover-bucket")
            now = time.time()
            for i in range(105):
                gcs._cache_put(f"g_{i}", {"idx": i}, now)
            self.assertLessEqual(len(gcs._cache), 100)

            gcs._cache_put("g_104", {"idx": 104, "updated": True}, now)
            self.assertTrue(gcs._cache["g_104"][1].get("updated"))

            mock_blob = MagicMock()
            mock_blob.upload_from_string.side_effect = Exception("Network timeout")
            mock_bucket.blob.return_value = mock_blob
            with self.assertRaises(StorageUnavailableError):
                gcs.save_game("g_err", {"data": 1})

            mock_blob.download_as_text.side_effect = RuntimeError("Fatal network fail")
            with self.assertRaises(StorageUnavailableError):
                gcs.get_game("g_err")
        finally:
            for k, v in saved.items():
                if v is None:
                    sys.modules.pop(k, None)
                else:
                    sys.modules[k] = v


if __name__ == "__main__":
    unittest.main()
