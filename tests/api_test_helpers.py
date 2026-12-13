"""Shared test client, test helpers, and test base class for Cutover API tests."""
import io
import json
import shutil
import tempfile
import unittest

from app.config import Config
from app.main import GameRequestHandler
from app.runtime import (
    auth_rate_limiter,
    game_auth_rate_limiter,
    global_game_creation_limiter,
    rate_limiter,
    session_rate_limiter,
)
from app.storage import set_storage
from app.storage.local import LocalFileStorage


class InMemoryTestClient:
    """In-memory HTTP client invoking GameRequestHandler directly."""

    def request(self, method: str, path: str, data: dict = None, headers: dict = None):
        body_bytes = json.dumps(data).encode("utf-8") if data is not None else b""
        headers_lines = [
            f"{method} {path} HTTP/1.1",
            "Host: localhost",
            "Content-Type: application/json",
        ]
        if headers:
            for k, v in headers.items():
                headers_lines.append(f"{k}: {v}")
        if body_bytes and not any(k.lower() == "content-length" for k in (headers or {})):
            headers_lines.append(f"Content-Length: {len(body_bytes)}")
        headers_lines.append("")
        headers_lines.append("")

        raw_req = "\r\n".join(headers_lines).encode("utf-8") + body_bytes

        class InProcessHandler(GameRequestHandler):
            def __init__(self, raw_input):
                self.client_address = ("127.0.0.1", 54321)
                self.headers = {}
                lines = raw_input.split(b"\r\n")
                self.requestline = lines[0].decode()
                parts = self.requestline.split(" ")
                self.command = parts[0]
                self.path = parts[1]
                self.request_version = parts[2] if len(parts) > 2 else "HTTP/1.1"

                for line in lines[1:]:
                    if not line:
                        break
                    header_parts = line.decode().split(": ", 1)
                    if len(header_parts) == 2:
                        self.headers[header_parts[0]] = header_parts[1]

                body_start = raw_input.find(b"\r\n\r\n") + 4
                self.rfile = io.BytesIO(raw_input[body_start:])
                self.wfile = io.BytesIO()

                if self.command == "GET":
                    self.do_GET()
                elif self.command == "POST":
                    self.do_POST()
                elif self.command == "OPTIONS":
                    self.do_OPTIONS()
                elif self.command == "HEAD":
                    self.do_HEAD()
                else:
                    self.send_error(501, f"Unsupported method ({self.command!r})")

        handler = InProcessHandler(raw_req)
        raw_resp = handler.wfile.getvalue().decode("utf-8", errors="replace")

        resp_lines = raw_resp.split("\r\n")
        status_line = resp_lines[0]
        status_code = int(status_line.split(" ")[1])

        body_idx = raw_resp.find("\r\n\r\n")
        body_str = raw_resp[body_idx + 4:] if body_idx != -1 else ""
        try:
            resp_data = json.loads(body_str) if body_str else {}
        except Exception:
            resp_data = {"raw": body_str}

        return status_code, resp_data

    def request_full(self, method: str, path: str, data: dict = None, headers: dict = None):
        body_bytes = json.dumps(data).encode("utf-8") if data is not None else b""
        headers_lines = [
            f"{method} {path} HTTP/1.1",
            "Host: localhost",
            "Content-Type: application/json",
        ]
        if headers:
            for k, v in headers.items():
                headers_lines.append(f"{k}: {v}")
        if body_bytes and not any(k.lower() == "content-length" for k in (headers or {})):
            headers_lines.append(f"Content-Length: {len(body_bytes)}")
        headers_lines.append("")
        headers_lines.append("")

        raw_req = "\r\n".join(headers_lines).encode("utf-8") + body_bytes

        class InProcessHandler(GameRequestHandler):
            def __init__(self, raw_input):
                self.client_address = ("127.0.0.1", 54321)
                self.headers = {}
                lines = raw_input.split(b"\r\n")
                self.requestline = lines[0].decode()
                parts = self.requestline.split(" ")
                self.command = parts[0]
                self.path = parts[1]
                self.request_version = parts[2] if len(parts) > 2 else "HTTP/1.1"

                for line in lines[1:]:
                    if not line:
                        break
                    header_parts = line.decode().split(": ", 1)
                    if len(header_parts) == 2:
                        self.headers[header_parts[0]] = header_parts[1]

                body_start = raw_input.find(b"\r\n\r\n") + 4
                self.rfile = io.BytesIO(raw_input[body_start:])
                self.wfile = io.BytesIO()

                if self.command == "GET":
                    self.do_GET()
                elif self.command == "POST":
                    self.do_POST()
                elif self.command == "OPTIONS":
                    self.do_OPTIONS()
                elif self.command == "HEAD":
                    self.do_HEAD()
                else:
                    self.send_error(501, f"Unsupported method ({self.command!r})")

        handler = InProcessHandler(raw_req)
        raw_bytes = handler.wfile.getvalue()
        header_bytes, _, body_bytes = raw_bytes.partition(b"\r\n\r\n")
        header_text = header_bytes.decode("latin1")

        resp_lines = header_text.split("\r\n")
        status_line = resp_lines[0]
        status_code = int(status_line.split(" ")[1])

        resp_headers = {}
        for hline in resp_lines[1:]:
            if not hline:
                break
            h_parts = hline.split(": ", 1)
            if len(h_parts) == 2:
                resp_headers[h_parts[0].lower()] = h_parts[1]

        if resp_headers.get("content-encoding") == "gzip":
            try:
                import gzip
                body_bytes = gzip.decompress(body_bytes)
            except Exception:
                pass

        try:
            body_str = body_bytes.decode("utf-8")
            resp_data = json.loads(body_str) if body_str else {}
        except Exception:
            resp_data = {"raw": body_bytes}

        return status_code, resp_data, resp_headers


class BaseAPITestCase(unittest.TestCase):
    """Base test case providing isolated temporary storage and in-memory test client."""

    @classmethod
    def setUpClass(cls):
        cls._orig_pbkdf2_iterations = Config.PBKDF2_ITERATIONS
        Config.PBKDF2_ITERATIONS = 1000
        cls.temp_dir = tempfile.mkdtemp()
        set_storage(LocalFileStorage(cls.temp_dir))
        cls.client = InMemoryTestClient()

    def setUp(self):
        auth_rate_limiter.reset()
        game_auth_rate_limiter.reset()
        global_game_creation_limiter.reset()
        rate_limiter.reset()
        session_rate_limiter.reset()

    @classmethod
    def tearDownClass(cls):
        Config.PBKDF2_ITERATIONS = cls._orig_pbkdf2_iterations
        shutil.rmtree(cls.temp_dir, ignore_errors=True)
