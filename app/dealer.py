"""Card dealing algorithm.

Distributes cards fairly among groups and players based on configured categories and deck size,
ensuring zero duplicate cards across the entire game and balanced category coverage.
"""
import random
import secrets
from typing import Any, Dict, List, Optional, Set

from app.cards import get_card_by_id, get_cards_by_category


class DealerError(ValueError):
    """Raised when dealing configuration is invalid."""
    pass


def _validate_groups(groups: List[Dict[str, Any]], deck_size: int) -> List[tuple[str, str]]:
    """Validate groups and players, returning flat list of (group_id, player_id)."""
    if not groups:
        raise DealerError("At least one group is required.")
    if deck_size <= 0:
        raise DealerError("Deck size must be a positive integer.")

    all_players: List[tuple[str, str]] = []
    for g in groups:
        if not g.get("categories"):
            raise DealerError(f"Group '{g.get('name', g.get('id'))}' has no categories selected.")
        players = g.get("players", [])
        if not players:
            raise DealerError(f"Group '{g.get('name', g.get('id'))}' has no players.")
        for p in players:
            all_players.append((g["id"], p["id"]))

    return all_players


def _extract_card_category_keys(c: Dict[str, Any]) -> Set[str]:
    """Extracts raw and normalized category tokens for a card."""
    cat_keys = set()
    raw_cat = c.get("category", "")
    if raw_cat:
        cat_keys.add(raw_cat)
        cat_keys.add(raw_cat.strip().lower())

    c_meta = c.get("category_name")
    if isinstance(c_meta, dict):
        for val in c_meta.values():
            if val and isinstance(val, str):
                cat_keys.add(val)
                cat_keys.add(val.strip().lower())
    elif isinstance(c_meta, str) and c_meta:
        cat_keys.add(c_meta)
        cat_keys.add(c_meta.strip().lower())
    return cat_keys


def _build_custom_category_index(
    available_cards: Optional[List[Dict[str, Any]]]
) -> Optional[Dict[str, List[Dict[str, Any]]]]:
    """Index available cards by category names and normalized lowercase variants."""
    if available_cards is None:
        return None

    custom_by_cat: Dict[str, List[Dict[str, Any]]] = {}
    for c in available_cards:
        for k in _extract_card_category_keys(c):
            if k not in custom_by_cat:
                custom_by_cat[k] = []
            if c not in custom_by_cat[k]:
                custom_by_cat[k].append(c)

    return custom_by_cat


def _get_category_cards(
    cat_name: str,
    custom_by_cat: Optional[Dict[str, List[Dict[str, Any]]]]
) -> List[Dict[str, Any]]:
    """Look up cards for a given category name, checking custom index or core deck."""
    if custom_by_cat is None:
        return get_cards_by_category(cat_name)

    cards = custom_by_cat.get(cat_name) or custom_by_cat.get(cat_name.strip().lower())
    if cards:
        return cards

    lower_name = cat_name.strip().lower()
    if len(lower_name) >= 4:
        for k, val in custom_by_cat.items():
            if lower_name in k or k in lower_name:
                return val
    return []


def _calculate_group_quotas(
    groups: List[Dict[str, Any]],
    group_indices: List[int],
    deck_size: int,
    total_players: int
) -> Dict[str, int]:
    """Calculate balanced card distribution quota for each group."""
    base_cards_per_player = deck_size // total_players
    remainder = deck_size % total_players

    quotas: Dict[str, int] = {}
    current_remainder = remainder
    for g_idx in group_indices:
        g = groups[g_idx]
        g_players_count = len(g["players"])
        g_quota = g_players_count * base_cards_per_player
        if current_remainder > 0:
            add_extra = min(current_remainder, g_players_count)
            g_quota += add_extra
            current_remainder -= add_extra
        quotas[g["id"]] = g_quota
    return quotas


def _find_card_by_id_or_obj(cid_val: Any, available_cards: Optional[List[Dict[str, Any]]]) -> Optional[Dict[str, Any]]:
    """Find card definition in available cards or global catalog."""
    if available_cards is not None:
        return next((c for c in available_cards if str(c.get("id")) == str(cid_val)), None)
    try:
        return get_card_by_id(int(cid_val))
    except (ValueError, TypeError):
        return get_card_by_id(cid_val)


