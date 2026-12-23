"""Build pure Chinese quest data from EXDSchema datamining-cn Quest.csv and quest/*/*.csv text sheets.

Invariants in ``_validate`` fail loudly if a future patch changes the layout.
"""

from __future__ import annotations

from collections import defaultdict
from pathlib import Path
import re

from .csv_io import find_col, raw_rows

FIELDS: dict[str, str] = {
    "id": "#",
    "name": "Name",
    "expansion": "Expansion",
    "class_job_level": "ClassJobLevel0",
    "class_job_level_2": "ClassJobLevel1",
    "previous_quest_join": "PreviousQuestJoin",
    "quest_lock_join": "QuestLockJoin",
    "issuer_start": "IssuerStart",
    "issuer_location": "IssuerLocation",
    "target_end": "TargetEnd",
    "is_repeatable": "IsRepeatable",
    "repeat_interval": "RepeatIntervalType",
    "type": "Type",
    "festival": "Festival",
    "festival_begin": "FestivalBegin",
    "festival_end": "FestivalEnd",
    "beast_tribe": "BeastTribe",
    "beast_rank": "BeastReputationRank",
    "class_job_supply": "QuestClassJobSupply",
    "level_max": "LevelMax",
    "class_job_required": "ClassJobRequired",
    "reward_other_display": "QuestRewardOtherDisplay",
    "exp_factor": "ExpFactor",
    "gil_reward": "GilReward",
    "item_reward_type": "ItemRewardType",
    "emote_reward": "EmoteReward",
    "action_reward": "ActionReward",
    "other_reward": "OtherReward",
    "place_name": "PlaceName",
    "journal_genre": "JournalGenre",
    "icon": "Icon",
    "event_icon_type": "EventIconType",
    "sort_key": "SortKey",
    "hide_offer_icon": "HideOfferIcon",
}

OPTIONAL_FIELDS: dict[str, str] = {
    "previous_quest_0_seq": "Unknown7",
    "class_job_category": "ClassJobCategory0",
    "class_job_unlock": "ClassJobUnlock",
    "grand_company": "GrandCompany",
    "grand_company_rank": "GrandCompanyRank",
    "bell_start": "BellStart",
    "bell_end": "BellEnd",
    "satisfaction_npc": "SatisfactionNpc",
    "satisfaction_level": "SatisfactionLevel",
    "mount_required": "MountRequired",
    "is_house_required": "IsHouseRequired",
    "delivery_quest": "DeliveryQuest",
    "currency_reward": "CurrencyReward",
    "currency_reward_count": "CurrencyRewardCount",
    "instance_unlock": "InstanceContentUnlock",
    "reputation_reward": "ReputationReward",
    "tomestone_reward": "TomestoneReward",
    "tomestone_count": "TomestoneCountReward",
}

ARRAYS: dict[str, tuple[str, int]] = {
    "previous_quest": ("PreviousQuest{i}", 3),
    "quest_lock": ("QuestLock{i}", 2),
    "instance_content": ("InstanceContent{i}", 3),
    "item_reward": ("Reward{i}", 7),
    "item_count_reward": ("ItemCountReward{i}", 7),
    "optional_item_reward": ("OptionalItemReward{i}", 5),
    "optional_item_count_reward": ("OptionalItemCountReward{i}", 5),
    "optional_item_hq_reward": ("OptionalItemIsHQReward{i}", 5),
}

OPTIONAL_ARRAYS: dict[str, tuple[str, int]] = {
    "catalyst_item": ("ItemCatalyst{i}", 3),
    "catalyst_count": ("ItemCountCatalyst{i}", 3),
    "general_action_reward": ("GeneralActionReward{i}", 2),
    "script_instruction": ("QuestParams{i}ScriptInstruction", 50),
    "script_arg": ("QuestParams{i}ScriptArg", 50),
    "todo_qty": ("TodoParams{i}ToDoQty", 24),
    "todo_location": ("TodoParams{i}ToDoLocation0", 24),
}

