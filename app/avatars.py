"""Player avatar loader and assignment helpers for Cutover."""

import json
import os
import secrets
from typing import List, Dict, Any, Optional, Sequence

from app.localization import filter_localized_mapping

_AVATARS_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "avatars.json")


def _load_avatars() -> List[Dict[str, Any]]:
    with open(_AVATARS_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


AVATARS: List[Dict[str, Any]] = _load_avatars()

AVATAR_MAP: Dict[str, Dict[str, Any]] = {a["id"]: a for a in AVATARS}


def get_avatar_by_id(avatar_id: Optional[str]) -> Optional[Dict[str, Any]]:
    if not avatar_id:
        return None
    return AVATAR_MAP.get(avatar_id)


def get_filtered_avatars(supported_languages: Sequence[str]) -> List[Dict[str, Any]]:
    """Returns avatars with localized text fields restricted to supported_languages."""
    out: List[Dict[str, Any]] = []
    for avatar in AVATARS:
        item = dict(avatar)
        for field in ("name", "mythology", "title", "description"):
            if field in item:
                item[field] = filter_localized_mapping(item[field], supported_languages)
        out.append(item)
    return out


def assign_random_avatars(player_count: int) -> List[str]:
    """
    Randomly assigns avatar IDs to players ensuring even distribution without
    repetition when player_count <= len(AVATARS).
    """
    if player_count <= 0:
        return []

    avatar_ids = [a["id"] for a in AVATARS]
    assigned = []
    pool = list(avatar_ids)
    while len(assigned) < player_count:
        if not pool:
            pool = list(avatar_ids)
        idx = secrets.randbelow(len(pool))
        assigned.append(pool.pop(idx))

    return assigned
