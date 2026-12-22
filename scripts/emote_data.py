"""Prepare browser search index and filter facets for the Emote catalog from icexiv.sqlite."""

from __future__ import annotations

import json
import re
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

FALLBACK_VERSION = "5.5 以前"

_EXPANSION_BUCKET = {
    0: "2.x",
    1: "3.x",
    2: "4.x",
    3: "5.x",
    4: "6.x",
    5: "7.x",
}

EXPANSION_LABELS = {
    "7": "7.x 黄金的遗产",
    "6": "6.x 晓月之终途",
    "5": "5.x 暗影之逆焰",
    "4": "4.x 红莲之狂潮",
    "3": "3.x 苍穹之禁城",
    "2": "2.x 重生之境",
}

_VERSION_NUM_RE = re.compile(r"^(\d+)\.(\d+)(.*)$")
_VERSION_EXP_RE = re.compile(r"^(\d+)\.x$")
_PUA_PREFIX_RE = re.compile(r"[\ue000-\uf8ff]\s*")

# Bundled static achievement icon keys in static/achievement-icons/<key>.png
# (extracted from SqPack: #1966 -> 000510_hr1.tex; default -> MainCommand #6 000006_hr1.tex).
_BUNDLED_ACHIEVEMENT_ICONS = {
    1966: "510",
}


def resolve_quest_icon(event_icon: int, repeatable: int = 0) -> str:
    """Map Quest.EventIconType + IsRepeatable to static/quest-icons/<key>.png."""
    ev = int(event_icon or 0)
    rep = bool(repeatable)
    if ev == 3:
        return "msq"
    if ev in (8, 10):
        return "feature-repeat" if rep else "feature"
    if rep:
        return "side-repeat"
    return "side"


def resolve_achievement_icon(achievement_id: int) -> str:
    """Map Achievement ID to static/achievement-icons/<key>.png."""
    return _BUNDLED_ACHIEVEMENT_ICONS.get(int(achievement_id or 0), "default")


def _clean_quest_name(name: str) -> str:
    return _PUA_PREFIX_RE.sub("", name).strip()


def format_native_emote_patch(patch: int) -> str:
    """Format an Emote.Patch integer (e.g. 550 -> '5.5', 755 -> '7.55')."""
    if patch <= 1:
        return ""
    major, minor = divmod(patch, 100)
    return f"{major}.{minor // 10}" if minor % 10 == 0 else f"{major}.{minor:02d}"


def emote_version_sort_key(label: str) -> tuple[int, int, int]:
    """Semantic ascending sort key for emote version labels.

    Orders exact patches chronologically (7.5 < 7.51 < 7.55), places range labels
    like '4.45 及以前' immediately below exact '4.45', places expansion buckets
    like '3.x' at the base of that expansion, and '5.5 以前' at (0, 0, 0).
    """
    if not label or label == FALLBACK_VERSION:
        return (0, 0, 0)
    m = _VERSION_NUM_RE.match(label)
    if m:
        major = int(m.group(1))
        minor_s = m.group(2)
        minor = int(minor_s) * 10 if len(minor_s) == 1 else int(minor_s)
        suffix = m.group(3).strip()
        return (major, minor, 1 if suffix else 2)
    m = _VERSION_EXP_RE.match(label)
    if m:
        return (int(m.group(1)), 0, 0)
    return (0, 0, 0)


def emote_version_major(label: str) -> str:
    """Return the major expansion digit ('2'..'7') for a version label, or '' for fallback."""
    if not label or label == FALLBACK_VERSION:
        return ""
    m = re.match(r"^(\d+)\.", label)
    return m.group(1) if m else ""