OTHER_REWARD_PLACEHOLDERS = frozenset({"", "？？？？", "三贝刂 讠式"})
TEXT_PLACEHOLDERS = frozenset({"", "无", "无。", "空", "空。", "空栏", "空栏。", "-1", "(CUT)"})
PUA_PREFIX_RE = re.compile(r"[\ue000-\uf8ff]\s*")
RITEM_RE = re.compile(r"^RITEM(?:\d+|_ADD_\d+)$")
INSTANCEDUNGEON_RE = re.compile(r"^(?:INSTANCEDUNGEON\d+|CONTENT_START)$")
QUESTBATTLE_RE = re.compile(r"^QUESTBATTLE\d+$")
DIALOGUE_SPEAKER_RE = re.compile(r"_\d{5}_([A-Z0-9]+)")
GENERIC_SHOP_NAMES = frozenset({"", "购买道具", "购买装备", "购买物品"})
CORE_PVE_CONTENT_TYPES = frozenset({2, 4, 5, 21, 28, 30})  # 迷宫挑战/讨伐歼灭战/大型任务/深层迷宫/绝境战/特殊迷宫探索
SOLO_BATTLE_CONTENT_TYPE = 7  # 任务战斗（新架构单人任务）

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


def _clean_quest_name(name: str) -> str:
    return PUA_PREFIX_RE.sub("", name).strip()


def _read_table(path: Path) -> tuple[list[str], list[list[str]]]:
    if not path.is_file():
        return [], []
    return raw_rows(path)


def _cell(row: list[str], columns: dict[str, int], name: str) -> str:
    index = columns.get(name)
    if index is None:
        return ""
    return row[index] if index < len(row) else ""


def _number(row: list[str], columns: dict[str, int], name: str) -> int:
    value = _cell(row, columns, name).strip()
    try:
        return int(value) if value else 0
    except ValueError:
        return 0


def _truth(row: list[str], columns: dict[str, int], name: str) -> bool:
    return _cell(row, columns, name).strip().lower() == "true"


def _array_count(key: str) -> int:
    return ARRAYS[key][1] if key in ARRAYS else OPTIONAL_ARRAYS[key][1]


def _array(row: list[str], columns: dict[str, int], key: str) -> list[int]:
    return [_number(row, columns, f"{key}:{i}") for i in range(_array_count(key))]


def _str_array(row: list[str], columns: dict[str, int], key: str) -> list[str]:
    return [_cell(row, columns, f"{key}:{i}").strip() for i in range(_array_count(key))]


def _bool_array(row: list[str], columns: dict[str, int], key: str) -> list[bool]:
    return [_truth(row, columns, f"{key}:{i}") for i in range(_array_count(key))]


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
    hdr, data = _read_table(csv_dir / "QuestClassJobReward.csv")
    if not hdr:
        return {}
    header = {name: i for i, name in enumerate(hdr) if name}
    cat_col = find_col(header, "ClassJobCategory")
    rew_item_cols = [find_col(header, f"RewardItem{i}") for i in range(4)]
    rew_amt_cols = [find_col(header, f"RewardAmount{i}") for i in range(4)]
    req_item_cols = [find_col(header, f"RequiredItem{i}") for i in range(4)]
    req_amt_cols = [find_col(header, f"RequiredAmount{i}") for i in range(4)]

    grouped: dict[int, list[tuple[int, dict]]] = defaultdict(list)
    for row in data:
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
    hdr, data = _read_table(csv_dir / "QuestClassJobSupply.csv")
    if not hdr:
        return {}
    header = {name: i for i, name in enumerate(hdr) if name}
    cat_col = find_col(header, "ClassJobCategory")
    npc_col = find_col(header, "ENpcResident")
    item_col = find_col(header, "Item")
    amt_col = find_col(header, "AmountRequired")
    hq_col = find_col(header, "ItemHQ")

    grouped: dict[int, list[tuple[int, dict]]] = defaultdict(list)
    for row in data:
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
    hdr, data = _read_table(csv_dir / "BeastRankBonus.csv")
    if not hdr:
        return {}
    header = {name: i for i, name in enumerate(hdr) if name}
    item_col = find_col(header, "Item")
    qty_cols = [find_col(header, f"ItemQuantity{i}") for i in range(8)]

    result: dict[int, dict] = {}
    for row in data:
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
    hdr, data = _read_table(csv_dir / "QuestAcceptAdditionCondition.csv")
    if not hdr:
        return {}
    result: dict[int, list[int]] = {}
    for row in data:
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
    hdr, data = _read_table(csv_dir / "ScenarioTree.csv")
    if not hdr:
        return {}
    result: dict[int, dict] = {}
    for row in data:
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
    ch_hdr, ch_data = _read_table(csv_dir / "QuestChapter.csv")
    ui_hdr, ui_data = _read_table(csv_dir / "QuestRedoChapterUI.csv")
    if not ch_hdr or not ui_hdr:
        return {}, {}
    ui_names: dict[str, str] = {}
    for row in ui_data:
        if len(row) >= 10 and row[0].strip() and row[0].strip() != "0":
            name = row[9].strip()
            part = row[10].strip() if len(row) > 10 else ""
            if name:
                ui_names[row[0].strip()] = f"{name} · {part}" if part else name
    quest_to_chapter: dict[int, int] = {}
    for row in ch_data:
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
    _, text_rows = _read_table(path)
    for row in text_rows:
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


