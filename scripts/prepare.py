"""Prepare pure manifest data for Notist and browser search/recipe/relation shards.

Zero asset URL coupling: stores only logical IDs (icon ID, portrait image ID,
and media availability flags). Concrete asset URLs (disabled / local / remote)
are resolved later at ``notist serve`` / ``notist build`` time.
"""

import json
import re
import shutil

if __package__:
    from .export_loader import (
        CATEGORIES, ITEM_CHUNK, ROOT,
        catalog_metadata, catalog_pages, category_name, load_data, write_json,
    )
    from .recipe_data import write_recipe_and_relations
    from .quest_data import prepare_quests
else:
    from export_loader import (
        CATEGORIES, ITEM_CHUNK, ROOT,
        catalog_metadata, catalog_pages, category_name, load_data, write_json,
    )
    from recipe_data import write_recipe_and_relations
    from quest_data import prepare_quests


def _read(root, rel_path):
    path = root / rel_path
    return json.loads(path.read_bytes()) if path.is_file() else {}


def _build_relations(records, by_id, families, peers, versions):
    family_members, named_families = {}, {}
    for name, ids in families:
        named_families.setdefault(name, []).append(ids)
        for i in ids:
            family_members.setdefault(i, []).append((name, ids))

    relation_keys = {}
    relation_tables = []

    def group_key(title, ids, current):
        members = tuple(j for j in ids if j in by_id)
        if not any(j != current for j in members):
            return None
        identity = (title, members)
        if identity not in relation_keys:
            key = len(relation_tables)
            relation_keys[identity] = key
            rows = [[str(j), by_id[j]["name"], by_id[j]["icon"], category_name(by_id[j]),
                     versions.get(j, "未归档")] for j in members]
            relation_tables.append([str(key), title, rows])
        return relation_keys[identity]

    def relations_for(item):
        i = item["id"]
        found = []
        for name, ids in family_members.get(i, []):
            key = group_key("同套装装备 · " + name, ids, i)
            if key is not None:
                found.append([key, "同套装装备 · " + name])
        if item["category"] == 112 and i not in family_members:
            variants = named_families.get(item["name"], [])
            labels = []
            for members in variants:
                suffixes = {m[0].lstrip("·") if (m := re.search(r"(?:\+\d+|·[^·+]+)$", by_id[j]["name"])) else "普通版"
                            for j in members if j in by_id}
                labels.append(suffixes.pop() if len(suffixes) == 1 else None)
            for n, members in enumerate(variants):
                title = "套装相关装备"
                if len(variants) > 1:
                    label = labels[n]
                    title += " · " + (label if label and labels.count(label) == 1 else f"第 {n + 1} 组")
                key = group_key(title, members, i)
                if key is not None:
                    found.append([key, title])
        if i in peers:
            key = group_key("同模型装备", peers[i], i)
            if key is not None:
                found.append([key, "同模型装备"])
        return found

    by_item = {item["id"]: relations_for(item) for item in records}
    return by_item, relation_tables


def _same_model_peers(records):
    """Group equipment/weapon/facewear items that share identical CSV model identity."""
    groups = {}
    for item in records:
        p = item.get("preview")
        if not p:
            continue
        kind = p.get("kind")
        if kind in ("equipment", "weapon"):
            key = (kind, p.get("slot", 0), p.get("modelMain", ""), p.get("modelSub", ""))
        elif kind == "facewear":
            key = (kind, p.get("model", ""))
        else:
            continue
        groups.setdefault(key, []).append(item["id"])
    return {iid: ids for ids in groups.values() if len(ids) > 1 for iid in ids}


