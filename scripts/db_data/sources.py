"""Extract gathering, fishing, retainer venture, company craft, and leve data from EXDSchema CSVs."""

from __future__ import annotations

from collections import defaultdict
from pathlib import Path
import re

from .csv_io import as_flag, as_int, find_col, raw_rows, sheet
from .schema import compact_json

# Offset applied to SpearfishingNotebook.# IDs inside the unified `fishing_spots` table
# so they never collide with FishingSpot.# IDs (max ~10,300).
SPEARFISHING_SPOT_OFFSET = 100000

GATHERING_TYPE_ROLES = {
    0: "mining",
    1: "quarrying",
    2: "logging",
    3: "harvesting",
}

# Ocean fishing TerritoryType (The Endeavor).
OCEAN_FISHING_TERRITORIES = frozenset((900, 1163))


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


def _load_places(csv_dir: Path) -> dict[int, str]:
    path = csv_dir / "PlaceName.csv"
    if not path.is_file():
        return {}
    out: dict[int, str] = {}
    for row in sheet(path):
        pid = as_int(row, "#")
        name = row.get("Name", "").strip()
        if pid > 0 and name:
            out[pid] = name
    return out


def _load_territory_maps(csv_dir: Path) -> tuple[dict[int, int], dict[int, tuple[float, float, float, int, str]]]:
    """Return (territory_id -> map_id, map_id -> (size_factor, offset_x, offset_y, place_id, tex_id))."""
    tt_map: dict[int, int] = {}
    tt_path = csv_dir / "TerritoryType.csv"
    if tt_path.is_file():
        for row in sheet(tt_path):
            tid = as_int(row, "#")
            mid = as_int(row, "Map")
            if tid > 0 and mid > 0:
                tt_map[tid] = mid

    maps: dict[int, tuple[float, float, float, int, str]] = {}
    map_path = csv_dir / "Map.csv"
    if map_path.is_file():
        hdr, rows = raw_rows(map_path)
        if hdr and rows:
            mh = {name: i for i, name in enumerate(hdr) if name}
            id_i = find_col(mh, "Id", default=7)
            sf_i = find_col(mh, "SizeFactor", default=8)
            ox_i = find_col(mh, "OffsetX", default=9)
            oy_i = find_col(mh, "OffsetY", default=10)
            place_i = find_col(mh, "PlaceName", default=12)
            for r in rows:
                mid = _row_int(r, 0)
                sf = _row_int(r, sf_i)
                if mid <= 0 or sf <= 0:
                    continue
                tex_id = r[id_i].strip() if 0 <= id_i < len(r) else ""
                if tex_id == "default/00":
                    tex_id = ""
                maps[mid] = (
                    float(sf),
                    float(_row_int(r, ox_i)),
                    float(_row_int(r, oy_i)),
                    _row_int(r, place_i),
                    tex_id,
                )
    return tt_map, maps


def _world_to_map(ex: float, ey: float, sf: float, ox: float, oy: float) -> tuple[float, float] | None:
    """Convert 3D world (X, Z/Y) coordinates to in-game map coordinates (1.0 .. 45.0)."""
    if sf <= 0:
        return None
    c = sf / 100.0
    mx = round((41.0 / c) * (((ex + ox) * c + 1024.0) / 2048.0) + 1.0, 1)
    my = round((41.0 / c) * (((ey + oy) * c + 1024.0) / 2048.0) + 1.0, 1)
    if 1.0 <= mx <= 45.0 and 1.0 <= my <= 45.0:
        return mx, my
    return None


def _pixel_to_map(px: int, py: int, sf: float) -> tuple[float, float] | None:
    """Convert 2048-scale map pixel coordinates (FishingSpot / SpearfishingNotebook) to in-game coordinates."""
    if sf <= 0 or (px == 0 and py == 0):
        return None
    c = sf / 100.0
    mx = round((41.0 / c) * (px / 2048.0) + 1.0, 1)
    my = round((41.0 / c) * (py / 2048.0) + 1.0, 1)
    if 1.0 <= mx <= 45.0 and 1.0 <= my <= 45.0:
        return mx, my
    return None


