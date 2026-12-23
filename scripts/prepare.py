"""Emit browser search indexes and facets directly from canonical cdn/data/icexiv.sqlite.

Zero asset URL coupling: stores only logical IDs (icon ID, portrait image ID).
All runtime SSR queries read canonical icexiv.sqlite directly without duplicating data.
"""

import json
import re
import shutil
import sqlite3

if __package__:
    from .emote_data import prepare_emotes
    from .export_loader import (
        CATEGORIES, ROOT,
        catalog_metadata, category_name, load_lookups, open_database, write_json,
    )
    from .leve_data import prepare_leves
    from .npc_data import prepare_npcs
    from .quest_data import prepare_quests
else:
    from emote_data import prepare_emotes
    from export_loader import (
        CATEGORIES, ROOT,
        catalog_metadata, category_name, load_lookups, open_database, write_json,
    )
    from leve_data import prepare_leves
    from npc_data import prepare_npcs
    from quest_data import prepare_quests


def _read(root, rel_path):
    path = root / rel_path
    return json.loads(path.read_bytes()) if path.is_file() else {}


def prepare(input_path=None, *, root=ROOT, emit_json=write_json):
    data_dir = input_path or (root / "cdn/data")
    manifest, db_path, digest = open_database(data_dir)

    private = root / "content/.data"
    (private / "prepared.json").unlink(missing_ok=True)
    # Remove any legacy build-time duplicate database or JSON chunk directories.
    (private / "icexiv.sqlite").unlink(missing_ok=True)
    (private / "catalog.json").unlink(missing_ok=True)
    for legacy in ("items", "catalog", "quests"):
        shutil.rmtree(private / legacy, ignore_errors=True)

    # This namespace belongs exclusively to this preparation script.
    shutil.rmtree(root / "static/generated", ignore_errors=True)

    reference = _read(root, "sources/reference.json")
    releases = reference.get("releases", {})
    families = reference.get("sets", {}).get("groups", [])

    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        lookups = load_lookups(conn)
        categories = lookups.get("categories") or CATEGORIES
        equip_slots = lookups.get("equip_slots", {})
        job_categories = lookups.get("job_categories", {})
        job_members = {k: v["members"] for k, v in job_categories.items()}
        stains = lookups.get("stains", {})

        craftable_ids = {row[0] for row in conn.execute("SELECT DISTINCT result_item_id FROM recipes")}
        has_recipes = bool(craftable_ids)

        item_rows = conn.execute(
            """
            SELECT id, name, description, icon, category, equip_level,
                   untradable, hq, item_level, equip_slot, job_category,
                   patch, unlock, consumable_json, portrait_json, rarity
            FROM items
            ORDER BY id
            """
        ).fetchall()

        catalog = catalog_metadata(manifest, digest, len(item_rows), root=root)
        asset_path = catalog["assetPath"]
        assets = root / "static" / asset_path

        if stains:
            emit_json(assets / "stains.json", stains)

        unlocks: dict[str, list[int]] = {}
        previews: dict[str, list] = {}
        consumables: dict[str, str] = {}
        consumables_hq: dict[str, str] = {}
        consumable_data: dict[str, dict] = {}
        card_buffs: dict[str, list] = {}
        card_buffs_hq: dict[str, list] = {}
        card_durations: dict[str, str] = {}
        buff_counts: dict[str, list[int]] = {}
        index_rows: list[list] = []

        for (
            iid, name, description, icon, category, equip_level,
            untradable, hq, item_level, equip_slot, job_category,
            patch, unlock, consumable_json, portrait_json, rarity,
        ) in item_rows:
            sid = str(iid)
            is_hq = bool(hq)
            if unlock:
                unlocks.setdefault(unlock, []).append(iid)
            if portrait_json:
                sections = json.loads(portrait_json)
                if sections:
                    image = next((p[2] for rows in sections.values() for p in rows if p[2]), 0)
                    previews[sid] = [image, " · ".join(f"{kind} {len(rows)} 件" for kind, rows in sections.items())]

            kind_name = category_name({"category": category}, categories)
            if kind_name in CONSUMABLE_KINDS:
                if consumable_json:
                    buff = json.loads(consumable_json)
                    _, summary, hq_summary, _, _ = _consumable_fields(buff, is_hq)
                    consumables[sid] = summary
                    consumables_hq[sid] = hq_summary if is_hq else summary
                    values = _buff_values(buff)
                    consumable_data[sid] = {"hq": is_hq, "values": values}
                    card_buffs[sid] = _buff_card_lines(buff)
                    card_buffs_hq[sid] = _buff_card_lines(buff, hq=True) if is_hq else card_buffs[sid]
                    if buff.get("duration"):
                        card_durations[sid] = _format_duration(buff["duration"])
                    for tag in values:
                        per_category = buff_counts.setdefault(tag, [0, 0])
                        per_category[0 if category == 46 else 1] += 1
                else:
                    summary = _consumable_summary(description)
                    consumables[sid] = summary
                    consumables_hq[sid] = summary

            index_rows.append([
                iid, name, category, icon, equip_level,
                item_level, equip_slot, job_category,
                patch, int(not untradable),
                int(iid in craftable_ids) if has_recipes else None,
                rarity,
            ])

        buff_groups = []
        for group in BUFF_GROUP_ORDER:
            tags = [tag for tag in buff_counts if BUFF_TAG_GROUP.get(tag, "抗性/特殊") == group]
            tags.sort(key=lambda tag: (-sum(buff_counts[tag]), tag))
            if tags:
                buff_groups.append([group, tags])

        emit_json(assets / "filters.json", {
            "categories": categories, "sets": families, "releaseOrder": releases.get("labels", []),
            "unlocks": unlocks, "portraits": previews, "slots": equip_slots,
            "jobs": job_members, "consumables": consumables,
            "consumablesHq": consumables_hq, "consumableBuffs": consumable_data,
            "cardBuffs": card_buffs, "cardBuffsHq": card_buffs_hq, "cardDurations": card_durations,
            "buffCounts": buff_counts, "buffGroups": buff_groups,
        })
        emit_json(assets / "index.json", index_rows)

        quest_asset_path = prepare_quests(
            root=root, conn=conn, lookups=lookups, emit_json=emit_json, digest=digest,
        )
        npc_asset_path = prepare_npcs(
            root=root, conn=conn, lookups=lookups, emit_json=emit_json, digest=digest,
        )
        emote_asset_path = prepare_emotes(
            root=root, conn=conn, lookups=lookups, emit_json=emit_json, digest=digest,
        )
        leve_asset_path = prepare_leves(
            root=root, conn=conn, lookups=lookups, emit_json=emit_json, digest=digest,
        )
    finally:
        conn.close()

    # Publish the receipt last: incomplete preparation must not be used by a build.
    emit_json(private / "prepared.json", {
        "exportSha256": digest,
        "assetPath": asset_path,
        "questAssetPath": quest_asset_path,
        "npcAssetPath": npc_asset_path,
        "emoteAssetPath": emote_asset_path,
        "leveAssetPath": leve_asset_path,
    })
    print(f"Prepared {len(item_rows)} item search records -> static/{asset_path}")