def prepare(input_path=None, *, root=ROOT, emit_json=write_json):
    data_dir = input_path or (root / "data")
    manifest, items_doc, recipes, digest = load_data(data_dir, root=root)
    records = items_doc["items"]
    categories = items_doc.get("categories") or CATEGORIES
    (root / "content/.data/prepared.json").unlink(missing_ok=True)

    # This namespace belongs exclusively to this preparation script.
    shutil.rmtree(root / "static/generated", ignore_errors=True)

    reference = _read(root, "sources/reference.json")
    releases = reference.get("releases", {})
    versions = {i: releases["labels"][label] for first, last, label in releases.get("ranges", [])
                for i in range(first, last + 1)}
    families = reference.get("sets", {}).get("groups", [])

    equip_slots = items_doc.get("equipSlots", {})
    job_labels = items_doc.get("jobCategories", {})
    job_members = items_doc.get("jobMembers", {})
    stains = items_doc.get("stains", {})

    gear = {}
    unlocks = {}
    kits = {}
    music_ids = set()
    consumable_buffs = {}
    for item in records:
        iid = item["id"]
        sid = str(iid)
        if "equip" in item:
            eq = item["equip"]
            gear[iid] = [eq["itemLevel"], eq["slot"], eq["jobCategory"]]
        if "unlock" in item:
            unlocks.setdefault(item["unlock"], []).append(iid)
        if "portrait" in item:
            kits[sid] = item["portrait"]
        if "orchestrion" in item:
            music_ids.add(iid)
        if "consumable" in item:
            consumable_buffs[sid] = item["consumable"]

    books = recipes.get("books", {})
    crafting = recipes.get("byResult", {})
    peers = _same_model_peers(records)

    by_id = {i["id"]: i for i in records}
    relations_by_item, relation_tables = _build_relations(records, by_id, families, peers, versions)

    uses = {}
    for result, formulas in crafting.items():
        for recipe, craft, _, ingredients in formulas:
            for material, amount in ingredients:
                uses.setdefault(material, {}).setdefault(result, []).append([str(recipe), craft, str(amount)])

    catalog = catalog_metadata(manifest, digest, len(records), root=root)
    asset_path = catalog["assetPath"]
    assets = root / "static" / asset_path

    counts = write_recipe_and_relations(assets, by_id, books, crafting, uses,
                                        relation_tables, emit_json)
    if stains:
        emit_json(assets / "stains.json", stains)

    previews = {}
    for id_, sections in kits.items():
        if sections:
            image = next((p[2] for rows in sections.values() for p in rows if p[2]), 0)
            previews[id_] = [image, " · ".join(f"{kind} {len(rows)} 件" for kind, rows in sections.items())]

    consumables = {}
    consumables_hq = {}
    consumable_data = {}
    card_buffs = {}
    card_buffs_hq = {}
    card_durations = {}
    buff_counts = {}
    for item in records:
        if category_name(item, categories) not in CONSUMABLE_KINDS:
            continue
        iid = str(item["id"])
        buff = consumable_buffs.get(iid)
        if buff:
            _, summary, hq_summary, _, _ = _consumable_fields(buff, item["hq"])
            consumables[iid] = summary
            consumables_hq[iid] = hq_summary if item["hq"] else summary
            values = _buff_values(buff)
            consumable_data[iid] = {"hq": item["hq"], "values": values}
            card_buffs[iid] = _buff_card_lines(buff)
            card_buffs_hq[iid] = _buff_card_lines(buff, hq=True) if item["hq"] else card_buffs[iid]
            if buff.get("duration"):
                card_durations[iid] = _format_duration(buff["duration"])
            for tag in values:
                per_category = buff_counts.setdefault(tag, [0, 0])
                per_category[0 if item["category"] == 46 else 1] += 1
        else:
            summary = _consumable_summary(item["description"])
            consumables[iid] = summary
            consumables_hq[iid] = summary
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
    emit_json(assets / "index.json", [[
        i["id"], i["name"], i["category"], i["icon"], i["equipLevel"],
        *gear.get(i["id"], [None] * 3), versions.get(i["id"], "未归档"),
        int(not i["untradable"]),
        int(str(i["id"]) in crafting) if crafting else None,
    ] for i in records])

    pages = catalog_pages(records, manifest["source"], categories)
    private = root / "content/.data"
    shutil.rmtree(private, ignore_errors=True)

    gear_snapshot = {"slots": equip_slots, "jobLabels": job_labels}
    for chunk, start in enumerate(range(0, len(records), ITEM_CHUNK)):
        details = []
        for item in records[start:start + ITEM_CHUNK]:
            details.append(_item_record(
                item, gear, gear_snapshot, versions, counts,
                kits, previews, relations_by_item,
                music_ids, consumable_buffs.get(str(item["id"])),
                categories,
            ))
        emit_json(private / "items" / f"{chunk}.json", details)

    for page, record in enumerate(pages, 1):
        emit_json(private / "catalog" / f"page-{page}.json", record)

    # The build reads only this directory: routes plus the catalog identity.
    emit_json(private / "catalog.json", dict(catalog, items=[item["id"] for item in records]))
    prepare_quests(root=root, records=records, emit_json=emit_json, data_dir=data_dir)
    # Publish the receipt last: incomplete preparation must not be used by a build.
    emit_json(private / "prepared.json", {"assetPath": asset_path})
    print(f"Prepared {len(records)} item records and {len(pages)} catalog pages")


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
    """Split a food/medicine description into flavor text and effect lines.

    The game data only exposes a single description string.  The first line is
    the flavor text; following mechanical lines become effects, and a duration
    is lifted out for the item facts table.  Nothing is discarded: lines that
    cannot be classified stay in the flavor text.
    """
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
    """One compact effect line for catalog cards."""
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


