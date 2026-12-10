"""Extract all NPC shop & exchange trade data from ffxiv-datamining-cn CSVs."""

from __future__ import annotations

from collections import defaultdict
import csv
from pathlib import Path

from .csv_io import as_flag, as_int, sheet

# Virtual shop IDs for trade sheets that lack an EventHandler row ID.
ANIMA_SAND_SHOP_ID = 0x7F000001
HWD_INSPECT_SHOP_ID = 0x7F000002

# Canonical NPC IDs for script-driven trade sheets (verified in ENpcResident.csv).
ANIMA_SAND_NPC_ID = 1017108  # 乌兰 (田园郡)
HWD_INSPECT_NPC_ID = 1031693  # 弗洛帕桑 (天穹街)

# Standard FFXIV currency item IDs.
GIL_ITEM_ID = 1
GC_SEAL_ITEMS = {
    1: 20,  # 黑涡团军票
    2: 21,  # 双蛇党军票
    3: 22,  # 恒辉队军票
}
SKYBUILDERS_SCRIP_ITEM_ID = 28063  # 天穹街振兴票

# Placeholder retired entry in SpecialShop (Potion x999).
RETIRED_PLACEHOLDER_ITEM_ID = 4551
RETIRED_PLACEHOLDER_COST_COUNT = 999


def _read_csv_raw(path: Path) -> list[list[str]]:
    if not path.is_file():
        return []
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        return list(csv.reader(f))


def _row_int(row: list[str], idx: int) -> int:
    if idx < 0 or idx >= len(row):
        return 0
    val = row[idx].strip()
    if not val:
        return 0
    try:
        return int(val)
    except ValueError:
        try:
            return int(float(val))
        except ValueError:
            return 0


def _row_bool(row: list[str], idx: int) -> bool:
    if idx < 0 or idx >= len(row):
        return False
    return row[idx].strip().lower() == "true"


def _load_tomestone_map(csv_dir: Path) -> dict[int, int]:
    """Map SpecialShop Tomestones index (1,2,3,4...) -> Item ID via TomestonesItem.csv."""
    path = csv_dir / "TomestonesItem.csv"
    if not path.is_file():
        return {}
    result: dict[int, int] = {}
    for row in sheet(path):
        tome_id = as_int(row, "Tomestones")
        item_id = as_int(row, "Item")
        if tome_id > 0 and item_id > 0:
            result[tome_id] = item_id
    return result


def _load_scrip_map(csv_dir: Path, raw_items: dict[int, dict[str, str]]) -> dict[int, int]:
    """Resolve current crafter/gatherer scrip currency indices (2, 4, 6, 7) -> Item IDs.

    In modern FFXIV (6.x/7.x+), SpecialShop HQ{Cost}==3 and CollectablesShopRewardScrip.Currency
    use slots 2/4 for low-tier crafter/gatherer scrips and 6/7 for high-tier scrips.
    We derive the active pair dynamically from Item.csv (FilterGroup=29, ItemUICategory=100)
    so future expansions (8.0+) stay accurate without hardcoding item IDs.
    """
    crafter_scrips: list[int] = []
    gatherer_scrips: list[int] = []
    for iid in sorted(raw_items):
        row = raw_items[iid]
        if as_int(row, "FilterGroup") != 29 or as_int(row, "ItemUICategory") != 100:
            continue
        name = row.get("Name", "")
        if name.startswith("巧手") and name.endswith("票"):
            crafter_scrips.append(iid)
        elif name.startswith("大地") and name.endswith("票"):
            gatherer_scrips.append(iid)

    mapping: dict[int, int] = {}
    if len(crafter_scrips) >= 2:
        mapping[2] = crafter_scrips[-2]
        mapping[6] = crafter_scrips[-1]
    elif len(crafter_scrips) == 1:
        mapping[2] = crafter_scrips[0]
        mapping[6] = crafter_scrips[0]

    if len(gatherer_scrips) >= 2:
        mapping[4] = gatherer_scrips[-2]
        mapping[7] = gatherer_scrips[-1]
    elif len(gatherer_scrips) == 1:
        mapping[4] = gatherer_scrips[0]
        mapping[7] = gatherer_scrips[0]

    # Fallback to Currency.csv for any unmapped slots (useful in minimal unit-test fixtures).
    cur_path = csv_dir / "Currency.csv"
    if cur_path.is_file():
        for row in sheet(cur_path):
            cid = as_int(row, "#")
            iid = as_int(row, "Item")
            if cid in (2, 4, 6, 7) and iid > 0 and cid not in mapping:
                mapping[cid] = iid
    return mapping


