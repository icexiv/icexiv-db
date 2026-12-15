"""Prepare browser search index and filter facets for the NPC catalog from icexiv.sqlite."""

from __future__ import annotations

import sqlite3

if __package__:
    from .export_loader import sha256
else:
    from export_loader import sha256


def prepare_npcs(*, root, conn: sqlite3.Connection, lookups: dict, emit_json, digest: str) -> str:
    has_table = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'npcs'"
    ).fetchone()
    if not has_table:
        return ""

    npc_rows = conn.execute(
        """
        SELECT id, name, title, flags, race
        FROM npcs
        ORDER BY id
        """
    ).fetchall()
    if not npc_rows:
        return ""

    # Primary location (first map/place) per NPC -> (place_id, region_id).
    map_region = {
        int(mid): int(rid)
        for mid, rid in conn.execute("SELECT id, region_id FROM maps").fetchall()
    }
    primary_loc: dict[int, tuple[int, int]] = {}
    for npc_id, map_id, place_id in conn.execute(
        """
        SELECT npc_id, map_id, place_id
        FROM npc_locations
        ORDER BY npc_id, pos, map_id, place_id
        """
    ):
        nid = int(npc_id)
        if nid not in primary_loc:
            primary_loc[nid] = (int(place_id), map_region.get(int(map_id), 0))

    all_places = lookups.get("places", {})
    all_races = lookups.get("races", {})

    used_places: dict[str, str] = {}
    used_regions: dict[str, str] = {}
    used_races: dict[str, str] = {}
    counts = {
        "total": len(npc_rows),
        "located": 0,
        "shop": 0,
        "quest": 0,
        "tripleTriad": 0,
        "satisfaction": 0,
    }

    index_rows: list[list] = []
    for nid, name, title, flags, race in npc_rows:
        nid = int(nid)
        flags = int(flags)
        race = int(race)
        place_id, region_id = primary_loc.get(nid, (0, 0))
        if place_id and str(place_id) in all_places:
            used_places[str(place_id)] = all_places[str(place_id)]
        if region_id and str(region_id) in all_places:
            used_regions[str(region_id)] = all_places[str(region_id)]
        if race and str(race) in all_races:
            r_entry = all_races[str(race)]
            used_races[str(race)] = r_entry["m"] if isinstance(r_entry, dict) else str(r_entry)

        if flags & 1:
            counts["located"] += 1
        if flags & 2:
            counts["shop"] += 1
        if flags & 4:
            counts["quest"] += 1
        if flags & 8:
            counts["tripleTriad"] += 1
        if flags & 16:
            counts["satisfaction"] += 1

        index_rows.append([nid, name, title, flags, race, place_id, region_id])

    asset_path = f"generated/npcs-{sha256(b'npc-catalog-v1\0' + digest.encode())[:16]}"
    assets = root / "static" / asset_path
    emit_json(assets / "index.json", index_rows)
    emit_json(assets / "filters.json", {
        "places": {k: used_places[k] for k in sorted(used_places, key=int)},
        "regions": {k: used_regions[k] for k in sorted(used_regions, key=int)},
        "races": {k: used_races[k] for k in sorted(used_races, key=int)},
        "counts": counts,
    })
    print(f"Prepared {len(index_rows)} NPC search records -> static/{asset_path}")
    return asset_path