def _label_map(data_rows: list[list[str]], key_index: int, value_index: int) -> dict[str, str]:
    result = {}
    for row in data_rows:
        if len(row) <= max(key_index, value_index):
            continue
        key = row[key_index].strip()
        if key and key != "0":
            result[key] = row[value_index]
    return result


def _optional_label_map(csv_dir: Path, filename: str, value_col: str = "Name", fallback_idx: int = 1) -> dict[str, str]:
    hdr, data = _read_table(csv_dir / filename)
    if not hdr:
        return {}
    header = {name: i for i, name in enumerate(hdr) if name}
    idx = header.get(value_col, fallback_idx)
    return {k: v.strip() for k, v in _label_map(data, 0, idx).items() if v.strip()}


def _load_beast_tribes(csv_dir: Path) -> dict[str, str]:
    """Read BeastTribe.csv display names."""
    return _optional_label_map(csv_dir, "BeastTribe.csv", "Name", 12)


def _load_quest_reward_others(csv_dir: Path) -> dict[str, dict]:
    hdr, data = _read_table(csv_dir / "QuestRewardOther.csv")
    if not hdr:
        return {}
    header = {name: i for i, name in enumerate(hdr) if name}
    icon_idx = header.get("Icon", 1)
    name_idx = header.get("Name", 2)
    result: dict[str, dict] = {}
    for row in data:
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
    hdr, data = _read_table(csv_dir / "ContentFinderCondition.csv")
    if not hdr:
        return {}
    header = {name: i for i, name in enumerate(hdr) if name}
    link_idx = header.get("ContentLinkType", 3)
    content_idx = header.get("Content", 4)
    name_idx = header.get("Name", 44)
    result: dict[str, str] = {}
    for row in data:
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
    """Map Tomestones index (from Quest.csv TomestoneReward) to Item ID via TomestonesItem.csv."""
    hdr, data = _read_table(csv_dir / "TomestonesItem.csv")
    if not hdr:
        return {}
    header = {name: i for i, name in enumerate(hdr) if name}
    item_idx = header.get("Item", 1)
    tome_idx = header.get("Tomestones", 3)
    result: dict[int, int] = {}
    for row in data:
        if len(row) <= max(item_idx, tome_idx):
            continue
        tome_id = _row_int(row, tome_idx)
        item_id = _row_int(row, item_idx)
        if tome_id > 0 and item_id > 0:
            result[tome_id] = item_id
    return result


