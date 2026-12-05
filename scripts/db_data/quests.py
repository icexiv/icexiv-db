"""Build pure Chinese quest data from datamining-cn Quest.csv and quest/*/*.csv text sheets.

The CN ``Quest.csv`` uses the three-row datamining header, with the trailing
reward/classification block shifted 128 columns right of its header names.
Invariants in ``validate`` fail loudly if a future patch changes the layout.
"""

from __future__ import annotations

from collections import defaultdict
import csv
from pathlib import Path
import re

TAIL_OFFSET = 128
TAIL_START = 1439  # Level{Max}; every field from here on is shifted.

FIELDS = {
    "id": "#",
    "name": "Name",
    "expansion": "Expansion",
    "class_job_level": "ClassJobLevel[0]",
    "class_job_level_2": "ClassJobLevel[1]",
    "previous_quest_join": "PreviousQuestJoin",
    "quest_lock_join": "QuestLockJoin",
    "issuer_start": "Issuer{Start}",
    "issuer_location": "Issuer{Location}",
    "target_end": "Target{End}",
    "is_repeatable": "IsRepeatable",
    "repeat_interval": "RepeatIntervalType",
    "type": "Type",
    "festival": "Festival",
    "festival_begin": "FestivalBegin",
    "festival_end": "FestivalEnd",
    "beast_tribe": "BeastTribe",
    "beast_rank": "BeastReputationRank",
    "class_job_supply": "QuestClassJobSupply",
    "level_max": "Level{Max}",
    "class_job_required": "ClassJob{Required}",
    "reward_other_display": "QuestRewardOtherDisplay",
    "exp_factor": "ExpFactor",
    "gil_reward": "GilReward",
    "item_reward_type": "ItemRewardType",
    "emote_reward": "Emote{Reward}",
    "action_reward": "Action{Reward}",
    "other_reward": "Other{Reward}",
    "place_name": "PlaceName",
    "journal_genre": "JournalGenre",
    "icon": "Icon",
    "event_icon_type": "EventIconType",
    "sort_key": "SortKey",
    "hide_offer_icon": "HideOfferIcon",
}

ARRAYS = {
    "previous_quest": ("PreviousQuest[{i}]", 4),
    "quest_lock": ("QuestLock[{i}]", 2),
    "instance_content": ("InstanceContent[{i}]", 3),
    "item_reward": ("Item{Reward}[{i}]", 7),
    "item_count_reward": ("ItemCount{Reward}[{i}]", 7),
    "optional_item_reward": ("OptionalItem{Reward}[{i}]", 5),
    "optional_item_count_reward": ("OptionalItemCount{Reward}[{i}]", 5),
    "optional_item_hq_reward": ("OptionalItemIsHQ{Reward}[{i}]", 5),
}

DIRECT_ITEM_REWARD_TYPES = frozenset({1, 3, 5})
CLASS_JOB_REWARD_TYPE = 6
BEAST_RANK_REWARD_TYPE = 7

EXPANSIONS = {
    "0": "重生之境",
    "1": "苍穹之禁城",
    "2": "红莲之狂潮",
    "3": "暗影之逆焰",
    "4": "晓月之终途",
    "5": "金曦之遗辉",
}


def _read_csv(path: Path) -> list[list[str]]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.reader(stream))


def _cell(row: list[str], columns: dict[str, int], name: str) -> str:
    index = columns[name]
    if index >= TAIL_START:
        index += TAIL_OFFSET
    return row[index] if index < len(row) else ""


def _number(row: list[str], columns: dict[str, int], name: str) -> int:
    value = _cell(row, columns, name).strip()
    try:
        return int(value) if value else 0
    except ValueError:
        return 0


def _truth(row: list[str], columns: dict[str, int], name: str) -> bool:
    return _cell(row, columns, name).strip().lower() == "true"


def _array(row: list[str], columns: dict[str, int], key: str) -> list[int]:
    template, count = ARRAYS[key]
    return [_number(row, columns, template.replace("{i}", str(i))) for i in range(count)]


def _bool_array(row: list[str], columns: dict[str, int], key: str) -> list[bool]:
    template, count = ARRAYS[key]
    return [_truth(row, columns, template.replace("{i}", str(i))) for i in range(count)]


def _parse_subrow_key(raw: str) -> tuple[int, int] | None:
    parts = raw.strip().split(".")
    if len(parts) != 2:
        return None
    try:
        return int(parts[0]), int(parts[1])
    except ValueError:
        return None