def _assign_single_forced_card(
    cid: Any,
    g_players: List[Dict[str, Any]],
    player_cards: Dict[str, List[Any]],
    group_stats_gid: Dict[str, int],
    used_card_ids: Set[str],
    available_cards: Optional[List[Dict[str, Any]]],
) -> bool:
    """Attempts to assign a single forced card ID to the least-burdened player in group."""
    try:
        cid_val: Any = int(cid)
    except (ValueError, TypeError):
        cid_val = str(cid).strip()

    if cid_val in (None, "") or str(cid_val) in used_card_ids:
        return False

    found_card = _find_card_by_id_or_obj(cid_val, available_cards)
    if not found_card:
        return False

    used_card_ids.add(str(cid_val))
    p = min(g_players, key=lambda pl: len(player_cards[pl["id"]]))
    player_cards[p["id"]].append(cid_val)

    c_cat = found_card.get("category", "")
    group_stats_gid[c_cat] = group_stats_gid.get(c_cat, 0) + 1
    return True


def _assign_forced_cards(
    groups: List[Dict[str, Any]],
    group_quotas: Dict[str, int],
    player_cards: Dict[str, List[Any]],
    group_stats: Dict[str, Dict[str, int]],
    used_card_ids: Set[str],
    available_cards: Optional[List[Dict[str, Any]]]
) -> None:
    """Pre-assign forced (must-triage) cards to players in the respective group."""
    for g in groups:
        gid = g["id"]
        forced_ids = g.get("forced_card_ids", [])
        g_players = g.get("players", [])
        if not forced_ids or not g_players:
            continue

        g_quota = group_quotas[gid]
        for cid in forced_ids:
            already_dealt = sum(len(player_cards[p["id"]]) for p in g_players)
            if already_dealt >= g_quota:
                break
            _assign_single_forced_card(
                cid, g_players, player_cards, group_stats[gid], used_card_ids, available_cards
            )


def _pick_one_card_from_category(
    cat: str,
    available_by_cat: Dict[str, List[Any]],
    used_card_ids: Set[str],
    group_stats_gid: Dict[str, int]
) -> Optional[Any]:
    """Pops the next available unused card ID from a specific category queue."""
    while available_by_cat[cat]:
        cid = available_by_cat[cat].pop()
        cid_str = str(cid)
        if cid_str not in used_card_ids:
            used_card_ids.add(cid_str)
            group_stats_gid[cat] = group_stats_gid.get(cat, 0) + 1
            return cid
    return None


def _pick_round_robin_pass(
    g_quota: int,
    selected: List[Any],
    active_cats: List[str],
    available_by_cat: Dict[str, List[Any]],
    used_card_ids: Set[str],
    group_stats_gid: Dict[str, int],
) -> None:
    """Executes one round-robin pass across active categories up to g_quota."""
    for cat in list(active_cats):
        if len(selected) >= g_quota:
            break
        cid = _pick_one_card_from_category(cat, available_by_cat, used_card_ids, group_stats_gid)
        if cid is not None:
            selected.append(cid)
        if not available_by_cat[cat]:
            active_cats.remove(cat)


def _pick_balanced_category_cards(
    g_quota: int,
    categories: List[str],
    available_by_cat: Dict[str, List[Any]],
    used_card_ids: Set[str],
    group_stats_gid: Dict[str, int]
) -> List[Any]:
    """Pick cards evenly across active categories for a group."""
    selected: List[Any] = []
    active_cats = [cat for cat in categories if available_by_cat[cat]]

    while len(selected) < g_quota and active_cats:
        _pick_round_robin_pass(
            g_quota, selected, active_cats, available_by_cat, used_card_ids, group_stats_gid
        )

    return selected


