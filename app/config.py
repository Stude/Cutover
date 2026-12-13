"""Application configuration module.
Reads settings from environment variables with sensible defaults for local development
and Google Cloud deployment.
"""
import logging
import os
import re
from typing import Tuple

from app.localization import validate_translation_assets

logger = logging.getLogger(__name__)

_LANG_CODE_RE = re.compile(r"^[a-z]{2}(-[a-z]{2})?$")


def _parse_supported_languages(raw: str) -> Tuple[str, ...]:
    """Parses comma-separated language codes into a deduplicated ordered tuple."""
    seen = set()
    langs = []
    for part in str(raw or "").split(","):
        code = part.strip().lower()
        if code and code not in seen:
            seen.add(code)
            langs.append(code)
    return tuple(langs)


def _resolve_default_language(raw_default: str, supported: Tuple[str, ...]) -> str:
    """Resolves default language from explicit value or the first configured supported language."""
    explicit = str(raw_default or "").strip().lower()
    if explicit:
        return explicit
    return supported[0] if supported else ""


def _parse_enabled_presets(raw: str) -> Tuple[str, ...]:
    """Parses comma-separated preset IDs into a deduplicated ordered tuple (empty = all)."""
    seen = set()
    presets = []
    for part in str(raw or "").split(","):
        pid = part.strip().lower()
        if pid in ("*", "all"):
            return ()
        if pid and pid not in seen:
            seen.add(pid)
            presets.append(pid)
    return tuple(presets)