def _format_hhmm(hhmm: int) -> str:
    mins = ((hhmm // 100) * 60 + (hhmm % 100)) % 1440
    return f"{mins // 60:02d}:{mins % 60:02d}"


def _load_item_level_table(csv_dir: Path) -> dict[int, tuple[int, int]]:
    path = csv_dir / "GatheringItemLevelConvertTable.csv"
    if not path.is_file():
        return {}
    out: dict[int, tuple[int, int]] = {}
    for row in sheet(path):
        rid = as_int(row, "#")
        if rid > 0:
            out[rid] = (as_int(row, "GatheringItemLevel"), as_int(row, "Stars"))
    return out


def _load_subcategories(csv_dir: Path, valid_items: set[int]) -> dict[int, int]:
    """Map GatheringSubCategory.# -> folklore book Item ID (0 if none)."""
    path = csv_dir / "GatheringSubCategory.csv"
    if not path.is_file():
        return {}
    out: dict[int, int] = {}
    for row in sheet(path):
        sid = as_int(row, "#")
        item_id = as_int(row, "Item")
        if sid > 0 and item_id in valid_items:
            out[sid] = item_id
    return out


def build_gathering(
    csv_dir: Path,
    valid_items: set[int],
    valid_quests: set[int] | None = None,
) -> dict | None:
    """Build normalized ``gathering_points`` rows and ``source:gathering`` item_relations."""
    csv_dir = Path(csv_dir)
    gi_path = csv_dir / "GatheringItem.csv"
    if not gi_path.is_file():
        return None

    level_table = _load_item_level_table(csv_dir)
    subcats = _load_subcategories(csv_dir, valid_items)
    places = _load_places(csv_dir)
    tt_map, maps = _load_territory_maps(csv_dir)

    # GatheringItem.# -> metadata
    gi_by_id: dict[int, dict] = {}
    for row in sheet(gi_path):
        gid = as_int(row, "#")
        item_id = as_int(row, "Item")
        if gid <= 0 or item_id not in valid_items:
            continue
        lvl_id = as_int(row, "GatheringItemLevel")
        item_level, stars = level_table.get(lvl_id, (0, 0))
        req_quest = as_int(row, "RequiredQuest")
        if valid_quests is not None and req_quest not in valid_quests:
            req_quest = 0
        gi_by_id[gid] = {
            "itemId": item_id,
            "itemLevel": item_level,
            "stars": stars,
            "hidden": as_flag(row, "IsHidden"),
            "quest": req_quest,
            "perception": as_int(row, "PerceptionReq"),
        }

    # GatheringRarePopTimeTable.# -> [[start, end], ...]
    rare_windows: dict[int, list[list[str]]] = {}
    rare_path = csv_dir / "GatheringRarePopTimeTable.csv"
    if rare_path.is_file():
        for row in sheet(rare_path):
            rid = as_int(row, "#")
            if rid <= 0:
                continue
            windows: list[list[str]] = []
            for i in range(3):
                st = as_int(row, f"StartTime{i}", 65535)
                du = as_int(row, f"Duration{i}", 0)
                if st != 65535 and du > 0:
                    start_min = ((st // 100) * 60 + (st % 100)) % 1440
                    dur_min = (du // 100) * 60 + (du % 100)
                    end_min = (start_min + dur_min) % 1440
                    pair = [
                        f"{start_min // 60:02d}:{start_min % 60:02d}",
                        f"{end_min // 60:02d}:{end_min % 60:02d}",
                    ]
                    if pair not in windows:
                        windows.append(pair)
            if windows:
                rare_windows[rid] = windows

    # GatheringPointTransient.# -> timed dict
    gp_timed: dict[int, dict] = {}
    gpt_path = csv_dir / "GatheringPointTransient.csv"
    if gpt_path.is_file():
        for row in sheet(gpt_path):
            gpid = as_int(row, "#")
            if gpid <= 0:
                continue
            rare_id = as_int(row, "GatheringRarePopTimeTable")
            if rare_id > 0 and rare_id in rare_windows:
                gp_timed[gpid] = {"kind": "rare", "windows": rare_windows[rare_id]}
                continue
            es = as_int(row, "EphemeralStartTime", 65535)
            ee = as_int(row, "EphemeralEndTime", 65535)
            if es != 65535 and ee != 65535 and not (es == 0 and ee == 0):
                gp_timed[gpid] = {
                    "kind": "ephemeral",
                    "windows": [[_format_hhmm(es), _format_hhmm(ee)]],
                }

    # ExportedGatheringPoint.# (keyed by GatheringPointBase.#) -> (x, y, radius)
    egp_by_gpb: dict[int, tuple[float, float, int]] = {}
    egp_path = csv_dir / "ExportedGatheringPoint.csv"
    if egp_path.is_file():
        for row in sheet(egp_path):
            gpb_id = as_int(row, "#")
            if gpb_id <= 0:
                continue
            try:
                ex = float(row.get("X", "") or 0)
                ey = float(row.get("Y", "") or 0)
            except ValueError:
                continue
            egp_by_gpb[gpb_id] = (ex, ey, as_int(row, "Radius"))

    # GatheringPoint -> canonical info per GatheringPointBase.#
    # Prefer rows with TerritoryType > 1 (TerritoryType == 1 is an empty placeholder).
    gp_info_by_gpb: dict[int, tuple[int, int, int, int, dict | None]] = {}
    gp_path = csv_dir / "GatheringPoint.csv"
    if gp_path.is_file():
        for row in sheet(gp_path):
            gp_id = as_int(row, "#")
            gpb_id = as_int(row, "GatheringPointBase")
            if gpb_id <= 0:
                continue
            tt_id = as_int(row, "TerritoryType")
            place_id = as_int(row, "PlaceName")
            subcat_id = as_int(row, "GatheringSubCategory")
            node_type = as_int(row, "Type")
            timed = gp_timed.get(gp_id)
            existing = gp_info_by_gpb.get(gpb_id)
            if existing is None:
                gp_info_by_gpb[gpb_id] = (node_type, tt_id, place_id, subcat_id, timed)
            else:
                # Replace dummy TerritoryType <= 1 with a real location, or enrich missing fields.
                ex_type, ex_tt, ex_place, ex_sub, ex_timed = existing
                if ex_tt <= 1 and tt_id > 1:
                    gp_info_by_gpb[gpb_id] = (node_type, tt_id, place_id, subcat_id or ex_sub, timed or ex_timed)
                elif tt_id > 1 and (not ex_timed and timed or not ex_sub and subcat_id or not ex_place and place_id):
                    gp_info_by_gpb[gpb_id] = (
                        ex_type or node_type,
                        ex_tt,
                        ex_place or place_id,
                        ex_sub or subcat_id,
                        ex_timed or timed,
                    )

    points: list[dict] = []
    relations_by_item: dict[int, list[tuple[int, str, int | None, dict | None]]] = defaultdict(list)
    seen_item_gpb: set[tuple[int, int]] = set()
    linked_items: set[int] = set()
    used_places: dict[str, str] = {}
    map_ids: set[int] = set()

    gpb_path = csv_dir / "GatheringPointBase.csv"
    if gpb_path.is_file():
        for row in sheet(gpb_path):
            gpb_id = as_int(row, "#")
            gtype = as_int(row, "GatheringType", -1)
            if gpb_id <= 0 or gtype not in GATHERING_TYPE_ROLES:
                continue
            glevel = as_int(row, "GatheringLevel")
            slot_gis: list[dict] = []
            for slot in range(8):
                gi_id = as_int(row, f"Item{slot}")
                if gi_id > 0 and gi_id in gi_by_id:
                    slot_gis.append(gi_by_id[gi_id])
            if not slot_gis:
                continue

            node_type, tt_id, place_id, subcat_id, timed = gp_info_by_gpb.get(gpb_id, (0, 0, 0, 0, None))
            if tt_id <= 1:
                tt_id = 0
            map_id = tt_map.get(tt_id, 0) if tt_id > 0 else 0
            zone_place_id = 0
            map_x: float | None = None
            map_y: float | None = None
            radius = 0
            if map_id > 0 and map_id in maps:
                sf, ox, oy, m_place_id, tex_id = maps[map_id]
                zone_place_id = m_place_id
                if not place_id:
                    place_id = zone_place_id
                egp = egp_by_gpb.get(gpb_id)
                if egp is not None:
                    ex, ey, radius = egp
                    if tex_id:
                        coords = _world_to_map(ex, ey, sf, ox, oy)
                        if coords is not None:
                            map_x, map_y = coords
                            map_ids.add(map_id)
            for pid in (place_id, zone_place_id):
                if pid > 0 and pid in places:
                    used_places[str(pid)] = places[pid]

            folklore_item_id = subcats.get(subcat_id, 0)
            points.append({
                "id": gpb_id,
                "gatheringType": gtype,
                "level": glevel,
                "mapId": map_id,
                "territoryId": tt_id,
                "placeId": place_id,
                "zonePlaceId": zone_place_id,
                "mapX": map_x,
                "mapY": map_y,
                "radius": radius,
                "folkloreItemId": folklore_item_id,
                "nodeType": node_type,
                "timed": timed,
            })

            role = GATHERING_TYPE_ROLES[gtype]
            for gi in slot_gis:
                iid = gi["itemId"]
                linked_items.add(iid)
                if (iid, gpb_id) in seen_item_gpb:
                    continue
                seen_item_gpb.add((iid, gpb_id))
                meta: dict = {}
                if gi["itemLevel"] > 0:
                    meta["itemLevel"] = gi["itemLevel"]
                if gi["stars"] > 0:
                    meta["stars"] = gi["stars"]
                if gi["hidden"]:
                    meta["hidden"] = 1
                if gi["quest"] > 0:
                    meta["quest"] = gi["quest"]
                if gi["perception"] > 0:
                    meta["perception"] = gi["perception"]
                relations_by_item[iid].append((gpb_id, role, map_id if map_id > 0 else None, meta or None))

    # Orphan GatheringItems (not referenced by any GatheringPointBase 0..3, e.g. seeds/maps/pigments).
    orphan_best: dict[int, dict] = {}
    for gi in gi_by_id.values():
        iid = gi["itemId"]
        if iid in linked_items:
            continue
        prev = orphan_best.get(iid)
        if prev is None or gi["itemLevel"] > prev["itemLevel"]:
            orphan_best[iid] = gi

    for iid, gi in orphan_best.items():
        meta = {}
        if gi["itemLevel"] > 0:
            meta["itemLevel"] = gi["itemLevel"]
        if gi["stars"] > 0:
            meta["stars"] = gi["stars"]
        if gi["hidden"]:
            meta["hidden"] = 1
        if gi["quest"] > 0:
            meta["quest"] = gi["quest"]
        relations_by_item[iid].append((0, "orphan", None, meta or None))

    points.sort(key=lambda p: p["id"])
    relations: list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]] = []
    for iid in sorted(relations_by_item):
        for pos, (target_id, role, group_id, meta) in enumerate(relations_by_item[iid]):
            relations.append((
                iid, "source", "gathering", target_id, role, 1, 0,
                group_id, pos, compact_json(meta) if meta else None,
            ))

    return {
        "points": points,
        "relations": relations,
        "mapIds": map_ids,
        "places": used_places,
    }


def build_fishing(
    csv_dir: Path,
    valid_items: set[int],
) -> dict | None:
    """Build normalized ``fishing_spots`` (regular, ocean, spearfishing) and ``source:fishing`` edges."""
    csv_dir = Path(csv_dir)
    fp_path = csv_dir / "FishParameter.csv"
    sp_path = csv_dir / "SpearfishingItem.csv"
    if not fp_path.is_file() and not sp_path.is_file():
        return None

    level_table = _load_item_level_table(csv_dir)
    subcats = _load_subcategories(csv_dir, valid_items)
    places = _load_places(csv_dir)
    tt_map, maps = _load_territory_maps(csv_dir)

    ikd_fp_ids: set[int] = set()
    ikd_path = csv_dir / "IKDFishParam.csv"
    if ikd_path.is_file():
        for row in sheet(ikd_path):
            fpid = as_int(row, "Fish")
            if fpid > 0:
                ikd_fp_ids.add(fpid)

    fni_by_item: dict[int, tuple[int, int, int]] = {}
    fni_path = csv_dir / "FishingNoteInfo.csv"
    if fni_path.is_file():
        for row in sheet(fni_path):
            iid = as_int(row, "Item")
            if iid in valid_items:
                fni_by_item[iid] = (
                    as_int(row, "TimeRestriction"),
                    as_int(row, "WeatherRestriction"),
                    as_int(row, "SpecialConditions"),
                )

    spots: list[dict] = []
    valid_spot_ids: set[int] = set()
    spot_map_id: dict[int, int] = {}
    spot_items: dict[int, list[int]] = defaultdict(list)  # item_id -> [spot_id, ...]
    used_places: dict[str, str] = {}
    map_ids: set[int] = set()

    # 1. FishingSpot.csv (regular + ocean fishing spots)
    fs_path = csv_dir / "FishingSpot.csv"
    if fs_path.is_file():
        for row in sheet(fs_path):
            sid = as_int(row, "#")
            place_id = as_int(row, "PlaceName")
            if sid <= 0 or place_id <= 0:
                continue
            name = places.get(place_id, "").strip()
            if not name:
                continue
            tt_id = as_int(row, "TerritoryType")
            map_id = tt_map.get(tt_id, 0) if tt_id > 0 else 0
            zone_place_id = 0
            map_x: float | None = None
            map_y: float | None = None
            if map_id > 0 and map_id in maps:
                sf, _, _, m_place_id, tex_id = maps[map_id]
                zone_place_id = m_place_id
                if tex_id:
                    coords = _pixel_to_map(as_int(row, "X"), as_int(row, "Z"), sf)
                    if coords is not None:
                        map_x, map_y = coords
                        map_ids.add(map_id)
            for pid in (place_id, zone_place_id):
                if pid > 0 and pid in places:
                    used_places[str(pid)] = places[pid]

            kind = "ocean" if tt_id in OCEAN_FISHING_TERRITORIES else "spot"
            spots.append({
                "id": sid,
                "kind": kind,
                "name": name,
                "level": as_int(row, "GatheringLevel"),
                "category": as_int(row, "FishingSpotCategory"),
                "mapId": map_id,
                "territoryId": tt_id,
                "placeId": place_id,
                "zonePlaceId": zone_place_id,
                "mapX": map_x,
                "mapY": map_y,
                "radius": as_int(row, "Radius"),
                "isShadow": 0,
            })
            valid_spot_ids.add(sid)
            spot_map_id[sid] = map_id
            for slot in range(10):
                iid = as_int(row, f"Item{slot}")
                if iid in valid_items and sid not in spot_items[iid]:
                    spot_items[iid].append(sid)

    # 2. SpearfishingNotebook.csv (spearfishing nodes; row # = 0 is valid!)
    sn_by_raw_id: dict[int, int] = {}  # notebook_id -> spot_id (with offset)
    sn_by_gpb: dict[int, list[int]] = defaultdict(list)
    sn_path = csv_dir / "SpearfishingNotebook.csv"
    if sn_path.is_file():
        for row in sheet(sn_path):
            raw_id_str = row.get("#", "").strip()
            if not raw_id_str or not raw_id_str.isdigit():
                continue
            nb_id = int(raw_id_str)
            tt_id = as_int(row, "TerritoryType")
            place_id = as_int(row, "PlaceName")
            if tt_id <= 0 or place_id <= 0:
                continue
            name = places.get(place_id, "").strip()
            if not name:
                continue
            sid = SPEARFISHING_SPOT_OFFSET + nb_id
            map_id = tt_map.get(tt_id, 0)
            zone_place_id = 0
            map_x: float | None = None
            map_y: float | None = None
            if map_id > 0 and map_id in maps:
                sf, _, _, m_place_id, tex_id = maps[map_id]
                zone_place_id = m_place_id
                if tex_id:
                    coords = _pixel_to_map(as_int(row, "X"), as_int(row, "Y"), sf)
                    if coords is not None:
                        map_x, map_y = coords
                        map_ids.add(map_id)
            for pid in (place_id, zone_place_id):
                if pid > 0 and pid in places:
                    used_places[str(pid)] = places[pid]

            spots.append({
                "id": sid,
                "kind": "spear",
                "name": name,
                "level": as_int(row, "GatheringLevel"),
                "category": 0,
                "mapId": map_id,
                "territoryId": tt_id,
                "placeId": place_id,
                "zonePlaceId": zone_place_id,
                "mapX": map_x,
                "mapY": map_y,
                "radius": as_int(row, "Radius"),
                "isShadow": 1 if as_flag(row, "IsShadowNode") else 0,
            })
            valid_spot_ids.add(sid)
            spot_map_id[sid] = map_id
            sn_by_raw_id[nb_id] = sid
            gpb_id = as_int(row, "GatheringPointBase")
            if gpb_id > 0:
                sn_by_gpb[gpb_id].append(sid)

    # Link SpearfishingItem.# -> GatheringPointBase(GatheringType 4/5) -> SpearfishingNotebook
    spear_gpb_spots: dict[int, list[int]] = defaultdict(list)
    gpb_path = csv_dir / "GatheringPointBase.csv"
    if gpb_path.is_file() and sn_by_gpb:
        for row in sheet(gpb_path):
            gpb_id = as_int(row, "#")
            gtype = as_int(row, "GatheringType", -1)
            if gtype not in (4, 5) or gpb_id not in sn_by_gpb:
                continue
            for slot in range(8):
                sp_id = as_int(row, f"Item{slot}")
                if sp_id > 0:
                    for sid in sn_by_gpb[gpb_id]:
                        if sid not in spear_gpb_spots[sp_id]:
                            spear_gpb_spots[sp_id].append(sid)

    def _build_fish_meta(
        iid: int,
        lvl_id: int,
        subcat_id: int,
        hidden: bool,
        ocean_stars: int = 0,
    ) -> dict | None:
        meta: dict = {}
        item_level, stars = level_table.get(lvl_id, (0, 0))
        if item_level > 0:
            meta["itemLevel"] = item_level
        if stars > 0:
            meta["stars"] = stars
        folklore = subcats.get(subcat_id, 0)
        if folklore > 0:
            meta["folklore"] = folklore
        if iid in fni_by_item:
            time_r, weather_r, spec_c = fni_by_item[iid]
            if time_r > 0:
                meta["timeRestr"] = time_r
            if weather_r > 0:
                meta["weatherRestr"] = weather_r
            if spec_c > 0:
                meta["specCond"] = spec_c
        if ocean_stars > 0:
            meta["oceanStars"] = ocean_stars
        if hidden:
            meta["hidden"] = 1
        return meta or None

    relations_by_item: dict[int, list[tuple[int, str, int | None, dict | None]]] = defaultdict(list)
    seen_edges: set[tuple[int, str, int]] = set()

    # 3. FishParameter.csv (regular & ocean fish)
    if fp_path.is_file():
        for row in sheet(fp_path):
            fp_id = as_int(row, "#")
            iid = as_int(row, "Item")
            if fp_id <= 0 or iid not in valid_items:
                continue
            role = "ocean" if fp_id in ikd_fp_ids else "spot"
            meta = _build_fish_meta(
                iid,
                as_int(row, "GatheringItemLevel"),
                as_int(row, "GatheringSubCategory"),
                as_flag(row, "IsHidden"),
                ocean_stars=as_int(row, "OceanStars"),
            )
            linked_spots: list[int] = list(spot_items.get(iid, ()))
            primary_spot = as_int(row, "FishingSpot")
            if primary_spot in valid_spot_ids and primary_spot not in linked_spots:
                linked_spots.insert(0, primary_spot)
            if linked_spots:
                for sid in linked_spots:
                    edge_key = (iid, role, sid)
                    if edge_key in seen_edges:
                        continue
                    seen_edges.add(edge_key)
                    mid = spot_map_id.get(sid, 0)
                    relations_by_item[iid].append((sid, role, mid if mid > 0 else None, meta))
            else:
                edge_key = (iid, role, 0)
                if edge_key not in seen_edges:
                    seen_edges.add(edge_key)
                    relations_by_item[iid].append((0, role, None, meta))

    # 4. SpearfishingItem.csv
    if sp_path.is_file():
        for row in sheet(sp_path):
            sp_id = as_int(row, "#")
            iid = as_int(row, "Item")
            if sp_id <= 0 or iid not in valid_items:
                continue
            meta = _build_fish_meta(
                iid,
                as_int(row, "GatheringItemLevel"),
                as_int(row, "GatheringSubCategory"),
                as_flag(row, "IsHidden"),
            )
            linked_spots = list(spear_gpb_spots.get(sp_id, ()))
            nb_raw = row.get("SpearfishingNotebook", "").strip()
            if nb_raw.isdigit():
                nb_id = int(nb_raw)
                if nb_id in sn_by_raw_id:
                    sid = sn_by_raw_id[nb_id]
                    if sid not in linked_spots:
                        linked_spots.insert(0, sid)
            if linked_spots:
                for sid in linked_spots:
                    edge_key = (iid, "spear", sid)
                    if edge_key in seen_edges:
                        continue
                    seen_edges.add(edge_key)
                    mid = spot_map_id.get(sid, 0)
                    relations_by_item[iid].append((sid, "spear", mid if mid > 0 else None, meta))
            else:
                edge_key = (iid, "spear", 0)
                if edge_key not in seen_edges:
                    seen_edges.add(edge_key)
                    relations_by_item[iid].append((0, "spear", None, meta))

    spots.sort(key=lambda s: s["id"])
    relations: list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]] = []
    for iid in sorted(relations_by_item):
        for pos, (target_id, role, group_id, meta) in enumerate(relations_by_item[iid]):
            relations.append((
                iid, "source", "fishing", target_id, role, 1, 0,
                group_id, pos, compact_json(meta) if meta else None,
            ))

    return {
        "spots": spots,
        "relations": relations,
        "mapIds": map_ids,
        "places": used_places,
    }


def build_retainer_tasks(
    csv_dir: Path,
    valid_items: set[int],
) -> dict | None:
    """Build normalized ``retainer_tasks`` (non-random ventures) and ``source:retainer`` edges."""
    csv_dir = Path(csv_dir)
    rt_path = csv_dir / "RetainerTask.csv"
    rtn_path = csv_dir / "RetainerTaskNormal.csv"
    if not rt_path.is_file() or not rtn_path.is_file():
        return None

    params: dict[int, dict[str, str]] = {}
    rtp_path = csv_dir / "RetainerTaskParameter.csv"
    if rtp_path.is_file():
        for row in sheet(rtp_path):
            pid = as_int(row, "#")
            if pid > 0:
                params[pid] = row

    normals: dict[int, tuple[int, list[int]]] = {}
    for row in sheet(rtn_path):
        nid = as_int(row, "#")
        iid = as_int(row, "Item")
        if nid <= 0 or iid not in valid_items:
            continue
        qtys = [as_int(row, f"Quantity{i}") for i in range(5)]
        if any(q > 0 for q in qtys):
            normals[nid] = (iid, qtys)

    tasks: list[dict] = []
    by_item: dict[int, list[tuple[int, int]]] = defaultdict(list)

    for row in sheet(rt_path):
        tid = as_int(row, "#")
        if tid <= 0 or as_flag(row, "IsRandom"):
            continue
        normal_id = as_int(row, "Task")
        if normal_id not in normals:
            continue
        item_id, qtys = normals[normal_id]
        job_cat = as_int(row, "ClassJobCategory")
        param_id = as_int(row, "RetainerTaskParameter")
        thresholds: dict | None = None
        if param_id in params:
            prow = params[param_id]
            if job_cat == 34:
                stat = "ilvl"
                vals = [as_int(prow, f"ItemLevelDoW{i}") for i in range(4)]
            elif job_cat == 19:
                stat = "perception"
                vals = [as_int(prow, f"PerceptionFSH{i}") for i in range(4)]
            else:
                stat = "perception"
                vals = [as_int(prow, f"PerceptionDoL{i}") for i in range(4)]
            if any(v > 0 for v in vals):
                thresholds = {"stat": stat, "values": vals}

        tasks.append({
            "id": tid,
            "itemId": item_id,
            "level": as_int(row, "RetainerLevel"),
            "jobCat": job_cat,
            "ventureCost": as_int(row, "VentureCost"),
            "durationMin": as_int(row, "MaxTimemin"),
            "experience": as_int(row, "Experience"),
            "reqIlvl": as_int(row, "RequiredItemLevel"),
            "reqGathering": as_int(row, "RequiredGathering"),
            "qtys": qtys,
            "thresholds": thresholds,
        })
        by_item[item_id].append((tid, max(qtys)))

    tasks.sort(key=lambda t: t["id"])
    relations: list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]] = []
    for iid in sorted(by_item):
        for pos, (tid, max_qty) in enumerate(sorted(by_item[iid])):
            relations.append((iid, "source", "retainer", tid, "venture", max_qty, 0, None, pos, None))

    return {
        "tasks": tasks,
        "relations": relations,
    }


