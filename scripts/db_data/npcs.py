"""Extract all named ENpc records, locations, appearance, and functions from EXDSchema CSVs."""

from __future__ import annotations

from collections import defaultdict
from pathlib import Path

from .csv_io import as_flag, as_int, find_col, pack_model, raw_rows, sheet
from .schema import compact_json
from .shops import load_handler_edges
from .tables import ActionRow

# Bitmask flags stored in npcs.flags (all explicit, factual attributes).
FLAG_HAS_LOCATION = 1
FLAG_HAS_SHOP = 2
FLAG_HAS_QUEST = 4
FLAG_HAS_TRIPLE_TRIAD = 8
FLAG_HAS_SATISFACTION = 16
FLAG_IS_HUMANOID = 32
FLAG_HAS_LEVE = 64

CUSTOMIZE_COLS = (
    "Race", "Gender", "BodyType", "Height", "Tribe", "Face",
    "HairStyle", "HairHighlight", "SkinColor", "EyeHeterochromia",
    "HairColor", "HairHighlightColor", "FacialFeature", "FacialFeatureColor",
    "Eyebrows", "EyeColor", "EyeShape", "Nose", "Jaw", "Mouth",
    "LipColor", "BustOrTone1", "ExtraFeature1", "ExtraFeature2OrBust",
    "FacePaint", "FacePaintColor",
)

ARMOR_SLOTS = (
    ("head", "Head"),
    ("body", "Body"),
    ("hands", "Hands"),
    ("legs", "Legs"),
    ("feet", "Feet"),
    ("ears", "Ears"),
    ("neck", "Neck"),
    ("wrists", "Wrists"),
    ("leftRing", "LeftRing"),
    ("rightRing", "RightRing"),
)

WEAPON_SLOTS = (
    ("mainHand", "MainHand"),
    ("offHand", "OffHand"),
)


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


def _load_npc_locations(csv_dir: Path) -> tuple[dict[int, list[tuple[int, int, float, float]]], dict[int, int]]:
    """Map ENpcResident.# -> [(map_id, place_id, map_x, map_y)] from Level.csv (Type=8) + Map.csv."""
    level_path = csv_dir / "Level.csv"
    map_path = csv_dir / "Map.csv"
    if not level_path.is_file() or not map_path.is_file():
        return {}, {}

    map_hdr, map_data = raw_rows(map_path)
    if not map_hdr or not map_data:
        return {}, {}
    mh = {name: i for i, name in enumerate(map_hdr) if name}
    sf_idx = find_col(mh, "SizeFactor", default=8)
    ox_idx = find_col(mh, "OffsetX", default=9)
    oy_idx = find_col(mh, "OffsetY", default=10)
    place_idx = find_col(mh, "PlaceName", default=12)
    maps: dict[int, tuple[float, float, float, int]] = {}
    for row in map_data:
        mid = _row_int(row, 0)
        sf = _row_int(row, sf_idx)
        pid = _row_int(row, place_idx)
        if mid > 0 and sf > 0 and pid > 0:
            maps[mid] = (float(sf), float(_row_int(row, ox_idx)), float(_row_int(row, oy_idx)), pid)

    lvl_hdr, lvl_data = raw_rows(level_path)
    if not lvl_hdr or not lvl_data:
        return {}, {}
    lh = {name: i for i, name in enumerate(lvl_hdr) if name}
    x_idx = find_col(lh, "X", default=1)
    z_idx = find_col(lh, "Z", default=3)
    type_idx = find_col(lh, "Type", default=6)
    obj_idx = find_col(lh, "Object", default=7)
    m_idx = find_col(lh, "Map", default=8)

    by_npc: dict[int, list[tuple[int, int, float, float]]] = defaultdict(list)
    seen: dict[int, set[tuple[int, int, float, float]]] = defaultdict(set)
    place_by_map: dict[int, int] = {mid: info[3] for mid, info in maps.items()}

    for row in lvl_data:
        if _row_int(row, type_idx) != 8:
            continue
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
                by_npc[oid].append(loc)
    return by_npc, place_by_map