class Config:
    HOST = os.environ.get("HOST", "127.0.0.1")
    PORT = int(os.environ.get("PORT", "8080"))

    # Storage type: "local" or "gcs"
    STORAGE_TYPE = os.environ.get("STORAGE_TYPE", "local").lower()
    LOCAL_STORAGE_DIR = os.environ.get("LOCAL_STORAGE_DIR", os.path.join(os.getcwd(), "data", "games"))
    GCS_BUCKET_NAME = os.environ.get("GCS_BUCKET_NAME", "")

    # Security & Cost control
    MAX_PAYLOAD_BYTES = int(os.environ.get("MAX_PAYLOAD_BYTES", str(256 * 1024)))  # 256 KB max payload
    PBKDF2_ITERATIONS = int(os.environ.get("PBKDF2_ITERATIONS", "600000"))
    RATE_LIMIT_ENABLED = os.environ.get("RATE_LIMIT_ENABLED", "true").lower() in ("true", "1", "yes")
    RATE_LIMIT_GAMES_PER_MIN = int(os.environ.get("RATE_LIMIT_GAMES_PER_MIN", "10"))
    RATE_LIMIT_AUTH_PER_MIN = int(os.environ.get("RATE_LIMIT_AUTH_PER_MIN", "20"))
    GAME_TTL_DAYS = int(os.environ.get("GAME_TTL_DAYS", "7"))

    # TLS / HTTPS Configuration
    # Automatically disabled if running under Cloud Run (K_SERVICE is set, where GCP terminates TLS)
    IS_CLOUD_RUN = bool(os.environ.get("K_SERVICE"))
    TLS_ENABLED = (
        not IS_CLOUD_RUN
        and os.environ.get("TLS_ENABLED", "false").lower() in ("true", "1", "yes")
    )
    TLS_CERT_FILE = os.environ.get("TLS_CERT_FILE", "")
    TLS_KEY_FILE = os.environ.get("TLS_KEY_FILE", "")
    TLS_CERT_DIR = os.environ.get("TLS_CERT_DIR", os.path.join(os.getcwd(), "data", "certs"))

    # Server Triage Response Storage & Cloud Sync:
    # ALLOW_SERVER_SYNC: Master switch to permit or completely disable server-side storage of player triage.
    # DEFAULT_SERVER_SYNC: Default setting for newly created games (Default False for Zero-Knowledge privacy).
    ALLOW_SERVER_SYNC = os.environ.get("ALLOW_SERVER_SYNC", "true").lower() in ("true", "1", "yes")
    DEFAULT_SERVER_SYNC = os.environ.get("DEFAULT_SERVER_SYNC", "false").lower() in ("true", "1", "yes")

    # CORS & Reverse Proxy
    CORS_ALLOWED_ORIGINS = [o.strip() for o in os.environ.get("CORS_ALLOWED_ORIGINS", "").split(",") if o.strip()]
    TRUST_PROXY = (
        os.environ.get("TRUST_PROXY", "false").lower() in ("true", "1", "yes")
        or bool(os.environ.get("K_SERVICE"))
    )
    TRUSTED_PROXY_HOPS = int(os.environ.get("TRUSTED_PROXY_HOPS", "1"))
    LOG_FORMAT = os.environ.get(
        "LOG_FORMAT", "json" if bool(os.environ.get("K_SERVICE")) else "text"
    ).lower()

    # Localization (1-N supported languages; defaults to first configured language when omitted)
    SUPPORTED_LANGUAGES = _parse_supported_languages(os.environ.get("SUPPORTED_LANGUAGES", "en,fi"))
    _RAW_DEFAULT_LANGUAGE = (
        os.environ.get("DEFAULT_LANGUAGE", "en")
        if os.environ.get("SUPPORTED_LANGUAGES") is None
        else os.environ.get("DEFAULT_LANGUAGE", "")
    )
    DEFAULT_LANGUAGE = _resolve_default_language(_RAW_DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES)

    # Preset Decks (empty = all built-in presets enabled; comma-separated IDs to restrict)
    ENABLED_PRESETS = _parse_enabled_presets(os.environ.get("ENABLED_PRESETS", ""))

    @classmethod
    def _validate_numeric_bounds(cls) -> None:
        """Validates numeric port, TTL, payload, KDF, and rate-limit bounds."""
        if not (1 <= cls.PORT <= 65535):
            raise ValueError(f"Invalid PORT: {cls.PORT} (must be 1-65535)")
        if cls.GAME_TTL_DAYS < 1:
            raise ValueError(f"Invalid GAME_TTL_DAYS: {cls.GAME_TTL_DAYS} (must be >= 1)")
        if cls.TRUSTED_PROXY_HOPS < 1:
            raise ValueError(f"Invalid TRUSTED_PROXY_HOPS: {cls.TRUSTED_PROXY_HOPS} (must be >= 1)")
        if cls.MAX_PAYLOAD_BYTES < 1024:
            raise ValueError(f"Invalid MAX_PAYLOAD_BYTES: {cls.MAX_PAYLOAD_BYTES} (must be >= 1024)")
        if cls.PBKDF2_ITERATIONS < 100_000 or cls.PBKDF2_ITERATIONS > 1_000_000:
            raise ValueError(
                f"Invalid PBKDF2_ITERATIONS: {cls.PBKDF2_ITERATIONS} (must be between 100000 and 1000000)"
            )
        if cls.RATE_LIMIT_GAMES_PER_MIN < 1:
            raise ValueError(
                f"Invalid RATE_LIMIT_GAMES_PER_MIN: {cls.RATE_LIMIT_GAMES_PER_MIN} (must be >= 1)"
            )
        if cls.RATE_LIMIT_AUTH_PER_MIN < 1:
            raise ValueError(
                f"Invalid RATE_LIMIT_AUTH_PER_MIN: {cls.RATE_LIMIT_AUTH_PER_MIN} (must be >= 1)"
            )

    @classmethod
    def _validate_languages(cls) -> None:
        """Validates SUPPORTED_LANGUAGES, DEFAULT_LANGUAGE, and translation assets on disk."""
        if not (1 <= len(cls.SUPPORTED_LANGUAGES) <= 10):
            raise ValueError(
                f"Invalid SUPPORTED_LANGUAGES count: {len(cls.SUPPORTED_LANGUAGES)} (must be 1-10)"
            )
        for lang in cls.SUPPORTED_LANGUAGES:
            if not _LANG_CODE_RE.match(lang):
                raise ValueError(
                    f"Invalid language code in SUPPORTED_LANGUAGES: {lang!r} (expected e.g. 'fi', 'en', 'en-us')"
                )
        if cls.DEFAULT_LANGUAGE not in cls.SUPPORTED_LANGUAGES:
            raise ValueError(
                f"Invalid DEFAULT_LANGUAGE: {cls.DEFAULT_LANGUAGE!r} "
                f"(must be one of {cls.SUPPORTED_LANGUAGES})"
            )
        for warning_msg in validate_translation_assets(cls.SUPPORTED_LANGUAGES):
            logger.warning("%s", warning_msg)

    @classmethod
    def _validate_presets(cls) -> None:
        """Validates ENABLED_PRESETS against known preset IDs when configured."""
        if not cls.ENABLED_PRESETS:
            return
        from app.presets import get_available_preset_ids

        known_ids = set(get_available_preset_ids())
        if not known_ids:
            return
        for pid in cls.ENABLED_PRESETS:
            if pid not in known_ids:
                raise ValueError(
                    f"Invalid preset ID in ENABLED_PRESETS: {pid!r} (expected one of {sorted(known_ids)})"
                )

    @classmethod
    def validate(cls):
        """Validates configuration bounds, raising ValueError on invalid parameters."""
        cls._validate_numeric_bounds()
        if cls.STORAGE_TYPE not in ("local", "gcs"):
            raise ValueError(f"Unsupported STORAGE_TYPE: {cls.STORAGE_TYPE}")
        if cls.STORAGE_TYPE == "gcs" and not cls.GCS_BUCKET_NAME:
            raise ValueError("GCS_BUCKET_NAME is required when STORAGE_TYPE is 'gcs'")
        if bool(cls.TLS_CERT_FILE) != bool(cls.TLS_KEY_FILE):
            raise ValueError("Both TLS_CERT_FILE and TLS_KEY_FILE must be set together")
        cls._validate_languages()
        cls._validate_presets()
