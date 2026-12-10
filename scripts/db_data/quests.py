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
# In CN Quest.csv, columns from ToDoCompleteSeq[0] (1175) onward — including
# ToDoQty[0..23] (1199..1222) and Level{Max}..HideOfferIcon (1439..1525) — are
# shifted 128 columns right of their header names. Head columns (<= 150, including
# Script{Instruction}[0..49] and Script{Arg}[0..49]) are unshifted.
TAIL_START = 1175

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

OPTIONAL_FIELDS = {
    "class_job_category": "ClassJobCategory[0]",
    "class_job_unlock": "ClassJob{Unlock}",
    "grand_company": "GrandCompany",
    "grand_company_rank": "GrandCompanyRank",
    "bell_start": "Bell{Start}",
    "bell_end": "Bell{End}",
    "satisfaction_npc": "SatisfactionNpc",
    "satisfaction_level": "SatisfactionLevel",
    "mount_required": "Mount{Required}",
    "is_house_required": "IsHouseRequired",
    "delivery_quest": "DeliveryQuest",
    "currency_reward": "CurrencyReward",
    "currency_reward_count": "CurrencyRewardCount",
    "instance_unlock": "InstanceContent{Unlock}",
    "reputation_reward": "ReputationReward",
    "tomestone_reward": "Tomestone{Reward}",
    "tomestone_count": "TomestoneCount{Reward}",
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

OPTIONAL_ARRAYS = {
    "catalyst_item": ("Item{Catalyst}[{i}]", 3),
    "catalyst_count": ("ItemCount{Catalyst}[{i}]", 3),
    "general_action_reward": ("GeneralAction{Reward}[{i}]", 2),
    "script_instruction": ("Script{Instruction}[{i}]", 50),
    "script_arg": ("Script{Arg}[{i}]", 50),
    "todo_qty": ("ToDoQty[{i}]", 24),
    "todo_location": ("ToDoLocation[{i}][0]", 24),
}

OTHER_REWARD_PLACEHOLDERS = frozenset({"", "？？？？", "三贝刂 讠式"})
TEXT_PLACEHOLDERS = frozenset({"", "无", "无。", "空", "空。", "空栏", "空栏。", "-1", "(CUT)"})
RITEM_RE = re.compile(r"^RITEM(?:\d+|_ADD_\d+)$")
INSTANCEDUNGEON_RE = re.compile(r"^(?:INSTANCEDUNGEON\d+|CONTENT_START)$")
DIALOGUE_SPEAKER_RE = re.compile(r"_\d{5}_([A-Z0-9]+)")
GENERIC_SHOP_NAMES = frozenset({"", "购买道具", "购买装备", "购买物品"})
CORE_PVE_CONTENT_TYPES = frozenset({2, 4, 5, 21, 28, 30})  # 迷宫挑战/讨伐歼灭战/大型任务/深层迷宫/绝境战/特殊迷宫探索

DIRECT_ITEM_REWARD_TYPES = frozenset({1, 3, 5})
CLASS_JOB_REWARD_TYPE = 6
BEAST_RANK_REWARD_TYPE = 7
MIN_QUEST_ID = 65536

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
    index = columns.get(name)
    if index is None:
        return ""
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


def _array_spec(key: str) -> tuple[str, int]:
    return ARRAYS[key] if key in ARRAYS else OPTIONAL_ARRAYS[key]


def _array(row: list[str], columns: dict[str, int], key: str) -> list[int]:
    template, count = _array_spec(key)
    return [_number(row, columns, template.replace("{i}", str(i))) for i in range(count)]


def _str_array(row: list[str], columns: dict[str, int], key: str) -> list[str]:
    template, count = _array_spec(key)
    return [_cell(row, columns, template.replace("{i}", str(i))).strip() for i in range(count)]


def _bool_array(row: list[str], columns: dict[str, int], key: str) -> list[bool]:
    template, count = _array_spec(key)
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


def _load_addition_conditions(csv_dir: Path) -> dict[int, list[int]]:
    """Read QuestAcceptAdditionCondition.csv and return extra prerequisite quest IDs (>= 65536)."""
    path = csv_dir / "QuestAcceptAdditionCondition.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    result: dict[int, list[int]] = {}
    for row in rows[3:]:
        if not row:
            continue
        qid = _row_int(row, 0)
        if qid < MIN_QUEST_ID:
            continue
        reqs: list[int] = []
        for col in (2, 3, 4):
            val = _row_int(row, col)
            if val >= MIN_QUEST_ID and val != qid and val not in reqs:
                reqs.append(val)
        if reqs:
            result[qid] = reqs
    return result


def _load_scenario_tree(csv_dir: Path) -> dict[int, dict]:
    """Read ScenarioTree.csv (canonical MSQ tree, including starting-city opening quests)."""
    path = csv_dir / "ScenarioTree.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    result: dict[int, dict] = {}
    for row in rows[3:]:
        if len(row) < 8:
            continue
        qid = _row_int(row, 0)
        if qid < MIN_QUEST_ID:
            continue
        result[qid] = {
            "type": _row_int(row, 1),      # 0=Common, 1=Limsa, 2=Gridania, 3=Ul'dah
            "chapter": _row_int(row, 4),
            "order": _row_int(row, 7),
        }
    return result


def _load_redo_chapters(csv_dir: Path) -> tuple[dict[int, int], dict[str, str]]:
    """Read QuestChapter.csv + QuestRedoChapterUI.csv for official New Game+ chapter labels."""
    ch_path = csv_dir / "QuestChapter.csv"
    ui_path = csv_dir / "QuestRedoChapterUI.csv"
    if not ch_path.is_file() or not ui_path.is_file():
        return {}, {}
    ui_names: dict[str, str] = {}
    for row in _read_csv(ui_path)[3:]:
        if len(row) >= 10 and row[0].strip() and row[0].strip() != "0":
            name = row[9].strip()
            part = row[10].strip() if len(row) > 10 else ""
            if name:
                ui_names[row[0].strip()] = f"{name} · {part}" if part else name
    quest_to_chapter: dict[int, int] = {}
    for row in _read_csv(ch_path)[3:]:
        if len(row) < 3:
            continue
        qid = _row_int(row, 1)
        ch_id = _row_int(row, 2)
        if qid >= MIN_QUEST_ID and ch_id > 0 and str(ch_id) in ui_names:
            quest_to_chapter[qid] = ch_id
    return quest_to_chapter, ui_names


def clean_step(
    text: str,
    item_names: dict[str, str],
    sheet_maps: dict[str, dict[str, str]] | None = None,
) -> str:
    """Turn quest journal markup into readable text for the static page."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    maps = sheet_maps or {}

    def sheet_ref(match: re.Match[str]) -> str:
        kind = match.group(1)
        row_id = match.group(2)
        if kind == "Item":
            return "「" + item_names.get(row_id, "物品 #" + row_id) + "」"
        if kind == "ItemHQ":
            return "「" + item_names.get(row_id, "物品 #" + row_id) + "（HQ）」"
        if kind == "ItemMP":
            return "「" + item_names.get(row_id, "物品 #" + row_id) + "（收藏品）」"
        table = maps.get(kind)
        if table and row_id in table:
            return "「" + table[row_id] + "」"
        return ""

    text = re.sub(
        r"<Sheet\(([A-Za-z0-9_]+)\s*,\s*([0-9]+)\s*(?:,\s*[0-9]+\s*)?\)\s*/>",
        sheet_ref,
        text,
    )

    def if_else(match: re.Match[str]) -> str:
        a = match.group(1).strip()
        b = match.group(2).strip()
        if not a:
            return b
        if not b or a == b:
            return a
        return f"{a}/{b}"

    # Resolve simple conditional gender/title branches before stripping remaining tags.
    text = re.sub(r"<If\([^>]*\)>(.*?)<Else/>(.*?)</If>", if_else, text, flags=re.S)
    text = re.sub(r"<Highlight>(.*?)</Highlight>", r"\1", text, flags=re.S)
    text = re.sub(r"<Gui\([^>]*\)/>", "", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = text.replace("ObjectParameter(1)", "冒险者")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _format_dialogue_speaker(key: str) -> str:
    match = DIALOGUE_SPEAKER_RE.search(key)
    if not match:
        return ""
    token = match.group(1)
    if token == "SYSTEM":
        return "系统"
    if token == "POP":
        return "气泡"
    if re.fullmatch(r"Q\d*", token):
        return "选项提示"
    if re.fullmatch(r"A\d*", token):
        return "对话选项"
    return token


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


def _read_quest_text(
    path: Path | None,
    item_names: dict[str, str],
    todo_qtys: list[int],
    todo_locs: list[int],
    level_coords: dict[int, list],
    sheet_maps: dict[str, dict[str, str]] | None = None,
) -> tuple[list[str], list[dict], list[list[str]]]:
    if path is None:
        return [], [], []
    steps: list[str] = []
    todos: list[dict] = []
    dialogues: list[list[str]] = []
    for row in _read_csv(path)[3:]:
        if len(row) < 3:
            continue
        key, text = row[1], row[2]
        if re.search(r"_SEQ_\d+$", key):
            cleaned = clean_step(text, item_names, sheet_maps)
            if cleaned not in TEXT_PLACEHOLDERS:
                steps.append(cleaned)
        elif todo_match := re.search(r"_TODO_(\d+)$", key):
            cleaned = clean_step(text, item_names, sheet_maps)
            if cleaned not in TEXT_PLACEHOLDERS:
                idx = int(todo_match.group(1))
                qty = todo_qtys[idx] if 0 <= idx < len(todo_qtys) else 0
                entry: dict = {"text": cleaned, "qty": qty}
                lid = todo_locs[idx] if 0 <= idx < len(todo_locs) else 0
                coord = level_coords.get(lid) if lid > 0 else None
                if coord:
                    entry["loc"] = coord
                todos.append(entry)
        else:
            cleaned = clean_step(text, item_names, sheet_maps)
            if cleaned not in TEXT_PLACEHOLDERS:
                dialogues.append([_format_dialogue_speaker(key), cleaned])
    return steps, todos, dialogues


def _label_map(rows: list[list[str]], key_index: int, value_index: int) -> dict[str, str]:
    result = {}
    for row in rows[3:]:
        if len(row) <= max(key_index, value_index):
            continue
        key = row[key_index].strip()
        if key and key != "0":
            result[key] = row[value_index]
    return result


def _optional_label_map(csv_dir: Path, filename: str, value_col: str = "Name", fallback_idx: int = 1) -> dict[str, str]:
    path = csv_dir / filename
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    idx = header.get(value_col, fallback_idx)
    return {k: v.strip() for k, v in _label_map(rows, 0, idx).items() if v.strip()}


def _load_beast_tribes(csv_dir: Path) -> dict[str, str]:
    """Read BeastTribe.csv; CN shifts Name one column right (col 11 is DisplayOrder, col 12 is Name)."""
    path = csv_dir / "BeastTribe.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    name_idx = header.get("Name", 11)
    result: dict[str, str] = {}
    for row in rows[3:]:
        if len(row) <= name_idx:
            continue
        key = row[0].strip()
        if not key or key == "0":
            continue
        val = row[name_idx].strip()
        if len(row) > name_idx + 1 and val.isdigit() and row[name_idx + 1].strip():
            val = row[name_idx + 1].strip()
        if val:
            result[key] = val
    return result


def _load_quest_reward_others(csv_dir: Path) -> dict[str, dict]:
    path = csv_dir / "QuestRewardOther.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    icon_idx = header.get("Icon", 1)
    name_idx = header.get("Name", 2)
    result: dict[str, dict] = {}
    for row in rows[3:]:
        if len(row) <= max(icon_idx, name_idx):
            continue
        key = row[0].strip()
        name = row[name_idx].strip()
        if not key or key == "0" or name in OTHER_REWARD_PLACEHOLDERS:
            continue
        result[key] = {"name": name, "icon": _row_int(row, icon_idx)}
    return result


def _load_instances(csv_dir: Path) -> dict[str, str]:
    """Map InstanceContent IDs to display names via ContentFinderCondition.csv (ContentLinkType == 1)."""
    path = csv_dir / "ContentFinderCondition.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    link_idx = header.get("ContentLinkType", 3)
    content_idx = header.get("Content", 4)
    name_idx = header.get("Name", 44)
    result: dict[str, str] = {}
    for row in rows[3:]:
        if len(row) <= max(link_idx, content_idx, name_idx):
            continue
        if _row_int(row, link_idx) != 1:
            continue
        cid = _row_int(row, content_idx)
        name = row[name_idx].strip()
        if cid > 0 and name and str(cid) not in result:
            result[str(cid)] = name
    return result


def _load_tomestone_items(csv_dir: Path) -> dict[int, int]:
    """Map Tomestones index (from Quest.csv Tomestone{Reward}) to Item ID via TomestonesItem.csv."""
    path = csv_dir / "TomestonesItem.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    item_idx = header.get("Item", 1)
    tome_idx = header.get("Tomestones", 3)
    result: dict[int, int] = {}
    for row in rows[3:]:
        if len(row) <= max(item_idx, tome_idx):
            continue
        tome_id = _row_int(row, tome_idx)
        item_id = _row_int(row, item_idx)
        if tome_id > 0 and item_id > 0:
            result[tome_id] = item_id
    return result


def _load_level_coords(csv_dir: Path) -> dict[int, list]:
    """Resolve Level.csv ID -> [placeNameId, mapX, mapY] via Map.csv."""
    level_path = csv_dir / "Level.csv"
    map_path = csv_dir / "Map.csv"
    if not level_path.is_file() or not map_path.is_file():
        return {}

    map_rows = _read_csv(map_path)
    if len(map_rows) < 4:
        return {}
    mh = {name: i for i, name in enumerate(map_rows[1]) if name}
    sf_idx = mh.get("SizeFactor", 8)
    ox_idx = mh.get("Offset{X}", 9)
    oy_idx = mh.get("Offset{Y}", 10)
    place_idx = mh.get("PlaceName", 12)
    maps: dict[int, tuple[float, float, float, int]] = {}
    for row in map_rows[3:]:
        if len(row) <= max(sf_idx, ox_idx, oy_idx, place_idx):
            continue
        mid = _row_int(row, 0)
        sf = _row_int(row, sf_idx)
        pid = _row_int(row, place_idx)
        if mid > 0 and sf > 0 and pid > 0:
            maps[mid] = (float(sf), float(_row_int(row, ox_idx)), float(_row_int(row, oy_idx)), pid)

    level_rows = _read_csv(level_path)
    if len(level_rows) < 4:
        return {}
    lh = {name: i for i, name in enumerate(level_rows[1]) if name}
    x_idx = lh.get("X", 1)
    z_idx = lh.get("Z", 3)
    m_idx = lh.get("Map", 8)
    coords: dict[int, list] = {}
    for row in level_rows[3:]:
        if len(row) <= max(x_idx, z_idx, m_idx):
            continue
        lid = _row_int(row, 0)
        mid = _row_int(row, m_idx)
        m = maps.get(mid)
        if lid <= 0 or m is None:
            continue
        try:
            lx = float(row[x_idx])
            lz = float(row[z_idx])
        except ValueError:
            continue
        sf, ox, oy, pid = m
        c = sf / 100.0
        mx = round((41.0 / c) * (((lx + ox) * c + 1024.0) / 2048.0) + 1.0, 1)
        my = round((41.0 / c) * (((lz + oy) * c + 1024.0) / 2048.0) + 1.0, 1)
        if 1.0 <= mx <= 45.0 and 1.0 <= my <= 45.0:
            coords[lid] = [pid, mx, my, mid]
    return coords


def _load_duties(csv_dir: Path) -> tuple[dict[int, dict], dict[int, int], dict[int, list[int]]]:
    """Load ContentFinderCondition duties, InstanceContent->CFC map, and UnlockQuest->CFCs map."""
    cfc_path = csv_dir / "ContentFinderCondition.csv"
    if not cfc_path.is_file():
        return {}, {}, {}
    rows = _read_csv(cfc_path)
    if len(rows) < 4:
        return {}, {}, {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    tt_col = header.get("TerritoryType", 2)
    link_col = header.get("ContentLinkType", 3)
    content_col = header.get("Content", 4)
    uq_col = header.get("UnlockQuest", 15)
    lv_req_col = header.get("ClassJobLevel{Required}", 18)
    lv_sync_col = header.get("ClassJobLevel{Sync}", 19)
    ilv_req_col = header.get("ItemLevel{Required}", 20)
    ilv_sync_col = header.get("ItemLevel{Sync}", 21)
    name_col = header.get("Name", 44)
    ct_col = header.get("ContentType", 46)
    img_col = header.get("Image", 51)

    ct_names = _optional_label_map(csv_dir, "ContentType.csv", "Name", 1)
    tt_exp: dict[int, int] = {}
    tt_path = csv_dir / "TerritoryType.csv"
    if tt_path.is_file():
        tt_rows = _read_csv(tt_path)
        if len(tt_rows) >= 4:
            tth = {name: i for i, name in enumerate(tt_rows[1]) if name}
            exp_col = tth.get("ExVersion", 30)
            for tr in tt_rows[3:]:
                tid = _row_int(tr, 0)
                if tid > 0:
                    tt_exp[tid] = _row_int(tr, exp_col)

    duties: dict[int, dict] = {}
    ic_to_duty: dict[int, int] = {}
    unlock_by_quest: dict[int, list[int]] = defaultdict(list)

    for row in rows[3:]:
        if len(row) <= name_col:
            continue
        cid = _row_int(row, 0)
        name = row[name_col].strip()
        if cid <= 0 or not name:
            continue
        link_type = _row_int(row, link_col)
        content_id = _row_int(row, content_col) if link_type == 1 else 0
        ct_id = _row_int(row, ct_col)
        ct_name = ct_names.get(str(ct_id), "")
        tt_id = _row_int(row, tt_col)
        duties[cid] = {
            "id": cid,
            "contentId": content_id,
            "name": name,
            "contentType": ct_id,
            "typeName": ct_name,
            "expansion": tt_exp.get(tt_id, 0),
            "levelReq": _row_int(row, lv_req_col),
            "levelSync": _row_int(row, lv_sync_col),
            "ilvlReq": _row_int(row, ilv_req_col),
            "ilvlSync": _row_int(row, ilv_sync_col),
            "image": _row_int(row, img_col),
            "reqDutyId": 0,
        }
        if content_id > 0 and content_id not in ic_to_duty:
            ic_to_duty[content_id] = cid
        uq = _row_int(row, uq_col)
        if uq >= MIN_QUEST_ID and cid not in unlock_by_quest[uq]:
            unlock_by_quest[uq].append(cid)
        # Second unlock-condition pair (col 16 = type 1 for Quest, col 17 = Quest ID; e.g. Unreal trials).
        if _row_int(row, uq_col + 1) == 1:
            uq2 = _row_int(row, uq_col + 2)
            if uq2 >= MIN_QUEST_ID and cid not in unlock_by_quest[uq2]:
                unlock_by_quest[uq2].append(cid)

    # Resolve prerequisite duty (InstanceContent.ReqInstance; shifted +1 to col 55 on CN CSVs).
    ic_path = csv_dir / "InstanceContent.csv"
    if ic_path.is_file():
        ic_rows = _read_csv(ic_path)
        if len(ic_rows) >= 4:
            ich = {name: i for i, name in enumerate(ic_rows[1]) if name}
            req_col = ich.get("ReqInstance", 54)
            for ir in ic_rows[3:]:
                ic_id = _row_int(ir, 0)
                did = ic_to_duty.get(ic_id)
                if not did:
                    continue
                req_ic = _row_int(ir, req_col)
                if req_ic not in ic_to_duty:
                    req_ic = _row_int(ir, req_col + 1)
                req_did = ic_to_duty.get(req_ic, 0)
                if req_did and req_did != did:
                    duties[did]["reqDutyId"] = req_did

    return duties, ic_to_duty, dict(unlock_by_quest)


def _load_param_grow(csv_dir: Path) -> dict[int, tuple[int, int]]:
    """Map level -> (ScaledQuestXP, QuestExpModifier) from ParamGrow.csv."""
    path = csv_dir / "ParamGrow.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    scaled_idx = header.get("ScaledQuestXP", 4)
    mod_idx = header.get("QuestExpModifier", 8)
    result: dict[int, tuple[int, int]] = {}
    for row in rows[3:]:
        if len(row) <= max(scaled_idx, mod_idx):
            continue
        lv = _row_int(row, 0)
        if lv > 0:
            result[lv] = (_row_int(row, scaled_idx), _row_int(row, mod_idx))
    return result


def _load_gc_ranks(csv_dir: Path) -> dict[str, str]:
    """Map '{gc_id}:{rank_id}' -> rank title across the 3 Grand Companies."""
    result: dict[str, str] = {}
    for gc_id, filename in (
        (1, "GCRankLimsaMaleText.csv"),
        (2, "GCRankGridaniaMaleText.csv"),
        (3, "GCRankUldahMaleText.csv"),
    ):
        path = csv_dir / filename
        if not path.is_file():
            continue
        rows = _read_csv(path)
        if len(rows) < 4:
            continue
        for row in rows[3:]:
            if len(row) < 2:
                continue
            rank_id = _row_int(row, 0)
            name = row[1].strip()
            if rank_id > 0 and name:
                result[f"{gc_id}:{rank_id}"] = name
    return result


def _load_cfc_unlocks(csv_dir: Path) -> dict[int, list[str]]:
    """Reverse-index ContentFinderCondition.UnlockQuest -> list of duty names."""
    path = csv_dir / "ContentFinderCondition.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    uq_idx = header.get("UnlockQuest", 15)
    name_idx = header.get("Name", 44)
    result: dict[int, list[str]] = defaultdict(list)
    for row in rows[3:]:
        if len(row) <= max(uq_idx, name_idx):
            continue
        qid = _row_int(row, uq_idx)
        name = row[name_idx].strip()
        if qid >= MIN_QUEST_ID and name and name not in result[qid]:
            result[qid].append(name)
        if _row_int(row, uq_idx + 1) == 1:
            qid2 = _row_int(row, uq_idx + 2)
            if qid2 >= MIN_QUEST_ID and name and name not in result[qid2]:
                result[qid2].append(name)
    return dict(result)


def _load_mount_speed_unlocks(csv_dir: Path) -> dict[int, list[int]]:
    """Reverse-index MountSpeed.Quest -> list of PlaceName IDs via TerritoryType.csv."""
    ms_path = csv_dir / "MountSpeed.csv"
    tt_path = csv_dir / "TerritoryType.csv"
    if not ms_path.is_file() or not tt_path.is_file():
        return {}
    tt_rows = _read_csv(tt_path)
    if len(tt_rows) < 4:
        return {}
    tth = {name: i for i, name in enumerate(tt_rows[1]) if name}
    ms_col = tth.get("MountSpeed", -1)
    place_col = tth.get("PlaceName", -1)
    if ms_col < 0 or place_col < 0:
        return {}
    ms_to_places: dict[int, list[int]] = defaultdict(list)
    for row in tt_rows[3:]:
        ms_id = _row_int(row, ms_col)
        pid = _row_int(row, place_col)
        if ms_id > 0 and pid > 0 and pid not in ms_to_places[ms_id]:
            ms_to_places[ms_id].append(pid)

    ms_rows = _read_csv(ms_path)
    if len(ms_rows) < 4:
        return {}
    msh = {name: i for i, name in enumerate(ms_rows[1]) if name}
    q_col = msh.get("Quest", 1)
    result: dict[int, list[int]] = defaultdict(list)
    for row in ms_rows[3:]:
        ms_id = _row_int(row, 0)
        qid = _row_int(row, q_col)
        if qid >= MIN_QUEST_ID:
            for pid in ms_to_places.get(ms_id, []):
                if pid not in result[qid]:
                    result[qid].append(pid)
    return dict(result)


def _load_shop_unlocks(csv_dir: Path) -> dict[int, list[str]]:
    """Reverse-index GilShop.Quest -> named shops unlocked by the quest."""
    path = csv_dir / "GilShop.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    name_idx = header.get("Name", 1)
    q_idx = header.get("Quest", 3)
    result: dict[int, list[str]] = defaultdict(list)
    for row in rows[3:]:
        if len(row) <= max(name_idx, q_idx):
            continue
        qid = _row_int(row, q_idx)
        name = row[name_idx].strip()
        if qid >= MIN_QUEST_ID and name and name not in GENERIC_SHOP_NAMES and name not in result[qid]:
            result[qid].append(name)
    return dict(result)


def _load_satisfaction_npcs(csv_dir: Path) -> dict[int, int]:
    """Map SatisfactionNpc ID -> ENpcResident ID."""
    path = csv_dir / "SatisfactionNpc.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    npc_idx = header.get("Npc", 1)
    result: dict[int, int] = {}
    for row in rows[3:]:
        sid = _row_int(row, 0)
        npc = _row_int(row, npc_idx)
        if sid > 0 and npc > 0:
            result[sid] = npc
    return result


def _load_delivery_quests(csv_dir: Path) -> dict[int, int]:
    """Map DeliveryQuest row ID -> Quest ID."""
    path = csv_dir / "DeliveryQuest.csv"
    if not path.is_file():
        return {}
    rows = _read_csv(path)
    if len(rows) < 4:
        return {}
    header = {name: i for i, name in enumerate(rows[1]) if name}
    q_idx = header.get("Quest", 1)
    result: dict[int, int] = {}
    for row in rows[3:]:
        did = _row_int(row, 0)
        qid = _row_int(row, q_idx)
        if did > 0 and qid >= MIN_QUEST_ID:
            result[did] = qid
    return result


def _validate(
    quests: list[dict],
    genres: dict,
    places: dict,
    *,
    has_beast_bonus: bool,
    has_add_cond: bool = False,
    has_text_files: bool = False,
    has_level_coords: bool = False,
) -> None:
    by_id = {q["id"]: q for q in quests}
    for q in quests:
        if q["genre"] and str(q["genre"]) not in genres:
            raise ValueError(f"Unknown JournalGenre {q['genre']} on quest {q['id']}")
        if q["place"] and str(q["place"]) not in places:
            raise ValueError(f"Unknown PlaceName {q['place']} on quest {q['id']}")
        if q["sort"] < 0:
            raise ValueError(f"Invalid SortKey on quest {q['id']}")
        for pid in q["prev"]:
            if pid < MIN_QUEST_ID:
                raise ValueError(f"Quest {q['id']} contains non-quest prev id {pid} (CN PreviousQuest[1] shift?)")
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
    if q70598 := by_id.get(70598):
        if q70598.get("prev0Seq") != 4 or 4 in q70598["prev"]:
            raise ValueError("Quest 70598 misparsed CN PreviousQuest[1] sequence step 4 as a quest id")
    if has_add_cond and (q70115 := by_id.get(70115)):
        if not {69661, 69667, 70000}.issubset(set(q70115.get("addPrev", []))):
            raise ValueError("Quest 70115 missing QuestAcceptAdditionCondition prerequisites")
    if has_text_files and (q67140 := by_id.get(67140)):
        todos = q67140.get("todos", [])
        if len(todos) < 5 or todos[4].get("qty") != 2:
            raise ValueError("Quest 67140 missing ToDoQty +128 alignment (expected qty=2 on todo[4])")
    if q65540 := by_id.get(65540):
        if not any(t["itemId"] == 5498 and t["role"] == "script_turn_in" for t in q65540.get("turnIns", [])):
            raise ValueError("Quest 65540 missing RITEM0 script_turn_in item 5498")
    if has_level_coords and (q65540 := by_id.get(65540)):
        if not q65540.get("requirements", {}).get("issuerCoord"):
            raise ValueError("Quest 65540 missing resolved issuerCoord from Level.csv + Map.csv")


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
    for key, field in OPTIONAL_FIELDS.items():
        if field in header:
            columns[key] = header[field]
    for template, count in ARRAYS.values():
        for i in range(count):
            name = template.replace("{i}", str(i))
            if name not in header:
                raise ValueError(f"Quest.csv is missing field: {name}")
            columns[name] = header[name]
    for template, count in OPTIONAL_ARRAYS.values():
        for i in range(count):
            name = template.replace("{i}", str(i))
            if name in header:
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
    beast_tribes = _load_beast_tribes(csv_dir)
    festivals = _label_map(_read_csv(csv_dir / "Festival.csv"), 0, 1)
    class_jobs = _optional_label_map(csv_dir, "ClassJob.csv", "Name", 1)
    grand_companies = _optional_label_map(csv_dir, "GrandCompany.csv", "Name", 1)
    beast_ranks = _optional_label_map(csv_dir, "BeastReputationRank.csv", "Name", 2)
    reward_others = _load_quest_reward_others(csv_dir)
    emotes = _optional_label_map(csv_dir, "Emote.csv", "Name", 1)
    actions = _optional_label_map(csv_dir, "Action.csv", "Name", 1)
    general_actions = _optional_label_map(csv_dir, "GeneralAction.csv", "Name", 1)
    instances = _load_instances(csv_dir)
    tomestone_items = _load_tomestone_items(csv_dir)
    level_coords = _load_level_coords(csv_dir)
    duties_by_id, ic_to_duty, cfc_unlock_by_quest = _load_duties(csv_dir)
    param_grow = _load_param_grow(csv_dir)
    gc_ranks = _load_gc_ranks(csv_dir)
    cfc_unlocks = _load_cfc_unlocks(csv_dir)
    mount_speed_unlocks = _load_mount_speed_unlocks(csv_dir)
    shop_unlocks = _load_shop_unlocks(csv_dir)
    satisfaction_npcs = _load_satisfaction_npcs(csv_dir)
    delivery_quests = _load_delivery_quests(csv_dir)
    mounts = _optional_label_map(csv_dir, "Mount.csv", "Singular", 1)
    sheet_maps = {
        "EventItem": _optional_label_map(csv_dir, "EventItem.csv", "Singular", 1),
        "EObj": _optional_label_map(csv_dir, "EObjName.csv", "Singular", 1),
        "BNpcName": _optional_label_map(csv_dir, "BNpcName.csv", "Singular", 1),
    }

    text_files = _quest_text_files(csv_dir / "quest")
    class_job_rewards = _load_class_job_rewards(csv_dir)
    class_job_supplies = _load_class_job_supplies(csv_dir)
    beast_rank_bonuses = _load_beast_rank_bonuses(csv_dir)
    addition_conditions = _load_addition_conditions(csv_dir)
    scenario_tree = _load_scenario_tree(csv_dir)
    quest_redo_chapters, redo_chapter_names = _load_redo_chapters(csv_dir)

    quests = []
    quest_duties: list[tuple[int, int, str, int]] = []
    used_duty_ids: set[int] = set()
    used_genres: set[str] = set()
    used_places: set[str] = set()
    used_npcs: set[str] = set()
    used_class_jobs: set[str] = set()
    used_grand_companies: set[str] = set()
    used_gc_ranks: set[str] = set()
    used_beast_ranks: set[str] = set()
    used_reward_others: set[str] = set()
    used_emotes: set[str] = set()
    used_actions: set[str] = set()
    used_general_actions: set[str] = set()
    used_instances: set[str] = set()
    used_mounts: set[str] = set()
    text_count = 0

    for row in quest_rows[3:]:
        name = _cell(row, columns, "name").strip()
        quest_id = _number(row, columns, "id")
        if not name or quest_id == 0:
            continue

        genre = _number(row, columns, "journal_genre")
        place = _number(row, columns, "place_name")
        issuer = _number(row, columns, "issuer_start")
        issuer_loc = _number(row, columns, "issuer_location")
        target = _number(row, columns, "target_end")
        beast = _number(row, columns, "beast_tribe")
        beast_rank = _number(row, columns, "beast_rank")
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

        for iid, cnt in zip(
            _array(row, columns, "catalyst_item"),
            _array(row, columns, "catalyst_count"),
        ):
            if iid > 0 and cnt > 0:
                item_rewards.append({
                    "role": "catalyst",
                    "itemId": iid,
                    "qty": cnt,
                    "hq": False,
                    "meta": None,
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

        existing_turn_in_ids = {t["itemId"] for t in turn_ins}
        script_ins_list = _str_array(row, columns, "script_instruction")
        script_arg_list = _array(row, columns, "script_arg")
        script_duties_clear: list[int] = []
        script_duties_req: list[int] = []
        for ins, arg in zip(script_ins_list, script_arg_list):
            if arg <= 0 or not ins:
                continue
            if RITEM_RE.match(ins) and str(arg) in item_names:
                if arg not in existing_turn_in_ids:
                    existing_turn_in_ids.add(arg)
                    turn_ins.append({
                        "role": "script_turn_in",
                        "itemId": arg,
                        "qty": 0,
                        "hq": False,
                        "meta": None,
                    })
            elif INSTANCEDUNGEON_RE.match(ins) and arg in ic_to_duty:
                did = ic_to_duty[arg]
                if did not in script_duties_clear:
                    script_duties_clear.append(did)
            elif ins == "COMPLETED_CONTENTS_01" and arg in ic_to_duty:
                did = ic_to_duty[arg]
                if did not in script_duties_req:
                    script_duties_req.append(did)

        emote_id = _number(row, columns, "emote_reward")
        action_id = _number(row, columns, "action_reward")
        other_id = _number(row, columns, "other_reward")
        gen_actions = [v for v in _array(row, columns, "general_action_reward") if v > 0]
        inst_unlock = _number(row, columns, "instance_unlock")
        job_unlock = _number(row, columns, "class_job_unlock")
        rep_reward = _number(row, columns, "reputation_reward")
        cur_reward = _number(row, columns, "currency_reward")
        cur_count = _number(row, columns, "currency_reward_count")
        tome_idx = _number(row, columns, "tomestone_reward")
        tome_count = _number(row, columns, "tomestone_count")
        tome_item = tomestone_items.get(tome_idx, 0) if tome_idx > 0 else 0

        level = _number(row, columns, "class_job_level")
        level_max = _number(row, columns, "level_max")
        exp_factor = _number(row, columns, "exp_factor")
        rewards: dict = {
            "gil": _number(row, columns, "gil_reward"),
            "exp": exp_factor,
            "emote": emote_id,
            "action": action_id,
            "other": other_id if (not reward_others or str(other_id) in reward_others) else 0,
        }
        if exp_factor > 0 and level in param_grow:
            scaled_xp, xp_mod = param_grow[level]
            exp_val = (exp_factor * scaled_xp * xp_mod) // 100
            if exp_val > 0:
                rewards["expValue"] = exp_val
                if level_max > level and level_max in param_grow:
                    scaled_max, mod_max = param_grow[level_max]
                    exp_max = (exp_factor * scaled_max * mod_max) // 100
                    if exp_max > exp_val:
                        rewards["expMaxValue"] = exp_max
        if gen_actions:
            rewards["generalActions"] = gen_actions
            used_general_actions.update(str(v) for v in gen_actions)
        if inst_unlock > 0:
            rewards["instanceUnlock"] = inst_unlock
            used_instances.add(str(inst_unlock))
        inst_unlock_name = instances.get(str(inst_unlock), "") if inst_unlock > 0 else ""
        duty_unlocks = [dn for dn in cfc_unlocks.get(quest_id, []) if dn != inst_unlock_name]
        if duty_unlocks:
            rewards["dutyUnlocks"] = duty_unlocks
        ms_zones = mount_speed_unlocks.get(quest_id, [])
        if ms_zones:
            rewards["mountSpeedZones"] = ms_zones
            used_places.update(str(pid) for pid in ms_zones)
        s_unlocks = shop_unlocks.get(quest_id, [])
        if s_unlocks:
            rewards["shopUnlocks"] = s_unlocks
        if job_unlock > 0:
            rewards["classJobUnlock"] = job_unlock
            used_class_jobs.add(str(job_unlock))
        if rep_reward > 0:
            rewards["reputation"] = rep_reward
        if cur_reward > 0 and cur_count > 0:
            rewards["currency"] = cur_reward
            rewards["currencyCount"] = cur_count
        if tome_item > 0 and tome_count > 0:
            rewards["tomestone"] = tome_item
            rewards["tomestoneCount"] = tome_count

        if emote_id > 0:
            used_emotes.add(str(emote_id))
        if action_id > 0:
            used_actions.add(str(action_id))
        if rewards["other"] > 0:
            used_reward_others.add(str(rewards["other"]))

        todo_qtys = _array(row, columns, "todo_qty")
        todo_locs = _array(row, columns, "todo_location")
        steps, todos, dialogues = _read_quest_text(
            text_files.get(quest_id), item_names, todo_qtys, todo_locs, level_coords, sheet_maps,
        )
        for td in todos:
            if "loc" in td:
                used_places.add(str(td["loc"][0]))
        if steps:
            text_count += 1

        req_instances = [v for v in _array(row, columns, "instance_content") if v > 0]

        # Build canonical typed quest <-> duty links (deduped per (quest_id, duty_id, role)).
        qd_seen: set[tuple[int, str]] = set()
        qd_unlock_or_clear: set[int] = set()
        qd_pos = 0
        for did in script_duties_clear:
            if (did, "unlock_and_clear") not in qd_seen:
                qd_seen.add((did, "unlock_and_clear"))
                qd_unlock_or_clear.add(did)
                quest_duties.append((quest_id, did, "unlock_and_clear", qd_pos))
                used_duty_ids.add(did)
                qd_pos += 1
        unlock_candidates: list[int] = []
        if inst_unlock > 0 and inst_unlock in ic_to_duty:
            unlock_candidates.append(ic_to_duty[inst_unlock])
        for did in cfc_unlock_by_quest.get(quest_id, []):
            if did not in unlock_candidates:
                unlock_candidates.append(did)
        for did in unlock_candidates:
            if did not in qd_unlock_or_clear and (did, "unlock") not in qd_seen:
                qd_seen.add((did, "unlock"))
                qd_unlock_or_clear.add(did)
                quest_duties.append((quest_id, did, "unlock", qd_pos))
                used_duty_ids.add(did)
                qd_pos += 1
        req_duty_ids: list[int] = []
        for ic_id in req_instances:
            if ic_id in ic_to_duty and ic_to_duty[ic_id] not in req_duty_ids:
                req_duty_ids.append(ic_to_duty[ic_id])
        for did in script_duties_req:
            if did not in req_duty_ids:
                req_duty_ids.append(did)
        for did in req_duty_ids:
            if (did, "require_clear") not in qd_seen:
                qd_seen.add((did, "require_clear"))
                quest_duties.append((quest_id, did, "require_clear", qd_pos))
                used_duty_ids.add(did)
                qd_pos += 1
        job_cat = _number(row, columns, "class_job_category")
        job_req = _number(row, columns, "class_job_required")
        gc_id = _number(row, columns, "grand_company")
        gc_rank = _number(row, columns, "grand_company_rank")
        repeat_interval = _number(row, columns, "repeat_interval")
        bell_start = _number(row, columns, "bell_start")
        bell_end = _number(row, columns, "bell_end")
        sat_id = _number(row, columns, "satisfaction_npc")
        sat_lv = _number(row, columns, "satisfaction_level")
        mount_req = _number(row, columns, "mount_required")
        house_req = _truth(row, columns, "is_house_required")
        delivery_ref = _number(row, columns, "delivery_quest")
        issuer_coord = level_coords.get(issuer_loc) if issuer_loc > 0 else None

        requirements: dict = {}
        if job_cat > 1:
            requirements["jobCategory"] = job_cat
        if job_req > 0:
            requirements["jobRequired"] = job_req
            used_class_jobs.add(str(job_req))
        if level_max > 0:
            requirements["levelMax"] = level_max
        if gc_id > 0:
            requirements["grandCompany"] = gc_id
            used_grand_companies.add(str(gc_id))
        if gc_rank > 0:
            requirements["grandCompanyRank"] = gc_rank
            if gc_id > 0:
                used_gc_ranks.add(f"{gc_id}:{gc_rank}")
            else:
                for gid in (1, 2, 3):
                    used_gc_ranks.add(f"{gid}:{gc_rank}")
        if beast_rank > 0:
            requirements["beastRank"] = beast_rank
            used_beast_ranks.add(str(beast_rank))
        if req_instances:
            requirements["instances"] = req_instances
            used_instances.update(str(v) for v in req_instances)
        if repeat_interval > 0:
            requirements["repeatInterval"] = repeat_interval
        if bell_start > 0 or bell_end > 0:
            requirements["bell"] = [bell_start, bell_end]
        if sat_id > 0:
            sat_npc_id = satisfaction_npcs.get(sat_id, 0)
            if sat_npc_id > 0:
                requirements["satisfactionNpc"] = sat_npc_id
                used_npcs.add(str(sat_npc_id))
            if sat_lv > 0:
                requirements["satisfactionLevel"] = sat_lv
        if mount_req > 0:
            requirements["mountRequired"] = mount_req
            used_mounts.add(str(mount_req))
        if house_req:
            requirements["houseRequired"] = True
        if delivery_ref > 0:
            dq_id = delivery_quests.get(delivery_ref, 0)
            if dq_id > 0:
                requirements["deliveryQuest"] = dq_id
        if issuer_coord:
            requirements["issuerCoord"] = issuer_coord
            used_places.add(str(issuer_coord[0]))

        if genre:
            used_genres.add(str(genre))
        if place:
            used_places.add(str(place))
        for npc in (issuer, target):
            if npc:
                used_npcs.add(str(npc))

        # CN Quest.csv mislabels col 11 (`PreviousQuest[1]`) where values < 65536 are
        # actually the sequence-step requirement on PreviousQuest[0] (1..7 or 255).
        raw_prev = _array(row, columns, "previous_quest")
        prev_ids: list[int] = []
        prev0_seq = 0
        for idx, val in enumerate(raw_prev):
            if val >= MIN_QUEST_ID:
                if val not in prev_ids:
                    prev_ids.append(val)
            elif idx == 1 and val > 0:
                prev0_seq = val
        add_prev = [pid for pid in addition_conditions.get(quest_id, []) if pid not in prev_ids]
        lock_ids = [v for v in _array(row, columns, "quest_lock") if v >= MIN_QUEST_ID]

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
            "prev": prev_ids,
            "prev0Seq": prev0_seq,
            "addPrev": add_prev,
            "prevJoin": _number(row, columns, "previous_quest_join"),
            "lock": lock_ids,
            "lockJoin": _number(row, columns, "quest_lock_join"),
            "scenario": scenario_tree.get(quest_id),
            "redoChapter": quest_redo_chapters.get(quest_id, 0),
            "issuer": issuer,
            "issuerLocation": issuer_loc,
            "target": target,
            "repeatable": _truth(row, columns, "is_repeatable"),
            "repeatInterval": repeat_interval,
            "beast": beast,
            "beastRank": beast_rank,
            "festival": _number(row, columns, "festival"),
            "festivalBegin": _number(row, columns, "festival_begin"),
            "festivalEnd": _number(row, columns, "festival_end"),
            "instance": req_instances,
            "classJobRequired": job_req,
            "rewards": rewards,
            "itemRewards": item_rewards,
            "turnIns": turn_ins,
            "steps": steps,
            "todos": todos,
            "dialogues": dialogues,
            "requirements": requirements,
        })

    quests.sort(key=lambda q: q["id"])
    if not quests:
        raise ValueError("No named quests found")
    if len({q["id"] for q in quests}) != len(quests):
        raise ValueError("Duplicate quest ids")

    _validate(
        quests,
        genres,
        places,
        has_beast_bonus=bool(beast_rank_bonuses),
        has_add_cond=bool(addition_conditions),
        has_text_files=bool(text_files),
        has_level_coords=bool(level_coords),
    )
    used_categories = {genres[str(q["genre"])]["category"] for q in quests if str(q["genre"]) in genres}
    used_redo_chapters = {str(q["redoChapter"]) for q in quests if q.get("redoChapter")}

    kept_duties = [
        duties_by_id[did]
        for did in sorted(duties_by_id)
        if did in used_duty_ids or duties_by_id[did]["contentType"] in CORE_PVE_CONTENT_TYPES
    ]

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
        "classJobs": {k: class_jobs[k] for k in sorted(used_class_jobs & set(class_jobs))},
        "grandCompanies": {k: grand_companies[k] for k in sorted(used_grand_companies & set(grand_companies))},
        "gcRanks": {k: gc_ranks[k] for k in sorted(used_gc_ranks & set(gc_ranks))},
        "beastRanks": {k: beast_ranks[k] for k in sorted(used_beast_ranks & set(beast_ranks))},
        "mounts": {k: mounts[k] for k in sorted(used_mounts & set(mounts))},
        "rewardOthers": {k: reward_others[k] for k in sorted(used_reward_others & set(reward_others))},
        "emotes": {k: emotes[k] for k in sorted(used_emotes & set(emotes))},
        "actions": {k: actions[k] for k in sorted(used_actions & set(actions))},
        "generalActions": {k: general_actions[k] for k in sorted(used_general_actions & set(general_actions))},
        "instances": {k: instances[k] for k in sorted(used_instances & set(instances))},
        "redoChapters": {k: redo_chapter_names[k] for k in sorted(used_redo_chapters) if k in redo_chapter_names},
        "scenarioTree": {str(qid): meta for qid, meta in sorted(scenario_tree.items())},
        "duties": kept_duties,
        "questDuties": quest_duties,
        "quests": quests,
    }