def _fill_from_fallback_pool(
    g_quota: int,
    selected: List[Any],
    available_cards: List[Dict[str, Any]],
    used_card_ids: Set[str],
    group_stats_gid: Dict[str, int],
    rng: Any
) -> None:
    """Fill remaining group quota from available custom cards pool."""
    card_by_id = {str(c.get("id")): c for c in available_cards if isinstance(c, dict) and "id" in c}
    remaining_pool = [
        c["id"] for c in available_cards
        if str(c["id"]) not in used_card_ids
    ]
    rng.shuffle(remaining_pool)
    while len(selected) < g_quota and remaining_pool:
        cid = remaining_pool.pop()
        cid_str = str(cid)
        selected.append(cid)
        used_card_ids.add(cid_str)
        c_obj = card_by_id.get(cid_str)
        if c_obj:
            c_cat = c_obj.get("category", "General")
            group_stats_gid[c_cat] = group_stats_gid.get(c_cat, 0) + 1


def _build_available_by_category(
    categories: List[str],
    custom_by_cat: Optional[Dict[str, List[Dict[str, Any]]]],
    used_card_ids: Set[str],
    rng: Any
) -> Dict[str, List[Any]]:
    """Builds shuffled queues of not-yet-dealt card IDs for each category."""
    available_by_cat: Dict[str, List[Any]] = {}
    for cat in categories:
        cat_cards = [
            c["id"] for c in _get_category_cards(cat, custom_by_cat)
            if str(c["id"]) not in used_card_ids
        ]
        rng.shuffle(cat_cards)
        available_by_cat[cat] = cat_cards
    return available_by_cat


def _deal_group_cards(
    g: Dict[str, Any],
    group_quota: int,
    custom_by_cat: Optional[Dict[str, List[Dict[str, Any]]]],
    available_cards: Optional[List[Dict[str, Any]]],
    player_cards: Dict[str, List[Any]],
    group_stats: Dict[str, Dict[str, int]],
    used_card_ids: Set[str],
    rng: Any
) -> None:
    """Deal cards for a single group, balancing across configured categories."""
    gid = g["id"]
    already_dealt = sum(len(player_cards[p["id"]]) for p in g["players"])
    g_quota = max(0, group_quota - already_dealt)
    categories = list(g["categories"])
    rng.shuffle(categories)

    available_by_cat = _build_available_by_category(categories, custom_by_cat, used_card_ids, rng)

    selected = _pick_balanced_category_cards(
        g_quota, categories, available_by_cat, used_card_ids, group_stats[gid]
    )

    if available_cards is not None and len(selected) < g_quota:
        _fill_from_fallback_pool(
            g_quota, selected, available_cards, used_card_ids, group_stats[gid], rng
        )

    rng.shuffle(selected)
    for cid in selected:
        p = min(g["players"], key=lambda pl: len(player_cards[pl["id"]]))
        player_cards[p["id"]].append(cid)


def _pick_next_group_card(
    active_cats: List[str],
    available_by_cat: Dict[str, List[Any]],
    used_card_ids: Set[str],
    group_stats_gid: Dict[str, int]
) -> Optional[Any]:
    """Picks one unused card, rotating through the group's categories that still have cards."""
    while active_cats:
        cat = active_cats.pop(0)
        cid = _pick_one_card_from_category(cat, available_by_cat, used_card_ids, group_stats_gid)
        if available_by_cat[cat]:
            active_cats.append(cat)
        if cid is not None:
            return cid
    return None


def _build_redistribution_pools(
    groups: List[Dict[str, Any]],
    group_indices: List[int],
    custom_by_cat: Optional[Dict[str, List[Dict[str, Any]]]],
    used_card_ids: Set[str],
    rng: Any,
) -> Dict[int, tuple[List[str], Dict[str, List[Any]]]]:
    """Builds per-group remaining card pools for unused quota redistribution."""
    pools: Dict[int, tuple[List[str], Dict[str, List[Any]]]] = {}
    for g_idx in group_indices:
        categories = list(groups[g_idx]["categories"])
        rng.shuffle(categories)
        available_by_cat = _build_available_by_category(categories, custom_by_cat, used_card_ids, rng)
        active_cats = [cat for cat in categories if available_by_cat[cat]]
        if active_cats:
            pools[g_idx] = (active_cats, available_by_cat)
    return pools


