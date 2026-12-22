"""Pure CSV lookup table loaders for datamining-cn sheets."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
import json
from pathlib import Path
import re

from .csv_io import as_flag, as_int, find_col, raw_rows, sheet

EMOTE_TIMELINE_RE = re.compile(r"^ActionTimeline\d+$")
OUTFIT_SLOT_COLS = (
    "MainHand", "OffHand", "Head", "Body", "Hands", "Legs", "Feet",
    "Earrings", "Necklace", "Bracelets", "Ring",
)

SLOT_NAMES = [
    "主手", "副手", "头部", "身体", "手部", "腰部", "腿部", "脚部",
    "耳部", "颈部", "腕部", "手指", "手指", "灵魂水晶",
]
CRAFT_TYPES = ["刻木匠", "锻铁匠", "铸甲匠", "雕金匠", "制革匠", "裁衣匠", "炼金术士", "烹调师"]
PORTRAIT_DECOR = {"1": "背衬", "2": "图案", "3": "肖像外框", "4": "铭牌外框", "5": "装饰物"}
PORTRAIT_CSVS = (
    "BannerCondition.csv", "GameConditionValueArray.csv", "Action.csv",
    "BannerBg.csv", "BannerFrame.csv", "BannerDecoration.csv", "BannerTimeline.csv",
    "CharaCardBase.csv", "CharaCardDecoration.csv", "CharaCardHeader.csv",
)


@dataclass(frozen=True)
class ActionRow:
    kind: int
    data: tuple[int, ...]
    data_hq: tuple[int, ...]


@dataclass
class Tables:
    categories: dict[str, list[str]] = field(default_factory=dict)
    stains: dict[str, dict] = field(default_factory=dict)
    equip_slots: dict[str, list[str]] = field(default_factory=dict)
    job_categories: dict[str, str] = field(default_factory=dict)
    job_members: dict[str, list[str]] = field(default_factory=dict)
    has_equipment: bool = False
    actions: dict[int, ActionRow] = field(default_factory=dict)
    foods: dict[int, dict[str, str]] = field(default_factory=dict)
    base_params: dict[int, str] = field(default_factory=dict)
    statuses: dict[int, str] = field(default_factory=dict)
    orchestrion_paths: dict[int, str] = field(default_factory=dict)
    emotes_by_unlock: dict[int, dict] = field(default_factory=dict)
    riding_map_unlocks: set[int] = field(default_factory=set)
    mahjong_voice_unlocks: set[int] = field(default_factory=set)
    chara_links: dict[str, dict[int, int]] = field(default_factory=dict)
    model_chara: dict[int, list[int]] = field(default_factory=dict)
    bardings: dict[int, list[int]] = field(default_factory=dict)
    glasses: dict[int, tuple[int, int]] = field(default_factory=dict)
    outfits: dict[int, list[int]] = field(default_factory=dict)
    furniture: dict[int, list[tuple[str, int]]] = field(default_factory=dict)
    customize: dict[int, dict] = field(default_factory=dict)


def load_categories(csv_dir: Path, base_path: Path) -> dict[str, list[str]]:
    base = json.loads(base_path.read_text(encoding="utf-8"))
    path = csv_dir / "ItemUICategory.csv"
    if not path.is_file():
        return base
    out = dict(base)
    for row in sheet(path):
        cid = row.get("#", "")
        name = (row.get("Name") or "").strip()
        if cid and cid != "0" and name:
            group = out[cid][1] if cid in out else "其他"
            out[cid] = [name, group]
    return {k: out[k] for k in sorted(out, key=int)}


def load_stains(csv_dir: Path) -> dict[str, dict]:
    path = csv_dir / "Stain.csv"
    if not path.is_file():
        return {}
    out: dict[str, dict] = {}
    for row in sheet(path):
        sid = as_int(row, "#")
        name = (row.get("Name") or "").strip()
        if sid and name:
            out[str(sid)] = {
                "name": name,
                "color": f"#{as_int(row, 'Color') & 0xFFFFFF:06x}",
                "shade": as_int(row, "Shade"),
            }
    return out


def load_equipment_meta(csv_dir: Path) -> tuple[bool, dict[str, list[str]], dict[str, str], dict[str, list[str]]]:
    required = ("ClassJob.csv", "ClassJobCategory.csv", "EquipSlotCategory.csv")
    if not all((csv_dir / name).is_file() for name in required):
        return False, {}, {}, {}

    jobs = {as_int(r, "#"): r["Name"] for r in sheet(csv_dir / "ClassJob.csv") if r.get("Name") and as_int(r, "#")}
    job_categories = {str(as_int(r, "#")): r["Name"] for r in sheet(csv_dir / "ClassJobCategory.csv")}
    _, cat_rows = raw_rows(csv_dir / "ClassJobCategory.csv")
    job_members = {
        r[0]: [name for j, name in jobs.items() if 2 + j < len(r) and r[2 + j] == "True"]
        for r in cat_rows
    }
    equip_slots = {
        r["#"]: list(dict.fromkeys(n for n, v in zip(SLOT_NAMES, list(r.values())[1:]) if v == "1"))
        for r in sheet(csv_dir / "EquipSlotCategory.csv")
    }
    return True, equip_slots, job_categories, job_members


def load_actions(csv_dir: Path) -> dict[int, ActionRow]:
    path = csv_dir / "ItemAction.csv"
    if not path.is_file():
        return {}
    out: dict[int, ActionRow] = {}
    for row in sheet(path):
        aid = as_int(row, "#")
        out[aid] = ActionRow(
            kind=as_int(row, "Action"),
            data=tuple(as_int(row, f"Data{i}") for i in range(9)),
            data_hq=tuple(as_int(row, f"DataHQ{i}") for i in range(9)),
        )
    return out


def load_tables(csv_dir: Path, categories_base: Path) -> Tables:
    has_equip, equip_slots, job_categories, job_members = load_equipment_meta(csv_dir)
    tables = Tables(
        categories=load_categories(csv_dir, categories_base),
        stains=load_stains(csv_dir),
        equip_slots=equip_slots,
        job_categories=job_categories,
        job_members=job_members,
        has_equipment=has_equip,
        actions=load_actions(csv_dir),
        chara_links={"mount": {}, "companion": {}, "ornament": {}},
        furniture=defaultdict(list),
    )

    if (csv_dir / "ItemFood.csv").is_file() and (csv_dir / "BaseParam.csv").is_file():
        tables.foods = {as_int(r, "#"): r for r in sheet(csv_dir / "ItemFood.csv")}
        tables.base_params = {as_int(r, "#"): r["Name"] for r in sheet(csv_dir / "BaseParam.csv")}
        if (csv_dir / "Status.csv").is_file():
            tables.statuses = {as_int(r, "#"): r["Name"] for r in sheet(csv_dir / "Status.csv")}

    if (csv_dir / "OrchestrionPath.csv").is_file():
        tables.orchestrion_paths = {
            as_int(r, "#"): r.get("File", "") for r in sheet(csv_dir / "OrchestrionPath.csv")
        }

    if (csv_dir / "Emote.csv").is_file():
        timeline_csv = csv_dir / "ActionTimeline.csv"
        timelines = {as_int(r, "#"): r["Key"] for r in sheet(timeline_csv)} if timeline_csv.is_file() else {}
        for row in sheet(csv_dir / "Emote.csv"):
            eid = as_int(row, "#")
            link = as_int(row, "UnlockLink")
            if not eid or not link:
                continue
            timeline_ids = [as_int(row, col) for col in row if EMOTE_TIMELINE_RE.match(col)]
            target = {"emote": eid, "name": row["Name"],
                      "timelines": [[tid, timelines[tid]] for tid in timeline_ids if tid and timelines.get(tid)]}
            spec = tables.emotes_by_unlock.setdefault(link, {"kind": "emote", "emotes": []})
            if as_int(row, "TextCommand"):
                spec["emotes"].append(target)
            else:
                spec.setdefault("variants", []).append(target)

    # Both MountSpeed condition slots can hold an unlock key. The published CN
    # sheets leave the second condition and EmjVoiceNpc's unlock column unnamed.
    if (csv_dir / "MountSpeed.csv").is_file():
        for row in raw_rows(csv_dir / "MountSpeed.csv")[1]:
            if int(row[0]):
                tables.riding_map_unlocks.update(int(link) for link in row[1:3] if int(link))
    if (csv_dir / "EmjVoiceNpc.csv").is_file():
        tables.mahjong_voice_unlocks = {
            int(row[1]) for row in raw_rows(csv_dir / "EmjVoiceNpc.csv")[1] if int(row[0]) and int(row[1])
        }

    if (csv_dir / "MirageStoreSetItem.csv").is_file():
        for row in sheet(csv_dir / "MirageStoreSetItem.csv"):
            item_id = as_int(row, "#")
            members = [as_int(row, col) for col in OUTFIT_SLOT_COLS if col in row]
            if item_id and any(members):
                tables.outfits[item_id] = [member for member in members if member]

    for kind, fname, col in (
        ("mount", "Mount.csv", "ModelChara"),
        ("companion", "Companion.csv", "Model"),
        ("ornament", "Ornament.csv", "Model"),
    ):
        p = csv_dir / fname
        if p.is_file():
            for row in sheet(p):
                rid, mc = as_int(row, "#"), as_int(row, col)
                if rid and mc:
                    tables.chara_links[kind][rid] = mc

    if (csv_dir / "ModelChara.csv").is_file():
        for row in sheet(csv_dir / "ModelChara.csv"):
            mc = as_int(row, "#")
            if mc:
                tables.model_chara[mc] = [
                    as_int(row, "Type"),
                    as_int(row, "Model"),
                    as_int(row, "Base"),
                    as_int(row, "Variant"),
                ]

    if (csv_dir / "BuddyEquip.csv").is_file():
        for row in sheet(csv_dir / "BuddyEquip.csv"):
            bid = as_int(row, "#")
            if bid:
                tables.bardings[bid] = [
                    as_int(row, "ModelTop"),
                    as_int(row, "ModelBody"),
                    as_int(row, "ModelLegs"),
                ]

    if (csv_dir / "Glasses.csv").is_file():
        hdr, rows = raw_rows(csv_dir / "Glasses.csv")
        style_idx = find_col(hdr, "Style", default=2)
        for row in rows:
            if len(row) <= max(1, style_idx):
                continue
            gid = int(row[0]) if row[0].isdigit() else 0
            model = int(row[1]) if row[1].isdigit() else 0
            style = int(row[style_idx]) if row[style_idx].lstrip("-").isdigit() else 0
            if gid and model:
                tables.glasses[gid] = (model, style)

    for kind, fname in (("indoor", "HousingFurniture.csv"), ("outdoor", "HousingYardObject.csv")):
        p = csv_dir / fname
        if p.is_file():
            for row in sheet(p):
                item_id, mkey = as_int(row, "Item"), as_int(row, "ModelKey")
                if item_id and mkey and (kind, mkey) not in tables.furniture[item_id]:
                    tables.furniture[item_id].append((kind, mkey))

    if (csv_dir / "CharaMakeCustomize.csv").is_file():
        by_item: dict[int, list[tuple[int, int]]] = defaultdict(list)
        for row in sheet(csv_dir / "CharaMakeCustomize.csv"):
            hint_item, cid, fid = as_int(row, "HintItem"), as_int(row, "#"), as_int(row, "FeatureID")
            if hint_item and fid:
                by_item[hint_item].append((cid, fid))
        for item_id, entries in by_item.items():
            first_row = min(r for r, _ in entries)
            feature_kind = "facepaint" if first_row >= 2400 else "hairstyle"
            feature_ids = sorted({fid for _, fid in entries})
            tables.customize[item_id] = {
                "kind": "customize",
                "featureKind": feature_kind,
                "featureId": feature_ids[0],
                **({"featureIds": feature_ids} if len(feature_ids) > 1 else {}),
            }

    return tables


def build_recipes(
    csv_dir: Path,
    raw_by_id: dict[int, dict[str, str]],
    actions: dict[int, ActionRow],
) -> dict[str, dict]:
    recipes_csv = csv_dir / "Recipe.csv"
    if not actions or not recipes_csv.is_file():
        return {"books": {}, "byResult": {}}

    rlt_map: dict[int, tuple[int, int]] = {}
    rlt_csv = csv_dir / "RecipeLevelTable.csv"
    if rlt_csv.is_file():
        for row in sheet(rlt_csv):
            rid = as_int(row, "#")
            if rid:
                rlt_map[rid] = (as_int(row, "ClassJobLevel"), as_int(row, "Stars"))

    books: dict[int, int] = {}
    for iid, row in raw_by_id.items():
        act = actions.get(as_int(row, "ItemAction"))
        if act and act.kind == 2136 and act.data[0]:
            key = act.data[0]
            if key in books:
                raise ValueError(f"Duplicate recipe book mapping: {key} -> {iid}")
            books[key] = iid

    contents: dict[int, list] = {}
    by_result: dict[int, list] = {}
    for row in sheet(recipes_csv):
        key = as_int(row, "SecretRecipeBook")
        result = as_int(row, "ItemResult")
        if not result:
            continue
        if result not in raw_by_id:
            raise ValueError(f"Unknown result item: {result}")
        recipe, yield_ = as_int(row, "#"), as_int(row, "AmountResult")
        level, stars = rlt_map.get(as_int(row, "RecipeLevelTable"), (0, 0))
        ingredients = []
        for slot in range(8):
            amount = as_int(row, f"AmountIngredient{slot}")
            if amount:
                ing = as_int(row, f"Ingredient{slot}")
                if ing not in raw_by_id:
                    raise ValueError(f"Unknown ingredient {ing} in recipe {recipe}")
                ingredients.append([ing, amount])
        by_result.setdefault(result, []).append(
            [recipe, CRAFT_TYPES[as_int(row, "CraftType")], yield_, ingredients, level, stars]
        )
        if key:
            contents.setdefault(books[key], []).append([recipe, result, yield_])

    return {
        "books": {str(k): contents[k] for k in sorted(contents)},
        "byResult": {str(k): by_result[k] for k in sorted(by_result)},
    }


def build_portraits(
    csv_dir: Path,
    raw_by_id: dict[int, dict[str, str]],
    actions: dict[int, ActionRow],
    portrait_ids: set[int],
) -> dict[int, dict]:
    if not portrait_ids or not all((csv_dir / name).is_file() for name in PORTRAIT_CSVS):
        return {}

    keys: dict[tuple[str, str], int] = {}
    for iid in sorted(portrait_ids):
        row = raw_by_id[iid]
        act = actions[as_int(row, "ItemAction")]
        match act.kind:
            case 29459:
                pair = ("9", row["AdditionalData"])
            case 2633:
                pair = ("2", str(act.data[0]))
            case _:
                raise ValueError(f"Unexpected portrait kit action {act.kind} on item {iid}")
        if pair in keys:
            raise ValueError(f"Duplicate portrait kit key {pair}")
        keys[pair] = iid

    _, arr_rows = raw_rows(csv_dir / "GameConditionValueArray.csv")
    arrays = {v[0]: [i for i in v[1:] if i != "0"] for v in arr_rows}

    conditions: dict[str, set[int]] = defaultdict(set)
    for r in sheet(csv_dir / "BannerCondition.csv"):
        kind = r["UnlockType1"]
        key = r["UnlockCriteria10"]
        candidates = [("9", i) for i in arrays[key]] if kind == "11" else [(kind, key)]
        conditions[r["#"]].update(keys[k] for k in candidates if k in keys)

    action_names = {r["#"]: r["Name"] for r in sheet(csv_dir / "Action.csv")}
    kits: dict[int, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    for table, group, kind in (
        ("BannerBg", "肖像", "背景"),
        ("BannerFrame", "肖像", "装饰框"),
        ("BannerDecoration", "肖像", "装饰物"),
        ("BannerTimeline", "肖像", "姿势（动作图标）"),
        ("CharaCardBase", "冒险者铭牌", "底色"),
        ("CharaCardDecoration", "冒险者铭牌", None),
        ("CharaCardHeader", "冒险者铭牌", None),
    ):
        header, rows = raw_rows(csv_dir / f"{table}.csv")
        start = header.index("UnlockCondition")
        for values in rows:
            row = dict(zip(header, values))
            owners: set[int] = set().union(*(conditions[c] for c in values[start:start + 4] if c != "0"))
            if not owners:
                continue
            label = row["Name"]
            if table == "BannerTimeline":
                label = label or action_names[row["AdditionalData"]]
                parts = [(kind, row["Icon"])]
            elif table == "CharaCardHeader":
                parts = [
                    (title, row[field])
                    for title, field in (("上边框", "TopImage"), ("下边框", "BottomImage"))
                    if row[field] != "0"
                ]
            else:
                parts = [(kind or PORTRAIT_DECOR[row["Component"]], row["Image"])]
            for owner in owners:
                kits[owner][group].extend([title, label, int(image)] for title, image in parts)

    return {i: dict(kits[i]) for i in sorted(portrait_ids)}


def food_stats(food: dict[str, str], base_params: dict[int, str]) -> list[dict]:
    stats = []
    for slot in range(3):
        bp = as_int(food, f"BaseParam{slot}")
        if not bp:
            continue
        stats.append({
            "name": base_params.get(bp, f"参数 #{bp}"),
            "relative": as_flag(food, f"IsRelative{slot}"),
            "value": as_int(food, f"Value{slot}"),
            "max": as_int(food, f"Max{slot}"),
            "hqValue": as_int(food, f"ValueHQ{slot}"),
            "hqMax": as_int(food, f"MaxHQ{slot}"),
        })
    return stats


def build_achievements(
    csv_dir: Path,
    valid_items: set[int],
) -> dict | None:
    """Build normalized ``achievements`` rows, lookup dictionaries, and reward ``item_relations``."""
    ach_path = csv_dir / "Achievement.csv"
    if not ach_path.is_file():
        return None

    kinds: dict[str, str] = {}
    if (csv_dir / "AchievementKind.csv").is_file():
        for row in sheet(csv_dir / "AchievementKind.csv"):
            kid = as_int(row, "#")
            name = row.get("Name", "").strip()
            if kid > 0 and name:
                kinds[str(kid)] = name

    categories: dict[str, dict] = {}
    cat_to_kind: dict[int, int] = {}
    if (csv_dir / "AchievementCategory.csv").is_file():
        for row in sheet(csv_dir / "AchievementCategory.csv"):
            cid = as_int(row, "#")
            name = row.get("Name", "").strip()
            kid = as_int(row, "AchievementKind")
            if cid > 0 and name:
                categories[str(cid)] = {"name": name, "kind": kid}
                cat_to_kind[cid] = kid

    titles_all: dict[int, dict[str, str]] = {}
    if (csv_dir / "Title.csv").is_file():
        for row in sheet(csv_dir / "Title.csv"):
            tid = as_int(row, "#")
            m = row.get("Masculine", "").strip()
            f = row.get("Feminine", "").strip()
            if tid > 0 and (m or f):
                titles_all[tid] = {"m": m or f, "f": f or m}

    achievements: list[dict] = []
    used_titles: dict[str, dict[str, str]] = {}
    rewards_by_item: dict[int, list[int]] = defaultdict(list)

    for row in sheet(ach_path):
        aid = as_int(row, "#")
        name = row.get("Name", "").strip()
        if aid <= 0 or not name:
            continue
        cat_id = as_int(row, "AchievementCategory")
        kind_id = cat_to_kind.get(cat_id, 0)
        title_id = as_int(row, "Title")
        if title_id > 0 and title_id in titles_all:
            used_titles[str(title_id)] = titles_all[title_id]
        achievements.append({
            "id": aid,
            "name": name,
            "description": row.get("Description", "").strip(),
            "points": as_int(row, "Points"),
            "categoryId": cat_id,
            "kindId": kind_id,
            "titleId": title_id,
        })
        item_id = as_int(row, "Item")
        if item_id > 0 and item_id in valid_items:
            rewards_by_item[item_id].append(aid)

    achievements.sort(key=lambda a: a["id"])
    relations: list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]] = []
    for item_id in sorted(rewards_by_item):
        for pos, aid in enumerate(sorted(set(rewards_by_item[item_id]))):
            relations.append((item_id, "source", "achievement", aid, "reward", 1, 0, None, pos, None))

    return {
        "achievements": achievements,
        "relations": relations,
        "lookups": {
            "achievement_categories": categories,
            "achievement_kinds": kinds,
            "titles": used_titles,
        },
    }


def build_mirage_outfit_relations(
    outfits: dict[int, list[int]],
    valid_items: set[int],
) -> list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]]:
    """Project MirageStoreSetItem outfit <-> piece packing edges into ``item_relations``."""
    relations: list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]] = []
    uses_by_part: dict[int, list[int]] = defaultdict(list)

    for outfit_id in sorted(outfits):
        if outfit_id not in valid_items:
            continue
        members = [mid for mid in outfits[outfit_id] if mid in valid_items]
        if not members:
            continue
        for pos, part_id in enumerate(members):
            relations.append((outfit_id, "source", "mirage_outfit", part_id, "pack", 1, 0, outfit_id, pos, None))
            if outfit_id not in uses_by_part[part_id]:
                uses_by_part[part_id].append(outfit_id)

    for part_id in sorted(uses_by_part):
        for pos, outfit_id in enumerate(uses_by_part[part_id]):
            relations.append((part_id, "use", "mirage_outfit", outfit_id, "pack_material", 1, 0, outfit_id, pos, None))

    return relations
