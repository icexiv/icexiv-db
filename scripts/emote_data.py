"""Prepare browser search index and filter facets for the Emote catalog from icexiv.sqlite."""

from __future__ import annotations

import sqlite3

if __package__:
    from .export_loader import sha256
else:
    from export_loader import sha256

SRC_DEFAULT = 1
SRC_ITEM = 2
SRC_QUEST = 4
SRC_ACHIEVEMENT = 8
SRC_OTHER = 16

_KIND_BIT = {
    "default": SRC_DEFAULT,
    "item": SRC_ITEM,
    "quest": SRC_QUEST,
    "achievement": SRC_ACHIEVEMENT,
}


def prepare_emotes(*, root, conn: sqlite3.Connection, lookups: dict, emit_json, digest: str) -> str:
    has_table = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'emotes'"
    ).fetchone()
    if not has_table:
        return ""

    emote_rows = conn.execute(
        """
        SELECT id, name, category, sort_order, icon, patch, flags,
               cmd_zh, cmd_zh_short, cmd_en, cmd_en_short
        FROM emotes
        ORDER BY category, sort_order, id
        """
    ).fetchall()
    if not emote_rows:
        return ""

    src_masks: dict[int, int] = {}
    has_sources = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'emote_sources'"
    ).fetchone()
    if has_sources:
        for emote_id, kind in conn.execute("SELECT emote_id, kind FROM emote_sources"):
            bit = _KIND_BIT.get(str(kind))
            if bit:
                eid = int(emote_id)
                src_masks[eid] = src_masks.get(eid, 0) | bit

    raw_categories = lookups.get("emote_categories") or {"1": "通常", "2": "特别", "3": "表情"}
    categories = {str(k): str(v) for k, v in sorted(raw_categories.items(), key=lambda kv: int(kv[0]))}

    cat_counts: dict[str, int] = {}
    counts = {
        "total": len(emote_rows),
        "default": 0,
        "item": 0,
        "quest": 0,
        "achievement": 0,
        "other": 0,
    }

    index_rows: list[list] = []
    for (
        eid, name, category, sort_order, icon, patch, flags,
        cmd_zh, cmd_zh_short, cmd_en, cmd_en_short,
    ) in emote_rows:
        eid = int(eid)
        category = int(category)
        sort_order = int(sort_order)
        icon = int(icon)
        patch = int(patch)
        flags = int(flags)

        mask = src_masks.get(eid, 0)
        if mask == 0:
            mask = SRC_OTHER

        cat_key = str(category)
        cat_counts[cat_key] = cat_counts.get(cat_key, 0) + 1
        if mask & SRC_DEFAULT:
            counts["default"] += 1
        if mask & SRC_ITEM:
            counts["item"] += 1
        if mask & SRC_QUEST:
            counts["quest"] += 1
        if mask & SRC_ACHIEVEMENT:
            counts["achievement"] += 1
        if mask & SRC_OTHER:
            counts["other"] += 1

        index_rows.append([
            eid,
            name,
            category,
            icon,
            cmd_zh,
            cmd_zh_short,
            cmd_en,
            cmd_en_short,
            mask,
            flags,
            patch,
            sort_order,
        ])

    asset_path = f"generated/emotes-{sha256(b'emote-catalog-v1\0' + digest.encode())[:16]}"
    assets = root / "static" / asset_path
    emit_json(assets / "index.json", index_rows)
    emit_json(assets / "filters.json", {
        "categories": categories,
        "sources": [
            ["default", "初始自带", SRC_DEFAULT],
            ["item", "演技教材", SRC_ITEM],
            ["quest", "任务奖励", SRC_QUEST],
            ["achievement", "成就", SRC_ACHIEVEMENT],
            ["other", "其他", SRC_OTHER],
        ],
        "counts": {**counts, "categories": cat_counts},
    })
    print(f"Prepared {len(index_rows)} emote search records -> static/{asset_path}")
    return asset_path