def _deal_one_redistributed_card(
    group: Dict[str, Any],
    pool: tuple[List[str], Dict[str, List[Any]]],
    player_cards: Dict[str, List[Any]],
    group_stats: Dict[str, Dict[str, int]],
    used_card_ids: Set[str],
) -> bool:
    """Deals a single leftover card to the player with the fewest cards in group."""
    active_cats, available_by_cat = pool
    cid = _pick_next_group_card(active_cats, available_by_cat, used_card_ids, group_stats[group["id"]])
    if cid is None:
        return False
    target_player = min(group["players"], key=lambda pl: len(player_cards[pl["id"]]))
    player_cards[target_player["id"]].append(cid)
    return True


def _redistribute_round(
    groups: List[Dict[str, Any]],
    pools: Dict[int, tuple[List[str], Dict[str, List[Any]]]],
    remaining: int,
    player_cards: Dict[str, List[Any]],
    group_stats: Dict[str, Dict[str, int]],
    used_card_ids: Set[str],
) -> int:
    """Runs one round-robin redistribution pass across active groups and returns updated remaining."""
    for g_idx in list(pools):
        if remaining <= 0:
            break
        if _deal_one_redistributed_card(groups[g_idx], pools[g_idx], player_cards, group_stats, used_card_ids):
            remaining -= 1
        else:
            del pools[g_idx]
    return remaining


def _redistribute_unused_quota(
    groups: List[Dict[str, Any]],
    group_indices: List[int],
    deck_size: int,
    custom_by_cat: Optional[Dict[str, List[Dict[str, Any]]]],
    player_cards: Dict[str, List[Any]],
    group_stats: Dict[str, Dict[str, int]],
    used_card_ids: Set[str],
    rng: Any
) -> None:
    """Hands deck slots left unused by groups whose categories ran out to groups that still have cards."""
    remaining = deck_size - sum(len(cards) for cards in player_cards.values())
    if remaining <= 0:
        return

    pools = _build_redistribution_pools(groups, group_indices, custom_by_cat, used_card_ids, rng)
    while remaining > 0 and pools:
        remaining = _redistribute_round(groups, pools, remaining, player_cards, group_stats, used_card_ids)


def deal_cards(
    groups: List[Dict[str, Any]],
    deck_size: int,
    seed: Optional[int] = None,
    available_cards: Optional[List[Dict[str, Any]]] = None
) -> Dict[str, Any]:
    """Deals unique cards to players in groups with zero duplicates and balanced categories."""
    all_players = _validate_groups(groups, deck_size)
    rng = random.Random(seed) if seed is not None else secrets.SystemRandom()  # nosec B311  # NOSONAR

    if available_cards is not None and len(available_cards) > 0:
        deck_size = min(deck_size, len(available_cards))

    custom_by_cat = _build_custom_category_index(available_cards)
    group_indices = list(range(len(groups)))
    rng.shuffle(group_indices)

    group_quotas = _calculate_group_quotas(groups, group_indices, deck_size, len(all_players))
    used_card_ids: Set[str] = set()
    player_cards: Dict[str, List[Any]] = {pid: [] for _, pid in all_players}
    group_stats: Dict[str, Dict[str, int]] = {g["id"]: {} for g in groups}

    _assign_forced_cards(
        groups, group_quotas, player_cards, group_stats, used_card_ids, available_cards
    )

    for g_idx in group_indices:
        _deal_group_cards(
            groups[g_idx],
            group_quotas[groups[g_idx]["id"]],
            custom_by_cat,
            available_cards,
            player_cards,
            group_stats,
            used_card_ids,
            rng
        )

    _redistribute_unused_quota(
        groups, group_indices, deck_size, custom_by_cat, player_cards, group_stats, used_card_ids, rng
    )

    for pid in player_cards:
        player_cards[pid].sort(key=lambda x: (0, x) if isinstance(x, int) else (1, str(x)))

    total_dealt = sum(len(c) for c in player_cards.values())
    if total_dealt == 0:
        raise DealerError("No matching cards found for the selected categories.")
    return {
        "player_cards": player_cards,
        "total_dealt": total_dealt,
        "target_deck_size": deck_size,
        "group_stats": group_stats
    }