def build_company_crafts(
    csv_dir: Path,
    valid_items: set[int],
) -> dict | None:
    """Build normalized ``company_crafts`` and bidirectional ``company_craft`` item_relations."""
    csv_dir = Path(csv_dir)
    seq_path = csv_dir / "CompanyCraftSequence.csv"
    part_path = csv_dir / "CompanyCraftPart.csv"
    proc_path = csv_dir / "CompanyCraftProcess.csv"
    sup_path = csv_dir / "CompanyCraftSupplyItem.csv"
    if not (seq_path.is_file() and part_path.is_file() and proc_path.is_file() and sup_path.is_file()):
        return None

    craft_types: dict[int, str] = {}
    if (csv_dir / "CompanyCraftType.csv").is_file():
        for row in sheet(csv_dir / "CompanyCraftType.csv"):
            cid = as_int(row, "#")
            name = row.get("Name", "").strip()
            if cid > 0 and name:
                craft_types[cid] = name

    draft_cats: dict[int, str] = {}
    if (csv_dir / "CompanyCraftDraftCategory.csv").is_file():
        for row in sheet(csv_dir / "CompanyCraftDraftCategory.csv"):
            raw_id = row.get("#", "").strip()
            name = row.get("Name", "").strip()
            if raw_id.isdigit() and name:
                draft_cats[int(raw_id)] = name

    # Note: CompanyCraftDraft.# = 0 is a valid row!
    drafts: dict[int, tuple[str, list[list[int]]]] = {}
    if (csv_dir / "CompanyCraftDraft.csv").is_file():
        for row in sheet(csv_dir / "CompanyCraftDraft.csv"):
            raw_id = row.get("#", "").strip()
            if not raw_id.isdigit():
                continue
            did = int(raw_id)
            name = row.get("Name", "").strip()
            req_items: list[list[int]] = []
            for i in range(3):
                iid = as_int(row, f"RequiredItem{i}")
                cnt = as_int(row, f"RequiredItemCount{i}")
                if iid in valid_items and cnt > 0:
                    req_items.append([iid, cnt])
            if name or req_items:
                drafts[did] = (name, req_items)

    supply_items: dict[int, int] = {}
    for row in sheet(sup_path):
        sid = as_int(row, "#")
        iid = as_int(row, "Item")
        if sid > 0 and iid in valid_items:
            supply_items[sid] = iid

    processes: dict[int, list[dict]] = {}
    for row in sheet(proc_path):
        pid = as_int(row, "#")
        if pid <= 0:
            continue
        mats: list[dict] = []
        for slot in range(12):
            sup_id = as_int(row, f"SupplyItem{slot}")
            set_qty = as_int(row, f"SetQuantity{slot}")
            sets_req = as_int(row, f"SetsRequired{slot}")
            if sup_id in supply_items and set_qty > 0 and sets_req > 0:
                mats.append({
                    "item": supply_items[sup_id],
                    "setQty": set_qty,
                    "sets": sets_req,
                    "total": set_qty * sets_req,
                })
        if mats:
            processes[pid] = mats

    parts_map: dict[int, tuple[str, list[list[dict]]]] = {}
    for row in sheet(part_path):
        pid = as_int(row, "#")
        if pid <= 0:
            continue
        ptype = craft_types.get(as_int(row, "CompanyCraftType"), "")
        procs: list[list[dict]] = []
        for i in range(3):
            proc_id = as_int(row, f"CompanyCraftProcess{i}")
            if proc_id in processes:
                procs.append(processes[proc_id])
        if procs:
            parts_map[pid] = (ptype, procs)

    crafts: list[dict] = []
    source_by_result: dict[int, list[int]] = defaultdict(list)
    use_by_mat: dict[int, list[tuple[int, int, str, int]]] = defaultdict(list)  # mat_id -> [(seq_id, result_id, role, qty)]

    for row in sheet(seq_path):
        seq_id = as_int(row, "#")
        result_id = as_int(row, "ResultItem")
        if seq_id <= 0 or result_id not in valid_items:
            continue

        seq_parts: list[dict] = []
        mat_totals: dict[int, int] = defaultdict(int)
        for i in range(8):
            part_id = as_int(row, f"CompanyCraftPart{i}")
            if part_id not in parts_map:
                continue
            ptype, procs = parts_map[part_id]
            seq_parts.append({"type": ptype, "processes": procs})
            for proc in procs:
                for m in proc:
                    mat_totals[m["item"]] += m["total"]
        if not seq_parts:
            continue

        draft_id = as_int(row, "CompanyCraftDraft", -1)
        draft_name = ""
        draft_items: list[list[int]] | None = None
        if draft_id >= 0 and draft_id in drafts:
            draft_name, req_items = drafts[draft_id]
            if req_items:
                draft_items = req_items

        crafts.append({
            "id": seq_id,
            "resultItemId": result_id,
            "craftType": craft_types.get(as_int(row, "CompanyCraftType"), ""),
            "draftCategory": draft_cats.get(as_int(row, "CompanyCraftDraftCategory", -1), ""),
            "draftId": draft_id,
            "draftName": draft_name,
            "draftItems": draft_items,
            "parts": seq_parts,
        })
        source_by_result[result_id].append(seq_id)
        for mat_id in sorted(mat_totals):
            use_by_mat[mat_id].append((seq_id, result_id, "material", mat_totals[mat_id]))
        if draft_items:
            for req_id, req_cnt in draft_items:
                use_by_mat[req_id].append((seq_id, result_id, "draft", req_cnt))

    crafts.sort(key=lambda c: c["id"])
    relations: list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]] = []
    for result_id in sorted(source_by_result):
        for pos, seq_id in enumerate(sorted(source_by_result[result_id])):
            relations.append((result_id, "source", "company_craft", seq_id, "product", 1, 0, None, pos, None))
    for mat_id in sorted(use_by_mat):
        for pos, (seq_id, result_id, role, qty) in enumerate(sorted(use_by_mat[mat_id])):
            relations.append((mat_id, "use", "company_craft", seq_id, role, qty, 0, result_id, pos, None))

    return {
        "crafts": crafts,
        "relations": relations,
    }