def _merge_equip(base_row: dict[str, str], ne_row: dict[str, str] | None) -> dict | None:
    """Merge ENpcBase inline equipment over optional NpcEquip preset row."""
    out: dict = {}

    for key, col_suffix in WEAPON_SLOTS:
        b_model = base_row.get(f"Model{col_suffix}", "").strip()
        if pack_model(b_model):
            entry: dict = {"model": b_model}
            d1 = as_int(base_row, f"Dye{col_suffix}")
            d2 = as_int(base_row, f"Dye2{col_suffix}")
            if d1:
                entry["dye"] = d1
            if d2:
                entry["dye2"] = d2
            out[key] = entry
        elif ne_row is not None:
            n_model = ne_row.get(f"Model{col_suffix}", "").strip()
            if pack_model(n_model):
                entry = {"model": n_model}
                d1 = as_int(ne_row, f"Dye{col_suffix}")
                d2 = as_int(ne_row, f"Dye2{col_suffix}")
                if d1:
                    entry["dye"] = d1
                if d2:
                    entry["dye2"] = d2
                out[key] = entry

    for key, col_suffix in ARMOR_SLOTS:
        b_val = as_int(base_row, f"Model{col_suffix}")
        if b_val > 0:
            entry = {"modelId": b_val & 0xFFFF, "variant": (b_val >> 16) & 0xFF}
            d1 = as_int(base_row, f"Dye{col_suffix}")
            d2 = as_int(base_row, f"Dye2{col_suffix}")
            if d1:
                entry["dye"] = d1
            if d2:
                entry["dye2"] = d2
            out[key] = entry
        elif ne_row is not None:
            n_val = as_int(ne_row, f"Model{col_suffix}")
            if n_val > 0:
                entry = {"modelId": n_val & 0xFFFF, "variant": (n_val >> 16) & 0xFF}
                d1 = as_int(ne_row, f"Dye{col_suffix}")
                d2 = as_int(ne_row, f"Dye2{col_suffix}")
                if d1:
                    entry["dye"] = d1
                if d2:
                    entry["dye2"] = d2
                out[key] = entry

    visor = as_flag(base_row, "Visor") or (ne_row is not None and as_flag(ne_row, "Visor"))
    if visor:
        out["visor"] = True

    if ne_row is not None:
        glasses = [g for g in (as_int(ne_row, "Glasses0"), as_int(ne_row, "Glasses1")) if g > 0]
        if glasses:
            out["glasses"] = glasses

    return out or None