def _row_int(row: list[str], idx: int) -> int:
    if idx < 0 or idx >= len(row):
        return 0
    raw = row[idx].strip()
    try:
        return int(raw) if raw else 0
    except ValueError:
        return 0


def _load_class_job_rewards(csv_dir: Path) -> dict[int, list[dict]]:
    path = csv_dir / "QuestClassJobReward.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    cat_col = header.get("ClassJobCategory", -1)
    rew_item_cols = [header.get(f"Reward{{Item}}[{i}]", -1) for i in range(4)]
    rew_amt_cols = [header.get(f"Reward{{Amount}}[{i}]", -1) for i in range(4)]
    req_item_cols = [header.get(f"Required{{Item}}[{i}]", -1) for i in range(4)]
    req_amt_cols = [header.get(f"Required{{Amount}}[{i}]", -1) for i in range(4)]

    grouped: dict[int, list[tuple[int, dict]]] = defaultdict(list)
    for row in rows[3:]:
        if not row:
            continue
        parsed = _parse_subrow_key(row[0])
        if parsed is None:
            continue
        main_id, sub_id = parsed
        if main_id == 0:
            continue
        rewards = [
            (_row_int(row, ic), _row_int(row, ac))
            for ic, ac in zip(rew_item_cols, rew_amt_cols)
            if _row_int(row, ic) > 0
        ]
        required = [
            (_row_int(row, ic), _row_int(row, ac))
            for ic, ac in zip(req_item_cols, req_amt_cols)
            if _row_int(row, ic) > 0
        ]
        if not rewards and not required:
            continue
        grouped[main_id].append((sub_id, {
            "subrow": sub_id,
            "classJobCategory": _row_int(row, cat_col),
            "rewards": rewards,
            "required": required,
        }))

    return {
        main_id: [entry for _, entry in sorted(entries, key=lambda pair: pair[0])]
        for main_id, entries in grouped.items()
    }


def _load_class_job_supplies(csv_dir: Path) -> dict[int, list[dict]]:
    path = csv_dir / "QuestClassJobSupply.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    cat_col = header.get("ClassJobCategory", -1)
    npc_col = header.get("ENpcResident", -1)
    item_col = header.get("Item", -1)
    amt_col = header.get("AmountRequired", -1)
    hq_col = header.get("ItemHQ", -1)

    grouped: dict[int, list[tuple[int, dict]]] = defaultdict(list)
    for row in rows[3:]:
        if not row:
            continue
        parsed = _parse_subrow_key(row[0])
        if parsed is None:
            continue
        main_id, sub_id = parsed
        if main_id == 0:
            continue
        item_id = _row_int(row, item_col)
        if item_id <= 0:
            continue
        hq = hq_col >= 0 and hq_col < len(row) and row[hq_col].strip().lower() == "true"
        grouped[main_id].append((sub_id, {
            "subrow": sub_id,
            "classJobCategory": _row_int(row, cat_col),
            "npc": _row_int(row, npc_col),
            "itemId": item_id,
            "qty": _row_int(row, amt_col),
            "hq": hq,
        }))

    return {
        main_id: [entry for _, entry in sorted(entries, key=lambda pair: pair[0])]
        for main_id, entries in grouped.items()
    }


def _load_beast_rank_bonuses(csv_dir: Path) -> dict[int, dict]:
    path = csv_dir / "BeastRankBonus.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    item_col = header.get("Item", -1)
    qty_cols = [header.get(f"Item{{Quantity}}[{i}]", -1) for i in range(8)]

    result: dict[int, dict] = {}
    for row in rows[3:]:
        if not row:
            continue
        row_id = _row_int(row, 0)
        item_id = _row_int(row, item_col)
        if row_id <= 0 or item_id <= 0:
            continue
        quantities = [_row_int(row, c) for c in qty_cols]
        result[row_id] = {
            "itemId": item_id,
            "quantities": quantities,
        }
    return result