CONSUMABLE_KINDS = {"食品", "药品"}
BUFF_GROUP_ORDER = ["战斗", "生产采集", "恢复与解除", "经验", "抗性/特殊"]
BUFF_TAG_GROUP = {
    **{tag: "战斗" for tag in (
        "力量", "灵巧", "耐力", "智力", "精神", "信仰", "坚韧",
        "暴击", "直击", "信念", "技能速度", "咏唱速度",
    )},
    **{tag: "生产采集" for tag in (
        "作业精度", "加工精度", "制作力", "获得力", "鉴别力", "采集力",
    )},
    **{tag: "恢复与解除" for tag in (
        "恢复体力", "恢复魔力", "恢复采集力",
        "解除中毒", "解除失明", "解除沉默", "解除睡眠", "解除麻痹", "解除石化",
    )},
    "经验+3%": "经验", "经验+4%": "经验",
    **{tag: "抗性/特殊" for tag in (
        "中毒耐性", "减速耐性", "加重耐性", "失明耐性", "止步耐性",
        "眩晕耐性", "睡眠耐性", "装备损耗耐性", "静寂耐性",
        "精炼度提升量", "分解技能提升率",
    )},
}
EFFECT_PREFIXES = (
    "持续时间", "取得", "打倒敌人", "（", "(", "效果", "使用后", "使用之后",
    "可以在", "无法在", "对", "发动", "提高", "降低", "增加", "减少", "恢复",
    "消耗", "解除", "附加", "令", "一定时间", "获得", "提升", "使",
)
DURATION = re.compile(r"持续时间\s*[:：]?\s*(\d+)\s*(秒|分|分钟)")
PURE_DURATION = re.compile(r"^持续时间\s*[:：]?\s*\d+\s*(?:秒|分|分钟)。?$")
EFFECT_VALUE = re.compile(r"[+＋]\s*\d|\d+\s*%")


def _split_consumable(description):
    lines = [line.strip() for line in description.splitlines() if line.strip()]
    if not lines:
        return description, [], ""
    flavor, effect_lines = [lines[0]], []
    for line in lines[1:]:
        mechanical = line.startswith(EFFECT_PREFIXES) or any(
            marker in line for marker in ("打倒敌人", "取得经验值", "效果："))
        if not mechanical and (line.endswith(("专用", "专用道具")) or line.startswith("[")):
            mechanical = True
        (effect_lines if mechanical else flavor).append(line)
    duration = ""
    for line in lines:
        match = DURATION.search(line)
        if match:
            unit = "分" if match.group(2) in ("分", "分钟") else "秒"
            duration = match.group(1) + unit
            break
    effect_lines = [line for line in effect_lines if not PURE_DURATION.fullmatch(line)]
    return "\n".join(flavor), effect_lines, duration