def build_npcs(
    csv_dir: Path,
    valid_items: set[int],
    *,
    shop_npc_ids: set[int] | None = None,
    quest_npc_ids: set[int] | None = None,
    leve_npc_ids: set[int] | None = None,
) -> dict | None:
    """Build normalized ``npcs`` and ``npc_locations`` rows for all named ENpcResident entries."""
    csv_dir = Path(csv_dir)
    res_path = csv_dir / "ENpcResident.csv"
    base_path = csv_dir / "ENpcBase.csv"
    if not res_path.is_file() or not base_path.is_file():
        return None

    # 1. Load ENpcResident (only named rows with # > 0).
    residents: dict[int, tuple[str, str, int]] = {}
    for row in sheet(res_path):
        nid = as_int(row, "#")
        name = row.get("Singular", "").strip()
        if nid <= 0 or not name:
            continue
        title = row.get("Title", "").strip()
        map_icon = as_int(row, "Map")
        residents[nid] = (name, title, map_icon)

    if not residents:
        return None

    # 2. Load supporting lookup tables.
    races: dict[str, dict[str, str]] = {}
    if (csv_dir / "Race.csv").is_file():
        for row in sheet(csv_dir / "Race.csv"):
            rid = as_int(row, "#")
            m = row.get("Masculine", "").strip()
            f = row.get("Feminine", "").strip()
            if rid > 0 and (m or f):
                races[str(rid)] = {"m": m or f, "f": f or m}

    tribes: dict[str, dict[str, str]] = {}
    if (csv_dir / "Tribe.csv").is_file():
        for row in sheet(csv_dir / "Tribe.csv"):
            tid = as_int(row, "#")
            m = row.get("Masculine", "").strip()
            f = row.get("Feminine", "").strip()
            if tid > 0 and (m or f):
                tribes[str(tid)] = {"m": m or f, "f": f or m}

    model_chara: dict[int, list[int]] = {}
    if (csv_dir / "ModelChara.csv").is_file():
        for row in sheet(csv_dir / "ModelChara.csv"):
            mc = as_int(row, "#")
            model_chara[mc] = [
                as_int(row, "Type"),
                as_int(row, "Model"),
                as_int(row, "Base"),
                as_int(row, "Variant"),
            ]

    npc_equips: dict[int, dict[str, str]] = {}
    if (csv_dir / "NpcEquip.csv").is_file():
        for row in sheet(csv_dir / "NpcEquip.csv"):
            eid = as_int(row, "#")
            if eid > 0:
                npc_equips[eid] = row

    balloons: dict[int, str] = {}
    if (csv_dir / "Balloon.csv").is_file():
        for row in sheet(csv_dir / "Balloon.csv"):
            bid = as_int(row, "#")
            dlg = row.get("Dialogue", "").strip()
            if bid > 0 and dlg:
                balloons[bid] = dlg

    tt_cards: dict[int, str] = {}
    if (csv_dir / "TripleTriadCard.csv").is_file():
        for row in sheet(csv_dir / "TripleTriadCard.csv"):
            cid = as_int(row, "#")
            nm = row.get("Name", "").strip()
            if cid > 0 and nm:
                tt_cards[cid] = nm

    tt_rules: dict[int, str] = {}
    if (csv_dir / "TripleTriadRule.csv").is_file():
        for row in sheet(csv_dir / "TripleTriadRule.csv"):
            rid = as_int(row, "#")
            nm = row.get("Name", "").strip()
            if rid > 0 and nm:
                tt_rules[rid] = nm

    triple_triad: dict[int, dict] = {}
    if (csv_dir / "TripleTriad.csv").is_file():
        for row in sheet(csv_dir / "TripleTriad.csv"):
            tid = as_int(row, "#")
            if tid <= 0:
                continue
            fixed = [
                [cid, tt_cards.get(cid, f"幻卡 #{cid}")]
                for i in range(5)
                if (cid := as_int(row, f"TripleTriadCardFixed{i}")) > 0
            ]
            variable = [
                [cid, tt_cards.get(cid, f"幻卡 #{cid}")]
                for i in range(5)
                if (cid := as_int(row, f"TripleTriadCardVariable{i}")) > 0
            ]
            rules = [
                tt_rules[rid]
                for i in range(2)
                if (rid := as_int(row, f"TripleTriadRule{i}")) > 0 and rid in tt_rules
            ]
            rewards = [
                iid
                for i in range(4)
                if (iid := as_int(row, f"ItemPossibleReward{i}")) in valid_items
            ]
            quests = [
                qid
                for i in range(3)
                if (qid := as_int(row, f"PreviousQuest{i}")) >= 65536
            ]
            if not fixed and not variable and not rewards:
                continue
            entry: dict = {
                "id": tid,
                "fee": as_int(row, "Fee"),
                "rules": rules,
                "usesRegionalRules": as_flag(row, "UsesRegionalRules"),
                "fixedCards": fixed,
                "variableCards": variable,
                "rewards": rewards,
            }
            st = as_int(row, "StartTime")
            et = as_int(row, "EndTime")
            if st or et:
                entry["startTime"] = st
                entry["endTime"] = et
            if quests:
                entry["quests"] = quests
            triple_triad[tid] = entry

    satisfaction_by_npc: dict[int, dict] = {}
    if (csv_dir / "SatisfactionNpc.csv").is_file():
        for row in sheet(csv_dir / "SatisfactionNpc.csv"):
            sid = as_int(row, "#")
            npc_id = as_int(row, "Npc")
            if sid > 0 and npc_id > 0:
                satisfaction_by_npc[npc_id] = {
                    "id": sid,
                    "level": as_int(row, "LevelUnlock"),
                    "deliveriesPerWeek": as_int(row, "DeliveriesPerWeek"),
                    "questRequired": as_int(row, "QuestRequired"),
                }

    place_names: dict[int, str] = {}
    if (csv_dir / "PlaceName.csv").is_file():
        for row in sheet(csv_dir / "PlaceName.csv"):
            pid = as_int(row, "#")
            nm = row.get("Name", "").strip()
            if pid > 0 and nm:
                place_names[pid] = nm

    npc_locs, _ = _load_npc_locations(csv_dir)
    handler_edges = load_handler_edges(csv_dir) if triple_triad else {}
    shop_ids = shop_npc_ids or set()
    quest_ids = quest_npc_ids or set()
    leve_ids = leve_npc_ids or set()

    def _resolve_triple_triad(roots: list[int]) -> dict | None:
        if not triple_triad or not roots:
            return None
        for rid in roots:
            if rid in triple_triad:
                return triple_triad[rid]
        if not handler_edges:
            return None
        stack = list(roots)
        visited: set[int] = set()
        while stack:
            cur = stack.pop()
            if cur in visited:
                continue
            visited.add(cur)
            if cur in triple_triad:
                return triple_triad[cur]
            for nxt, _, _ in handler_edges.get(cur, ()):
                if nxt not in visited:
                    stack.append(nxt)
        return None

    # 3. Scan ENpcBase once and merge with ENpcResident.
    npcs_out: list[dict] = []
    locations_out: list[tuple[int, int, int, float, float, int]] = []
    used_map_ids: set[int] = set()
    used_places: dict[str, str] = {}

    for row in sheet(base_path):
        nid = as_int(row, "#")
        if nid not in residents:
            continue
        name, title, map_icon = residents[nid]

        mc_id = as_int(row, "ModelChara")
        mc = model_chara.get(mc_id)
        is_humanoid = (mc is not None and mc[0] == 1) or (mc is None and mc_id == 0)

        race = as_int(row, "Race")
        tribe = as_int(row, "Tribe")
        gender = as_int(row, "Gender")
        body_type = as_int(row, "BodyType")
        try:
            scale = float(row.get("Scale", "1") or "1")
        except ValueError:
            scale = 1.0

        customize = (
            [as_int(row, col) for col in CUSTOMIZE_COLS]
            if is_humanoid and race > 0
            else None
        )
        ne_id = as_int(row, "NpcEquip")
        equip = _merge_equip(row, npc_equips.get(ne_id) if ne_id > 0 else None)

        balloon_id = as_int(row, "Balloon")
        balloon = balloons.get(balloon_id, "") if balloon_id > 0 else ""

        tt_entry = None
        if triple_triad:
            roots = [val for i in range(32) if (val := as_int(row, f"ENpcData{i}")) > 0]
            tt_entry = _resolve_triple_triad(roots)

        sat_entry = satisfaction_by_npc.get(nid)

        locs = sorted(npc_locs.get(nid, ()))
        for pos, (mid, pid, mx, my) in enumerate(locs):
            locations_out.append((nid, mid, pid, mx, my, pos))
            used_map_ids.add(mid)
            if pid in place_names:
                used_places[str(pid)] = place_names[pid]

        flags = 0
        if locs:
            flags |= FLAG_HAS_LOCATION
        if nid in shop_ids:
            flags |= FLAG_HAS_SHOP
        if nid in quest_ids:
            flags |= FLAG_HAS_QUEST
        if tt_entry is not None:
            flags |= FLAG_HAS_TRIPLE_TRIAD
        if sat_entry is not None:
            flags |= FLAG_HAS_SATISFACTION
        if is_humanoid:
            flags |= FLAG_IS_HUMANOID
        if nid in leve_ids:
            flags |= FLAG_HAS_LEVE

        npcs_out.append({
            "id": nid,
            "name": name,
            "title": title,
            "mapIcon": map_icon,
            "race": race,
            "tribe": tribe,
            "gender": gender,
            "bodyType": body_type,
            "scale": scale,
            "modelChara": mc,
            "customize": customize,
            "equip": equip,
            "balloon": balloon,
            "tripleTriad": tt_entry,
            "satisfaction": sat_entry,
            "flags": flags,
        })

    npcs_out.sort(key=lambda r: r["id"])
    return {
        "npcs": npcs_out,
        "locations": locations_out,
        "mapIds": used_map_ids,
        "lookups": {
            "races": races,
            "tribes": tribes,
            "places": used_places,
        },
    }


