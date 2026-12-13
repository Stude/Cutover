"""Workshop game domain service, session lifecycle, cryptographic operations, and concurrency locks.

Manages game creation, envelope encryption of player packages, facilitator authentication,
real-time timer state computation, player triage storage, and GDPR deletion.
"""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import math
import time
from typing import Any, Dict, List, Optional, Tuple

from app.avatars import get_avatar_by_id
from app.cards import (
    apply_preferred_webp_urls,
    get_cards_catalog_response,
    get_categories,
    get_filtered_card_by_id,
    parse_ascii_int_id,
)
from app.config import Config
from app.dealer import DealerError, deal_cards
from app.facilitator_service import FacilitatorServiceMixin
from app.http_headers import (
    ERR_CORRUPTED_PLAYER_PKG,
    ERR_GAME_NOT_FOUND,
    ERR_INVALID_GAME_ID,
    ERR_INVALID_PLAYER_TOKEN,
    ERR_TOO_MANY_AUTH_ATTEMPTS,
    ERR_TOO_MANY_REQUESTS,
    log_security_event,
)
from app.presets import resolve_preset_or_custom_cards
from app.runtime import (
    _PBKDF2_SEMAPHORE,
    auth_rate_limiter,
    clear_unknown_game,
    compute_live_timer_state,
    get_game_lock,
    get_lan_ip,
    global_game_creation_limiter,
    is_unknown_game,
    mark_unknown_game,
    rate_limiter,
    session_rate_limiter,
    timer_rate_limiter,
)
from app.security import (
    decrypt_with_token,
    encrypt_game_data,
    encrypt_with_token,
    generate_master_token,
    generate_player_token,
    generate_secure_id,
    hash_token,
    make_envelope_aad,
    sanitize_log_text,
    validate_game_id,
)
from app.storage import get_storage
from app.validation import clean_str, validate_categories_field

ERR_SESSION_INVALID = "Session not found or invalid credentials."

logger = logging.getLogger(__name__)