def _load_level_coords(csv_dir: Path) -> dict[int, list]:
    """Resolve Level.csv ID -> [placeNameId, mapX, mapY, mapId] via Map.csv."""
    map_hdr, map_data = _read_table(csv_dir / "Map.csv")
    level_hdr, level_data = _read_table(csv_dir / "Level.csv")
    if not map_hdr or not level_hdr:
        return {}

    mh = {name: i for i, name in enumerate(map_hdr) if name}
    sf_idx = find_col(mh, "SizeFactor", default=8)
    ox_idx = find_col(mh, "OffsetX", default=9)
    oy_idx = find_col(mh, "OffsetY", default=10)
    place_idx = find_col(mh, "PlaceName", default=12)
    maps: dict[int, tuple[float, float, float, int]] = {}
    for row in map_data:
        if len(row) <= max(sf_idx, ox_idx, oy_idx, place_idx):
            continue
        mid = _row_int(row, 0)
        sf = _row_int(row, sf_idx)
        pid = _row_int(row, place_idx)
        if mid > 0 and sf > 0 and pid > 0:
            maps[mid] = (float(sf), float(_row_int(row, ox_idx)), float(_row_int(row, oy_idx)), pid)

    lh = {name: i for i, name in enumerate(level_hdr) if name}
    x_idx = find_col(lh, "X", default=1)
    z_idx = find_col(lh, "Z", default=3)
    m_idx = find_col(lh, "Map", default=8)
    coords: dict[int, list] = {}
    for row in level_data:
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
    hdr, data = _read_table(csv_dir / "ContentFinderCondition.csv")
    if not hdr:
        return {}, {}, {}
    header = {name: i for i, name in enumerate(hdr) if name}
    tt_col = find_col(header, "TerritoryType", default=2)
    link_col = find_col(header, "ContentLinkType", default=3)
    content_col = find_col(header, "Content", default=4)
    uq_col = find_col(header, "UnlockCriteria", default=15)
    lv_req_col = find_col(header, "ClassJobLevelRequired", default=18)
    lv_sync_col = find_col(header, "ClassJobLevelSync", default=19)
    ilv_req_col = find_col(header, "ItemLevelRequired", default=20)
    ilv_sync_col = find_col(header, "ItemLevelSync", default=21)
    name_col = find_col(header, "Name", default=44)
    ct_col = find_col(header, "ContentType", default=46)
    img_col = find_col(header, "Image", default=51)

    ct_names = _optional_label_map(csv_dir, "ContentType.csv", "Name", 1)
    tt_exp: dict[int, int] = {}
    tt_hdr, tt_data = _read_table(csv_dir / "TerritoryType.csv")
    if tt_hdr:
        tth = {name: i for i, name in enumerate(tt_hdr) if name}
        exp_col = find_col(tth, "ExVersion", default=30)
        for tr in tt_data:
            tid = _row_int(tr, 0)
            if tid > 0:
                tt_exp[tid] = _row_int(tr, exp_col)

    duties: dict[int, dict] = {}
    ic_to_duty: dict[int, int] = {}
    unlock_by_quest: dict[int, list[int]] = defaultdict(list)

    for row in data:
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
            "timeLimit": 0,
        }
        if content_id > 0 and content_id not in ic_to_duty:
            ic_to_duty[content_id] = cid
        uq = _row_int(row, uq_col)
        if uq >= MIN_QUEST_ID and cid not in unlock_by_quest[uq]:
            unlock_by_quest[uq].append(cid)
        # Second unlock-condition pair (UnlockType2 == 1 for Quest, UnlockCriteria2 = Quest ID).
        if _row_int(row, uq_col + 1) == 1:
            uq2 = _row_int(row, uq_col + 2)
            if uq2 >= MIN_QUEST_ID and cid not in unlock_by_quest[uq2]:
                unlock_by_quest[uq2].append(cid)

    # Resolve prerequisite duty (InstanceContent.ReqInstance) and time limit in minutes (TimeLimitmin).
    ic_hdr, ic_data = _read_table(csv_dir / "InstanceContent.csv")
    if ic_hdr:
        ich = {name: i for i, name in enumerate(ic_hdr) if name}
        req_col = find_col(ich, "ReqInstance", default=55)
        time_col = find_col(ich, "TimeLimitmin", default=3)
        for ir in ic_data:
            ic_id = _row_int(ir, 0)
            did = ic_to_duty.get(ic_id)
            if not did:
                continue
            tl = _row_int(ir, time_col)
            if tl > 0:
                duties[did]["timeLimit"] = tl
            req_ic = _row_int(ir, req_col)
            req_did = ic_to_duty.get(req_ic, 0)
            if req_did and req_did != did:
                duties[did]["reqDutyId"] = req_did

    return duties, ic_to_duty, dict(unlock_by_quest)