# Player-facing category derived from LeveAssignmentType.# (Fishing is CraftLeve underneath,
# but belongs to DoL / gathering for players).
LEVE_ASSIGNMENT_CATEGORY = {
    1: "battle",
    2: "gathering",
    3: "gathering",
    4: "gathering",
    5: "craft",
    6: "craft",
    7: "craft",
    8: "craft",
    9: "craft",
    10: "craft",
    11: "craft",
    12: "craft",
    13: "company",
    14: "company",
    15: "company",
}

LEVE_GC_BY_ASSIGNMENT = {
    13: (1, "黑涡团"),
    14: (2, "双蛇党"),
    15: (3, "恒辉队"),
}

GATHERING_LEVE_RULE_NAMES = {
    "GatheringLeveSearch": "采集确认",
    "GatheringLeveProcurance": "指定采集",
    "GatheringLeveSearchProcurance": "大量采集",
    "GatheringLeveExecution": "强行采集",
}

BATTLE_LEVE_RULE_NAMES = {
    "BattleLeveSweep": "讨伐",
    "BattleLeveDrop": "获得",
    "BattleLevePursuit": "追击",
    "BattleLeveConciliate": "怀柔",
    "BattleLeveSearch": "搜索",
    "BattleLeveDetect": "识破",
    "BattleLeveRound": "巡逻",
    "BattleLeveGuide": "引导",
    "BattleLeveOrb": "封印",
    "BattleLeveHunt": "引诱",
}