def _consumable_summary(description):
    flavor, effects, duration = _split_consumable(description)
    lines = [line for line in effects if not line.startswith(("（", "("))]
    valued = [line for line in lines if EFFECT_VALUE.search(line)]
    if valued:
        text = "、".join(valued[:2])
    else:
        labeled = [line for line in lines if line.startswith("效果：")]
        if labeled:
            text = "、".join(line.removeprefix("效果：") for line in labeled[:2])
        elif lines:
            text = lines[0]
        else:
            text = (flavor or description).split("。")[0]
    text = text.rstrip("。")
    if duration and duration not in text:
        text = (text + " · " + duration).strip(" ·")
    return text[:80]


def _format_duration(seconds):
    return f"{seconds // 60}分" if seconds % 60 == 0 else f"{seconds}秒"


def _format_stat(value, cap, relative):
    text = f"+{value}%" if relative else f"+{value}"
    if cap:
        text += f"（上限 {cap}）"
    return text


def _format_restore(effect, hq=False):
    if "flat" in effect:
        value = effect.get("hqFlat" if hq else "flat", 0)
        return f"+{value}" if value else ""
    percent = effect.get("hqPercent" if hq else "percent", 0)
    cap = effect.get("hqMax" if hq else "max", 0)
    text = f"{percent}%" if percent else ""
    if cap:
        text += f"（上限 {cap}）" if text else f"上限 {cap}"
    return text


def _buff_summary(buff, hq=False):
    parts = []
    if buff.get("exp"):
        parts.append(f"经验 +{buff['exp']}%")
    stats = buff.get("stats", [])
    limit = 2 if buff.get("exp") else 3
    for stat in stats[:limit]:
        value = stat["hqValue"] if hq else stat["value"]
        parts.append(f"{stat['name']} " + (f"+{value}%" if stat["relative"] else f"+{value}"))
    if len(stats) > limit:
        parts.append(f"等{len(stats)}项")
    for effect in buff.get("restore", []):
        if "flat" in effect:
            value = effect.get("hqFlat" if hq else "flat", 0)
            parts.append(f"{effect['name']} +{value}")
        else:
            value = effect.get("hqPercent" if hq else "percent", 0)
            parts.append(f"{effect['name']} {value}%")
    if buff.get("cures"):
        parts.append("解除" + "、".join(buff["cures"]))
    duration = _format_duration(buff["duration"]) if buff.get("duration") else ""
    if duration:
        parts.append(duration)
    return " · ".join(parts)


def _buff_values(buff):
    values = {}
    for stat in buff.get("stats", []):
        values[stat["name"]] = [
            stat["value"], stat["max"], stat["hqValue"], stat["hqMax"],
        ]
    for effect in buff.get("restore", []):
        if "flat" in effect:
            values["恢复" + effect["name"]] = [
                effect["flat"], 0, effect.get("hqFlat", 0), 0,
            ]
        else:
            values["恢复" + effect["name"]] = [
                effect["percent"], effect["max"], effect["hqPercent"], effect["hqMax"],
            ]
    for cure in buff.get("cures", []):
        values["解除" + cure] = [1, 0, 1, 0]
    if buff.get("exp"):
        values[f"经验+{buff['exp']}%"] = [buff["exp"], 0, buff["exp"], 0]
    return values


def _buff_card_lines(buff, hq=False):
    lines = []
    for stat in buff.get("stats", []):
        value = stat["hqValue"] if hq else stat["value"]
        cap = stat["hqMax"] if hq else stat["max"]
        text = stat["name"] + " " + (f"+{value}%" if stat["relative"] else f"+{value}")
        if cap:
            text += f"（上限 {cap}）"
        lines.append([stat["name"], text])
    for effect in buff.get("restore", []):
        if "flat" in effect:
            value = effect.get("hqFlat" if hq else "flat", 0)
            lines.append(["恢复" + effect["name"], f"{effect['name']} +{value}"])
        else:
            value = effect.get("hqPercent" if hq else "percent", 0)
            cap = effect.get("hqMax" if hq else "max", 0)
            text = f"{effect['name']} {value}%"
            if cap:
                text += f"（上限 {cap}）"
            lines.append(["恢复" + effect["name"], text])
    for cure in buff.get("cures", []):
        lines.append(["解除" + cure, "解除" + cure])
    if buff.get("exp"):
        exp = buff["exp"]
        lines.append([f"经验+{exp}%", f"经验 +{exp}%"])
    return lines


def _consumable_fields(buff, hq_capable):
    rows = []
    duration = _format_duration(buff["duration"]) if buff.get("duration") else ""
    for stat in buff.get("stats", []):
        rows.append([
            stat["name"],
            _format_stat(stat["value"], stat["max"], stat["relative"]),
            _format_stat(stat["hqValue"], stat["hqMax"], stat["relative"]),
        ])
    for effect in buff.get("restore", []):
        rows.append([effect["name"], _format_restore(effect), _format_restore(effect, hq=True)])
    if buff.get("exp"):
        rows.append(["经验值加成", f"+{buff['exp']}%", f"+{buff['exp']}%"])
    if buff.get("cures"):
        rows.append(["解除状态", "、".join(buff["cures"]), ""])

    has_hq = bool(hq_capable) and any(row[2] and row[2] != row[1] for row in rows)
    return rows, _buff_summary(buff), _buff_summary(buff, hq=True), has_hq, duration