def clean_step(text: str, item_names: dict[str, str]) -> str:
    """Turn quest journal markup into readable text for the static page."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")

    def sheet_ref(match: re.Match[str]) -> str:
        item_id = match.group(1)
        return "「" + item_names.get(item_id, "物品 #" + item_id) + "」"

    text = re.sub(r"<Sheet\(Item,\s*([0-9]+)\s*,\s*[0-9]+\)\s*/>", sheet_ref, text)
    text = re.sub(r"<Highlight>(.*?)</Highlight>", r"\1", text, flags=re.S)
    text = re.sub(r"<Gui\([^>]*\)/>", "", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = text.replace("ObjectParameter(1)", "冒险者")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _quest_text_files(text_dir: Path) -> dict[int, Path]:
    found: dict[int, list[Path]] = defaultdict(list)
    if text_dir.is_dir():
        for path in text_dir.glob("*/*.csv"):
            match = re.search(r"_(\d{5})\.csv$", path.name)
            if match:
                found[int(match.group(1)) + 65536].append(path)
    result: dict[int, Path] = {}
    for quest_id, paths in found.items():
        paths.sort(key=lambda p: (p.name.startswith("Tst"), p.name))
        result[quest_id] = paths[0]
    return result


def _read_steps(path: Path | None, item_names: dict[str, str]) -> list[str]:
    if path is None:
        return []
    steps = []
    for row in _read_csv(path)[3:]:
        if len(row) < 3:
            continue
        key, text = row[1], row[2]
        if not re.search(r"_SEQ_\d+$", key):
            continue
        cleaned = clean_step(text, item_names)
        if cleaned and cleaned not in ("无", "无。"):
            steps.append(cleaned)
    return steps


def _label_map(rows: list[list[str]], key_index: int, value_index: int) -> dict[str, str]:
    result = {}
    for row in rows[3:]:
        if len(row) <= max(key_index, value_index):
            continue
        key = row[key_index].strip()
        if key and key != "0":
            result[key] = row[value_index]
    return result


def _validate(quests: list[dict], genres: dict, places: dict, *, has_beast_bonus: bool) -> None:
    by_id = {q["id"]: q for q in quests}
    for q in quests:
        if q["genre"] and str(q["genre"]) not in genres:
            raise ValueError(f"Unknown JournalGenre {q['genre']} on quest {q['id']}")
        if q["place"] and str(q["place"]) not in places:
            raise ValueError(f"Unknown PlaceName {q['place']} on quest {q['id']}")
        if q["sort"] < 0:
            raise ValueError(f"Invalid SortKey on quest {q['id']}")
    checks = {
        67140: {"genre": 3, "place": 62, "sort": 25, "gil": 753, "item": 10074},
        70126: {"genre": 244, "place": 53, "sort": 221, "gil": 679, "item": 36857},
    }
    for qid, expected in checks.items():
        q = by_id.get(qid)
        if not q:
            continue
        for key, value in expected.items():
            if key == "item":
                fixed = [r["itemId"] for r in q["itemRewards"] if r["role"] == "fixed"]
                actual = fixed[0] if fixed else None
            elif key == "gil":
                actual = q["rewards"]["gil"]
            else:
                actual = q[key]
            if actual != value:
                raise ValueError(
                    f"Quest {qid} field {key}: expected {value!r}, got {actual!r}. "
                    "The CN Quest.csv layout may have changed."
                )
    # Verify polymorphic reward dispatch on known regression quests.
    if q67749 := by_id.get(67749):
        if any(r["itemId"] == 4 and r["role"] == "fixed" for r in q67749["itemRewards"]):
            raise ValueError("Quest 67749 misclassified QuestClassJobReward row 4 as Wind Shard")
    if has_beast_bonus and (q67826 := by_id.get(67826)):
        if any(r["itemId"] == 2 and r["role"] == "fixed" for r in q67826["itemRewards"]):
            raise ValueError("Quest 67826 misclassified BeastRankBonus row 2 as Fire Shard")
        if not any(r["itemId"] == 21080 and r["role"] == "beast_rank" for r in q67826["itemRewards"]):
            raise ValueError("Quest 67826 missing resolved BeastRankBonus item 21080")


def build_quests(csv_dir: Path, item_names: dict[str, str], *, commit: str = "") -> dict | None:
    quest_csv = csv_dir / "Quest.csv"
    if not quest_csv.is_file():
        return None

    quest_rows = _read_csv(quest_csv)
    header = {name: index for index, name in enumerate(quest_rows[1]) if name}
    missing = [field for field in FIELDS.values() if field not in header]
    if missing:
        raise ValueError("Quest.csv is missing fields: " + ", ".join(missing))

    columns = {key: header[field] for key, field in FIELDS.items()}
    for template, count in ARRAYS.values():
        for i in range(count):
            name = template.replace("{i}", str(i))
            if name not in header:
                raise ValueError(f"Quest.csv is missing field: {name}")
            columns[name] = header[name]

    categories = {
        row[0]: {"name": row[1], "section": row[4]}
        for row in _read_csv(csv_dir / "JournalCategory.csv")[3:]
        if len(row) >= 5 and row[0] != "0"
    }
    genres = {
        row[0]: {"name": row[4], "category": row[2], "icon": row[1]}
        for row in _read_csv(csv_dir / "JournalGenre.csv")[3:]
        if len(row) >= 5 and row[0] != "0"
    }
    places = _label_map(_read_csv(csv_dir / "PlaceName.csv"), 0, 1)
    npcs = _label_map(_read_csv(csv_dir / "ENpcResident.csv"), 0, 1)
    beast_tribes = _label_map(_read_csv(csv_dir / "BeastTribe.csv"), 0, 11)
    festivals = _label_map(_read_csv(csv_dir / "Festival.csv"), 0, 1)
    text_files = _quest_text_files(csv_dir / "quest")
    class_job_rewards = _load_class_job_rewards(csv_dir)
    class_job_supplies = _load_class_job_supplies(csv_dir)
    beast_rank_bonuses = _load_beast_rank_bonuses(csv_dir)

    quests = []
    used_genres: set[str] = set()
    used_places: set[str] = set()
    used_npcs: set[str] = set()
    text_count = 0

    for row in quest_rows[3:]:
        name = _cell(row, columns, "name").strip()
        quest_id = _number(row, columns, "id")
        if not name or quest_id == 0:
            continue

        genre = _number(row, columns, "journal_genre")
        place = _number(row, columns, "place_name")
        issuer = _number(row, columns, "issuer_start")
        target = _number(row, columns, "target_end")
        beast = _number(row, columns, "beast_tribe")
        reward_type = _number(row, columns, "item_reward_type")
        supply_ref = _number(row, columns, "class_job_supply")

        item_rewards: list[dict] = []
        turn_ins: list[dict] = []

        raw_items = _array(row, columns, "item_reward")
        raw_counts = _array(row, columns, "item_count_reward")
        if reward_type in DIRECT_ITEM_REWARD_TYPES:
            for iid, cnt in zip(raw_items, raw_counts):
                if iid > 0:
                    item_rewards.append({
                        "role": "fixed",
                        "itemId": iid,
                        "qty": cnt,
                        "hq": False,
                        "meta": None,
                    })
        elif reward_type == CLASS_JOB_REWARD_TYPE:
            seen_refs: set[int] = set()
            for ref_id in raw_items:
                if ref_id <= 0 or ref_id in seen_refs:
                    continue
                seen_refs.add(ref_id)
                for sub in class_job_rewards.get(ref_id, []):
                    meta_base: dict = {}
                    if sub["classJobCategory"]:
                        meta_base["classJobCategory"] = sub["classJobCategory"]
                    if sub["required"]:
                        meta_base["exchange"] = True
                    meta = meta_base or None
                    for iid, cnt in sub["rewards"]:
                        item_rewards.append({
                            "role": "class_job",
                            "itemId": iid,
                            "qty": cnt,
                            "hq": False,
                            "meta": meta,
                        })
                    req_meta = {"classJobCategory": sub["classJobCategory"]} if sub["classJobCategory"] else None
                    for iid, cnt in sub["required"]:
                        turn_ins.append({
                            "role": "class_job_required",
                            "itemId": iid,
                            "qty": cnt,
                            "hq": False,
                            "meta": req_meta,
                        })
        elif reward_type == BEAST_RANK_REWARD_TYPE:
            seen_refs = set()
            for ref_id in raw_items:
                if ref_id <= 0 or ref_id in seen_refs:
                    continue
                seen_refs.add(ref_id)
                bonus = beast_rank_bonuses.get(ref_id)
                if not bonus:
                    continue
                quantities = bonus["quantities"]
                pos_qtys = [q for q in quantities if q > 0]
                min_qty = min(pos_qtys) if pos_qtys else 0
                max_qty = max(pos_qtys) if pos_qtys else 0
                meta = {"quantities": quantities, "minQty": min_qty, "maxQty": max_qty}
                if beast:
                    meta["beastTribe"] = beast
                item_rewards.append({
                    "role": "beast_rank",
                    "itemId": bonus["itemId"],
                    "qty": min_qty,
                    "hq": False,
                    "meta": meta,
                })

        for iid, cnt, hq in zip(
            _array(row, columns, "optional_item_reward"),
            _array(row, columns, "optional_item_count_reward"),
            _bool_array(row, columns, "optional_item_hq_reward"),
        ):
            if iid > 0:
                item_rewards.append({
                    "role": "optional",
                    "itemId": iid,
                    "qty": cnt,
                    "hq": hq,
                    "meta": None,
                })

        if supply_ref > 0:
            for sup in class_job_supplies.get(supply_ref, []):
                meta_s: dict = {}
                if sup["classJobCategory"]:
                    meta_s["classJobCategory"] = sup["classJobCategory"]
                if sup["npc"]:
                    meta_s["npc"] = sup["npc"]
                    used_npcs.add(str(sup["npc"]))
                turn_ins.append({
                    "role": "turn_in",
                    "itemId": sup["itemId"],
                    "qty": sup["qty"],
                    "hq": sup["hq"],
                    "meta": meta_s or None,
                })

        rewards = {
            "gil": _number(row, columns, "gil_reward"),
            "exp": _number(row, columns, "exp_factor"),
            "emote": _number(row, columns, "emote_reward"),
            "action": _number(row, columns, "action_reward"),
            "other": _number(row, columns, "other_reward"),
        }
        steps = _read_steps(text_files.get(quest_id), item_names)
        if steps:
            text_count += 1

        if genre:
            used_genres.add(str(genre))
        if place:
            used_places.add(str(place))
        for npc in (issuer, target):
            if npc:
                used_npcs.add(str(npc))

        quests.append({
            "id": quest_id,
            "name": name,
            "expansion": _number(row, columns, "expansion"),
            "level": _number(row, columns, "class_job_level"),
            "level2": _number(row, columns, "class_job_level_2"),
            "genre": genre,
            "place": place,
            "sort": _number(row, columns, "sort_key"),
            "event": _number(row, columns, "event_icon_type"),
            "icon": _number(row, columns, "icon"),
            "prev": [v for v in _array(row, columns, "previous_quest") if v],
            "prevJoin": _number(row, columns, "previous_quest_join"),
            "lock": [v for v in _array(row, columns, "quest_lock") if v],
            "lockJoin": _number(row, columns, "quest_lock_join"),
            "issuer": issuer,
            "issuerLocation": _number(row, columns, "issuer_location"),
            "target": target,
            "repeatable": _truth(row, columns, "is_repeatable"),
            "repeatInterval": _number(row, columns, "repeat_interval"),
            "beast": beast,
            "beastRank": _number(row, columns, "beast_rank"),
            "festival": _number(row, columns, "festival"),
            "festivalBegin": _number(row, columns, "festival_begin"),
            "festivalEnd": _number(row, columns, "festival_end"),
            "instance": [v for v in _array(row, columns, "instance_content") if v],
            "classJobRequired": _number(row, columns, "class_job_required"),
            "rewards": rewards,
            "itemRewards": item_rewards,
            "turnIns": turn_ins,
            "steps": steps,
        })

    quests.sort(key=lambda q: q["id"])
    if not quests:
        raise ValueError("No named quests found")
    if len({q["id"] for q in quests}) != len(quests):
        raise ValueError("Duplicate quest ids")

    _validate(quests, genres, places, has_beast_bonus=bool(beast_rank_bonuses))
    used_categories = {genres[str(q["genre"])]["category"] for q in quests if str(q["genre"]) in genres}

    return {
        "source": {
            "kind": "datamining",
            "language": "chs",
            "commit": commit or "",
            "tailOffset": TAIL_OFFSET,
            "rewardFormat": "typed-v2",
            "count": len(quests),
            "textCount": text_count,
        },
        "expansions": dict(EXPANSIONS),
        "categories": {k: categories[k] for k in sorted(used_categories) if k in categories},
        "genres": {k: genres[k] for k in sorted(used_genres & set(genres))},
        "places": {k: places[k] for k in sorted(used_places & set(places))},
        "npcs": {k: npcs[k] for k in sorted(used_npcs & set(npcs))},
        "beastTribes": beast_tribes,
        "festivals": festivals,
        "quests": quests,
    }