def resolve_emote_version(
    native_patch: int,
    item_patches: list[str],
    has_quest_source: bool,
    non_seasonal_quest_exps: list[int],
) -> tuple[str, str]:
    """Resolve the canonical display version label and provenance from SQLite facts only.

    Precedence:
    1. Native Emote.Patch > 1 (5.5+ exact patch from Emote.csv).
    2. Pre-5.5 演技教材 item patch from items.patch when the emote has no quest source
       (avoids misattributing later cash-shop reruns of earlier seasonal quest emotes).
    3. Non-seasonal quest expansion (quests.festival == 0) -> '2.x'..'5.x'.
    4. Honest fallback: '5.5 以前'.
    """
    if native_patch > 1:
        return format_native_emote_patch(native_patch), "native"

    if item_patches and not has_quest_source:
        valid = [
            p
            for p in item_patches
            if p
            and not p.startswith("1.x")
            and (0, 0, 0) < emote_version_sort_key(p) < (5, 50, 2)
        ]
        if valid:
            best = min(valid, key=emote_version_sort_key)
            return best, "item"

    if non_seasonal_quest_exps:
        exp = min(non_seasonal_quest_exps)
        if exp in _EXPANSION_BUCKET:
            return _EXPANSION_BUCKET[exp], "quest"

    return FALLBACK_VERSION, "fallback"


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
    emote_item_ids: dict[int, list[int]] = {}
    emote_quest_ids: dict[int, list[int]] = {}
    emote_ach_raw: dict[int, tuple[int, str, str]] = {}
    has_sources = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'emote_sources'"
    ).fetchone()
    if has_sources:
        for emote_id, kind, target_id, meta_json in conn.execute(
            "SELECT emote_id, kind, target_id, meta_json FROM emote_sources ORDER BY emote_id, pos, target_id"
        ):
            eid = int(emote_id)
            kind_s = str(kind)
            bit = _KIND_BIT.get(kind_s)
            if bit:
                src_masks[eid] = src_masks.get(eid, 0) | bit
            if kind_s == "item":
                emote_item_ids.setdefault(eid, []).append(int(target_id))
            elif kind_s == "quest":
                emote_quest_ids.setdefault(eid, []).append(int(target_id))
            elif kind_s == "achievement" and eid not in emote_ach_raw:
                meta = json.loads(meta_json) if meta_json else {}
                m_name = str(meta.get("name") or "") if isinstance(meta, dict) else ""
                m_desc = str(meta.get("description") or "") if isinstance(meta, dict) else ""
                emote_ach_raw[eid] = (int(target_id), m_name, m_desc)

    item_names: dict[int, str] = {}
    item_icons: dict[int, int] = {}
    item_patches: dict[int, str] = {}
    has_items = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'items'"
    ).fetchone()
    if has_items and emote_item_ids:
        all_iids = sorted({iid for iids in emote_item_ids.values() for iid in iids})
        placeholders = ",".join("?" for _ in all_iids)
        for iid, iname, iicon, patch_str in conn.execute(
            f"SELECT id, name, icon, patch FROM items WHERE id IN ({placeholders})", all_iids
        ):
            if iname:
                item_names[int(iid)] = str(iname)
            item_icons[int(iid)] = int(iicon or 0)
            if patch_str:
                item_patches[int(iid)] = str(patch_str)

    quest_names: dict[int, str] = {}
    quest_icons: dict[int, str] = {}
    quest_meta: dict[int, tuple[int, int]] = {}
    has_quests = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'quests'"
    ).fetchone()
    if has_quests and emote_quest_ids:
        all_qids = sorted({qid for qids in emote_quest_ids.values() for qid in qids})
        placeholders = ",".join("?" for _ in all_qids)
        for qid, qname, exp, fest, ev_icon, repeatable in conn.execute(
            f"SELECT id, name, expansion, festival, event_icon, repeatable FROM quests WHERE id IN ({placeholders})",
            all_qids,
        ):
            if qname:
                cleaned = _clean_quest_name(str(qname))
                if cleaned:
                    quest_names[int(qid)] = cleaned
            quest_icons[int(qid)] = resolve_quest_icon(ev_icon, repeatable)
            quest_meta[int(qid)] = (int(exp), int(fest))

    ach_info: dict[int, tuple[str, str]] = {}
    has_achievements = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'achievements'"
    ).fetchone()
    if has_achievements and emote_ach_raw:
        all_aids = sorted({aid for aid, _, _ in emote_ach_raw.values()})
        placeholders = ",".join("?" for _ in all_aids)
        for aid, aname, adesc in conn.execute(
            f"SELECT id, name, description FROM achievements WHERE id IN ({placeholders})", all_aids
        ):
            ach_info[int(aid)] = (str(aname or ""), str(adesc or ""))
    ach_lookup = lookups.get("achievements") or {}

    raw_categories = lookups.get("emote_categories") or {"1": "通常", "2": "特别", "3": "表情"}
    categories = {str(k): str(v) for k, v in sorted(raw_categories.items(), key=lambda kv: int(kv[0]))}

    cat_counts: dict[str, int] = {}
    version_counts: dict[str, int] = {}
    expansion_counts: dict[str, int] = {}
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

        i_patches = [item_patches[iid] for iid in emote_item_ids.get(eid, ()) if iid in item_patches]
        q_ids = emote_quest_ids.get(eid, ())
        non_season_exps = [
            quest_meta[qid][0]
            for qid in q_ids
            if qid in quest_meta and quest_meta[qid][1] == 0
        ]
        version_label, _ = resolve_emote_version(patch, i_patches, bool(q_ids), non_season_exps)

        cat_key = str(category)
        cat_counts[cat_key] = cat_counts.get(cat_key, 0) + 1
        version_counts[version_label] = version_counts.get(version_label, 0) + 1
        maj = emote_version_major(version_label)
        if maj:
            expansion_counts[maj] = expansion_counts.get(maj, 0) + 1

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

        src_info: dict[str, list] = {}
        for iid in emote_item_ids.get(eid, ()):
            iname = item_names.get(iid, "")
            if iname:
                src_info["i"] = [iid, iname, item_icons.get(iid, 0)]
                break
        for qid in q_ids:
            qname = quest_names.get(qid, "")
            if qname:
                src_info["q"] = [qid, qname, quest_icons.get(qid, "side")]
                break
        if eid in emote_ach_raw:
            aid, m_name, m_desc = emote_ach_raw[eid]
            a_name, a_desc = ach_info.get(aid, ("", ""))
            a_name = a_name or m_name or str(ach_lookup.get(str(aid)) or f"成就 #{aid}")
            a_desc = a_desc or m_desc
            src_info["a"] = [aid, a_name, a_desc, resolve_achievement_icon(aid)]

        row_data: list = [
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
            version_label,
        ]
        if src_info:
            row_data.append(src_info)
        index_rows.append(row_data)

    version_order = sorted(version_counts, key=emote_version_sort_key)
    versions_desc = [[v, version_counts[v]] for v in reversed(version_order)]
    expansions_desc = [
        [maj, EXPANSION_LABELS.get(maj, f"{maj}.x"), expansion_counts[maj]]
        for maj in sorted(expansion_counts, key=int, reverse=True)
    ]

    asset_path = f"generated/emotes-{sha256(b'emote-catalog-v4\0' + digest.encode())[:16]}"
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
        "versionOrder": version_order,
        "versions": versions_desc,
        "expansions": expansions_desc,
        "counts": {**counts, "categories": cat_counts},
    })
    print(f"Prepared {len(index_rows)} emote search records -> static/{asset_path}")
    return asset_path