def _load_quest_battles(csv_dir: Path) -> dict[int, dict]:
    """Load legacy solo quest battle metadata from QuestBattle.csv (ID 1..200)."""
    hdr, data = _read_table(csv_dir / "QuestBattle.csv")
    if not hdr:
        return {}
    header = {name: i for i, name in enumerate(hdr) if name}
    quest_col = find_col(header, "Quest", default=1)
    scene_col = find_col(header, "QuestBattleScene", default=2)
    time_col = find_col(header, "TimeLimit", default=3)
    sync_col = find_col(header, "LevelSync", default=4)
    result: dict[int, dict] = {}
    for row in data:
        if len(row) <= max(quest_col, scene_col, time_col, sync_col):
            continue
        qb_id = _row_int(row, 0)
        if qb_id <= 0:
            continue
        result[qb_id] = {
            "quest": _row_int(row, quest_col),
            "scene": _row_int(row, scene_col),
            "timeLimit": _row_int(row, time_col),
            "levelSync": _row_int(row, sync_col),
        }
    return result


def _load_param_grow(csv_dir: Path) -> dict[int, tuple[int, int]]:
    """Map level -> (ScaledQuestXP, QuestExpModifier) from ParamGrow.csv."""
    hdr, data = _read_table(csv_dir / "ParamGrow.csv")
    if not hdr:
        return {}
    header = {name: i for i, name in enumerate(hdr) if name}
    scaled_idx = find_col(header, "ScaledQuestXP", default=4)
    mod_idx = find_col(header, "QuestExpModifier", default=8)
    result: dict[int, tuple[int, int]] = {}
    for row in data:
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
        hdr, data = _read_table(csv_dir / filename)
        if not hdr:
            continue
        for row in data:
            if len(row) < 2:
                continue
            rank_id = _row_int(row, 0)
            name = row[1].strip()
            if rank_id > 0 and name:
                result[f"{gc_id}:{rank_id}"] = name
    return result


def _load_cfc_unlocks(csv_dir: Path) -> dict[int, list[str]]:
    """Reverse-index ContentFinderCondition.UnlockCriteria -> list of duty names."""
    hdr, data = _read_table(csv_dir / "ContentFinderCondition.csv")
    if not hdr:
        return {}
    header = {name: i for i, name in enumerate(hdr) if name}
    uq_idx = find_col(header, "UnlockCriteria", default=15)
    name_idx = find_col(header, "Name", default=44)
    result: dict[int, list[str]] = defaultdict(list)
    for row in data:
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
    tt_hdr, tt_data = _read_table(csv_dir / "TerritoryType.csv")
    ms_hdr, ms_data = _read_table(csv_dir / "MountSpeed.csv")
    if not tt_hdr or not ms_hdr:
        return {}
    tth = {name: i for i, name in enumerate(tt_hdr) if name}
    ms_col = find_col(tth, "MountSpeed")
    place_col = find_col(tth, "PlaceName")
    if ms_col < 0 or place_col < 0:
        return {}
    ms_to_places: dict[int, list[int]] = defaultdict(list)
    for row in tt_data:
        ms_id = _row_int(row, ms_col)
        pid = _row_int(row, place_col)
        if ms_id > 0 and pid > 0 and pid not in ms_to_places[ms_id]:
            ms_to_places[ms_id].append(pid)

    msh = {name: i for i, name in enumerate(ms_hdr) if name}
    q_col = find_col(msh, "Quest", default=1)
    result: dict[int, list[int]] = defaultdict(list)
    for row in ms_data:
        ms_id = _row_int(row, 0)
        qid = _row_int(row, q_col)
        if qid >= MIN_QUEST_ID:
            for pid in ms_to_places.get(ms_id, []):
                if pid not in result[qid]:
                    result[qid].append(pid)
    return dict(result)