COMPANY_LEVE_RULE_NAMES = {
    "CompanyLeveProtection": "防卫",
    "CompanyLeveInterception": "迎击",
    "CompanyLevePenetration": "索敌",
    "CompanyLeveSummon": "歼敌",
}

_RE_LEVE_PAIRED_COLOR_TAG = re.compile(
    r"<(UIForeground|UIGlow|UIColor|color|edge)[^>]*>[^<]*</\1>",
    re.IGNORECASE,
)
_RE_LEVE_ANY_TAG = re.compile(r"<[^>]+>")


def _clean_leve_text(text: str) -> str:
    """Strip FFXIV SeString formatting tags (including hex payloads inside UIForeground/UIGlow)."""
    if not text:
        return ""
    cleaned = text.replace("\r\n", "\n").replace("\r", "\n")
    cleaned = _RE_LEVE_PAIRED_COLOR_TAG.sub("", cleaned)
    cleaned = _RE_LEVE_ANY_TAG.sub("", cleaned)
    lines = [line.strip() for line in cleaned.split("\n")]
    return "\n".join(line for line in lines if line).strip()


def _clean_leve_string(
    raw: str,
    bnpcs: list[str],
    event_items: list[str],
    *,
    is_company_protection: bool = False,
) -> str:
    """Render a LeveString.Objective template into readable Chinese."""
    if not raw:
        return ""
    text = raw.replace("\r\n", "\n").replace("\r", "\n")

    first_item = event_items[0] if event_items else ""
    first_bnpc = bnpcs[0] if bnpcs else ""

    # Handle <If(Equal(IntegerParameter(1),0))>A<Else/>B</If>
    def _if_zero(m: re.Match[str]) -> str:
        zero_branch, else_branch = m.group(1), m.group(2)
        return else_branch if first_item else zero_branch

    text = re.sub(
        r"<If\(Equal\(IntegerParameter\(1\),0\)\)>(.*?)<Else/>(.*?)</If>",
        _if_zero,
        text,
        flags=re.DOTALL,
    )
    # Handle <If(Equal(IntegerParameter(1),1))>A<Else/>B</If> (e.g. CompanyLeveRule#32 emote check)
    text = re.sub(
        r"<If\(Equal\(IntegerParameter\(1\),1\)\)>(.*?)<Else/>(.*?)</If>",
        r"\1/\2",
        text,
        flags=re.DOTALL,
    )
    # Handle <Sheet(EventItem,IntegerParameter(...),0)/>
    text = re.sub(
        r"<Sheet\(EventItem,[^>]+/>",
        first_item or "任务道具",
        text,
    )
    # Handle <Sheet(BNpcName,IntegerParameter(...),0)/>
    bnpc_replacement = "护卫目标" if is_company_protection else (first_bnpc or "目标")
    text = re.sub(
        r"<Sheet\(BNpcName,[^>]+/>",
        bnpc_replacement,
        text,
    )
    # Handle <Sheet(EObj,IntegerParameter(...),0)/>
    text = re.sub(r"<Sheet\(EObj,[^>]+/>", "目标地点", text)

    return _clean_leve_text(text)