def build_triple_triad_relations(
    csv_dir: Path,
    raw_by_id: dict[int, dict[str, str]],
    actions: dict[int, ActionRow],
    npcs_doc: dict | None,
    *,
    duty_ids: set[int] | None = None,
    shop_source_items: set[int] | None = None,
    ach_source_pairs: set[tuple[int, int]] | None = None,
) -> dict:
    """Build deduplicated ``item_relations`` (kind='triple_triad') from NPC duels and TripleTriadCardResident."""
    csv_dir = Path(csv_dir)
    valid_items = set(raw_by_id)
    valid_duties = duty_ids or set()
    covered_shops = shop_source_items or set()
    covered_achs = ach_source_pairs or set()

    # Track per-item (role, target_id, meta_json) in deterministic order.
    per_item: dict[int, list[tuple[str, int, str | None]]] = defaultdict(list)
    seen_entries: set[tuple[int, str, int]] = set()
    emitted_duels: set[tuple[int, int]] = set()

    def add_rel(item_id: int, role: str, target_id: int, meta: dict | None = None) -> None:
        key = (item_id, role, target_id)
        if key in seen_entries:
            return
        seen_entries.add(key)
        per_item[item_id].append((role, target_id, compact_json(meta) if meta else None))

    # 1. NPC duel rewards already linked to named NPCs.
    if npcs_doc is not None:
        for npc in npcs_doc.get("npcs", ()):
            tt = npc.get("tripleTriad")
            if not tt:
                continue
            npc_id = int(npc["id"])
            for iid in tt.get("rewards", ()):
                iid_int = int(iid)
                if iid_int in valid_items:
                    emitted_duels.add((iid_int, npc_id))
                    add_rel(iid_int, "npc_duel", npc_id)

    # 2. TripleTriadCardResident.csv official acquisition mapping across all cards.
    used_places: dict[str, str] = {}
    res_path = csv_dir / "TripleTriadCardResident.csv"
    if res_path.is_file() and actions:
        card_to_item: dict[int, int] = {}
        for iid, row in raw_by_id.items():
            act = actions.get(as_int(row, "ItemAction"))
            if act and act.kind == 3357 and act.data[0] > 0:
                card_to_item[act.data[0]] = iid

        fate_names: dict[int, str] = {}
        if (csv_dir / "Fate.csv").is_file():
            for row in sheet(csv_dir / "Fate.csv"):
                fid = as_int(row, "#")
                nm = row.get("Name", "").strip()
                if fid > 0 and nm:
                    fate_names[fid] = nm

        comp_names: dict[int, str] = {}
        if (csv_dir / "TripleTriadCompetition.csv").is_file():
            for row in sheet(csv_dir / "TripleTriadCompetition.csv"):
                cid = as_int(row, "#")
                nm = row.get("Name", "").strip()
                if cid > 0 and nm:
                    comp_names[cid] = nm

        place_names: dict[int, str] = {}
        if (csv_dir / "PlaceName.csv").is_file():
            for row in sheet(csv_dir / "PlaceName.csv"):
                pid = as_int(row, "#")
                nm = row.get("Name", "").strip()
                if pid > 0 and nm:
                    place_names[pid] = nm

        terr_place: dict[int, int] = {}
        if (csv_dir / "TerritoryType.csv").is_file():
            for row in sheet(csv_dir / "TerritoryType.csv"):
                tid = as_int(row, "#")
                pid = as_int(row, "PlaceName")
                if tid > 0 and pid > 0:
                    terr_place[tid] = pid

        for row in sheet(res_path):
            cid = as_int(row, "#")
            item_id = card_to_item.get(cid)
            if not item_id:
                continue
            atype = as_int(row, "AcquisitionType")
            acq = as_int(row, "Acquisition")
            loc = as_int(row, "Location")
            quest_id = as_int(row, "Quest")

            if atype in (2, 3, 12, 14):
                if acq > 0 and (not valid_duties or acq in valid_duties):
                    add_rel(item_id, "duty", acq)
                elif acq > 0:
                    add_rel(item_id, "other", acq, {"acquisitionType": atype})
            elif atype == 6:
                if acq > 0 and (item_id, acq) not in emitted_duels:
                    add_rel(item_id, "npc_duel", acq)
            elif atype == 10:
                if acq > 0 and item_id not in covered_shops:
                    add_rel(item_id, "npc_buy", acq)
            elif atype == 8:
                if acq in valid_items:
                    add_rel(item_id, "card_pack", acq)
            elif atype == 9:
                if acq in valid_items:
                    add_rel(item_id, "treasure", acq)
            elif atype == 11:
                if acq > 0 and (item_id, acq) not in covered_achs:
                    add_rel(item_id, "achievement", acq)
            elif atype == 4:
                meta: dict = {}
                if acq in fate_names:
                    meta["fateName"] = fate_names[acq]
                if loc > 0 and (not valid_duties or loc in valid_duties):
                    meta["dutyId"] = loc
                add_rel(item_id, "fate", acq, meta or None)
            elif atype == 5:
                meta = {}
                if acq in fate_names:
                    meta["fateName"] = fate_names[acq]
                pid = terr_place.get(loc, 0)
                if pid > 0:
                    meta["placeId"] = pid
                    if pid in place_names:
                        used_places[str(pid)] = place_names[pid]
                add_rel(item_id, "fate", acq, meta or None)
            elif atype == 7:
                meta = {}
                if acq in comp_names:
                    meta["competition"] = comp_names[acq]
                add_rel(item_id, "tournament", acq, meta or None)
            elif atype == 1:
                add_rel(item_id, "default", quest_id, {"note": "解锁九宫幻卡初始赠送"})
            elif atype > 0:
                add_rel(item_id, "other", acq, {"acquisitionType": atype})

    role_order = {
        "duty": 0,
        "npc_duel": 1,
        "npc_buy": 2,
        "card_pack": 3,
        "treasure": 4,
        "achievement": 5,
        "fate": 6,
        "tournament": 7,
        "default": 8,
        "other": 9,
    }
    relations: list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]] = []
    for item_id in sorted(per_item):
        entries = sorted(per_item[item_id], key=lambda e: (role_order.get(e[0], 99), e[1]))
        for pos, (role, target_id, meta_json) in enumerate(entries):
            relations.append((item_id, "source", "triple_triad", target_id, role, 1, 0, None, pos, meta_json))

    return {
        "relations": relations,
        "places": used_places,
    }