def _load_actor_locations(csv_dir: Path) -> dict[int, list[tuple[int, int, float, float]]]:
    """Map Level.Object (ENpcBase / EObj ID) -> deduplicated [(map_id, place_id, map_x, map_y)]."""
    level_path = csv_dir / "Level.csv"
    map_path = csv_dir / "Map.csv"
    if not level_path.is_file() or not map_path.is_file():
        return {}

    map_rows = _read_csv_raw(map_path)
    if len(map_rows) < 4:
        return {}
    mh = {name: i for i, name in enumerate(map_rows[1]) if name}
    sf_idx = mh.get("SizeFactor", 8)
    ox_idx = mh.get("Offset{X}", 9)
    oy_idx = mh.get("Offset{Y}", 10)
    place_idx = mh.get("PlaceName", 12)
    maps: dict[int, tuple[float, float, float, int]] = {}
    for row in map_rows[3:]:
        mid = _row_int(row, 0)
        sf = _row_int(row, sf_idx)
        pid = _row_int(row, place_idx)
        if mid > 0 and sf > 0 and pid > 0:
            maps[mid] = (float(sf), float(_row_int(row, ox_idx)), float(_row_int(row, oy_idx)), pid)

    level_rows = _read_csv_raw(level_path)
    if len(level_rows) < 4:
        return {}
    lh = {name: i for i, name in enumerate(level_rows[1]) if name}
    x_idx = lh.get("X", 1)
    z_idx = lh.get("Z", 3)
    obj_idx = lh.get("Object", 7)
    m_idx = lh.get("Map", 8)

    by_actor: dict[int, list[tuple[int, int, float, float]]] = defaultdict(list)
    seen: dict[int, set[tuple[int, int, float, float]]] = defaultdict(set)
    for row in level_rows[3:]:
        oid = _row_int(row, obj_idx)
        mid = _row_int(row, m_idx)
        m = maps.get(mid)
        if oid <= 0 or m is None:
            continue
        try:
            lx = float(row[x_idx])
            lz = float(row[z_idx])
        except (ValueError, IndexError):
            continue
        sf, ox, oy, pid = m
        c = sf / 100.0
        mx = round((41.0 / c) * (((lx + ox) * c + 1024.0) / 2048.0) + 1.0, 1)
        my = round((41.0 / c) * (((lz + oy) * c + 1024.0) / 2048.0) + 1.0, 1)
        if 1.0 <= mx <= 45.0 and 1.0 <= my <= 45.0:
            loc = (mid, pid, mx, my)
            if loc not in seen[oid]:
                seen[oid].add(loc)
                by_actor[oid].append(loc)
    return by_actor


def _build_actor_shop_links(
    csv_dir: Path,
) -> tuple[dict[int, list[tuple[str, int, str, int]]], bool]:
    """Traverse ENpcBase / EObj / FateShop -> TopicSelect / PreHandler / CustomTalk / InclusionShop -> Shop IDs.

    Returns ``(shop_id -> [(actor_type, actor_id, tab_name, unlock_quest)], has_actor_tables)``.
    """
    has_actor_tables = (csv_dir / "ENpcBase.csv").is_file()
    # Directed edges: handler_id -> list of (child_id, tab_name, unlock_quest)
    edges: dict[int, list[tuple[int, str, int]]] = defaultdict(list)

    # TopicSelect -> Shop[0..9]
    ts_rows = _read_csv_raw(csv_dir / "TopicSelect.csv")
    if len(ts_rows) >= 4:
        h = ts_rows[1]
        name_i = h.index("Name") if "Name" in h else 1
        shop_cols = [i for i, c in enumerate(h) if c.startswith("Shop[")]
        for r in ts_rows[3:]:
            pid = _row_int(r, 0)
            tname = r[name_i].strip() if name_i < len(r) else ""
            for ci in shop_cols:
                cid = _row_int(r, ci)
                if cid > 0:
                    edges[pid].append((cid, tname, 0))

    # PreHandler -> Target (carries UnlockQuest)
    ph_rows = _read_csv_raw(csv_dir / "PreHandler.csv")
    if len(ph_rows) >= 4:
        h = ph_rows[1]
        target_i = h.index("Target") if "Target" in h else 3
        uq_i = h.index("UnlockQuest") if "UnlockQuest" in h else 4
        for r in ph_rows[3:]:
            pid = _row_int(r, 0)
            cid = _row_int(r, target_i)
            uq = _row_int(r, uq_i)
            if cid > 0:
                edges[pid].append((cid, "", uq))

    # CustomTalk -> Script{Arg}[0..29] + SpecialLinks
    ct_rows = _read_csv_raw(csv_dir / "CustomTalk.csv")
    if len(ct_rows) >= 4:
        h = ct_rows[1]
        name_i = h.index("Name") if "Name" in h else 3
        arg_cols = [i for i, c in enumerate(h) if c.startswith("Script{Arg}[")]
        sl_i = h.index("SpecialLinks") if "SpecialLinks" in h else -1
        for r in ct_rows[3:]:
            pid = _row_int(r, 0)
            cname = r[name_i].strip() if name_i < len(r) else ""
            for ci in arg_cols:
                cid = _row_int(r, ci)
                if cid >= 262144:
                    edges[pid].append((cid, cname, 0))
            if sl_i >= 0:
                cid = _row_int(r, sl_i)
                if cid >= 262144:
                    edges[pid].append((cid, cname, 0))

    # CustomTalkNestHandlers & CustomTalkSimpleNest
    for fname in ("CustomTalkNestHandlers.csv", "CustomTalkSimpleNest.csv"):
        rows = _read_csv_raw(csv_dir / fname)
        if len(rows) >= 4:
            for r in rows[3:]:
                if not r or "." not in r[0]:
                    continue
                pid = int(r[0].split(".")[0])
                cid = _row_int(r, 1)
                if cid > 0:
                    edges[pid].append((cid, "", 0))

    # InclusionShop -> Category -> InclusionShopSeries -> SpecialShop
    series_to_ss: dict[int, list[int]] = defaultdict(list)
    iss_rows = _read_csv_raw(csv_dir / "InclusionShopSeries.csv")
    if len(iss_rows) >= 4:
        for r in iss_rows[3:]:
            if not r or "." not in r[0]:
                continue
            sid = int(r[0].split(".")[0])
            ss = _row_int(r, 1)
            if ss > 0:
                series_to_ss[sid].append(ss)

    cat_info: dict[int, tuple[str, int]] = {}
    isc_rows = _read_csv_raw(csv_dir / "InclusionShopCategory.csv")
    if len(isc_rows) >= 4:
        h = isc_rows[1]
        name_i = h.index("Name") if "Name" in h else 1
        ser_i = h.index("InclusionShopSeries") if "InclusionShopSeries" in h else 3
        for r in isc_rows[3:]:
            cid = _row_int(r, 0)
            ser = _row_int(r, ser_i)
            cname = r[name_i].strip() if name_i < len(r) else ""
            if cid > 0 and ser > 0:
                cat_info[cid] = (cname, ser)

    is_rows = _read_csv_raw(csv_dir / "InclusionShop.csv")
    if len(is_rows) >= 4:
        h = is_rows[1]
        cat_cols = [i for i, c in enumerate(h) if c.startswith("Category[")]
        for r in is_rows[3:]:
            pid = _row_int(r, 0)
            for ci in cat_cols:
                cat_id = _row_int(r, ci)
                info = cat_info.get(cat_id)
                if not info:
                    continue
                cname, ser = info
                for ss in series_to_ss.get(ser, ()):
                    edges[pid].append((ss, cname, 0))

    # FateShop: key is ENpc ID -> SpecialShop[0..2]
    fate_npcs: dict[int, list[int]] = defaultdict(list)
    fs_rows = _read_csv_raw(csv_dir / "FateShop.csv")
    if len(fs_rows) >= 4:
        h = fs_rows[1]
        ss_cols = [i for i, c in enumerate(h) if c.startswith("SpecialShop[")]
        for r in fs_rows[3:]:
            nid = _row_int(r, 0)
            if nid <= 0:
                continue
            for ci in ss_cols:
                ss = _row_int(r, ci)
                if ss > 0:
                    fate_npcs[nid].append(ss)

    shop_links: dict[int, list[tuple[str, int, str, int]]] = defaultdict(list)
    shop_seen: dict[int, set[tuple[str, int, str, int]]] = defaultdict(set)

    def traverse(actor_type: str, actor_id: int, root_ids: list[int]) -> None:
        # BFS carrying (handler_id, tab_name, unlock_quest)
        stack: list[tuple[int, str, int]] = [(rid, "", 0) for rid in root_ids]
        visited: set[tuple[int, str, int]] = set()
        while stack:
            cur, tab, uq = stack.pop()
            state = (cur, tab, uq)
            if state in visited:
                continue
            visited.add(state)
            entry = (actor_type, actor_id, tab, uq)
            if entry not in shop_seen[cur]:
                shop_seen[cur].add(entry)
                shop_links[cur].append(entry)
            for nxt, nxt_tab, nxt_uq in edges.get(cur, ()):
                merged_tab = nxt_tab or tab
                merged_uq = nxt_uq or uq
                nstate = (nxt, merged_tab, merged_uq)
                if nstate not in visited:
                    stack.append(nstate)

    eb_rows = _read_csv_raw(csv_dir / "ENpcBase.csv")
    if len(eb_rows) >= 4:
        h = eb_rows[1]
        data_cols = [i for i, c in enumerate(h) if c.startswith("ENpcData[")]
        for r in eb_rows[3:]:
            nid = _row_int(r, 0)
            if nid <= 0:
                continue
            roots = [_row_int(r, ci) for ci in data_cols if _row_int(r, ci) > 0]
            roots.extend(fate_npcs.get(nid, ()))
            if roots:
                traverse("npc", nid, roots)

    eobj_rows = _read_csv_raw(csv_dir / "EObj.csv")
    if len(eobj_rows) >= 4:
        h = eobj_rows[1]
        data_i = h.index("Data") if "Data" in h else 10
        for r in eobj_rows[3:]:
            eid = _row_int(r, 0)
            val = _row_int(r, data_i)
            if eid > 0 and val >= 262144:
                traverse("eobj", eid, [val])

    return shop_links, has_actor_tables


