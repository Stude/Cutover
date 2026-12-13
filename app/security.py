"""Security utilities for password-based and token-based AES-256-GCM encryption,
rate limiting, token generation, input sanitization, and local TLS certificate generation.
"""
import os
import re
import ssl
import json
import time
import base64
import logging
import secrets
import hashlib
import datetime
import ipaddress
import threading
import collections
from typing import Any, Dict, Optional, Tuple
from cryptography import x509
from cryptography.exceptions import InvalidTag
from cryptography.x509.oid import NameOID
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from app.config import Config

logger = logging.getLogger(__name__)

SALT_BYTES = 16
NONCE_BYTES = 12


def get_pbkdf2_iterations() -> int:
    """Returns the configured PBKDF2 iteration count."""
    return getattr(Config, "PBKDF2_ITERATIONS", 600_000)


_VALID_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")


def sanitize_log_text(text: Any) -> str:
    """Replaces control characters (including CRLF and ANSI escapes) to prevent log forging."""
    cleaned = str(text or "").replace("\r", " ").replace("\n", " ")
    return _CONTROL_CHARS_RE.sub(" ", cleaned)


def validate_game_id(game_id: str) -> str:
    """Validates game_id format to prevent directory traversal or malformed identifiers."""
    if not game_id or not isinstance(game_id, str) or not _VALID_ID_RE.match(game_id):
        raise ValueError("Invalid game_id format.")
    return game_id


