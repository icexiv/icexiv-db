"""Prepare browser search index and filter facets for the Leve catalog from icexiv.sqlite."""

from __future__ import annotations

import json
import sqlite3

if __package__:
    from .export_loader import sha256
else:
    from export_loader import sha256


def prepare_leves(*, root, conn: sqlite3.Connection, lookups: dict, emit_json, digest: str) -> str:
    has_table = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'leves'"
    ).fetchone()
    if not has_table:
        return ""

    cols = {row[1] for row in conn.execute("PRAGMA table_info(leves)").fetchall()}
    if "category" not in cols:
        return ""

    leve_rows = conn.execute(
        """
        SELECT id, name, level, category, assignment_type, expansion,
               issued_place_id, place_id, allowance_cost, repeats,
               exp_reward, gil_reward, client_name, detail_json
        FROM leves
        ORDER BY level, id
        """
    ).fetchall()
    if not leve_rows:
        return ""

    item_names = {
        int(iid): str(name)
        for iid, name in conn.execute("SELECT id, name FROM items").fetchall()
    }
    all_places = lookups.get("places", {})
    all_expansions = lookups.get("expansions", {})
    all_assign_types = lookups.get("leve_assignment_types", {})

    used_places: dict[str, str] = {}
    used_expansions: dict[str, str] = {}
    used_assign_types: dict[str, dict] = {}
    issued_place_exp: dict[int, int] = {}

    counts = {
        "total": len(leve_rows),
        "craft": 0,
        "gathering": 0,
        "battle": 0,
        "company": 0,
        "largeScale": 0,
        "repeatable": 0,
    }

    index_rows: list[list] = []
    for (
        lid, name, level, category, assign_type, expansion,
        issued_place_id, place_id, allowance_cost, repeats,
        exp_reward, gil_reward, client_name, detail_json,
    ) in leve_rows:
        lid = int(lid)
        level = int(level)
        cat = str(category or "")
        assign_type = int(assign_type)
        expansion = int(expansion)
        issued_pid = int(issued_place_id or place_id or 0)
        allowance_cost = int(allowance_cost or 1)
        repeats = int(repeats or 0)
        exp_reward = int(exp_reward or 0)
        gil_reward = int(gil_reward or 0)
        client = str(client_name or "")

        if cat in counts:
            counts[cat] += 1
        if allowance_cost > 1:
            counts["largeScale"] += 1
        if repeats > 0:
            counts["repeatable"] += 1

        if issued_pid > 0:
            if str(issued_pid) in all_places:
                used_places[str(issued_pid)] = all_places[str(issued_pid)]
            if issued_pid not in issued_place_exp or expansion < issued_place_exp[issued_pid]:
                issued_place_exp[issued_pid] = expansion
        if str(expansion) in all_expansions:
            used_expansions[str(expansion)] = all_expansions[str(expansion)]
        if str(assign_type) in all_assign_types:
            used_assign_types[str(assign_type)] = all_assign_types[str(assign_type)]

        turnin_name = ""
        turnin_qty = 0
        can_hq = 0
        if detail_json:
            try:
                detail = json.loads(detail_json)
            except (ValueError, TypeError):
                detail = None
            if isinstance(detail, dict):
                turn_ins = detail.get("turnIns")
                if isinstance(turn_ins, list) and turn_ins:
                    first = turn_ins[0]
                    if isinstance(first, dict):
                        tid = int(first.get("itemId") or 0)
                        turnin_name = item_names.get(tid, "")
                        turnin_qty = int(first.get("qty") or 0)
                if detail.get("canHq"):
                    can_hq = 1

        index_rows.append([
            lid,
            str(name),
            level,
            cat,
            assign_type,
            expansion,
            issued_pid,
            allowance_cost,
            repeats,
            exp_reward,
            gil_reward,
            client,
            turnin_name,
            turnin_qty,
            can_hq,
        ])

    issued_places = [
        {
            "id": pid,
            "name": used_places.get(str(pid), f"地点 #{pid}"),
            "expansion": exp,
        }
        for pid, exp in sorted(issued_place_exp.items(), key=lambda kv: (kv[1], kv[0]))
        if str(pid) in used_places
    ]

    asset_path = f"generated/leves-{sha256(b'leve-catalog-v1\0' + digest.encode())[:16]}"
    assets = root / "static" / asset_path
    emit_json(assets / "index.json", index_rows)
    emit_json(assets / "filters.json", {
        "assignmentTypes": {k: used_assign_types[k] for k in sorted(used_assign_types, key=int)},
        "expansions": {k: used_expansions[k] for k in sorted(used_expansions, key=int)},
        "places": {k: used_places[k] for k in sorted(used_places, key=int)},
        "issuedPlaces": issued_places,
        "counts": counts,
    })
    print(f"Prepared {len(index_rows)} leve search records -> static/{asset_path}")
    return asset_path