def build_shops(
    csv_dir: Path,
    raw_items: dict[int, dict[str, str]],
) -> dict | None:
    """Build normalized NPC shop / exchange tables and item_relations payload."""
    csv_dir = Path(csv_dir)
    shop_csvs = (
        "GilShopItem.csv", "SpecialShop.csv", "GCScripShopItem.csv",
        "FccShop.csv", "DisposalShopItem.csv", "CollectablesShopItem.csv",
        "AnimaWeapon5TradeItem.csv", "HWDGathererInspection.csv",
        "LotteryExchangeShop.csv",
    )
    if not any((csv_dir / name).is_file() for name in shop_csvs):
        return None

    valid_items = set(raw_items)
    price_mid = {iid: as_int(row, "Price{Mid}") for iid, row in raw_items.items()}
    tomestone_map = _load_tomestone_map(csv_dir)
    scrip_map = _load_scrip_map(csv_dir, raw_items)
    actor_locs = _load_actor_locations(csv_dir)
    shop_links, has_actor_tables = _build_actor_shop_links(csv_dir)

    # Load name lookups for NPCs, EObjs, Places, Achievements (filtered to referenced IDs at end).
    npc_names: dict[int, str] = {}
    for row in sheet(csv_dir / "ENpcResident.csv") if (csv_dir / "ENpcResident.csv").is_file() else ():
        nid = as_int(row, "#")
        nm = row.get("Singular", "").strip()
        if nid > 0 and nm:
            npc_names[nid] = nm

    eobj_names: dict[int, str] = {}
    for row in sheet(csv_dir / "EObjName.csv") if (csv_dir / "EObjName.csv").is_file() else ():
        eid = as_int(row, "#")
        nm = row.get("Singular", "").strip()
        if eid > 0 and nm:
            eobj_names[eid] = nm

    place_names: dict[int, str] = {}
    for row in sheet(csv_dir / "PlaceName.csv") if (csv_dir / "PlaceName.csv").is_file() else ():
        pid = as_int(row, "#")
        nm = row.get("Name", "").strip()
        if pid > 0 and nm:
            place_names[pid] = nm

    ach_names: dict[int, str] = {}
    for row in sheet(csv_dir / "Achievement.csv") if (csv_dir / "Achievement.csv").is_file() else ():
        aid = as_int(row, "#")
        nm = row.get("Name", "").strip()
        if aid > 0 and nm:
            ach_names[aid] = nm

    shops_by_id: dict[int, dict] = {}
    # shop_id -> list of trades before final ID assignment
    trades_by_shop: dict[int, list[dict]] = defaultdict(list)

    def ensure_shop(shop_id: int, kind: str, name: str, unlock_quest: int = 0, meta: dict | None = None) -> None:
        if shop_id not in shops_by_id:
            shops_by_id[shop_id] = {
                "id": shop_id,
                "kind": kind,
                "name": name,
                "unlockQuest": unlock_quest,
                "meta": meta,
            }

    # 1. GilShop + GilShopItem
    gil_meta: dict[int, tuple[str, int]] = {}
    if (csv_dir / "GilShop.csv").is_file():
        for row in sheet(csv_dir / "GilShop.csv"):
            sid = as_int(row, "#")
            if sid > 0:
                gil_meta[sid] = (row.get("Name", "").strip(), as_int(row, "Quest"))

    gsi_rows = _read_csv_raw(csv_dir / "GilShopItem.csv")
    if len(gsi_rows) >= 4:
        h = gsi_rows[1]
        item_i = h.index("Item") if "Item" in h else 1
        q0_i = h.index("Quest{Required}[0]") if "Quest{Required}[0]" in h else -1
        q1_i = h.index("Quest{Required}[1]") if "Quest{Required}[1]" in h else -1
        ach_i = h.index("Achievement{Required}") if "Achievement{Required}" in h else -1
        for r in gsi_rows[3:]:
            if not r or "." not in r[0]:
                continue
            sid = int(r[0].split(".")[0])
            if has_actor_tables and sid not in shop_links:
                continue
            iid = _row_int(r, item_i)
            price = price_mid.get(iid, 0)
            if iid not in valid_items or price <= 0:
                continue
            sname, uq = gil_meta.get(sid, ("", 0))
            ensure_shop(sid, "gil", sname, uq)
            req: dict = {}
            quests = [q for q in (_row_int(r, q0_i), _row_int(r, q1_i)) if q > 0]
            if quests:
                req["quests"] = quests
            ach = _row_int(r, ach_i)
            if ach > 0:
                req["achievement"] = ach
            trades_by_shop[sid].append({
                "kind": "gil",
                "receives": [{"itemId": iid, "qty": 1}],
                "costs": [{"itemId": GIL_ITEM_ID, "qty": price}],
                "req": req or None,
            })

    # 2. SpecialShop
    ss_rows = _read_csv_raw(csv_dir / "SpecialShop.csv")
    if len(ss_rows) >= 4:
        h = ss_rows[1]
        col = {name: i for i, name in enumerate(h) if name}
        name_i = col.get("Name", 1)
        uct_i = col.get("UseCurrencyType", -1)
        uq_i = col.get("Quest{Unlock}", -1)

        # Precompute per-entry column indices for speed across 1,500 shops x 60 slots.
        slot_cols = []
        for i in range(60):
            if f"Item{{Receive}}[{i}][0]" not in col:
                break
            recvs = [
                (
                    col.get(f"Item{{Receive}}[{i}][{j}]", -1),
                    col.get(f"Count{{Receive}}[{i}][{j}]", -1),
                    col.get(f"HQ{{Receive}}[{i}][{j}]", -1),
                )
                for j in range(2)
            ]
            costs = [
                (
                    col.get(f"Item{{Cost}}[{i}][{j}]", -1),
                    col.get(f"Count{{Cost}}[{i}][{j}]", -1),
                    col.get(f"HQ{{Cost}}[{i}][{j}]", -1),
                    col.get(f"CollectabilityRating{{Cost}}[{i}][{j}]", -1),
                )
                for j in range(3)
            ]
            slot_cols.append((
                recvs,
                costs,
                col.get(f"Quest{{Item}}[{i}]", -1),
                col.get(f"AchievementUnlock[{i}]", -1),
            ))

        for r in ss_rows[3:]:
            sid = _row_int(r, 0)
            if sid <= 0:
                continue
            if has_actor_tables and sid not in shop_links:
                continue
            sname = r[name_i].strip() if name_i < len(r) else ""
            uct = _row_int(r, uct_i)
            shop_uq = _row_int(r, uq_i)
            for recvs_spec, costs_spec, q_i, ach_i in slot_cols:
                r0_id = _row_int(r, recvs_spec[0][0])
                if r0_id not in valid_items:
                    continue
                c0_cnt = _row_int(r, costs_spec[0][1])
                if r0_id == RETIRED_PLACEHOLDER_ITEM_ID and c0_cnt == RETIRED_PLACEHOLDER_COST_COUNT:
                    continue

                receives: list[dict] = []
                for ri, rci, rhqi in recvs_spec:
                    rid = _row_int(r, ri)
                    if rid not in valid_items:
                        continue
                    rcnt = _row_int(r, rci) or 1
                    rec_obj: dict = {"itemId": rid, "qty": rcnt}
                    if _row_bool(r, rhqi):
                        rec_obj["hq"] = True
                    receives.append(rec_obj)
                if not receives:
                    continue

                costs: list[dict] = []
                invalid_cost = False
                for ci, cci, chqi, ccolli in costs_spec:
                    raw_cid = _row_int(r, ci)
                    ccnt = _row_int(r, cci)
                    if raw_cid <= 0:
                        continue
                    # Free claim (UseCurrencyType == 8 with Count{Cost} == 0)
                    if ccnt <= 0:
                        if uct == 8:
                            continue
                        continue
                    mode = _row_int(r, chqi)
                    cost_hq = False
                    if mode == 0:
                        resolved_id = raw_cid
                    elif mode == 1:
                        resolved_id = raw_cid
                        cost_hq = True
                    elif mode == 2:
                        resolved_id = tomestone_map.get(raw_cid, 0)
                    elif mode == 3:
                        resolved_id = scrip_map.get(raw_cid, 0)
                    else:
                        resolved_id = raw_cid
                    if resolved_id not in valid_items:
                        invalid_cost = True
                        break
                    c_obj: dict = {"itemId": resolved_id, "qty": ccnt}
                    if cost_hq:
                        c_obj["hq"] = True
                    coll = _row_int(r, ccolli)
                    if coll > 0:
                        c_obj["collectability"] = coll
                    costs.append(c_obj)
                if invalid_cost:
                    continue

                ensure_shop(sid, "special", sname, shop_uq)
                req = {}
                qi_val = _row_int(r, q_i)
                if qi_val > 0:
                    req["quests"] = [qi_val]
                ach_val = _row_int(r, ach_i)
                if ach_val > 0:
                    req["achievement"] = ach_val
                trades_by_shop[sid].append({
                    "kind": "special",
                    "receives": receives,
                    "costs": costs,
                    "req": req or None,
                })

    # 3. GCShop + GCScripShopCategory + GCScripShopItem
    gc_shop_by_gc: dict[int, int] = {}
    if (csv_dir / "GCShop.csv").is_file():
        for row in sheet(csv_dir / "GCShop.csv"):
            sid = as_int(row, "#")
            gc = as_int(row, "GrandCompany")
            if sid > 0 and gc in GC_SEAL_ITEMS:
                gc_shop_by_gc[gc] = sid

    gc_cat_to_gc: dict[int, int] = {}
    if (csv_dir / "GCScripShopCategory.csv").is_file():
        for row in sheet(csv_dir / "GCScripShopCategory.csv"):
            cid = as_int(row, "#")
            gc = as_int(row, "GrandCompany")
            if cid > 0 and gc in GC_SEAL_ITEMS:
                gc_cat_to_gc[cid] = gc

    gc_names = {1: "黑涡团军票兑换", 2: "双蛇党军票兑换", 3: "恒辉队军票兑换"}
    gcsi_rows = _read_csv_raw(csv_dir / "GCScripShopItem.csv")
    if len(gcsi_rows) >= 4:
        h = gcsi_rows[1]
        item_i = h.index("Item") if "Item" in h else 1
        rank_i = h.index("Required{GrandCompanyRank}") if "Required{GrandCompanyRank}" in h else 2
        cost_i = h.index("Cost{GCSeals}") if "Cost{GCSeals}" in h else 3
        for r in gcsi_rows[3:]:
            if not r or "." not in r[0]:
                continue
            cat_id = int(r[0].split(".")[0])
            gc = gc_cat_to_gc.get(cat_id, 0)
            sid = gc_shop_by_gc.get(gc, 0)
            seal_item = GC_SEAL_ITEMS.get(gc, 0)
            iid = _row_int(r, item_i)
            seals = _row_int(r, cost_i)
            if sid <= 0 or iid not in valid_items or seals <= 0 or seal_item not in valid_items:
                continue
            ensure_shop(sid, "gc_scrip", gc_names[gc], 0, {"gc": gc})
            req = {"gc": gc}
            rank = _row_int(r, rank_i)
            if rank > 0:
                req["gcRank"] = rank
            trades_by_shop[sid].append({
                "kind": "gc_scrip",
                "receives": [{"itemId": iid, "qty": 1}],
                "costs": [{"itemId": seal_item, "qty": seals}],
                "req": req,
            })

    # 4. FccShop (Free Company Credits)
    fcc_rows = _read_csv_raw(csv_dir / "FccShop.csv")
    if len(fcc_rows) >= 4:
        h = fcc_rows[1]
        name_i = h.index("Name") if "Name" in h else 1
        for r in fcc_rows[3:]:
            sid = _row_int(r, 0)
            if sid <= 0:
                continue
            if has_actor_tables and sid not in shop_links:
                continue
            sname = (r[name_i].strip() if name_i < len(r) else "") or "部队战绩交易"
            for i in range(10):
                item_col = f"Item[{i}]"
                cost_col = f"Cost[{i}]"
                rank_col = f"FCRank{{Required}}[{i}]"
                if item_col not in h:
                    break
                iid = _row_int(r, h.index(item_col))
                cost = _row_int(r, h.index(cost_col))
                if iid not in valid_items or cost <= 0:
                    continue
                ensure_shop(sid, "fcc", sname)
                req = {}
                fcrank = _row_int(r, h.index(rank_col)) if rank_col in h else 0
                if fcrank > 0:
                    req["fcRank"] = fcrank
                trades_by_shop[sid].append({
                    "kind": "fcc",
                    "receives": [{"itemId": iid, "qty": 1}],
                    "costs": [{"currency": "fc_credits", "qty": cost}],
                    "req": req or None,
                })

    # 5. DisposalShop + DisposalShopItem
    disp_names: dict[int, str] = {}
    if (csv_dir / "DisposalShop.csv").is_file():
        for row in sheet(csv_dir / "DisposalShop.csv"):
            sid = as_int(row, "#")
            if sid > 0:
                disp_names[sid] = row.get("ShopName", "").strip()

    dsi_rows = _read_csv_raw(csv_dir / "DisposalShopItem.csv")
    if len(dsi_rows) >= 4:
        h = dsi_rows[1]
        disp_i = h.index("Item{Disposed}") if "Item{Disposed}" in h else 1
        recv_i = h.index("Item{Received}") if "Item{Received}" in h else 3
        qty_i = h.index("Quantity{Received}") if "Quantity{Received}" in h else 5
        for r in dsi_rows[3:]:
            if not r or "." not in r[0]:
                continue
            sid = int(r[0].split(".")[0])
            if has_actor_tables and sid not in shop_links:
                continue
            disp_id = _row_int(r, disp_i)
            recv_id = _row_int(r, recv_i)
            qty = _row_int(r, qty_i) or 1
            if disp_id not in valid_items or recv_id not in valid_items:
                continue
            ensure_shop(sid, "disposal", disp_names.get(sid, ""))
            cost_obj: dict = {"itemId": disp_id, "qty": 1}
            if _row_bool(r, disp_i + 1):
                cost_obj["hq"] = True
            recv_obj: dict = {"itemId": recv_id, "qty": qty}
            if _row_bool(r, recv_i + 1):
                recv_obj["hq"] = True
            trades_by_shop[sid].append({
                "kind": "disposal",
                "receives": [recv_obj],
                "costs": [cost_obj],
                "req": None,
            })

    # 6. CollectablesShop + CollectablesShopItem + Refine + RewardScrip / RewardItem
    if (csv_dir / "CollectablesShop.csv").is_file() and (csv_dir / "CollectablesShopItem.csv").is_file():
        refine_map: dict[int, list[int]] = {}
        for row in sheet(csv_dir / "CollectablesShopRefine.csv") if (csv_dir / "CollectablesShopRefine.csv").is_file() else ():
            rid = as_int(row, "#")
            if rid > 0:
                refine_map[rid] = [
                    as_int(row, "LowCollectability"),
                    as_int(row, "MidCollectability"),
                    as_int(row, "HighCollectability"),
                ]

        group_names: dict[int, str] = {}
        for row in sheet(csv_dir / "CollectablesShopItemGroup.csv") if (csv_dir / "CollectablesShopItemGroup.csv").is_file() else ():
            gid = as_int(row, "#")
            nm = row.get("Name", "").strip()
            if gid > 0 and nm:
                group_names[gid] = nm

        reward_scrip_map: dict[int, tuple[int, list[int]]] = {}
        for row in sheet(csv_dir / "CollectablesShopRewardScrip.csv") if (csv_dir / "CollectablesShopRewardScrip.csv").is_file() else ():
            rid = as_int(row, "#")
            cur = as_int(row, "Currency")
            tiers = [as_int(row, "LowReward"), as_int(row, "MidReward"), as_int(row, "HighReward")]
            if rid > 0 and cur > 0 and any(t > 0 for t in tiers):
                reward_scrip_map[rid] = (cur, tiers)

        reward_item_map: dict[int, tuple[int, list[int]]] = {}
        for row in sheet(csv_dir / "CollectablesShopRewardItem.csv") if (csv_dir / "CollectablesShopRewardItem.csv").is_file() else ():
            rid = as_int(row, "#")
            iid = as_int(row, "Item")
            tiers = [as_int(row, "RewardLow"), as_int(row, "RewardMid"), as_int(row, "RewardHigh")]
            if rid > 0 and iid > 0 and any(t > 0 for t in tiers):
                reward_item_map[rid] = (iid, tiers)

        # Group CollectablesShopItem rows by parent key (X in "X.Y")
        csi_by_list: dict[int, list[dict]] = defaultdict(list)
        csi_rows = _read_csv_raw(csv_dir / "CollectablesShopItem.csv")
        if len(csi_rows) >= 4:
            h = csi_rows[1]
            item_i = h.index("Item") if "Item" in h else 1
            grp_i = h.index("CollectablesShopItemGroup") if "CollectablesShopItemGroup" in h else 2
            lvmin_i = h.index("LevelMin") if "LevelMin" in h else 3
            lvmax_i = h.index("LevelMax") if "LevelMax" in h else 5
            ref_i = h.index("CollectablesShopRefine") if "CollectablesShopRefine" in h else 8
            rew_i = h.index("CollectablesShopRewardScrip") if "CollectablesShopRewardScrip" in h else 9
            for r in csi_rows[3:]:
                if not r or "." not in r[0]:
                    continue
                list_id = int(r[0].split(".")[0])
                iid = _row_int(r, item_i)
                if iid not in valid_items:
                    continue
                csi_by_list[list_id].append({
                    "itemId": iid,
                    "group": group_names.get(_row_int(r, grp_i), ""),
                    "levelMin": _row_int(r, lvmin_i),
                    "levelMax": _row_int(r, lvmax_i),
                    "refine": refine_map.get(_row_int(r, ref_i)),
                    "rewardId": _row_int(r, rew_i),
                })

        cs_rows = _read_csv_raw(csv_dir / "CollectablesShop.csv")
        if len(cs_rows) >= 4:
            h = cs_rows[1]
            name_i = h.index("Name") if "Name" in h else 1
            q_i = h.index("Quest") if "Quest" in h else 2
            rt_i = h.index("RewardType") if "RewardType" in h else 3
            list_cols = [i for i, c in enumerate(h) if c.startswith("ShopItems[")]
            for r in cs_rows[3:]:
                sid = _row_int(r, 0)
                if sid <= 0:
                    continue
                if has_actor_tables and sid not in shop_links:
                    continue
                sname = r[name_i].strip() if name_i < len(r) else ""
                uq = _row_int(r, q_i)
                rtype = _row_int(r, rt_i)
                for lc in list_cols:
                    list_id = _row_int(r, lc)
                    if list_id <= 0:
                        continue
                    for entry in csi_by_list.get(list_id, ()):
                        rew_id = entry["rewardId"]
                        if rtype == 1:
                            rew_data = reward_scrip_map.get(rew_id)
                            if not rew_data:
                                continue
                            cur_slot, tiers = rew_data
                            recv_item = scrip_map.get(cur_slot, 0)
                        elif rtype == 2:
                            rew_data = reward_item_map.get(rew_id)
                            if not rew_data:
                                continue
                            recv_item, tiers = rew_data
                        else:
                            continue
                        if recv_item not in valid_items:
                            continue
                        pos_tiers = [t for t in tiers if t > 0]
                        if not pos_tiers:
                            continue
                        ensure_shop(sid, "collectables", sname, uq)
                        cost_obj: dict = {"itemId": entry["itemId"], "qty": 1}
                        if entry["refine"] and any(v > 0 for v in entry["refine"]):
                            cost_obj["collectabilityTiers"] = entry["refine"]
                        recv_obj: dict = {
                            "itemId": recv_item,
                            "qty": min(pos_tiers),
                            "tiers": tiers,
                        }
                        req: dict = {}
                        if entry["group"]:
                            req["group"] = entry["group"]
                        if entry["levelMin"] > 0:
                            req["levelMin"] = entry["levelMin"]
                        if entry["levelMax"] > 0 and entry["levelMax"] != entry["levelMin"]:
                            req["levelMax"] = entry["levelMax"]
                        trades_by_shop[sid].append({
                            "kind": "collectables",
                            "receives": [recv_obj],
                            "costs": [cost_obj],
                            "req": req or None,
                        })

    # 7. AnimaWeapon5TradeItem (Crystal Sand trade with Ulan)
    aw_rows = _read_csv_raw(csv_dir / "AnimaWeapon5TradeItem.csv")
    if len(aw_rows) >= 4:
        h = aw_rows[1]
        cs_i = h.index("CrystalSand") if "CrystalSand" in h else 2
        qty_i = h.index("Qty") if "Qty" in h else 3
        for r in aw_rows[3:]:
            recv_id = _row_int(r, cs_i)
            recv_qty = _row_int(r, qty_i) or 1
            if recv_id not in valid_items:
                continue
            costs = []
            for i in range(8):
                ic = f"ItemName[{i}]"
                qc = f"Quantity[{i}]"
                hc = f"IsHQ[{i}]"
                if ic not in h:
                    break
                cid = _row_int(r, h.index(ic))
                cqty = _row_int(r, h.index(qc))
                if cid in valid_items and cqty > 0:
                    cobj: dict = {"itemId": cid, "qty": cqty}
                    if hc in h and _row_bool(r, h.index(hc)):
                        cobj["hq"] = True
                    costs.append(cobj)
            if not costs:
                continue
            ensure_shop(ANIMA_SAND_SHOP_ID, "anima_sand", "水晶砂交换")
            trades_by_shop[ANIMA_SAND_SHOP_ID].append({
                "kind": "anima_sand",
                "receives": [{"itemId": recv_id, "qty": recv_qty}],
                "costs": costs,
                "req": None,
            })

    # 8. HWDGathererInspection (Diadem resource inspection with Flotpassant)
    hwd_rows = _read_csv_raw(csv_dir / "HWDGathererInspection.csv")
    if len(hwd_rows) >= 4:
        gi_to_item: dict[int, int] = {}
        for row in sheet(csv_dir / "GatheringItem.csv") if (csv_dir / "GatheringItem.csv").is_file() else ():
            gid = as_int(row, "#")
            iid = as_int(row, "Item")
            if gid > 0 and iid > 0:
                gi_to_item[gid] = iid

        fp_to_item: dict[int, int] = {}
        for row in sheet(csv_dir / "FishParameter.csv") if (csv_dir / "FishParameter.csv").is_file() else ():
            fid = as_int(row, "#")
            iid = as_int(row, "Item")
            if fid > 0 and iid > 0:
                fp_to_item[fid] = iid

        hwd_scrips: dict[int, int] = {}
        for row in sheet(csv_dir / "HWDGathererInspectionReward.csv") if (csv_dir / "HWDGathererInspectionReward.csv").is_file() else ():
            rid = as_int(row, "#")
            scrips = as_int(row, "Scrips")
            if rid > 0 and scrips > 0:
                hwd_scrips[rid] = scrips

        h = hwd_rows[1]
        col = {name: i for i, name in enumerate(h) if name}
        for r in hwd_rows[3:]:
            for i in range(120):
                req_k = f"ItemRequired[{i}]"
                if req_k not in col:
                    break
                gi_id = _row_int(r, col[req_k])
                fp_id = _row_int(r, col.get(f"FishParameter[{i}]", -1))
                req_item = gi_to_item.get(gi_id, 0) if gi_id > 0 else fp_to_item.get(fp_id, 0)
                recv_item = _row_int(r, col.get(f"ItemReceived[{i}]", -1))
                amt = _row_int(r, col.get(f"AmountRequired[{i}]", -1)) or 1
                if req_item not in valid_items or recv_item not in valid_items:
                    continue
                receives = [{"itemId": recv_item, "qty": amt}]
                rw_id = _row_int(r, col.get(f"Reward[1][{i}]", -1))
                scrips = hwd_scrips.get(rw_id, 0)
                if scrips > 0 and SKYBUILDERS_SCRIP_ITEM_ID in valid_items:
                    receives.append({"itemId": SKYBUILDERS_SCRIP_ITEM_ID, "qty": scrips})
                ensure_shop(HWD_INSPECT_SHOP_ID, "hwd_inspect", "云冠群岛资源检验")
                trades_by_shop[HWD_INSPECT_SHOP_ID].append({
                    "kind": "hwd_inspect",
                    "receives": receives,
                    "costs": [{"itemId": req_item, "qty": amt}],
                    "req": None,
                })

    # 9. LotteryExchangeShop (Lockboxes / Accursed Hoard / Logos / Lost Fragments appraisal — use only)
    lot_rows = _read_csv_raw(csv_dir / "LotteryExchangeShop.csv")
    if len(lot_rows) >= 4:
        h = lot_rows[1]
        col = {name: i for i, name in enumerate(h) if name}
        for r in lot_rows[3:]:
            sid = _row_int(r, 0)
            if sid <= 0:
                continue
            sname = (r[1].strip() if len(r) > 1 else "") or "鉴定/交换"
            for i in range(32):
                ic = f"ItemAccepted[{i}]"
                ac = f"AmountAccepted[{i}]"
                if ic not in col:
                    break
                iid = _row_int(r, col[ic])
                amt = _row_int(r, col.get(ac, -1)) or 1
                if iid not in valid_items:
                    continue
                ensure_shop(sid, "lottery", sname)
                trades_by_shop[sid].append({
                    "kind": "lottery",
                    "receives": [],
                    "costs": [{"itemId": iid, "qty": amt}],
                    "req": None,
                })

    # Attach canonical NPCs for virtual-ID shops.
    if ANIMA_SAND_SHOP_ID in shops_by_id and ANIMA_SAND_NPC_ID in npc_names:
        shop_links[ANIMA_SAND_SHOP_ID].append(("npc", ANIMA_SAND_NPC_ID, "", 0))
    if HWD_INSPECT_SHOP_ID in shops_by_id and HWD_INSPECT_NPC_ID in npc_names:
        shop_links[HWD_INSPECT_SHOP_ID].append(("npc", HWD_INSPECT_NPC_ID, "", 0))

    # Materialize shops, shop_npcs, shop_trades, and item_relations in deterministic order.
    shops_out: list[dict] = []
    shop_npcs_out: list[tuple[int, str, int, int, int, float | None, float | None, str, int, int]] = []
    trades_out: list[dict] = []
    relations_out: list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]] = []

    used_npcs: dict[str, str] = {}
    used_eobjs: dict[str, str] = {}
    used_places: dict[str, str] = {}
    used_achievements: dict[str, str] = {}
    used_map_ids: set[int] = set()

    trade_id = 0
    for sid in sorted(shops_by_id):
        shop_trades = trades_by_shop.get(sid)
        if not shop_trades:
            continue
        shop = shops_by_id[sid]
        shops_out.append(shop)

        # Deduplicate & expand NPCs with Level.csv map locations.
        raw_actors = shop_links.get(sid, [])
        actor_rows_dedup: list[tuple[str, int, int, int, float | None, float | None, str, int]] = []
        seen_actor_loc: set[tuple[str, int, int, int, float | None, float | None]] = set()
        # Sort stably: prefer non-empty tab_name and unlock_quest before empty entries.
        for actor_type, actor_id, tab_name, uq in sorted(
            raw_actors,
            key=lambda x: (x[0], x[1], x[2] == "", x[2], x[3] == 0, x[3]),
        ):
            if actor_type == "npc":
                if actor_id not in npc_names:
                    continue
                used_npcs[str(actor_id)] = npc_names[actor_id]
            else:
                if actor_id not in eobj_names:
                    continue
                used_eobjs[str(actor_id)] = eobj_names[actor_id]

            locs = actor_locs.get(actor_id, [])
            if locs:
                for mid, pid, mx, my in sorted(locs):
                    key = (actor_type, actor_id, mid, pid, mx, my)
                    if key in seen_actor_loc:
                        continue
                    seen_actor_loc.add(key)
                    if mid > 0:
                        used_map_ids.add(mid)
                    if pid in place_names:
                        used_places[str(pid)] = place_names[pid]
                    actor_rows_dedup.append((actor_type, actor_id, mid, pid, mx, my, tab_name, uq))
            else:
                key = (actor_type, actor_id, 0, 0, None, None)
                if key not in seen_actor_loc:
                    seen_actor_loc.add(key)
                    actor_rows_dedup.append((actor_type, actor_id, 0, 0, None, None, tab_name, uq))

        for pos, (atype, aid, mid, pid, mx, my, tname, uq) in enumerate(actor_rows_dedup):
            shop_npcs_out.append((sid, atype, aid, mid, pid, mx, my, tname, uq, pos))

        for tpos, tr in enumerate(shop_trades):
            trade_id += 1
            tkind = tr["kind"]
            req = tr.get("req")
            if req and isinstance(req.get("achievement"), int):
                aid = req["achievement"]
                if aid in ach_names:
                    used_achievements[str(aid)] = ach_names[aid]

            trades_out.append({
                "id": trade_id,
                "shopId": sid,
                "kind": tkind,
                "pos": tpos,
                "receives": tr["receives"],
                "costs": tr["costs"],
                "req": req,
            })

            rel_kind = "shop_gil" if tkind == "gil" else "shop_exchange"
            primary_recv_id = tr["receives"][0]["itemId"] if tr["receives"] else -trade_id

            # Source edges (items received from this trade)
            for rpos, rec in enumerate(tr["receives"]):
                relations_out.append((
                    int(rec["itemId"]),
                    "source",
                    rel_kind,
                    trade_id,
                    "buy" if tkind == "gil" else tkind,
                    int(rec.get("qty") or 1),
                    int(bool(rec.get("hq"))),
                    None,
                    rpos,
                    None,
                ))

            # Use edges (items spent in this trade)
            for cpos, cost in enumerate(tr["costs"]):
                cid = cost.get("itemId")
                if not cid:
                    continue
                relations_out.append((
                    int(cid),
                    "use",
                    rel_kind,
                    trade_id,
                    "currency" if tkind == "gil" else tkind,
                    int(cost.get("qty") or 1),
                    int(bool(cost.get("hq"))),
                    int(primary_recv_id),
                    cpos,
                    None,
                ))

    return {
        "shops": shops_out,
        "shopNpcs": shop_npcs_out,
        "trades": trades_out,
        "relations": relations_out,
        "mapIds": used_map_ids,
        "lookups": {
            "npcs": used_npcs,
            "eobjs": used_eobjs,
            "places": used_places,
            "achievements": used_achievements,
        },
    }