def _load_shop_unlocks(csv_dir: Path) -> dict[int, list[str]]:
    """Reverse-index GilShop.Quest -> named shops unlocked by the quest."""
    hdr, data = _read_table(csv_dir / "GilShop.csv")
    if not hdr:
        return {}
    header = {name: i for i, name in enumerate(hdr) if name}
    name_idx = find_col(header, "Name", default=1)
    q_idx = find_col(header, "Quest", default=3)
    result: dict[int, list[str]] = defaultdict(list)
    for row in data:
        if len(row) <= max(name_idx, q_idx):
            continue
        qid = _row_int(row, q_idx)
        name = row[name_idx].strip()
        if qid >= MIN_QUEST_ID and name and name not in GENERIC_SHOP_NAMES and name not in result[qid]:
            result[qid].append(name)
    return dict(result)


def _load_satisfaction_npcs(csv_dir: Path) -> dict[int, int]:
    """Map SatisfactionNpc ID -> ENpcResident ID."""
    hdr, data = _read_table(csv_dir / "SatisfactionNpc.csv")
    if not hdr:
        return {}
    header = {name: i for i, name in enumerate(hdr) if name}
    npc_idx = find_col(header, "Npc", default=1)
    result: dict[int, int] = {}
    for row in data:
        sid = _row_int(row, 0)
        npc = _row_int(row, npc_idx)
        if sid > 0 and npc > 0:
            result[sid] = npc
    return result