def hash_token(token: str) -> str:
    """Returns SHA-256 hex digest of a token so raw secret tokens are never used as plaintext storage keys."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def derive_key(password: str, salt: bytes, iterations: Optional[int] = None) -> bytes:
    """Derives a 256-bit AES key from a user password and salt using PBKDF2-HMAC-SHA256."""
    iters = iterations if iterations is not None else get_pbkdf2_iterations()
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        iterations=iters,
    )
    return kdf.derive(password.encode("utf-8"))


def _derive_fast_token_key(token: str, salt: bytes, info: bytes = b"cutover-token-key-v1") -> bytes:
    """Derives a 256-bit AES key from a 128-bit high-entropy token and salt using RFC 5869 HKDF-SHA256."""
    hkdf = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        info=info,
    )
    return hkdf.derive(token.encode("utf-8"))


def _seal_aead_envelope(
    data: Dict,
    key: bytes,
    version: str,
    kdf: str,
    meta_aad: bytes,
    aad: Optional[bytes],
    salt: bytes,
    nonce: bytes,
) -> Dict[str, Any]:
    """Encrypts data with AES-256-GCM and encodes the envelope in Base64."""
    effective_aad = (aad + b"|" + meta_aad) if aad is not None else meta_aad
    plaintext = json.dumps(data, ensure_ascii=False).encode("utf-8")
    ct_with_tag = AESGCM(key).encrypt(nonce, plaintext, effective_aad)
    ciphertext = ct_with_tag[:-16]
    tag = ct_with_tag[-16:]
    result: Dict[str, Any] = {
        "salt": base64.b64encode(salt).decode("ascii"),
        "nonce": base64.b64encode(nonce).decode("ascii"),
        "ciphertext": base64.b64encode(ciphertext).decode("ascii"),
        "tag": base64.b64encode(tag).decode("ascii"),
        "created_at": int(time.time()),
        "version": version,
        "kdf": kdf,
        "enc": "b64",
    }
    if aad is not None:
        result["aad_bound"] = True
    return result


def _open_aead_envelope(
    payload: Dict[str, Any], aad: Optional[bytes]
) -> Tuple[bytes, bytes, bytes, str, str]:
    """Validates and Base64-decodes an AEAD envelope, returning (salt, nonce, ct_with_tag, version, kdf)."""
    if payload.get("enc") != "b64":
        raise ValueError("Unsupported envelope encoding.")
    salt = base64.b64decode(payload["salt"], validate=True)
    nonce = base64.b64decode(payload["nonce"], validate=True)
    if len(salt) != SALT_BYTES or len(nonce) != NONCE_BYTES:
        raise ValueError("Invalid salt or nonce length.")
    ciphertext = base64.b64decode(payload["ciphertext"], validate=True)
    tag = base64.b64decode(payload["tag"], validate=True)
    if len(tag) != 16:
        raise ValueError("Invalid authentication tag length.")
    if payload.get("aad_bound") and aad is None:
        raise ValueError("AAD context binding required for this encrypted payload.")
    version = payload.get("version", "2.0")
    kdf = payload.get("kdf", "pbkdf2-hmac-sha256")
    return salt, nonce, ciphertext + tag, version, kdf


def encrypt_game_data(data: Dict, password: str, aad: Optional[bytes] = None) -> Dict[str, Any]:
    """
    Encrypts a game data dictionary using AES-256-GCM with a key derived from password.
    Binds version, KDF, and iteration count to AAD to prevent downgrade attacks.
    """
    if not password:
        raise ValueError("Password is required for encryption.")

    salt = os.urandom(SALT_BYTES)
    nonce = os.urandom(NONCE_BYTES)
    iters = get_pbkdf2_iterations()
    key = derive_key(password, salt, iterations=iters)

    version = "2.0"
    kdf = "pbkdf2-hmac-sha256"
    meta_aad = f"{version}|{kdf}|{iters}".encode("utf-8")
    result = _seal_aead_envelope(data, key, version, kdf, meta_aad, aad, salt, nonce)
    result["kdf_iterations"] = iters
    return result


def decrypt_game_data(payload: Dict[str, Any], password: str, aad: Optional[bytes] = None) -> Dict:
    """
    Decrypts an encrypted payload using the provided password.
    Validates AAD context binding and iteration limits to prevent cryptographic downgrades.
    """
    try:
        salt, nonce, ct_with_tag, version, kdf = _open_aead_envelope(payload, aad)

        iters = payload.get("kdf_iterations")
        min_iters = min(600_000, Config.PBKDF2_ITERATIONS)
        if not isinstance(iters, int) or isinstance(iters, bool) or not (min_iters <= iters <= 1_000_000):
            raise ValueError(f"Invalid KDF iterations: {iters}")

        key = derive_key(password, salt, iterations=iters)
        meta_aad = f"{version}|{kdf}|{iters}".encode("utf-8")
        effective_aad = (aad + b"|" + meta_aad) if aad is not None else meta_aad
        plaintext = AESGCM(key).decrypt(nonce, ct_with_tag, effective_aad)
        return json.loads(plaintext.decode("utf-8"))
    except (InvalidTag, ValueError, TypeError, KeyError) as e:
        raise ValueError("Invalid password or corrupted game data.") from e


def make_envelope_aad(game_id: str, purpose: str) -> bytes:
    """Builds a domain-separated AAD context binding game_id and envelope purpose."""
    return f"{game_id}:{purpose}".encode("utf-8")


def encrypt_with_token(data: Dict, token: str, aad: Optional[bytes] = None) -> Dict[str, Any]:
    """
    Encrypts data with an AES-256 key derived from a cryptographically strong token using HKDF-SHA256.
    Provides fast envelope encryption at rest without PBKDF2 overhead per player move.
    """
    if not token:
        raise ValueError("Token is required for encryption.")

    salt = os.urandom(SALT_BYTES)
    nonce = os.urandom(NONCE_BYTES)
    key = _derive_fast_token_key(token, salt)

    version = "2.0"
    kdf = "hkdf-sha256"
    meta_aad = f"{version}|{kdf}".encode("utf-8")
    return _seal_aead_envelope(data, key, version, kdf, meta_aad, aad, salt, nonce)


def decrypt_with_token(payload: Dict[str, Any], token: str, aad: Optional[bytes] = None) -> Dict:
    """
    Decrypts a payload encrypted with encrypt_with_token using HKDF-SHA256.
    Raises ValueError on incorrect token or corrupted payload.
    """
    try:
        salt, nonce, ct_with_tag, version, kdf = _open_aead_envelope(payload, aad)
        if "kdf" not in payload:
            kdf = "hkdf-sha256"
        meta_aad = f"{version}|{kdf}".encode("utf-8")
        effective_aad = (aad + b"|" + meta_aad) if aad is not None else meta_aad
        key = _derive_fast_token_key(token, salt)
        plaintext = AESGCM(key).decrypt(nonce, ct_with_tag, effective_aad)
        return json.loads(plaintext.decode("utf-8"))
    except (InvalidTag, ValueError, TypeError, KeyError) as e:
        raise ValueError("Invalid token or corrupted game data.") from e


def generate_secure_id(prefix: str = "game") -> str:
    """Generates a high-entropy URL-safe identifier with 128 bits of cryptographic randomness.

    16 bytes of entropy produces a 22-character Base64URL string yielding 2^128 combinations,
    making brute-force search mathematically infeasible.
    """
    return f"{prefix}_{secrets.token_urlsafe(16)}"


def generate_player_token() -> str:
    """Generates a secure, unguessable player access token with 128 bits of cryptographic randomness.

    16 bytes of entropy encoded as a 32-character hexadecimal string yielding 2^128 combinations.
    """
    return secrets.token_hex(16)


def generate_master_token() -> str:
    """Generates a secure facilitator master token with 256 bits of cryptographic randomness.

    32 bytes of entropy encoded as a 64-character hexadecimal string yielding 2^256 combinations.
    """
    return secrets.token_hex(32)


def _is_existing_cert_valid(cert_path: str, key_path: str, lan_ip: Optional[str]) -> bool:
    """Check if existing TLS certificate is valid for at least Config.GAME_TTL_DAYS and covers lan_ip."""
    if not (os.path.isfile(cert_path) and os.path.isfile(key_path)):
        return False
    try:
        with open(cert_path, "rb") as f:
            cdata = f.read()
        cert_obj = x509.load_pem_x509_certificate(cdata)
        now = datetime.datetime.now(datetime.timezone.utc)
        exp = cert_obj.not_valid_after_utc
        if (exp - now).total_seconds() <= (Config.GAME_TTL_DAYS * 86400):
            return False
        if lan_ip and lan_ip not in ("127.0.0.1", "localhost", "::1"):
            san_ext = cert_obj.extensions.get_extension_for_oid(x509.ExtensionOID.SUBJECT_ALTERNATIVE_NAME)
            existing_sans = [str(x.value) for x in san_ext.value]
            if lan_ip not in existing_sans:
                return False
        return True
    except (ValueError, TypeError, OSError, x509.ExtensionNotFound) as err:
        logger.debug("Failed validating existing TLS cert: %s", err)
        return False


def ensure_local_tls_cert(cert_dir: str, lan_ip: Optional[str] = None) -> Tuple[str, str]:
    """Generates and persists a self-signed ECDSA (SECP256R1) TLS certificate for local zero-dependency HTTPS.

    Includes Subject Alternative Names (SAN) for 'localhost', 127.0.0.1, ::1, and LAN IP if available.
    Ensures restrictive permissions (0o600 for private key and certificate).
    """
    os.makedirs(cert_dir, mode=0o700, exist_ok=True)
    cert_path = os.path.join(cert_dir, "cert.pem")
    key_path = os.path.join(cert_dir, "key.pem")

    if _is_existing_cert_valid(cert_path, key_path, lan_ip):
        return cert_path, key_path

    # Generate ECDSA P-256 private key
    private_key = ec.generate_private_key(ec.SECP256R1())

    # Build SANs
    san_list = [
        x509.DNSName("localhost"),
        x509.IPAddress(ipaddress.ip_address("127.0.0.1")),
        x509.IPAddress(ipaddress.ip_address("::1")),
    ]
    if lan_ip and lan_ip not in ("127.0.0.1", "localhost", "::1"):
        try:
            san_list.append(x509.IPAddress(ipaddress.ip_address(lan_ip)))
        except ValueError:
            san_list.append(x509.DNSName(lan_ip))

    subject = issuer = x509.Name([
        x509.NameAttribute(NameOID.COMMON_NAME, "localhost"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Cutover Workshop Local TLS"),
    ])

    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(private_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=365))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.ExtendedKeyUsage([x509.oid.ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        .add_extension(x509.SubjectAlternativeName(san_list), critical=False)
        .sign(private_key, hashes.SHA256())
    )

    key_bytes = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    cert_bytes = cert.public_bytes(serialization.Encoding.PEM)

    os.chmod(cert_dir, 0o700)
    # Write key with 0o600 permissions (and enforce chmod on existing file)
    fd = os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with open(fd, "wb") as f:
        f.write(key_bytes)
    os.chmod(key_path, 0o600)

    # Write cert with 0o600 permissions (matching cert_dir 0o700)
    fd_cert = os.open(cert_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with open(fd_cert, "wb") as f:
        f.write(cert_bytes)
    os.chmod(cert_path, 0o600)

    return cert_path, key_path


def build_tls_context(cert_path: str, key_path: str) -> ssl.SSLContext:
    """Builds and configures an SSLContext requiring TLS 1.2+ for HTTPS serving."""
    ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    try:
        ctx.set_ciphers("ECDHE+AESGCM:ECDHE+CHACHA20")
    except ssl.SSLError as err:
        logger.debug("Could not apply preferred TLS cipher list: %s", err)
    ctx.load_cert_chain(certfile=cert_path, keyfile=key_path)
    return ctx


class RateLimiter:
    """
    Thread-safe in-memory O(1) Token Bucket rate limiter per client IP with bounded LRU memory.
    Protects against brute force and cost ballooning on Cloud Run using only 2 floats per tracked IP.
    """

    def __init__(self, max_requests: int = 10, window_seconds: int = 60, max_entries: int = 2000):
        self.max_requests = max(1, int(max_requests))
        self.window_seconds = max(0.001, float(window_seconds))
        self.max_entries = max(1, int(max_entries))
        self._refill_rate = float(self.max_requests) / self.window_seconds
        self._buckets: "collections.OrderedDict[str, Tuple[float, float]]" = collections.OrderedDict()
        self._lock = threading.Lock()

    @staticmethod
    def _normalize_key(client_ip: str) -> str:
        """Canonicalizes IP addresses and aggregates IPv6 addresses to /64 subnets."""
        if not isinstance(client_ip, str):
            return str(client_ip)
        raw = client_ip.strip()
        try:
            ip_obj = ipaddress.ip_address(raw)
            if isinstance(ip_obj, ipaddress.IPv6Address):
                if ip_obj.ipv4_mapped is not None:
                    return str(ip_obj.ipv4_mapped)
                return str(ipaddress.ip_network(f"{ip_obj}/64", strict=False))
            return str(ip_obj)
        except ValueError:
            return raw

    def _refill_tokens(self, client_ip: str, now: float) -> float:
        """Computes current available tokens for client_ip without mutating state."""
        entry = self._buckets.get(client_ip)
        if entry is None:
            return float(self.max_requests)
        tokens, last_ts = entry
        elapsed = max(0.0, now - last_ts)
        return min(float(self.max_requests), tokens + elapsed * self._refill_rate)

    def _store_bucket_locked(self, client_ip: str, tokens: float, now: float) -> None:
        """Stores updated token count and timestamp in O(1) LRU order, enforcing hard capacity cap."""
        self._buckets[client_ip] = (tokens, now)
        self._buckets.move_to_end(client_ip)
        while len(self._buckets) > self.max_entries:
            self._buckets.popitem(last=False)

    def is_allowed(self, client_ip: str) -> bool:
        """Consumes 1 token if available; returns True if allowed, False if rate limited."""
        key = self._normalize_key(client_ip)
        with self._lock:
            now = time.monotonic()
            tokens = self._refill_tokens(key, now)
            if tokens < 1.0:
                self._store_bucket_locked(key, tokens, now)
                return False
            self._store_bucket_locked(key, tokens - 1.0, now)
            return True

    def is_limited(self, client_ip: str) -> bool:
        """Returns True if client_ip has < 1 token remaining without consuming a token."""
        key = self._normalize_key(client_ip)
        with self._lock:
            if key not in self._buckets:
                return False
            now = time.monotonic()
            tokens = self._refill_tokens(key, now)
            if tokens >= float(self.max_requests):
                self._buckets.pop(key, None)
                return False
            self._store_bucket_locked(key, tokens, now)
            return tokens < 1.0

    def record(self, client_ip: str) -> None:
        """Consumes 1 token (e.g. failed authentication attempt) against client_ip."""
        key = self._normalize_key(client_ip)
        with self._lock:
            now = time.monotonic()
            tokens = self._refill_tokens(key, now)
            self._store_bucket_locked(key, max(0.0, tokens - 1.0), now)

    def reset(self):
        """Clears all rate limiting buckets, useful for testing and resets."""
        with self._lock:
            self._buckets.clear()