def build_leves(
    csv_dir: Path,
    valid_items: set[int],
    *,
    hq_items: set[int] | None = None,
    fishing_spots: list[dict] | None = None,
    valid_quests: set[int] | None = None,
) -> dict | None:
    """Build v9 ``leves`` rows, lookups, and ``source:leve`` (rewards) + ``use:leve`` (CraftLeve turn-ins)."""
    csv_dir = Path(csv_dir)
    leve_path = csv_dir / "Leve.csv"
    if not leve_path.is_file():
        return None

    places = _load_places(csv_dir)
    tt_map, maps = _load_territory_maps(csv_dir)

    # TerritoryType.# -> ExVersion
    tt_expansion: dict[int, int] = {}
    tt_path = csv_dir / "TerritoryType.csv"
    if tt_path.is_file():
        for row in sheet(tt_path):
            tid = as_int(row, "#")
            if tid > 0:
                tt_expansion[tid] = as_int(row, "ExVersion")

    # Resolve CanBeHq set if caller did not pass it (e.g. standalone unit tests).
    if hq_items is None:
        hq_set: set[int] = set()
        item_path = csv_dir / "Item.csv"
        if item_path.is_file():
            for row in sheet(item_path):
                iid = as_int(row, "#")
                if iid in valid_items and as_flag(row, "CanBeHq"):
                    hq_set.add(iid)
    else:
        hq_set = hq_items

    # Index fishing_spots by id -> (map_id, map_x, map_y) for exact fishing leve coords (#1806 fix).
    spot_coords: dict[int, tuple[int, float | None, float | None]] = {}
    if fishing_spots:
        for sp in fishing_spots:
            sid = int(sp["id"])
            spot_coords[sid] = (int(sp.get("mapId") or 0), sp.get("mapX"), sp.get("mapY"))
    else:
        # Fallback direct read if fishing_spots wasn't passed (unit tests).
        if (csv_dir / "FishingSpot.csv").is_file():
            for row in sheet(csv_dir / "FishingSpot.csv"):
                sid = as_int(row, "#")
                tt_id = as_int(row, "TerritoryType")
                mid = tt_map.get(tt_id, 0) if tt_id > 0 else 0
                if sid > 0 and mid in maps:
                    sf, _, _, _, tex_id = maps[mid]
                    coords = _pixel_to_map(as_int(row, "X"), as_int(row, "Z"), sf) if tex_id else None
                    if coords is not None:
                        spot_coords[sid] = (mid, coords[0], coords[1])
        if (csv_dir / "SpearfishingNotebook.csv").is_file():
            for row in sheet(csv_dir / "SpearfishingNotebook.csv"):
                raw_id = row.get("#", "").strip()
                if not raw_id.isdigit():
                    continue
                sid = SPEARFISHING_SPOT_OFFSET + int(raw_id)
                tt_id = as_int(row, "TerritoryType")
                mid = tt_map.get(tt_id, 0) if tt_id > 0 else 0
                if mid in maps:
                    sf, _, _, _, tex_id = maps[mid]
                    coords = _pixel_to_map(as_int(row, "X"), as_int(row, "Y"), sf) if tex_id else None
                    if coords is not None:
                        spot_coords[sid] = (mid, coords[0], coords[1])

    # LeveAssignmentType.csv -> lookup + name
    assign_types: dict[int, str] = {}
    assign_type_lookup: dict[str, dict] = {}
    if (csv_dir / "LeveAssignmentType.csv").is_file():
        for row in sheet(csv_dir / "LeveAssignmentType.csv"):
            tid = as_int(row, "#")
            name = row.get("Name", "").strip()
            icon = as_int(row, "Icon")
            if tid > 0 and name:
                assign_types[tid] = name
                assign_type_lookup[str(tid)] = {
                    "name": name,
                    "icon": icon,
                    "category": LEVE_ASSIGNMENT_CATEGORY.get(tid, "craft"),
                }

    # Town.csv -> lookup + name
    town_names: dict[int, str] = {}
    town_lookup: dict[str, dict] = {}
    if (csv_dir / "Town.csv").is_file():
        for row in sheet(csv_dir / "Town.csv"):
            tid = as_int(row, "#")
            name = row.get("Name", "").strip()
            icon = as_int(row, "Icon")
            if tid > 0 and name:
                town_names[tid] = name
                town_lookup[str(tid)] = {"name": name, "icon": icon}

    # LeveClient.csv
    clients: dict[int, str] = {}
    if (csv_dir / "LeveClient.csv").is_file():
        for row in sheet(csv_dir / "LeveClient.csv"):
            cid = as_int(row, "#")
            name = row.get("Name", "").strip()
            if cid > 0 and name:
                clients[cid] = name

    # LeveVfx.csv -> Icon ID
    vfx_icons: dict[int, int] = {}
    if (csv_dir / "LeveVfx.csv").is_file():
        for row in sheet(csv_dir / "LeveVfx.csv"):
            vid = as_int(row, "#")
            icon = as_int(row, "Icon")
            if vid > 0 and icon > 0:
                vfx_icons[vid] = icon

    # LeveString.csv
    leve_strings: dict[int, str] = {}
    if (csv_dir / "LeveString.csv").is_file():
        for row in sheet(csv_dir / "LeveString.csv"):
            sid = as_int(row, "#")
            obj = row.get("Objective", "").strip()
            if sid > 0 and obj:
                leve_strings[sid] = obj

    # EventItem.csv (Singular) & BNpcName.csv (Singular)
    event_item_names: dict[int, str] = {}
    if (csv_dir / "EventItem.csv").is_file():
        for row in sheet(csv_dir / "EventItem.csv"):
            eid = as_int(row, "#")
            nm = row.get("Singular", "").strip()
            if eid > 0 and nm:
                event_item_names[eid] = nm

    bnpc_names: dict[int, str] = {}
    if (csv_dir / "BNpcName.csv").is_file():
        for row in sheet(csv_dir / "BNpcName.csv"):
            bid = as_int(row, "#")
            nm = row.get("Singular", "").strip()
            if bid > 0 and nm:
                bnpc_names[bid] = nm

    # GuildleveAssignment.csv -> (unknown0, quest0, gc_rank)
    gla_by_id: dict[int, tuple[int, int, int]] = {}
    if (csv_dir / "GuildleveAssignment.csv").is_file():
        for row in sheet(csv_dir / "GuildleveAssignment.csv"):
            gid = as_int(row, "#")
            if gid <= 0:
                continue
            q0 = as_int(row, "Quest0")
            if valid_quests is not None and q0 not in valid_quests:
                q0 = 0
            gla_by_id[gid] = (
                as_int(row, "Unknown0"),
                q0,
                as_int(row, "RequiredGrandCompanyRank"),
            )

    # ENpcBase.csv -> ENpcResident ID -> GuildleveAssignment ID
    npc_gla: dict[int, int] = {}
    if gla_by_id and (csv_dir / "ENpcBase.csv").is_file():
        for row in sheet(csv_dir / "ENpcBase.csv"):
            nid = as_int(row, "#")
            if nid <= 0:
                continue
            for i in range(32):
                val = as_int(row, f"ENpcData{i}")
                if val in gla_by_id:
                    npc_gla[nid] = val
                    break

    # Level.csv -> level_by_id[level_id] = (type, obj_id, map_id, territory_id, mx, my)
    # and gla_npc_loc[npc_id] = (map_id, mx, my, map_place_id)
    level_by_id: dict[int, tuple[int, int, int, int, float | None, float | None]] = {}
    gla_npc_loc: dict[int, tuple[int, float | None, float | None, int]] = {}
    level_path = csv_dir / "Level.csv"
    if level_path.is_file():
        lvl_hdr, lvl_rows = raw_rows(level_path)
        if lvl_hdr and lvl_rows:
            lh = {name: i for i, name in enumerate(lvl_hdr) if name}
            x_idx = find_col(lh, "X", default=1)
            z_idx = find_col(lh, "Z", default=3)
            type_idx = find_col(lh, "Type", default=6)
            obj_idx = find_col(lh, "Object", default=7)
            m_idx = find_col(lh, "Map", default=8)
            tt_idx = find_col(lh, "Territory", default=10)
            for r in lvl_rows:
                lvl_id = _row_int(r, 0)
                if lvl_id <= 0:
                    continue
                ltype = _row_int(r, type_idx)
                if ltype not in (8, 51):
                    continue
                obj_id = _row_int(r, obj_idx)
                mid = _row_int(r, m_idx)
                tt_id = _row_int(r, tt_idx)
                mx: float | None = None
                my: float | None = None
                m_place_id = 0
                if mid in maps:
                    sf, ox, oy, m_place_id, tex_id = maps[mid]
                    if tex_id:
                        try:
                            lx = float(r[x_idx])
                            lz = float(r[z_idx])
                        except (ValueError, IndexError):
                            lx = lz = 0.0
                        else:
                            coords = _world_to_map(lx, lz, sf, ox, oy)
                            if coords is not None:
                                mx, my = coords
                level_by_id[lvl_id] = (ltype, obj_id, mid, tt_id, mx, my)
                if ltype == 8 and obj_id in npc_gla and obj_id not in gla_npc_loc and mx is not None:
                    gla_npc_loc[obj_id] = (mid, mx, my, m_place_id)

    # Reward tables
    reward_groups: dict[int, tuple[int, list[tuple[int, int, bool]]]] = {}
    if (csv_dir / "LeveRewardItemGroup.csv").is_file():
        for row in sheet(csv_dir / "LeveRewardItemGroup.csv"):
            gid = as_int(row, "#")
            if gid <= 0:
                continue
            total_slots = 0
            valid_slots: list[tuple[int, int, bool]] = []
            for slot in range(9):
                iid = as_int(row, f"Item{slot}")
                cnt = as_int(row, f"Count{slot}")
                if iid > 0 and cnt > 0:
                    total_slots += 1
                    if iid in valid_items:
                        valid_slots.append((iid, cnt, as_flag(row, f"IsHQ{slot}")))
            if total_slots > 0 and valid_slots:
                reward_groups[gid] = (total_slots, valid_slots)

    reward_tables: dict[int, list[tuple[int, int]]] = {}
    if (csv_dir / "LeveRewardItem.csv").is_file():
        for row in sheet(csv_dir / "LeveRewardItem.csv"):
            rid = as_int(row, "#")
            if rid <= 0:
                continue
            entries: list[tuple[int, int]] = []
            for gi in range(8):
                gid = as_int(row, f"LeveRewardItemGroup{gi}")
                prob = as_int(row, f"ProbabilityPercent{gi}")
                if gid > 0 and gid in reward_groups:
                    entries.append((gid, prob))
            if entries:
                reward_tables[rid] = entries

    # 1. CraftLeve.csv — aggregate duplicate item_ids across slots (fixes 54 3.0 large-scale gear leves).
    craft_leves: dict[int, tuple[int, list[tuple[int, int]]]] = {}
    if (csv_dir / "CraftLeve.csv").is_file():
        for row in sheet(csv_dir / "CraftLeve.csv"):
            lid = as_int(row, "Leve")
            if lid <= 0:
                continue
            repeats = as_int(row, "Repeats")
            agg_qty: dict[int, int] = {}
            order: list[int] = []
            for slot in range(4):
                iid = as_int(row, f"Item{slot}")
                cnt = as_int(row, f"ItemCount{slot}")
                if iid in valid_items and cnt > 0:
                    if iid not in agg_qty:
                        order.append(iid)
                        agg_qty[iid] = 0
                    agg_qty[iid] += cnt
            if order:
                craft_leves[lid] = (repeats, [(iid, agg_qty[iid]) for iid in order])

    # 2. GatheringLeve.csv + GatheringLeveRule.csv
    gathering_rules: dict[int, str] = {}
    if (csv_dir / "GatheringLeveRule.csv").is_file():
        for row in sheet(csv_dir / "GatheringLeveRule.csv"):
            rid = as_int(row, "#")
            key = row.get("Rule", "").strip()
            if rid > 0 and key:
                gathering_rules[rid] = key

    gathering_leves: dict[int, dict] = {}
    if (csv_dir / "GatheringLeve.csv").is_file():
        for row in sheet(csv_dir / "GatheringLeve.csv"):
            did = as_int(row, "#")
            if did <= 0:
                continue
            rule_id = as_int(row, "Rule")
            rule_key = gathering_rules.get(rule_id, "")
            req_items: list[dict] = []
            for i in range(4):
                eid = as_int(row, f"RequiredItem{i}")
                qty = as_int(row, f"RequiredItemQuantity{i}")
                if eid > 0 and eid in event_item_names:
                    entry: dict = {"name": event_item_names[eid]}
                    if qty > 0:
                        entry["qty"] = qty
                    req_items.append(entry)
            objectives: list[str] = []
            for k in ("Objective0", "Objective1"):
                oid = as_int(row, k)
                if oid > 0 and oid in leve_strings:
                    cleaned = _clean_leve_text(leve_strings[oid])
                    if cleaned and cleaned not in objectives:
                        objectives.append(cleaned)
            gathering_leves[did] = {
                "ruleId": rule_id,
                "ruleKey": rule_key,
                "ruleName": GATHERING_LEVE_RULE_NAMES.get(rule_key, rule_key),
                "requiredItems": req_items,
                "objectives": objectives,
                "useSecondaryTool": as_flag(row, "UseSecondaryTool"),
            }

    # 3. BattleLeve.csv + BattleLeveRule.csv
    battle_rules: dict[int, str] = {}
    if (csv_dir / "BattleLeveRule.csv").is_file():
        for row in sheet(csv_dir / "BattleLeveRule.csv"):
            rid = as_int(row, "#")
            key = row.get("Rule", "").strip()
            if rid > 0 and key:
                battle_rules[rid] = key

    battle_leves: dict[int, dict] = {}
    if (csv_dir / "BattleLeve.csv").is_file():
        for row in sheet(csv_dir / "BattleLeve.csv"):
            did = as_int(row, "#")
            if did <= 0:
                continue
            rule_id = as_int(row, "Rule")
            rule_key = battle_rules.get(rule_id, "")
            targets: list[str] = []
            for i in range(8):
                bid = as_int(row, f"LeveData{i}BNpcName")
                if bid > 0 and bid in bnpc_names:
                    nm = bnpc_names[bid]
                    if nm not in targets:
                        targets.append(nm)
            ev_items: list[dict] = []
            ev_names: list[str] = []
            seen_ev: set[str] = set()
            for i in range(8):
                eid = as_int(row, f"LeveData{i}ItemsInvolved")
                qty = as_int(row, f"LeveData{i}ItemsInvolvedQty")
                if eid > 0 and eid in event_item_names:
                    nm = event_item_names[eid]
                    if nm not in seen_ev:
                        seen_ev.add(nm)
                        ev_names.append(nm)
                        item_entry: dict = {"name": nm}
                        if qty > 0:
                            item_entry["qty"] = qty
                        ev_items.append(item_entry)
            objectives = []
            for i in range(3):
                oid = as_int(row, f"Objectives{i}")
                if oid > 0 and oid in leve_strings:
                    cleaned = _clean_leve_string(leve_strings[oid], targets, ev_names)
                    if cleaned and cleaned not in objectives:
                        objectives.append(cleaned)
            helps: list[str] = []
            for i in range(2):
                hid = as_int(row, f"Help{i}")
                if hid > 0 and hid in leve_strings:
                    cleaned = _clean_leve_string(leve_strings[hid], targets, ev_names)
                    if cleaned and cleaned not in helps:
                        helps.append(cleaned)
            battle_leves[did] = {
                "ruleId": rule_id,
                "ruleKey": rule_key,
                "ruleName": BATTLE_LEVE_RULE_NAMES.get(rule_key, rule_key),
                "targets": targets,
                "eventItems": ev_items,
                "objectives": objectives,
                "helps": helps,
            }

    # 4. CompanyLeve.csv + CompanyLeveRule.csv
    company_rules: dict[int, tuple[str, int, int]] = {}
    if (csv_dir / "CompanyLeveRule.csv").is_file():
        for row in sheet(csv_dir / "CompanyLeveRule.csv"):
            rid = as_int(row, "#")
            if rid > 0:
                company_rules[rid] = (
                    row.get("Type", "").strip(),
                    as_int(row, "Objective"),
                    as_int(row, "Help"),
                )

    company_leves: dict[int, dict] = {}
    if (csv_dir / "CompanyLeve.csv").is_file():
        for row in sheet(csv_dir / "CompanyLeve.csv"):
            did = as_int(row, "#")
            if did <= 0:
                continue
            rule_id = as_int(row, "Rule")
            rule_key, obj_id, help_id = company_rules.get(rule_id, ("", 0, 0))
            targets = []
            for i in range(8):
                bid = as_int(row, f"CompanyLeveStruct{i}BNpcName")
                if bid > 0 and bid in bnpc_names:
                    nm = bnpc_names[bid]
                    if nm not in targets:
                        targets.append(nm)
            ev_items = []
            ev_names = []
            seen_ev = set()
            for i in range(8):
                eid = as_int(row, f"CompanyLeveStruct{i}ItemsInvolved")
                qty = as_int(row, f"CompanyLeveStruct{i}ItemsInvolvedQty")
                if eid > 0 and eid in event_item_names:
                    nm = event_item_names[eid]
                    if nm not in seen_ev:
                        seen_ev.add(nm)
                        ev_names.append(nm)
                        item_entry = {"name": nm}
                        if qty > 0:
                            item_entry["qty"] = qty
                        ev_items.append(item_entry)
            is_prot = rule_key == "CompanyLeveProtection"
            objectives = []
            if obj_id > 0 and obj_id in leve_strings:
                cleaned = _clean_leve_string(
                    leve_strings[obj_id], targets, ev_names, is_company_protection=is_prot
                )
                if cleaned:
                    objectives.append(cleaned)
            helps = []
            if help_id > 0 and help_id in leve_strings:
                cleaned = _clean_leve_string(
                    leve_strings[help_id], targets, ev_names, is_company_protection=is_prot
                )
                if cleaned:
                    helps.append(cleaned)
            company_leves[did] = {
                "ruleId": rule_id,
                "ruleKey": rule_key,
                "ruleName": COMPANY_LEVE_RULE_NAMES.get(rule_key, rule_key),
                "targets": targets,
                "eventItems": ev_items,
                "objectives": objectives,
                "helps": helps,
            }

    # First pass over Leve.csv: load named rows and derive PlaceNameIssued -> GuildleveAssignment issuer NPC (1:1).
    raw_leves: list[dict[str, str]] = []
    place_to_issuer: dict[int, int] = {}
    for row in sheet(leve_path):
        lid = as_int(row, "#")
        name = row.get("Name", "").strip()
        if lid <= 0 or not name:
            continue
        raw_leves.append(row)
        assign_type = as_int(row, "LeveAssignmentType")
        if assign_type in (13, 14, 15):
            continue
        lvm = as_int(row, "LevelLevemete")
        issued_pid = as_int(row, "PlaceNameIssued")
        if issued_pid > 0 and lvm in level_by_id:
            _, obj_id, _, _, _, _ = level_by_id[lvm]
            if obj_id in npc_gla and issued_pid not in place_to_issuer:
                place_to_issuer[issued_pid] = obj_id

    # Match the 3 ARR starting-city PlaceNameIssued (which have only craft/fishing leves, no battle/gathering)
    # against the remaining non-GC GuildleveAssignment NPCs whose map PlaceName starts with the city name.
    matched_issuers = set(place_to_issuer.values())
    unmatched_city_gla = [
        (nid, places.get(gla_npc_loc[nid][3], ""))
        for nid, gid in sorted(npc_gla.items())
        if nid not in matched_issuers and gla_by_id[gid][0] != 2 and nid in gla_npc_loc
    ]
    for row in raw_leves:
        issued_pid = as_int(row, "PlaceNameIssued")
        if issued_pid <= 0 or issued_pid in place_to_issuer:
            continue
        p_name = places.get(issued_pid, "")
        if not p_name:
            continue
        for nid, map_place_name in unmatched_city_gla:
            if map_place_name and map_place_name.startswith(p_name):
                place_to_issuer[issued_pid] = nid
                break

    # Map Town.# -> city issuer NPC ID (for 2.0 courier leve note).
    town_issuer_npc: dict[int, int] = {}
    for tid, tname in town_names.items():
        for pid, nid in place_to_issuer.items():
            if places.get(pid) == tname:
                town_issuer_npc[tid] = nid
                break

    leves: list[dict] = []
    used_places: dict[str, str] = {}
    used_map_ids: set[int] = set()
    reward_edges_by_item: dict[int, list[tuple[int, int, int, float]]] = defaultdict(list)
    use_edges_by_item: dict[int, list[tuple[int, int, int]]] = defaultdict(list)

    for row in raw_leves:
        lid = as_int(row, "#")
        name = row.get("Name", "").strip()
        assign_type = as_int(row, "LeveAssignmentType")
        type_name = assign_types.get(assign_type, "")
        town_id = as_int(row, "Town")
        issued_place_id = as_int(row, "PlaceNameIssued")
        place_id = as_int(row, "PlaceNameStart") or issued_place_id or town_id
        zone_place_id = as_int(row, "PlaceNameStartZone")
        for pid in (place_id, issued_place_id, zone_place_id):
            if pid > 0 and pid in places:
                used_places[str(pid)] = places[pid]

        data_id = as_int(row, "DataId")
        hi = data_id >> 16
        if hi == 0x01:
            sub_kind = "battle"
        elif hi == 0x02:
            sub_kind = "gathering"
        elif hi == 0x03:
            sub_kind = "company"
        elif hi == 0x0E:
            sub_kind = "craft"
        else:
            sub_kind = LEVE_ASSIGNMENT_CATEGORY.get(assign_type, "craft")
        category = LEVE_ASSIGNMENT_CATEGORY.get(assign_type, sub_kind)

        description = _clean_leve_text(row.get("Description", ""))
        client_name = clients.get(as_int(row, "LeveClient"), "")
        time_limit = as_int(row, "TimeLimit")
        max_difficulty = as_int(row, "MaxDifficulty")
        try:
            exp_factor = round(float(row.get("ExpFactor", "1") or "1"), 4)
        except ValueError:
            exp_factor = 1.0

        # Turn-in / report NPC & expansion from LevelLevemete
        lvm = as_int(row, "LevelLevemete")
        turnin_npc_id = 0
        turnin_map_id = 0
        turnin_x: float | None = None
        turnin_y: float | None = None
        expansion = 0
        if lvm in level_by_id:
            _, obj_id, mid, tt_id, mx, my = level_by_id[lvm]
            turnin_npc_id = obj_id
            turnin_map_id = mid
            turnin_x = mx
            turnin_y = my
            if tt_id > 0:
                expansion = tt_expansion.get(tt_id, 0)
            if mid > 0 and mx is not None:
                used_map_ids.add(mid)

        # Issuer NPC & unlock quest
        issuer_npc_id = 0
        issuer_map_id = 0
        issuer_x: float | None = None
        issuer_y: float | None = None
        unlock_quest_id = 0
        required_gc_rank = 0
        if turnin_npc_id in npc_gla:
            # Battle / Gathering / Company: LevelLevemete is BOTH issuer and turn-in NPC.
            issuer_npc_id = turnin_npc_id
            issuer_map_id = turnin_map_id
            issuer_x = turnin_x
            issuer_y = turnin_y
            gid = npc_gla[issuer_npc_id]
            _, unlock_quest_id, required_gc_rank = gla_by_id[gid]
        elif issued_place_id in place_to_issuer:
            # Craft / Fishing: Issuer NPC comes from PlaceNameIssued -> GuildleveAssignment.
            issuer_npc_id = place_to_issuer[issued_place_id]
            if issuer_npc_id in gla_npc_loc:
                im, ix, iy, _ = gla_npc_loc[issuer_npc_id]
                issuer_map_id = im
                issuer_x = ix
                issuer_y = iy
                if im > 0 and ix is not None:
                    used_map_ids.add(im)
            if issuer_npc_id in npc_gla:
                gid = npc_gla[issuer_npc_id]
                _, unlock_quest_id, required_gc_rank = gla_by_id[gid]

        # FishingSpot / SpearfishingNotebook foreign key (120/120 fishing leves)
        fs_id = as_int(row, "FishingSpot")
        sn_id = as_int(row, "SpearfishingNotebook")
        fishing_spot_id = fs_id if fs_id > 0 else (SPEARFISHING_SPOT_OFFSET + sn_id if sn_id > 0 else 0)

        # Field start coordinates (LevelStart); for fishing leves prefer exact fishing_spots coords (fixes #1806).
        start_map_id = 0
        start_x: float | None = None
        start_y: float | None = None
        if fishing_spot_id > 0 and fishing_spot_id in spot_coords:
            sm, sx, sy = spot_coords[fishing_spot_id]
            if sm > 0 and sx is not None and sy is not None:
                start_map_id, start_x, start_y = sm, sx, sy
                used_map_ids.add(sm)
        if start_x is None:
            lstart = as_int(row, "LevelStart")
            if lstart in level_by_id:
                _, _, sm, _, sx, sy = level_by_id[lstart]
                if sm > 0 and sx is not None and sy is not None:
                    start_map_id, start_x, start_y = sm, sx, sy
                    used_map_ids.add(sm)

        # Tarot visual icons
        vfx_id = as_int(row, "LeveVfx")
        frame_id = as_int(row, "LeveVfxFrame")
        vfx_icon = vfx_icons.get(vfx_id, 0)
        frame_icon = vfx_icons.get(frame_id, 0)
        city_icon = as_int(row, "IconCityState")
        issuer_icon = as_int(row, "IconIssuer")

        # Sub-table detail_json
        repeats = craft_leves[lid][0] if lid in craft_leves else 0
        detail: dict | None = None
        if sub_kind == "craft":
            turn_ins = craft_leves[lid][1] if lid in craft_leves else []
            can_hq = (
                category == "craft"
                and bool(turn_ins)
                and all(iid in hq_set for iid, _ in turn_ins)
            )
            detail = {
                "turnIns": [{"itemId": iid, "qty": cnt} for iid, cnt in turn_ins],
                "canHq": can_hq,
            }
            # 2.0 courier leve (LeveVfx == 19 & Town != PlaceNameIssued): also acceptable in home city.
            if vfx_id == 19 and town_id in town_names and town_names[town_id] != places.get(issued_place_id, ""):
                detail["canAcceptInTown"] = True
                if town_id in town_issuer_npc:
                    detail["townIssuerNpcId"] = town_issuer_npc[town_id]
        elif sub_kind == "gathering":
            if data_id in gathering_leves:
                detail = dict(gathering_leves[data_id])
        elif sub_kind == "battle":
            if data_id in battle_leves:
                detail = dict(battle_leves[data_id])
        elif sub_kind == "company":
            base_detail = dict(company_leves.get(data_id, {}))
            if assign_type in LEVE_GC_BY_ASSIGNMENT:
                gc_id, gc_name = LEVE_GC_BY_ASSIGNMENT[assign_type]
                base_detail["grandCompany"] = gc_id
                base_detail["grandCompanyName"] = gc_name
            if required_gc_rank > 0:
                base_detail["requiredGcRank"] = required_gc_rank
            if base_detail:
                detail = base_detail

        leves.append({
            "id": lid,
            "name": name,
            "level": as_int(row, "ClassJobLevel"),
            "assignmentType": assign_type,
            "typeName": type_name,
            "jobCat": as_int(row, "ClassJobCategory"),
            "placeId": place_id,
            "zonePlaceId": zone_place_id,
            "allowanceCost": as_int(row, "AllowanceCost", 1),
            "gilReward": as_int(row, "GilReward"),
            "expReward": as_int(row, "ExpReward"),
            "repeats": repeats,
            "subKind": sub_kind,
            "category": category,
            "expansion": expansion,
            "description": description,
            "clientName": client_name,
            "townId": town_id,
            "issuedPlaceId": issued_place_id,
            "timeLimit": time_limit,
            "maxDifficulty": max_difficulty,
            "expFactor": exp_factor,
            "issuerNpcId": issuer_npc_id,
            "turninNpcId": turnin_npc_id,
            "issuerMapId": issuer_map_id,
            "issuerX": issuer_x,
            "issuerY": issuer_y,
            "turninMapId": turnin_map_id,
            "turninX": turnin_x,
            "turninY": turnin_y,
            "startMapId": start_map_id,
            "startX": start_x,
            "startY": start_y,
            "fishingSpotId": fishing_spot_id,
            "unlockQuestId": unlock_quest_id,
            "vfxIcon": vfx_icon,
            "frameIcon": frame_icon,
            "cityIcon": city_icon,
            "issuerIcon": issuer_icon,
            "detail": detail,
        })

        ri_id = as_int(row, "LeveRewardItem")
        if ri_id in reward_tables:
            # Aggregate probability per (item_id, qty, hq) within the same leve.
            agg: dict[tuple[int, int, int], float] = defaultdict(float)
            for gid, gprob in reward_tables[ri_id]:
                total_slots, valid_slots = reward_groups[gid]
                slot_prob = float(gprob) / float(total_slots) if gprob > 0 and total_slots > 0 else 0.0
                for iid, cnt, hq in valid_slots:
                    agg[(iid, cnt, int(hq))] += slot_prob
            for (iid, cnt, hq_int), prob in sorted(agg.items()):
                reward_edges_by_item[iid].append((lid, cnt, hq_int, prob))

        if lid in craft_leves:
            cl_repeats, turn_ins = craft_leves[lid]
            for iid, cnt in turn_ins:
                use_edges_by_item[iid].append((lid, cnt, cl_repeats))

    leves.sort(key=lambda lv: lv["id"])
    leve_level = {lv["id"]: lv["level"] for lv in leves}
    relations: list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]] = []

    for iid in sorted(reward_edges_by_item):
        entries = sorted(reward_edges_by_item[iid], key=lambda e: (leve_level.get(e[0], 0), e[0], e[2], e[1]))
        for pos, (lid, cnt, hq_int, prob) in enumerate(entries):
            meta = {"prob": round(prob, 1)} if prob > 0 else None
            relations.append((
                iid, "source", "leve", lid, "reward", cnt, hq_int,
                None, pos, compact_json(meta) if meta else None,
            ))

    for iid in sorted(use_edges_by_item):
        entries = sorted(use_edges_by_item[iid], key=lambda e: (leve_level.get(e[0], 0), e[0]))
        for pos, (lid, cnt, cl_repeats) in enumerate(entries):
            meta = {"repeats": cl_repeats} if cl_repeats > 0 else None
            relations.append((
                iid, "use", "leve", lid, "turn_in", cnt, 0,
                None, pos, compact_json(meta) if meta else None,
            ))

    return {
        "leves": leves,
        "relations": relations,
        "places": used_places,
        "mapIds": used_map_ids,
        "lookups": {
            "leve_assignment_types": assign_type_lookup,
            "towns": town_lookup,
        },
    }