def _load_delivery_quests(csv_dir: Path) -> dict[int, int]:
    """Map DeliveryQuest row ID -> Quest ID."""
    hdr, data = _read_table(csv_dir / "DeliveryQuest.csv")
    if not hdr:
        return {}
    header = {name: i for i, name in enumerate(hdr) if name}
    q_idx = find_col(header, "Quest", default=1)
    result: dict[int, int] = {}
    for row in data:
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
                raise ValueError(f"Quest {q['id']} contains non-quest prev id {pid}")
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
            raise ValueError("Quest 70598 misparsed Unknown7 sequence step 4 as a quest id")
    if has_add_cond and (q70115 := by_id.get(70115)):
        if not {69661, 69667, 70000}.issubset(set(q70115.get("addPrev", []))):
            raise ValueError("Quest 70115 missing QuestAcceptAdditionCondition prerequisites")
    if has_text_files and (q67140 := by_id.get(67140)):
        todos = q67140.get("todos", [])
        if len(todos) < 5 or todos[4].get("qty") != 2:
            raise ValueError("Quest 67140 missing TodoParamsToDoQty alignment (expected qty=2 on todo[4])")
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

    quest_hdr, quest_data = _read_table(quest_csv)
    header = {name: index for index, name in enumerate(quest_hdr) if name}

    columns: dict[str, int] = {}
    missing: list[str] = []
    for key, col_name in FIELDS.items():
        idx = find_col(header, col_name)
        if idx < 0:
            missing.append(col_name)
        else:
            columns[key] = idx
    if missing:
        raise ValueError("Quest.csv is missing fields: " + ", ".join(missing))

    for key, col_name in OPTIONAL_FIELDS.items():
        idx = find_col(header, col_name)
        if idx >= 0:
            columns[key] = idx

    for key, (template, count) in ARRAYS.items():
        for i in range(count):
            col_name = template.replace("{i}", str(i))
            idx = find_col(header, col_name)
            if idx < 0:
                raise ValueError(f"Quest.csv is missing field: {col_name}")
            columns[f"{key}:{i}"] = idx

    for key, (template, count) in OPTIONAL_ARRAYS.items():
        for i in range(count):
            col_name = template.replace("{i}", str(i))
            idx = find_col(header, col_name)
            if idx >= 0:
                columns[f"{key}:{i}"] = idx

    categories = {
        row[0]: {"name": row[1], "section": row[4]}
        for row in _read_table(csv_dir / "JournalCategory.csv")[1]
        if len(row) >= 5 and row[0] != "0"
    }
    genres = {
        row[0]: {"name": row[4], "category": row[2], "icon": row[1]}
        for row in _read_table(csv_dir / "JournalGenre.csv")[1]
        if len(row) >= 5 and row[0] != "0"
    }
    places = _label_map(_read_table(csv_dir / "PlaceName.csv")[1], 0, 1)
    npcs = _label_map(_read_table(csv_dir / "ENpcResident.csv")[1], 0, 1)
    beast_tribes = _load_beast_tribes(csv_dir)
    festivals = _label_map(_read_table(csv_dir / "Festival.csv")[1], 0, 1)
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
    legacy_quest_battles = _load_quest_battles(csv_dir)
    solo_duty_by_ic = {
        ic_id: duties_by_id[did]
        for ic_id, did in ic_to_duty.items()
        if duties_by_id[did]["contentType"] == SOLO_BATTLE_CONTENT_TYPE
    }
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
    quest_battles: list[tuple[int, int, str, int, int, str, int, int, int, int]] = []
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

    for row in quest_data:
        name = _clean_quest_name(_cell(row, columns, "name"))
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

        def _is_valid_item(iid: int) -> bool:
            return iid > 0 and (not item_names or str(iid) in item_names)

        raw_items = _array(row, columns, "item_reward")
        raw_counts = _array(row, columns, "item_count_reward")
        if reward_type in DIRECT_ITEM_REWARD_TYPES:
            for iid, cnt in zip(raw_items, raw_counts):
                if _is_valid_item(iid):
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
                        if _is_valid_item(iid):
                            item_rewards.append({
                                "role": "class_job",
                                "itemId": iid,
                                "qty": cnt,
                                "hq": False,
                                "meta": meta,
                            })
                    req_meta = {"classJobCategory": sub["classJobCategory"]} if sub["classJobCategory"] else None
                    for iid, cnt in sub["required"]:
                        if _is_valid_item(iid):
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
                if not bonus or not _is_valid_item(bonus["itemId"]):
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
            if _is_valid_item(iid) and cnt > 0:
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
            if _is_valid_item(iid):
                item_rewards.append({
                    "role": "optional",
                    "itemId": iid,
                    "qty": cnt,
                    "hq": hq,
                    "meta": None,
                })

        if supply_ref > 0:
            for sup in class_job_supplies.get(supply_ref, []):
                if not _is_valid_item(sup["itemId"]):
                    continue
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
        qb_seen: set[tuple[str, int]] = set()
        qb_pos = 0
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
            elif QUESTBATTLE_RE.match(ins):
                # Disambiguate new-style ContentType=7 InstanceContent (5000+) vs legacy QuestBattle.csv (1..200).
                if arg in solo_duty_by_ic:
                    sd = solo_duty_by_ic[arg]
                    key = ("instance", sd["id"])
                    if key not in qb_seen:
                        qb_seen.add(key)
                        quest_battles.append((
                            quest_id, qb_pos, "instance", sd["id"], arg,
                            sd["name"], sd["levelReq"], sd["levelSync"], sd["timeLimit"], 0,
                        ))
                        qb_pos += 1
                elif arg in legacy_quest_battles:
                    lqb = legacy_quest_battles[arg]
                    key = ("legacy", arg)
                    if key not in qb_seen:
                        qb_seen.add(key)
                        quest_battles.append((
                            quest_id, qb_pos, "legacy", arg, 0,
                            "", 0, lqb["levelSync"], lqb["timeLimit"], lqb["scene"],
                        ))
                        qb_pos += 1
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
            if _is_valid_item(cur_reward):
                item_rewards.append({
                    "role": "currency",
                    "itemId": cur_reward,
                    "qty": cur_count,
                    "hq": False,
                    "meta": None,
                })
        if tome_item > 0 and tome_count > 0:
            rewards["tomestone"] = tome_item
            rewards["tomestoneCount"] = tome_count
            if _is_valid_item(tome_item):
                item_rewards.append({
                    "role": "tomestone",
                    "itemId": tome_item,
                    "qty": tome_count,
                    "hq": False,
                    "meta": None,
                })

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

        # EXDSchema exposes the sequence-step requirement on PreviousQuest0 as Unknown7.
        raw_prev = _array(row, columns, "previous_quest")
        prev_ids = list(dict.fromkeys(val for val in raw_prev if val >= MIN_QUEST_ID))
        prev0_seq = _number(row, columns, "previous_quest_0_seq")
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
            "tailOffset": 0,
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
        "questBattles": quest_battles,
        "quests": quests,
    }
