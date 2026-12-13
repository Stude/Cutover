"""Facilitator dashboard service, master authentication, multi-player state aggregation, and GDPR deletion.

Provides decryption routines for password/master-token access, collision-resolved custom threat merging,
master progress enrichment, real-time timer updates, and Right-to-Erasure session purging.
"""
from __future__ import annotations

import hashlib
import json
import logging
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

from app.cards import apply_preferred_webp_urls, get_filtered_card_by_id
from app.config import Config
from app.http_headers import (
    ERR_GAME_NOT_FOUND,
    ERR_INVALID_AUTH,
    ERR_INVALID_GAME_ID,
    ERR_TOO_MANY_AUTH_ATTEMPTS,
    ERR_TOO_MANY_REQUESTS,
    log_security_event,
)
from app.runtime import (
    _PBKDF2_SEMAPHORE,
    auth_rate_limiter,
    compute_live_timer_state,
    game_auth_rate_limiter,
    get_game_lock,
    get_lan_ip,
    mark_unknown_game,
    session_rate_limiter,
)
from app.security import (
    decrypt_game_data,
    decrypt_with_token,
    encrypt_with_token,
    hash_token,
    make_envelope_aad,
    sanitize_log_text,
    validate_game_id,
)
from app.storage import get_storage
from app.validation import (
    FORBIDDEN_JSON_KEYS,
    clean_str,
    sanitize_custom_cards,
    sanitize_notes_dict,
)

logger = logging.getLogger(__name__)