def _item_record(item, gear, gear_snapshot, versions, counts, kits, previews,
                 relations, music_ids, buff, categories=None):
    i = item["id"]
    extra = gear.get(i)
    item_counts = counts.get(i, {})
    kind = category_name(item, categories)
    flavor, effects, duration = (
        _split_consumable(item["description"]) if kind in CONSUMABLE_KINDS
        else (item["description"], [], "")
    )
    buff_rows, buff_summary, buff_has_hq = [], "", False
    if buff:
        buff_rows, buff_summary, _, buff_has_hq, buff_duration = _consumable_fields(buff, item["hq"])
        if buff_rows:
            if buff_duration:
                duration = buff_duration
            effects = []
    kit_status, sections = "", []
    kit = kits.get(str(i))
    if kit is not None:
        kit_status = "已收录" if str(i) in previews else "未匹配"
        if kit_status == "已收录":
            sections = [[group, [[title, label, str(image) if image else ""]
                                 for title, label, image in parts]]
                        for group, parts in kit.items()]
    preview = item.get("preview")
    preview_spec = ""
    if preview:
        spec = dict(preview, itemId=i)
        if item.get("dyeCount"):
            spec["dyeCount"] = item["dyeCount"]
        preview_spec = json.dumps(spec, ensure_ascii=False, separators=(",", ":"))
    return {
        "id": str(i),
        "name": item["name"],
        "description": item["description"],
        "flavor": flavor,
        "effects": effects,
        "duration": duration,
        "buffRows": buff_rows,
        "buffSummary": buff_summary,
        "buffHasHq": buff_has_hq,
        "buffsStructured": bool(buff_rows),
        "category": str(item["category"]),
        "kind": kind,
        "searchCategory": str(item["searchCategory"]),
        "equipLevel": str(item["equipLevel"]),
        "rarity": str(item["rarity"]),
        "stackSize": str(item["stackSize"]),
        "unique": "是" if item["unique"] else "否",
        "untradable": "是" if item["untradable"] else "否",
        "hq": "是" if item["hq"] else "否",
        "icon": str(item["icon"]),
        "version": versions.get(i, "未归档"),
        "ilvl": str(extra[0]) if extra else "",
        "slots": "、".join(gear_snapshot["slots"][str(extra[1])]) if extra else "",
        "jobs": gear_snapshot["jobLabels"][str(extra[2])] if extra else "",
        "ingredientCount": item_counts.get("ingredientCount", 0),
        "bookCount": item_counts.get("bookCount", 0),
        "useCount": item_counts.get("useCount", 0),
        "kitStatus": kit_status,
        "kitSections": sections,
        "relations": relations.get(i, []),
        "hasOrchestrion": i in music_ids,
        "previewSpec": preview_spec,
    }