class GameServiceMixin(FacilitatorServiceMixin):
    """Provides workshop game orchestration, encryption, facilitator, and player endpoints."""

    def _register_custom_card_keys(
        self, custom_lookup: Dict[Any, Dict[str, Any]], card: Any
    ) -> None:
        """Registers int and str ID keys for a single custom card in lookup."""
        if not isinstance(card, dict) or "id" not in card:
            return
        cid = card["id"]
        custom_lookup[cid] = card
        custom_lookup[str(cid)] = card
        parsed_id = parse_ascii_int_id(cid)
        if parsed_id is not None:
            custom_lookup[parsed_id] = card

    def _build_custom_lookup(
        self, custom_cards: Optional[List[Dict[str, Any]]]
    ) -> Optional[Dict[Any, Dict[str, Any]]]:
        """Builds lookup map for custom cards supporting int and str keys."""
        if not custom_cards or not isinstance(custom_cards, list):
            return None
        custom_lookup: Dict[Any, Dict[str, Any]] = {}
        for c in custom_cards:
            self._register_custom_card_keys(custom_lookup, c)
        return custom_lookup

    def _resolve_card_by_id(
        self, cid: Any, custom_lookup: Optional[Dict[Any, Dict[str, Any]]]
    ) -> Optional[Dict[str, Any]]:
        """Finds card in custom lookup or language-filtered core cards index."""
        c = None
        if custom_lookup is not None:
            c = custom_lookup.get(cid) or custom_lookup.get(str(cid))
            if not c:
                parsed_id = parse_ascii_int_id(cid)
                if parsed_id is not None:
                    c = custom_lookup.get(parsed_id)
        if not c:
            c = get_filtered_card_by_id(cid)
        return c

    def _build_single_player_package(
        self,
        ptoken: str,
        pinfo: Dict[str, Any],
        deal_result: Dict[str, Any],
        custom_lookup: Optional[Dict[Any, Dict[str, Any]]],
        custom_cards: Optional[List[Dict[str, Any]]],
        game_id: str,
        game_name: str,
        buckets_input: List[Dict[str, Any]],
        deck_key: Optional[str],
    ) -> Dict[str, Any]:
        """Constructs and encrypts a single player's package payload."""
        pid = pinfo["player_id"]
        assigned_cids = deal_result["player_cards"].get(pid, [])
        card_objects = [
            c for cid in assigned_cids if (c := self._resolve_card_by_id(cid, custom_lookup)) is not None
        ]
        card_ids_list = [c["id"] for c in card_objects if "id" in c]
        pkg_data: Dict[str, Any] = {
            "player_id": pid,
            "player_name": pinfo["player_name"],
            "group_id": pinfo["group_id"],
            "group_name": pinfo["group_name"],
            "avatar": pinfo.get("avatar"),
            "player_index": pinfo.get("player_index", 1),
            "game_id": game_id,
            "game_name": game_name,
            "buckets": buckets_input,
            "triage_state": {},
            "card_ids": card_ids_list,
        }
        if custom_cards is not None:
            pkg_data["cards"] = card_objects
            if deck_key:
                pkg_data["deck_key"] = deck_key
        token_storage_key = hash_token(ptoken)
        return encrypt_with_token(
            pkg_data, ptoken, aad=make_envelope_aad(game_id, f"player:{token_storage_key}")
        )

    def _build_player_packages(
        self,
        player_token_map: Dict[str, Dict[str, Any]],
        deal_result: Dict[str, Any],
        custom_lookup: Optional[Dict[Any, Dict[str, Any]]],
        custom_cards: Optional[List[Dict[str, Any]]],
        game_id: str,
        game_name: str,
        buckets_input: List[Dict[str, Any]],
        deck_key: Optional[str] = None,
    ) -> Dict[str, Dict[str, Any]]:
        """Constructs envelope-encrypted player packages."""
        return {
            hash_token(ptoken): self._build_single_player_package(
                ptoken,
                pinfo,
                deal_result,
                custom_lookup,
                custom_cards,
                game_id,
                game_name,
                buckets_input,
                deck_key,
            )
            for ptoken, pinfo in player_token_map.items()
        }

    def _parse_create_game_timer(self, data: Dict[str, Any]) -> Optional[int]:
        """Parses custom timer seconds with safe 1..86400 bounds."""
        raw_timer = data.get("duration_seconds", 15 * 60)
        if isinstance(raw_timer, bool):
            self.send_error_json(400, "duration_seconds must be an integer.")
            return None
        try:
            if isinstance(raw_timer, float) and not math.isfinite(raw_timer):
                return 15 * 60
            timer_secs = int(raw_timer)
            return max(1, min(timer_secs, 86400))
        except (ValueError, TypeError, OverflowError):
            return 15 * 60

    def _determine_server_sync(self, data: Dict[str, Any]) -> bool:
        """Determines whether server triage sync is enabled for this session."""
        requested_sync = data.get("allow_server_sync")
        if requested_sync is None:
            allow_server_sync = Config.DEFAULT_SERVER_SYNC
        else:
            allow_server_sync = bool(requested_sync)
        if not Config.ALLOW_SERVER_SYNC:
            return False
        return allow_server_sync

    def _assemble_master_record(
        self,
        game_id: str,
        game_name: str,
        master_token: str,
        created_at: int,
        deck_size: int,
        data: Dict[str, Any],
        deal_result: Dict[str, Any],
        buckets_input: List[Dict[str, Any]],
        processed_groups: List[Dict[str, Any]],
        player_token_map: Dict[str, Any],
        custom_cards: Optional[List[Dict[str, Any]]],
        allow_server_sync: bool,
    ) -> Dict[str, Any]:
        """Assembles master record structure for encryption and storage."""
        deck_cards_list = custom_cards if custom_cards is not None else get_cards_catalog_response()[0]["cards"]
        deck_card_ids = [c["id"] for c in deck_cards_list if isinstance(c, dict) and "id" in c]

        master_record: Dict[str, Any] = {
            "game_id": game_id,
            "game_name": game_name,
            "master_token": master_token,
            "created_at": created_at,
            "deck_size": deck_size,
            "categories": data.get("categories") or get_categories(),
            "total_dealt": deal_result["total_dealt"],
            "buckets": buckets_input,
            "groups": processed_groups,
            "group_stats": deal_result["group_stats"],
            "deck_card_ids": deck_card_ids,
            "player_links": [
                {
                    "player_id": pinfo["player_id"],
                    "player_name": pinfo["player_name"],
                    "group_name": pinfo["group_name"],
                    "avatar": pinfo.get("avatar"),
                    "player_index": pinfo.get("player_index", idx + 1),
                    "token": ptoken,
                    "url": f"/#player:{game_id}:{ptoken}"
                }
                for idx, (ptoken, pinfo) in enumerate(player_token_map.items())
            ],
            "allow_server_sync": allow_server_sync,
        }
        if custom_cards and isinstance(custom_cards, list):
            master_record["deck_cards"] = custom_cards
        fac_name = clean_str(data.get("facilitator_name"), 100)
        if fac_name:
            master_record["facilitator_name"] = fac_name
        return master_record

    def _build_initial_game_progress(
        self,
        player_links: List[Dict[str, Any]],
        deal_result: Dict[str, Any],
        custom_lookup: Optional[Dict[Any, Dict[str, Any]]],
    ) -> List[Dict[str, Any]]:
        """Constructs initial player progress objects upon game creation."""
        return [
            {
                "token": pl["token"],
                "player_id": pl["player_id"],
                "player_name": pl["player_name"],
                "group_name": pl["group_name"],
                "avatar": pl.get("avatar"),
                "total_cards": len(deal_result["player_cards"].get(pl["player_id"], [])),
                "triaged_count": 0,
                "handled_count": 0,
                "notes_count": 0,
                "cards": [
                    c for cid in deal_result["player_cards"].get(pl["player_id"], [])
                    if (c := self._resolve_card_by_id(cid, custom_lookup)) is not None
                ],
                "triage_state": {}
            }
            for pl in player_links
        ]

    def _encrypt_master_with_semaphore(
        self, master_record: Dict[str, Any], password: str, game_aad: bytes, client_ip: str = ""
    ) -> Optional[Dict[str, Any]]:
        """Encrypts master game record while bounding concurrent PBKDF2 work."""
        acquired = _PBKDF2_SEMAPHORE.acquire(timeout=0.5)
        if not acquired:
            log_security_event("crypto_busy", client_ip)
            self.send_error_json(
                429,
                "Server busy processing cryptographic operations. Please retry shortly.",
                error_code="crypto_busy",
            )
            return None
        try:
            return encrypt_game_data(master_record, password, aad=game_aad)
        finally:
            _PBKDF2_SEMAPHORE.release()

    def _validate_create_game_payload(
        self, data: Dict[str, Any]
    ) -> Optional[Tuple[Any, ...]]:
        """Validates game creation payload fields and resolves preset/custom cards."""
        basics = self._validate_create_game_basics(data)
        if basics is None:
            return None
        game_name, password, deck_size = basics

        categories_input = validate_categories_field(self, data.get("categories"))
        if categories_input is None:
            return None
        data["categories"] = categories_input

        buckets_input = self._process_create_game_buckets(data.get("buckets", []))
        if buckets_input is None:
            return None

        groups_res = self._process_create_game_groups(data.get("groups", []))
        if groups_res is None:
            return None
        processed_groups, player_token_map = groups_res

        cards_res = resolve_preset_or_custom_cards(data, handler=self)
        if cards_res is None:
            return None
        custom_cards, _ = cards_res
        return game_name, password, deck_size, buckets_input, processed_groups, player_token_map, custom_cards

    def _is_game_creation_rate_limited(self, client_ip: str) -> bool:
        """Checks per-IP and global game creation rate limits, sending 429 if exceeded."""
        if not Config.RATE_LIMIT_ENABLED:
            return False
        if (
            not rate_limiter.is_allowed(client_ip)
            or not global_game_creation_limiter.is_allowed("__global__")
        ):
            log_security_event("game_creation_rate_limited", client_ip)
            self.send_error_json(
                429,
                "Too many game creation requests. Please wait before creating another game.",
                error_code="rate_limited",
            )
            return True
        return False

    def _build_game_storage_bundle(
        self,
        game_id: str,
        created_at: int,
        encrypted_master: Dict[str, Any],
        encrypted_master_token: Dict[str, Any],
        player_packages: Dict[str, Dict[str, Any]],
        encrypted_master_state: Dict[str, Any],
        timer_secs: int,
        allow_server_sync: bool,
        custom_cards: Optional[List[Dict[str, Any]]],
        deck_key: Optional[str],
    ) -> Dict[str, Any]:
        """Constructs the top-level storage bundle for a newly created game."""
        bundle: Dict[str, Any] = {
            "game_id": game_id,
            "created_at": created_at,
            "encrypted_master": encrypted_master,
            "encrypted_master_token": encrypted_master_token,
            "player_packages": player_packages,
            "encrypted_master_state": encrypted_master_state,
            "timer_state": {
                "duration_seconds": timer_secs,
                "remaining_seconds": timer_secs,
                "is_running": False,
                "updated_at": time.time(),
            },
            "allow_server_sync": allow_server_sync,
        }
        if custom_cards is not None and deck_key is not None:
            bundle["encrypted_deck"] = encrypt_with_token(
                {"cards": custom_cards}, deck_key, aad=make_envelope_aad(game_id, "deck")
            )
        return bundle

    def handle_create_game(self):
        client_ip = self.get_client_ip()
        if self._is_game_creation_rate_limited(client_ip):
            return

        data = self.parse_json_body()
        if data is None:
            return

        validated = self._validate_create_game_payload(data)
        if validated is None:
            return
        game_name, password, deck_size, buckets_input, processed_groups, player_token_map, custom_cards = validated

        if custom_cards:
            deck_size = min(deck_size, len(custom_cards))
        custom_lookup = self._build_custom_lookup(custom_cards)

        try:
            deal_result = deal_cards(processed_groups, deck_size, available_cards=custom_cards)
        except DealerError as de:
            self.send_error_json(400, str(de))
            return

        game_id = generate_secure_id("game")
        master_token = generate_master_token()
        created_at = int(time.time())
        deck_key = generate_player_token() if custom_cards is not None else None

        player_packages = self._build_player_packages(
            player_token_map,
            deal_result,
            custom_lookup,
            custom_cards,
            game_id,
            game_name,
            buckets_input,
            deck_key,
        )

        allow_server_sync = self._determine_server_sync(data)
        master_record = self._assemble_master_record(
            game_id,
            game_name,
            master_token,
            created_at,
            deck_size,
            data,
            deal_result,
            buckets_input,
            processed_groups,
            player_token_map,
            custom_cards,
            allow_server_sync,
        )

        duration_seconds = self._parse_create_game_timer(data)
        if duration_seconds is None:
            return

        encrypted_master = self._encrypt_master_with_semaphore(
            master_record, password, make_envelope_aad(game_id, "master_pw"), client_ip=client_ip
        )
        if encrypted_master is None:
            return
        encrypted_master_token = encrypt_with_token(
            master_record, master_token, aad=make_envelope_aad(game_id, "master_token")
        )
        encrypted_master_state = encrypt_with_token(
            {"handled": {}, "notes": {}},
            master_token,
            aad=make_envelope_aad(game_id, "master_state"),
        )

        game_storage_bundle = self._build_game_storage_bundle(
            game_id,
            created_at,
            encrypted_master,
            encrypted_master_token,
            player_packages,
            encrypted_master_state,
            duration_seconds,
            allow_server_sync,
            custom_cards,
            deck_key,
        )

        bundle_bytes = len(
            json.dumps(game_storage_bundle, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        )
        if bundle_bytes > 2 * 1024 * 1024:
            self.send_error_json(413, "Game bundle exceeds maximum storage size.")
            return

        ttl_seconds = Config.GAME_TTL_DAYS * 86400
        with get_game_lock(game_id):
            saved = get_storage().save_game(game_id, game_storage_bundle, ttl_seconds=ttl_seconds)
            if not saved:
                self.send_error_json(500, "Failed to save game to storage backend.")
                return

        initial_progress = self._build_initial_game_progress(
            master_record["player_links"], deal_result, custom_lookup
        )

        self.send_json(201, {
            "game_id": game_id,
            "game_name": game_name,
            "master_token": master_token,
            "total_dealt": deal_result["total_dealt"],
            "group_stats": deal_result["group_stats"],
            "player_links": master_record["player_links"],
            "player_progress": initial_progress,
            "allow_server_sync": allow_server_sync,
            "server_sync_supported": Config.ALLOW_SERVER_SYNC,
            "lan_ip": get_lan_ip(),
            "port": Config.PORT
        })

    def _load_player_package(
        self,
        bundle: Dict[str, Any],
        game_id: str,
        player_token: str,
        client_ip: str,
        not_found_msg: str = ERR_SESSION_INVALID,
    ) -> Optional[Tuple[Dict[str, Any], str]]:
        """Loads and decrypts a player package from the game bundle."""
        player_packages = bundle.get("player_packages", {})
        thash = hash_token(player_token)
        raw_pkg = player_packages.get(thash)

        if not raw_pkg:
            if Config.RATE_LIMIT_ENABLED:
                auth_rate_limiter.record(client_ip)
            log_security_event("player_auth_failed", client_ip, game_id=game_id, reason="invalid_token")
            self.send_error_json(404, not_found_msg, error_code="session_not_found")
            return None

        player_aad = make_envelope_aad(game_id, f"player:{thash}")
        if isinstance(raw_pkg, dict) and "ciphertext" in raw_pkg:
            try:
                ppkg = decrypt_with_token(raw_pkg, player_token, aad=player_aad)
                return ppkg, thash
            except ValueError:
                if Config.RATE_LIMIT_ENABLED:
                    auth_rate_limiter.record(client_ip)
                log_security_event("player_auth_failed", client_ip, game_id=game_id)
                self.send_error_json(401, ERR_INVALID_PLAYER_TOKEN, error_code="invalid_player_token")
                return None

        self.send_error_json(500, ERR_CORRUPTED_PLAYER_PKG, error_code="corrupted_record")
        return None

    def _set_encrypted_player_package(
        self,
        bundle: Dict[str, Any],
        game_id: str,
        player_token: str,
        thash: str,
        ppkg: Dict[str, Any],
    ) -> None:
        """Encrypts and sets a player package inside the game bundle in memory."""
        player_packages = bundle.setdefault("player_packages", {})
        player_packages[thash] = encrypt_with_token(
            ppkg, player_token, aad=make_envelope_aad(game_id, f"player:{thash}")
        )

    def _prepare_player_sync_update(
        self,
        bundle: Optional[Dict[str, Any]],
        game_id: str,
        player_token: str,
        client_ip: str,
        sync_disabled_msg: str,
    ) -> Optional[Tuple[Dict[str, Any], str]]:
        """Verifies game bundle existence, decrypts player package, and checks sync allowance."""
        if not bundle:
            if Config.RATE_LIMIT_ENABLED:
                auth_rate_limiter.record(client_ip)
            self.send_error_json(404, ERR_SESSION_INVALID, error_code="session_not_found")
            return None

        loaded = self._load_player_package(bundle, game_id, player_token, client_ip)
        if loaded is None:
            return None
        ppkg, thash = loaded

        if not Config.ALLOW_SERVER_SYNC or not bundle.get("allow_server_sync", False):
            self.send_error_json(403, sync_disabled_msg, error_code="server_sync_disabled")
            return None
        return ppkg, thash

    def _validate_player_write_request(
        self, game_id: str, player_token: str
    ) -> Optional[Tuple[str, str, Dict[str, Any]]]:
        """Validates game ID, player token, auth rate limits, and parses JSON request body."""
        try:
            game_id = validate_game_id(game_id)
        except ValueError:
            self.send_error_json(400, ERR_INVALID_GAME_ID, error_code="invalid_game_id")
            return None

        client_ip = self.get_client_ip()
        if not player_token:
            if Config.RATE_LIMIT_ENABLED:
                auth_rate_limiter.record(client_ip)
            log_security_event("player_auth_failed", client_ip=client_ip, game_id=game_id, reason="missing_token")
            self.send_error_json(401, ERR_INVALID_PLAYER_TOKEN, error_code="invalid_player_token")
            return None

        if Config.RATE_LIMIT_ENABLED and auth_rate_limiter.is_limited(client_ip):
            log_security_event("auth_rate_limited", client_ip=client_ip, game_id=game_id)
            self.send_error_json(429, ERR_TOO_MANY_AUTH_ATTEMPTS, error_code="auth_rate_limited")
            return None

        data = self.parse_json_body()
        if data is None:
            return None
        return game_id, client_ip, data

    @staticmethod
    def _is_valid_e2ee_b64_lengths(iv: str, ciphertext: str) -> bool:
        """Validates strict Base64 encoding and AES-GCM IV (12B) / ciphertext+tag (>=16B) lengths."""
        try:
            iv_bytes = base64.b64decode(iv, validate=True)
            ct_bytes = base64.b64decode(ciphertext, validate=True)
            return len(iv_bytes) == 12 and len(ct_bytes) >= 16
        except ValueError:
            return False

    def _apply_e2ee_triage_payload(self, ppkg: Dict[str, Any], data: Dict[str, Any]) -> bool:
        """Validates and populates E2EE triage payload fields into player package."""
        ciphertext = data.get("ciphertext")
        iv = data.get("iv")
        if not isinstance(ciphertext, str) or not isinstance(iv, str) or not ciphertext.strip() or not iv.strip():
            self.send_error_json(400, "Invalid E2EE payload: ciphertext and iv must be non-empty strings.")
            return False
        if len(ciphertext) > 65_536:
            self.send_error_json(413, "E2EE ciphertext exceeds per-player size limit.")
            return False
        if len(iv) > 100 or not self._is_valid_e2ee_b64_lengths(iv, ciphertext):
            self.send_error_json(400, "Invalid E2EE payload encoding or IV length.")
            return False

        def _bounded_count(key: str) -> int:
            val = data.get(key, 0)
            is_finite_num = isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val)
            return max(0, min(int(val) if is_finite_num else 0, 1000))

        ppkg["triaged_count"] = _bounded_count("triaged_count")
        ppkg["handled_count"] = _bounded_count("handled_count")
        ppkg["notes_count"] = _bounded_count("notes_count")
        ppkg["triage_state"] = {
            "e2ee": True,
            "ciphertext": ciphertext,
            "iv": iv,
            "aad_bound": True,
        }
        return True

    def _validate_e2ee_triage_flags(self, data: Dict[str, Any]) -> bool:
        """Verifies required e2ee and aad_bound flags on cloud triage payloads."""
        if data.get("e2ee") is not True:
            self.send_error_json(400, "E2EE encrypted triage payload (e2ee: true) is required for cloud sync.")
            return False
        if data.get("aad_bound") is not True:
            self.send_error_json(400, "E2EE AAD binding (aad_bound: true) is required for cloud sync.")
            return False
        return True

    def handle_save_player_triage(self, game_id: str, player_token: str):
        validated = self._validate_player_write_request(game_id, player_token)
        if validated is None:
            return
        if not Config.ALLOW_SERVER_SYNC:
            self.send_error_json(
                403,
                "Server triage sync is disabled for this game.",
                error_code="server_sync_disabled",
            )
            return
        game_id, client_ip, data = validated

        def _mutate_triage(bundle: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
            prepared = self._prepare_player_sync_update(
                bundle, game_id, player_token, client_ip, "Server triage sync is disabled for this game."
            )
            if prepared is None or bundle is None:
                return None
            ppkg, thash = prepared

            if not self._validate_e2ee_triage_flags(data):
                return None
            if not self._apply_e2ee_triage_payload(ppkg, data):
                return None

            self._set_encrypted_player_package(bundle, game_id, player_token, thash, ppkg)
            return {"status": "saved"}

        resp = self._atomic_update_game(game_id, _mutate_triage, "Failed to save triage state.")
        if resp is not None:
            self.send_json(200, resp)

    def handle_save_player_avatar(self, game_id: str, player_token: str):
        validated = self._validate_player_write_request(game_id, player_token)
        if validated is None:
            return
        if not Config.ALLOW_SERVER_SYNC:
            self.send_error_json(
                403,
                "Server-side synchronization is disabled for this game.",
                error_code="server_sync_disabled",
            )
            return
        game_id, client_ip, data = validated

        raw_avatar = data.get("avatar")
        avatar_id = raw_avatar.strip().lower() if isinstance(raw_avatar, str) else ""
        if not get_avatar_by_id(avatar_id):
            self.send_error_json(400, "Invalid avatar ID.", error_code="invalid_avatar_id")
            return

        def _mutate_avatar(bundle: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
            prepared = self._prepare_player_sync_update(
                bundle, game_id, player_token, client_ip, "Server-side synchronization is disabled for this game."
            )
            if prepared is None or bundle is None:
                return None
            ppkg, thash = prepared

            ppkg["avatar"] = avatar_id
            self._set_encrypted_player_package(bundle, game_id, player_token, thash, ppkg)
            return {"success": True, "avatar": avatar_id}

        resp = self._atomic_update_game(game_id, _mutate_avatar, "Failed to save avatar state.")
        if resp is not None:
            self.send_json(200, resp)

    def _resolve_player_response_cards(self, res: Dict[str, Any]) -> None:
        """Ensures standard cards are loaded and language-filtered into player response."""
        if "cards" not in res and "card_ids" in res:
            res["cards"] = [
                c for cid in res.get("card_ids", []) if (c := get_filtered_card_by_id(cid)) is not None
            ]
        elif isinstance(res.get("cards"), list):
            apply_preferred_webp_urls(res["cards"])

    def _assemble_player_response(
        self,
        ppkg: Dict[str, Any],
        bundle: Dict[str, Any],
        game_id: str,
    ) -> Dict[str, Any]:
        """Assembles full player view response dict."""
        res = dict(ppkg)
        self._resolve_player_response_cards(res)

        res["game_id"] = game_id
        deck_cards = None
        if "encrypted_deck" in bundle and res.get("deck_key"):
            try:
                decrypted_deck = decrypt_with_token(
                    bundle["encrypted_deck"], res["deck_key"], aad=make_envelope_aad(game_id, "deck")
                )
                deck_cards = decrypted_deck.get("cards")
                if isinstance(deck_cards, list):
                    apply_preferred_webp_urls(deck_cards)
            except (ValueError, TypeError, KeyError) as err:
                logger.debug(
                    "Failed to decrypt custom deck for game %s: %s",
                    sanitize_log_text(game_id),
                    sanitize_log_text(err),
                )
                deck_cards = None
        res["deck_cards"] = deck_cards or get_cards_catalog_response()[0]["cards"]
        res.pop("deck_key", None)
        now = time.time()
        res["timer_state"] = compute_live_timer_state(bundle.get("timer_state"), now)
        res["server_time"] = now
        res["allow_server_sync"] = bool(bundle.get("allow_server_sync", False) and Config.ALLOW_SERVER_SYNC)
        res["server_sync_supported"] = Config.ALLOW_SERVER_SYNC
        res["created_at"] = bundle.get("created_at", now)
        res["ttl_days"] = Config.GAME_TTL_DAYS
        res["expires_at"] = int(bundle.get("created_at", now)) + Config.GAME_TTL_DAYS * 86400
        return res

    def _check_player_get_rate_limits(self, client_ip: str, game_id: str = "") -> bool:
        """Checks auth and session rate limits for player GET requests."""
        if not Config.RATE_LIMIT_ENABLED:
            return True
        if auth_rate_limiter.is_limited(client_ip):
            log_security_event("auth_rate_limited", client_ip=client_ip, game_id=game_id)
            self.send_error_json(429, ERR_TOO_MANY_AUTH_ATTEMPTS, error_code="auth_rate_limited")
            return False
        if not session_rate_limiter.is_allowed(client_ip):
            log_security_event("session_rate_limited", client_ip=client_ip, game_id=game_id)
            self.send_error_json(429, ERR_TOO_MANY_REQUESTS, error_code="rate_limited")
            return False
        return True

    def handle_get_player_data(self, game_id: str, player_token: str):
        try:
            game_id = validate_game_id(game_id)
        except ValueError:
            self.send_error_json(400, ERR_INVALID_GAME_ID, error_code="invalid_game_id")
            return

        client_ip = self.get_client_ip()
        if not player_token:
            if Config.RATE_LIMIT_ENABLED:
                auth_rate_limiter.record(client_ip)
            log_security_event("player_auth_failed", client_ip=client_ip, game_id=game_id, reason="missing_token")
            self.send_error_json(401, ERR_INVALID_PLAYER_TOKEN, error_code="invalid_player_token")
            return

        if not self._check_player_get_rate_limits(client_ip, game_id):
            return

        bundle = get_storage().get_game(game_id)
        if not bundle:
            if Config.RATE_LIMIT_ENABLED:
                auth_rate_limiter.record(client_ip)
            self.send_error_json(404, ERR_SESSION_INVALID, error_code="session_not_found")
            return

        loaded = self._load_player_package(
            bundle,
            game_id,
            player_token,
            client_ip,
            not_found_msg=ERR_SESSION_INVALID,
        )
        if loaded is None:
            return
        ppkg, _ = loaded

        self.send_json(200, self._assemble_player_response(ppkg, bundle, game_id))

    def _check_timer_rate_limits(self, client_ip: str) -> bool:
        """Checks auth and timer rate limits for game timer polling."""
        if not Config.RATE_LIMIT_ENABLED:
            return True
        if auth_rate_limiter.is_limited(client_ip):
            log_security_event("auth_rate_limited", client_ip)
            self.send_error_json(
                429, "Too many failed attempts. Please slow down.", error_code="auth_rate_limited"
            )
            return False
        if not timer_rate_limiter.is_allowed(client_ip):
            log_security_event("timer_rate_limited", client_ip)
            self.send_error_json(
                429, "Too many timer requests. Please slow down.", error_code="rate_limited"
            )
            return False
        return True

    def handle_get_game_timer(self, game_id: str):
        try:
            game_id = validate_game_id(game_id)
        except ValueError:
            self.send_error_json(400, ERR_INVALID_GAME_ID, error_code="invalid_game_id")
            return

        client_ip = self.get_client_ip()
        if not self._check_timer_rate_limits(client_ip):
            return

        now = time.time()
        if is_unknown_game(game_id, now):
            if Config.RATE_LIMIT_ENABLED:
                auth_rate_limiter.record(client_ip)
            self.send_error_json(404, ERR_GAME_NOT_FOUND, error_code="game_not_found")
            return

        bundle = get_storage().get_game(game_id)
        if not bundle:
            if Config.RATE_LIMIT_ENABLED:
                auth_rate_limiter.record(client_ip)
            mark_unknown_game(game_id, now)
            self.send_error_json(404, ERR_GAME_NOT_FOUND, error_code="game_not_found")
            return

        clear_unknown_game(game_id)

        res_timer = compute_live_timer_state(bundle.get("timer_state"), now)
        timer_fp = json.dumps(
            {
                "g": game_id,
                "d": res_timer["duration_seconds"],
                "r": res_timer["remaining_seconds"],
                "run": res_timer["is_running"],
            },
            sort_keys=True,
        ).encode("utf-8")
        etag = f'"{hashlib.sha256(timer_fp).hexdigest()[:16]}"'
        self.send_json(
            200,
            {
                "game_id": game_id,
                "timer_state": res_timer,
                "server_time": now,
            },
            etag=etag,
        )

    def _parse_timer_update_payload(self, data: Dict[str, Any], now: float) -> Dict[str, Any]:
        """Parses and clamps remaining_seconds, duration_seconds, and running state for timer."""
        raw_rem = data.get("remaining_seconds", 900)
        try:
            rem = 900 if isinstance(raw_rem, bool) else max(0, min(86400, int(raw_rem)))
        except (ValueError, TypeError, OverflowError):
            rem = 900
        default_dur = rem if rem > 0 else 900
        raw_dur = data.get("duration_seconds", default_dur)
        try:
            dur = default_dur if isinstance(raw_dur, bool) else max(1, min(86400, int(raw_dur)))
        except (ValueError, TypeError, OverflowError):
            dur = default_dur
        is_running = bool(data.get("is_running", False)) and rem > 0

        return {
            "duration_seconds": dur,
            "remaining_seconds": rem,
            "is_running": is_running,
            "updated_at": now
        }

    def _apply_timer_mutation(
        self,
        bundle: Optional[Dict[str, Any]],
        auth_cache: Dict[str, bool],
        timer_data: Dict[str, Any],
        game_id: str,
        password: Optional[str],
        master_token: Optional[str],
        client_ip: str,
    ) -> Optional[Dict[str, Any]]:
        if not auth_cache.get("ok"):
            if self._authorize_master_action(bundle, game_id, password, master_token, client_ip) is None:
                return None
            auth_cache["ok"] = True
        if not bundle:
            self.send_error_json(404, ERR_GAME_NOT_FOUND, error_code="game_not_found")
            return None

        now = time.time()
        timer_state = self._parse_timer_update_payload(timer_data, now)
        bundle["timer_state"] = timer_state
        return {
            "status": "ok",
            "timer_state": timer_state,
            "server_time": now,
        }

    def handle_update_game_timer(self, game_id: str):
        validated = self._validate_facilitator_write_request(game_id)
        if validated is None:
            return
        game_id, client_ip, data, password, master_token = validated
        if isinstance(data.get("remaining_seconds"), bool) or isinstance(data.get("duration_seconds"), bool):
            self.send_error_json(400, "Timer values must be integers.")
            return

        auth_cache: Dict[str, bool] = {}
        resp = self._atomic_update_game(
            game_id,
            lambda bundle: self._apply_timer_mutation(
                bundle, auth_cache, data, game_id, password, master_token, client_ip
            ),
            "Failed to save timer state.",
        )
        if resp is not None:
            self.send_json(200, resp)