class FacilitatorServiceMixin:
    """Facilitator authentication, dashboard metrics, master state, and session purge mixin."""

    def handle_get_game_dashboard(self, game_id: str):
        password, master_token = self._extract_auth_credentials()
        self._authenticate_and_respond_facilitator(
            game_id, password, master_token, is_unlock_endpoint=False
        )

    def handle_unlock_game(self, game_id: str):
        try:
            game_id = validate_game_id(game_id)
        except ValueError:
            self.send_error_json(400, ERR_INVALID_GAME_ID, error_code="invalid_game_id")
            return

        client_ip = self.get_client_ip()
        if Config.RATE_LIMIT_ENABLED and auth_rate_limiter.is_limited(client_ip):
            log_security_event("auth_rate_limited", client_ip, game_id=game_id)
            self.send_error_json(429, ERR_TOO_MANY_AUTH_ATTEMPTS, error_code="auth_rate_limited")
            return

        data = self.parse_json_body()
        if data is None:
            return

        password, master_token = self._extract_auth_credentials(data)
        self._authenticate_and_respond_facilitator(
            game_id, password, master_token, is_unlock_endpoint=True
        )

    def _check_facilitator_rate_limit(
        self, client_ip: str, is_unlock_endpoint: bool, password: str
    ) -> bool:
        """Enforces rate limits for facilitator dashboard and unlock attempts."""
        if not Config.RATE_LIMIT_ENABLED:
            return True
        if is_unlock_endpoint or password:
            if not auth_rate_limiter.is_allowed(client_ip):
                log_security_event("auth_rate_limited", client_ip)
                self.send_error_json(429, ERR_TOO_MANY_AUTH_ATTEMPTS, error_code="auth_rate_limited")
                return False
        else:
            if auth_rate_limiter.is_limited(client_ip):
                log_security_event("auth_rate_limited", client_ip)
                self.send_error_json(429, ERR_TOO_MANY_AUTH_ATTEMPTS, error_code="auth_rate_limited")
                return False
            if not session_rate_limiter.is_allowed(client_ip):
                log_security_event("session_rate_limited", client_ip)
                self.send_error_json(429, ERR_TOO_MANY_REQUESTS, error_code="rate_limited")
                return False
        return True

    def _decrypt_master_with_password(
        self, bundle: Dict[str, Any], password: str, game_id: str, client_ip: str
    ) -> Optional[Dict[str, Any]]:
        """Decrypts master game record using facilitator password."""
        encrypted_master = bundle.get("encrypted_master")
        if not encrypted_master:
            self.send_error_json(500, "Corrupted game record.", error_code="corrupted_record")
            return None
        acquired = _PBKDF2_SEMAPHORE.acquire(timeout=0.5)
        if not acquired:
            log_security_event("crypto_busy", client_ip, game_id=game_id)
            self.send_error_json(
                429,
                "Server busy processing cryptographic operations. Please retry shortly.",
                error_code="crypto_busy",
            )
            return None
        try:
            return decrypt_game_data(
                encrypted_master, password, aad=make_envelope_aad(game_id, "master_pw")
            )
        except ValueError:
            log_security_event("facilitator_auth_failed", client_ip, game_id=game_id, method="password")
            self.send_error_json(401, "Invalid password.", error_code="invalid_credentials")
            return None
        finally:
            _PBKDF2_SEMAPHORE.release()

    def _decrypt_master_with_token(
        self,
        bundle: Dict[str, Any],
        master_token: str,
        game_id: str,
        is_unlock_endpoint: bool,
        client_ip: str,
    ) -> Optional[Dict[str, Any]]:
        """Decrypts master game record using master token."""
        encrypted_master_token = bundle.get("encrypted_master_token")
        if not encrypted_master_token:
            self.send_error_json(500, "Corrupted game record.", error_code="corrupted_record")
            return None
        try:
            return decrypt_with_token(
                encrypted_master_token, master_token, aad=make_envelope_aad(game_id, "master_token")
            )
        except ValueError:
            if Config.RATE_LIMIT_ENABLED and not is_unlock_endpoint:
                auth_rate_limiter.record(client_ip)
            log_security_event("facilitator_auth_failed", client_ip, game_id=game_id, method="token")
            self.send_error_json(401, "Invalid master token.", error_code="invalid_credentials")
            return None

    def _decrypt_master_bundle(
        self,
        bundle: Dict[str, Any],
        game_id: str,
        password: str,
        master_token: str,
        is_unlock_endpoint: bool,
        client_ip: str,
    ) -> Optional[Dict[str, Any]]:
        """Decrypts master game record using either password or master_token."""
        if password:
            if Config.RATE_LIMIT_ENABLED and not game_auth_rate_limiter.is_allowed(game_id):
                log_security_event("game_auth_rate_limited", client_ip, game_id=game_id)
                self.send_error_json(429, ERR_TOO_MANY_AUTH_ATTEMPTS, error_code="auth_rate_limited")
                return None
            return self._decrypt_master_with_password(bundle, password, game_id, client_ip)
        if master_token:
            return self._decrypt_master_with_token(
                bundle, master_token, game_id, is_unlock_endpoint, client_ip
            )
        if Config.RATE_LIMIT_ENABLED and not is_unlock_endpoint:
            auth_rate_limiter.record(client_ip)
        log_security_event("facilitator_auth_missing", client_ip, game_id=game_id)
        self.send_error_json(
            401,
            "Password or master_token is required to view facilitator dashboard.",
            error_code="invalid_credentials",
        )
        return None

    def _extract_ppkg_from_bundle(
        self, raw_pkg: Any, game_id: str, ptoken: str, thash: str
    ) -> Dict[str, Any]:
        """Decrypts envelope-encrypted player package dictionary."""
        if raw_pkg and isinstance(raw_pkg, dict) and "ciphertext" in raw_pkg:
            try:
                player_aad = make_envelope_aad(game_id, f"player:{thash}")
                return decrypt_with_token(raw_pkg, ptoken, aad=player_aad)
            except (ValueError, TypeError, KeyError) as err:
                logger.debug("Failed to decrypt player package for game %s: %s", game_id, err)
                return {}
        return {}

    def _extract_player_cards(self, ppkg: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Extracts standard or custom cards for player progress."""
        cards = ppkg.get("cards")
        if cards is None and "card_ids" in ppkg:
            return [
                c for cid in ppkg.get("card_ids", []) if (c := get_filtered_card_by_id(cid)) is not None
            ]
        return cards if cards is not None else []

    def _count_player_triage_metrics(
        self, tstate: Dict[str, Any], ppkg: Optional[Dict[str, Any]] = None
    ) -> Tuple[int, int, int]:
        """Counts triaged cards, handled cards, and commented cards from E2EE metadata."""
        if tstate.get("e2ee") and ppkg:
            return (
                int(ppkg.get("triaged_count", 0)),
                int(ppkg.get("handled_count", 0)),
                int(ppkg.get("notes_count", 0)),
            )
        return 0, 0, 0

    def _build_single_player_progress(
        self, pl: Dict[str, Any], game_id: str, player_packages: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Reads and tallies progress for a single player link."""
        ptoken = pl["token"]
        thash = hash_token(ptoken)
        raw_pkg = player_packages.get(thash)
        ppkg = self._extract_ppkg_from_bundle(raw_pkg, game_id, ptoken, thash)
        cards = self._extract_player_cards(ppkg)

        tstate = ppkg.get("triage_state") or {}
        triaged_count, handled_count, notes_count = self._count_player_triage_metrics(tstate, ppkg=ppkg)

        return {
            "token": ptoken,
            "player_id": ppkg.get("player_id", pl["player_id"]),
            "player_name": ppkg.get("player_name", pl["player_name"]),
            "group_name": ppkg.get("group_name", pl["group_name"]),
            "avatar": ppkg.get("avatar") or pl.get("avatar") or "fenrir",
            "total_cards": len(cards),
            "triaged_count": triaged_count,
            "handled_count": handled_count,
            "notes_count": notes_count,
            "cards": cards,
            "triage_state": tstate,
        }

    def _append_unique_custom_cards(
        self, decrypted: Dict[str, Any], custom_cards: List[Any]
    ) -> None:
        """Appends custom card dicts not already present in decrypted deck_cards."""
        existing_deck_ids = {
            str(c.get("id")) for c in decrypted.get("deck_cards", []) if isinstance(c, dict)
        }
        for cc in custom_cards:
            if not isinstance(cc, dict):
                continue
            cid_str = str(cc.get("id"))
            if cid_str not in existing_deck_ids:
                decrypted.setdefault("deck_cards", []).append(cc)
                existing_deck_ids.add(cid_str)

    def _merge_master_custom_cards(
        self, decrypted: Dict[str, Any], master_state: Dict[str, Any]
    ) -> None:
        """Populates missing deck_cards from deck_card_ids and appends master custom_cards."""
        if "deck_cards" not in decrypted and "deck_card_ids" in decrypted:
            decrypted["deck_cards"] = [
                c for cid in decrypted.get("deck_card_ids", []) if (c := get_filtered_card_by_id(cid)) is not None
            ]
        elif isinstance(decrypted.get("deck_cards"), list):
            apply_preferred_webp_urls(decrypted["deck_cards"])
        self._append_unique_custom_cards(decrypted, master_state.get("custom_cards", []))

    def _decrypt_master_state(
        self, bundle: Dict[str, Any], effective_master_token: str, game_id: str
    ) -> Dict[str, Any]:
        """Decrypts master state dictionary from bundle."""
        if "encrypted_master_state" in bundle and effective_master_token:
            try:
                return decrypt_with_token(
                    bundle["encrypted_master_state"],
                    effective_master_token,
                    aad=make_envelope_aad(game_id, "master_state"),
                )
            except (ValueError, TypeError, KeyError) as err:
                logger.debug("Failed to decrypt master state: %s", err)
                return {}
        return {}

    def _enrich_facilitator_payload(
        self,
        decrypted: Dict[str, Any],
        bundle: Dict[str, Any],
        progress_list: List[Dict[str, Any]],
        master_state: Dict[str, Any],
    ) -> None:
        """Populates dynamic timer, sync, and lifecycle fields on facilitator dashboard payload."""
        now = time.time()
        decrypted["player_progress"] = progress_list
        decrypted["master_state"] = master_state
        decrypted["timer_state"] = compute_live_timer_state(bundle.get("timer_state"), now)
        decrypted["server_time"] = now
        decrypted["lan_ip"] = get_lan_ip()
        decrypted["port"] = Config.PORT
        decrypted["allow_server_sync"] = bool(bundle.get("allow_server_sync", False) and Config.ALLOW_SERVER_SYNC)
        decrypted["server_sync_supported"] = Config.ALLOW_SERVER_SYNC
        decrypted["created_at"] = bundle.get("created_at", decrypted.get("created_at", now))
        decrypted["ttl_days"] = Config.GAME_TTL_DAYS
        decrypted["expires_at"] = (
            int(bundle.get("created_at", decrypted.get("created_at", now))) + Config.GAME_TTL_DAYS * 86400
        )

    def _authenticate_and_respond_facilitator(
        self, game_id: str, password: str, master_token: str, is_unlock_endpoint: bool = False
    ):
        try:
            game_id = validate_game_id(game_id)
        except ValueError:
            self.send_error_json(400, ERR_INVALID_GAME_ID, error_code="invalid_game_id")
            return

        client_ip = self.get_client_ip()
        if not self._check_facilitator_rate_limit(client_ip, is_unlock_endpoint, password):
            return

        bundle = get_storage().get_game(game_id)
        if not bundle:
            if Config.RATE_LIMIT_ENABLED and not (is_unlock_endpoint or password):
                auth_rate_limiter.record(client_ip)
            self.send_error_json(404, ERR_GAME_NOT_FOUND, error_code="game_not_found")
            return

        decrypted = self._decrypt_master_bundle(
            bundle, game_id, password, master_token, is_unlock_endpoint, client_ip
        )
        if decrypted is None:
            return

        player_packages = bundle.get("player_packages", {})
        progress_list = [
            self._build_single_player_progress(pl, game_id, player_packages)
            for pl in decrypted.get("player_links", [])
        ]

        effective_master_token = decrypted.get("master_token") or master_token
        master_state = self._decrypt_master_state(bundle, effective_master_token, game_id)

        self._merge_master_custom_cards(decrypted, master_state)

        self._enrich_facilitator_payload(decrypted, bundle, progress_list, master_state)
        etag_basis = {
            "pp": progress_list,
            "ms": master_state,
            "ts": {
                "d": decrypted["timer_state"]["duration_seconds"],
                "r": decrypted["timer_state"]["remaining_seconds"],
                "run": decrypted["timer_state"]["is_running"],
            },
            "dc": len(decrypted.get("deck_cards", [])),
        }
        etag_bytes = json.dumps(etag_basis, sort_keys=True, default=str).encode("utf-8")
        etag = f'"{hashlib.sha256(etag_bytes).hexdigest()[:16]}"'
        self.send_json(200, decrypted, etag=etag)

    def _extract_auth_credentials(
        self, data: Optional[Dict[str, Any]] = None
    ) -> Tuple[str, str]:
        """Extracts password and master_token from body or headers."""
        password = ""
        master_token = ""
        if isinstance(data, dict):
            raw_pw = data.get("password")
            if isinstance(raw_pw, str):
                password = raw_pw
            raw_tok = data.get("master_token")
            if isinstance(raw_tok, str):
                master_token = raw_tok.strip()
        if not master_token:
            master_token = self.headers.get("X-Master-Token", "").strip()
        if len(password) > 128:
            password = ""
        return password, master_token

    def _verify_master_password(
        self, bundle: Dict[str, Any], game_id: str, password: str, master_token: str
    ) -> Tuple[bool, str]:
        """Decrypts master bundle using facilitator password under PBKDF2 concurrency guard."""
        encrypted_master = bundle.get("encrypted_master")
        if not encrypted_master:
            return False, ""
        if not _PBKDF2_SEMAPHORE.acquire(timeout=0.5):
            raise TimeoutError("PBKDF2 concurrency limit reached")
        try:
            m_rec = decrypt_game_data(
                encrypted_master, password, aad=make_envelope_aad(game_id, "master_pw")
            )
            return True, m_rec.get("master_token") or master_token
        except ValueError as err:
            logger.debug("Password decrypt failed for game %s: %s", game_id, err)
            return False, ""
        finally:
            _PBKDF2_SEMAPHORE.release()

    def _verify_master_credentials(
        self, bundle: Dict[str, Any], game_id: str, password: str, master_token: str
    ) -> Tuple[bool, str]:
        """Validates password or master_token, returning (success, effective_master_token)."""
        if password:
            return self._verify_master_password(bundle, game_id, password, master_token)
        encrypted_master_token = bundle.get("encrypted_master_token") if master_token else None
        if not encrypted_master_token:
            return False, ""
        try:
            decrypt_with_token(
                encrypted_master_token, master_token, aad=make_envelope_aad(game_id, "master_token")
            )
            return True, master_token
        except ValueError as err:
            logger.debug("Master token decrypt failed for game %s: %s", game_id, err)
            return False, ""

    def _try_verify_master_credentials(
        self,
        bundle: Dict[str, Any],
        game_id: str,
        password: str,
        master_token: str,
        client_ip: str = "",
    ) -> Optional[Tuple[bool, str]]:
        """Wraps master credential check, sending 429 on PBKDF2 semaphore timeout."""
        try:
            return self._verify_master_credentials(bundle, game_id, password, master_token)
        except TimeoutError:
            log_security_event("crypto_busy", client_ip, game_id=game_id)
            self.send_error_json(
                429,
                "Server busy processing cryptographic operations. Please retry shortly.",
                error_code="crypto_busy",
            )
            return None

    def _record_token_auth_failure(self, client_ip: str, password: str) -> None:
        """Records IP auth rate-limit failure when authenticating without a password."""
        if Config.RATE_LIMIT_ENABLED and not password:
            auth_rate_limiter.record(client_ip)

    def _authorize_master_action(
        self,
        bundle: Optional[Dict[str, Any]],
        game_id: str,
        password: str,
        master_token: str,
        client_ip: str,
    ) -> Optional[str]:
        """Validates master bundle existence and credentials, returning effective_master_token or None."""
        if not bundle:
            self._record_token_auth_failure(client_ip, password)
            self.send_error_json(404, ERR_GAME_NOT_FOUND, error_code="game_not_found")
            return None

        if password and Config.RATE_LIMIT_ENABLED and not game_auth_rate_limiter.is_allowed(game_id):
            log_security_event("game_auth_rate_limited", client_ip, game_id=game_id)
            self.send_error_json(429, ERR_TOO_MANY_AUTH_ATTEMPTS, error_code="auth_rate_limited")
            return None

        verified = self._try_verify_master_credentials(
            bundle, game_id, password, master_token, client_ip=client_ip
        )
        if verified is None:
            return None
        auth_ok, effective_token = verified

        if not auth_ok:
            self._record_token_auth_failure(client_ip, password)
            log_security_event("facilitator_auth_failed", client_ip, game_id=game_id)
            self.send_error_json(401, ERR_INVALID_AUTH, error_code="invalid_credentials")
            return None
        return effective_token

    def _parse_master_state_payload(self, data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """Parses and sanitizes master handled, notes, and custom cards."""
        raw_master = data.get("master_state")
        if not isinstance(raw_master, dict):
            self.send_error_json(400, "master_state must be an object.")
            return None
        raw_handled = raw_master.get("handled", {})
        raw_notes = raw_master.get("notes", {})
        raw_custom = raw_master.get("custom_cards", [])
        fac_name = clean_str(
            raw_master.get("facilitator_name") or data.get("facilitator_name"), 100
        )

        if raw_handled is None:
            raw_handled = {}
        if not isinstance(raw_handled, dict):
            self.send_error_json(400, "handled state must be an object.")
            return None
        if len(raw_handled) > 200:
            self.send_error_json(400, "Handled state limit exceeded (max 200 entries).")
            return None
        clean_handled = {
            str(k)[:50]: bool(v)
            for k, v in raw_handled.items()
            if str(k)[:50] not in FORBIDDEN_JSON_KEYS
        }

        return {
            "handled": clean_handled,
            "notes": sanitize_notes_dict(raw_notes),
            "custom_cards": sanitize_custom_cards(raw_custom),
            "facilitator_name": fac_name
        }

    def _try_save_bundle_attempt(
        self,
        storage: Any,
        game_id: str,
        bundle: Dict[str, Any],
        ttl_seconds: int,
        error_msg: str,
        attempt: int,
        max_retries: int,
    ) -> Optional[bool]:
        """Attempts to save mutated bundle; returns True on success, False to retry, None on terminal error."""
        bundle_bytes = len(
            json.dumps(bundle, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        )
        if bundle_bytes > 2 * 1024 * 1024:
            self.send_error_json(413, "Game bundle exceeds maximum storage size.")
            return None
        if storage.save_game(game_id, bundle, ttl_seconds=ttl_seconds):
            return True
        is_conflict = (
            callable(getattr(storage, "consume_save_conflict", None))
            and storage.consume_save_conflict()
        )
        if not is_conflict:
            self.send_error_json(500, error_msg)
            return None
        if attempt < max_retries:
            logger.info(
                "Optimistic lock conflict saving game %s (attempt %d/%d); retrying.",
                sanitize_log_text(game_id),
                attempt + 1,
                max_retries + 1,
            )
        return False

    def _atomic_update_game(
        self,
        game_id: str,
        mutator_fn: Callable[[Optional[Dict[str, Any]]], Optional[Dict[str, Any]]],
        error_msg: str,
        max_retries: int = 2,
    ) -> Optional[Dict[str, Any]]:
        """Executes a locked read-modify-write update with optimistic concurrency retry."""
        storage = get_storage()
        ttl_seconds = Config.GAME_TTL_DAYS * 86400
        with get_game_lock(game_id):
            for attempt in range(max_retries + 1):
                bundle = storage.get_game(game_id, bypass_cache=True)
                result = mutator_fn(bundle)
                if result is None:
                    return None
                saved = self._try_save_bundle_attempt(
                    storage, game_id, bundle, ttl_seconds, error_msg, attempt, max_retries
                )
                if saved is None:
                    return None
                if saved:
                    return result
            self.send_error_json(409, "Concurrent update conflict. Please retry.")
            return None

    def _validate_facilitator_write_request(
        self, game_id: str
    ) -> Optional[Tuple[str, str, Dict[str, Any], str, str]]:
        """Validates game_id, rate limits, JSON body, and facilitator credentials."""
        try:
            game_id = validate_game_id(game_id)
        except ValueError:
            self.send_error_json(400, ERR_INVALID_GAME_ID, error_code="invalid_game_id")
            return None

        client_ip = self.get_client_ip()
        if Config.RATE_LIMIT_ENABLED and auth_rate_limiter.is_limited(client_ip):
            log_security_event("auth_rate_limited", client_ip=client_ip, game_id=game_id)
            self.send_error_json(429, ERR_TOO_MANY_AUTH_ATTEMPTS, error_code="auth_rate_limited")
            return None

        data = self.parse_json_body()
        if data is None:
            return None

        password, master_token = self._extract_auth_credentials(data)
        if password and Config.RATE_LIMIT_ENABLED and not auth_rate_limiter.is_allowed(client_ip):
            log_security_event("auth_rate_limited", client_ip=client_ip, game_id=game_id)
            self.send_error_json(429, ERR_TOO_MANY_AUTH_ATTEMPTS, error_code="auth_rate_limited")
            return None

        return game_id, client_ip, data, password, master_token

    def _apply_master_state_mutation(
        self,
        bundle: Optional[Dict[str, Any]],
        game_id: str,
        password: str,
        master_token: str,
        client_ip: str,
        data: Dict[str, Any],
        auth_cache: Dict[str, str],
    ) -> Optional[Dict[str, Any]]:
        """Authorizes, validates, and encrypts master state update inside bundle."""
        if bundle is None:
            if Config.RATE_LIMIT_ENABLED and not password:
                auth_rate_limiter.record(client_ip)
            self.send_error_json(404, ERR_GAME_NOT_FOUND, error_code="game_not_found")
            return None
        effective_master_token = auth_cache.get("token") or self._authorize_master_action(
            bundle, game_id, password, master_token, client_ip
        )
        if not effective_master_token:
            return None
        auth_cache["token"] = effective_master_token

        if not Config.ALLOW_SERVER_SYNC or not bundle.get("allow_server_sync", False):
            self.send_error_json(
                403,
                "Server synchronization is disabled for this game.",
                error_code="server_sync_disabled",
            )
            return None

        master_state_obj = self._parse_master_state_payload(data)
        if master_state_obj is None:
            return None

        bundle["encrypted_master_state"] = encrypt_with_token(
            master_state_obj,
            effective_master_token,
            aad=make_envelope_aad(game_id, "master_state"),
        )
        return {"status": "saved", "master_state": master_state_obj}

    def handle_save_master_state(self, game_id: str):
        validated = self._validate_facilitator_write_request(game_id)
        if validated is None:
            return
        if not Config.ALLOW_SERVER_SYNC:
            self.send_error_json(
                403,
                "Server synchronization is disabled for this game.",
                error_code="server_sync_disabled",
            )
            return
        game_id, client_ip, data, password, master_token = validated
        auth_cache: Dict[str, str] = {}

        resp = self._atomic_update_game(
            game_id,
            lambda bundle: self._apply_master_state_mutation(
                bundle, game_id, password, master_token, client_ip, data, auth_cache
            ),
            "Failed to save master state.",
        )
        if resp is not None:
            self.send_json(200, resp)

    def _extract_delete_game_credentials(self) -> Optional[Tuple[str, str, str]]:
        """Parses delete game payload and credentials, returning (password, master_token, client_ip) or None."""
        client_ip = self.get_client_ip()
        if Config.RATE_LIMIT_ENABLED and auth_rate_limiter.is_limited(client_ip):
            log_security_event("auth_rate_limited", client_ip)
            self.send_error_json(429, ERR_TOO_MANY_AUTH_ATTEMPTS, error_code="auth_rate_limited")
            return None

        data = self.parse_json_body()
        if data is None:
            return None

        password, master_token = self._extract_auth_credentials(data)
        if not password and not master_token:
            if Config.RATE_LIMIT_ENABLED:
                auth_rate_limiter.record(client_ip)
            log_security_event("facilitator_auth_missing", client_ip)
            self.send_error_json(
                401,
                "Password or master token is required to delete game.",
                error_code="invalid_credentials",
            )
            return None

        if password and Config.RATE_LIMIT_ENABLED and not auth_rate_limiter.is_allowed(client_ip):
            log_security_event("auth_rate_limited", client_ip)
            self.send_error_json(429, ERR_TOO_MANY_AUTH_ATTEMPTS, error_code="auth_rate_limited")
            return None

        return password, master_token, client_ip

    def handle_delete_game(self, game_id: str):
        try:
            game_id = validate_game_id(game_id)
        except ValueError:
            self.send_error_json(400, ERR_INVALID_GAME_ID, error_code="invalid_game_id")
            return

        creds = self._extract_delete_game_credentials()
        if creds is None:
            return
        password, master_token, client_ip = creds

        with get_game_lock(game_id):
            bundle = get_storage().get_game(game_id, bypass_cache=True)
            if self._authorize_master_action(bundle, game_id, password, master_token, client_ip) is None:
                return

            deleted = get_storage().delete_game(game_id)
            if not deleted:
                self.send_error_json(500, "Failed to delete game from storage backend.")
                return

            mark_unknown_game(game_id, time.time())

            logger.info("Game %s purged from storage (GDPR Art. 17 right to erasure)", game_id)
            self.send_json(200, {
                "status": "deleted",
                "game_id": game_id,
                "message": "Game session and all encrypted data permanently deleted."
            })
