"""Extract valid player emotes and native obtainment sources from EXDSchema CSVs."""

from __future__ import annotations

from collections import defaultdict
from pathlib import Path
import re

from .csv_io import as_flag, as_int, sheet
from .tables import ActionRow

# Bitmask flags stored in emotes.flags (all explicit EXDSchema CSV facts).
FLAG_CHAIR = 1            # ActionTimeline2 > 0 (usable while sitting on a chair)
FLAG_GROUND = 2           # ActionTimeline3 > 0 (usable while sitting on the ground)
FLAG_MOUNTED = 4          # Emote.UsableWhenMounted
FLAG_SIT = 8              # EmoteMode in (1, 2) or UsableWhenFishing
FLAG_DRAWS_WEAPON = 16    # Emote.DrawsWeapon
FLAG_SHEATHES_WEAPON = 32 # Emote.SheathesWeapon
FLAG_LOOP = 64            # EmoteMode > 0 or any ActionTimeline key ends with _loop
FLAG_SWIMMING = 128       # Emote.UsableWhenSwimming
FLAG_DIVING = 256         # Emote.UsableWhenDiving
FLAG_FACIAL = 512         # EmoteCategory == 3

VALID_CATEGORIES = frozenset((1, 2, 3))
DEFAULT_CATEGORIES = {"1": "通常", "2": "特别", "3": "表情"}

# Non-redundant BannerCondition.UnlockType2 labels (UnlockType1 == 5).
BANNER_HINT_LABELS: dict[int, str] = {
    6: "季节活动",
    7: "副本 / 探索玩法掉落",
    8: "萌新招待活动（招募好友）",
    9: "随身神典石 App 绑定奖励",
    12: "道具商城 / 特典",
    14: "水晶冲突系列赛奖励",
    32: "指定副本掉落",
    38: "随身神典石 App VIP 奖励",
    43: "副本 / 探索玩法掉落",
    49: "宝物库 / 探索玩法掉落",
    52: "特殊探索玩法掉落",
}

_UI_TAG_RE = re.compile(r"</?(?:UIForeground|UIGlow)>[^<]*</(?:UIForeground|UIGlow)>|</?(?:UIForeground|UIGlow)>")
_UI_WRAP_RE = re.compile(r"<(?:UIForeground|UIGlow)>[^<]*</(?:UIForeground|UIGlow)>")
_LOG_ACTOR_RE = re.compile(
    r"<If\(PlayerParameter\(7\)\)><Sheet\(ObjStr,PlayerParameter\(7\),0\)/>"
    r"<Else/>ObjectParameter\(2\)</If>"
)
_LOG_TARGET_RE = re.compile(
    r"<If\(PlayerParameter\(8\)\)><Sheet\(ObjStr,PlayerParameter\(8\),0\)/>"
    r"<Else/>ObjectParameter\(3\)</If>"
)
_GENERIC_TAG_RE = re.compile(r"<[^>]+>")


def clean_command_description(raw: str) -> str:
    """Strip SeString UI color/glow tags from TextCommand.Description."""
    if not raw:
        return ""
    text = raw.replace("\r\n", "\n").replace("\r", "\n")
    text = _UI_WRAP_RE.sub("", text)
    text = _UI_TAG_RE.sub("", text)
    return "\n".join(line.rstrip() for line in text.split("\n")).strip()


def clean_log_message(raw: str) -> str:
    """Convert LogMessage SeString actor/target branches into readable Chinese placeholders."""
    if not raw:
        return ""
    text = raw.replace("\r\n", "\n").replace("\r", "\n")
    text = _LOG_ACTOR_RE.sub("〈玩家〉", text)
    text = _LOG_TARGET_RE.sub("〈目标〉", text)
    text = _GENERIC_TAG_RE.sub("", text)
    return text.strip()


def build_emotes(
    csv_dir: Path,
    raw_items: dict[int, dict[str, str]],
    actions: dict[int, ActionRow],
) -> dict | None:
    """Build normalized ``emotes`` and ``emote_sources`` rows from EXDSchema CSVs."""
    csv_dir = Path(csv_dir)
    emote_csv = csv_dir / "Emote.csv"
    if not emote_csv.is_file():
        return None

    # 1. Supporting lookup tables.
    categories: dict[str, str] = {}
    cat_csv = csv_dir / "EmoteCategory.csv"
    if cat_csv.is_file():
        for row in sheet(cat_csv):
            cid = as_int(row, "#")
            name = (row.get("Name") or "").strip()
            if cid in VALID_CATEGORIES and name:
                categories[str(cid)] = name
    for k, v in DEFAULT_CATEGORIES.items():
        categories.setdefault(k, v)

    timelines_map: dict[int, str] = {}
    tl_csv = csv_dir / "ActionTimeline.csv"
    if tl_csv.is_file():
        for row in sheet(tl_csv):
            tid = as_int(row, "#")
            key = (row.get("Key") or "").strip()
            if tid and key:
                timelines_map[tid] = key

    text_commands: dict[int, dict[str, str]] = {}
    tc_csv = csv_dir / "TextCommand.csv"
    if tc_csv.is_file():
        for row in sheet(tc_csv):
            tcid = as_int(row, "#")
            if tcid > 0:
                text_commands[tcid] = row

    log_messages: dict[int, str] = {}
    lm_csv = csv_dir / "LogMessage.csv"
    if lm_csv.is_file():
        for row in sheet(lm_csv):
            lmid = as_int(row, "#")
            txt = row.get("Text") or ""
            if lmid > 0 and txt:
                log_messages[lmid] = txt

    # 2. ItemAction(2633) -> UnlockLink -> [item_id]
    items_by_unlock: dict[int, list[int]] = defaultdict(list)
    for iid in sorted(raw_items):
        row = raw_items[iid]
        act = actions.get(as_int(row, "ItemAction"))
        if act and act.kind == 2633 and act.data[0] > 0:
            items_by_unlock[act.data[0]].append(iid)

    # 3. Quest.EmoteReward -> emote_id -> [quest_id]
    quests_by_emote: dict[int, list[int]] = defaultdict(list)
    valid_quests: set[int] = set()
    quest_csv = csv_dir / "Quest.csv"
    if quest_csv.is_file():
        for row in sheet(quest_csv):
            qid = as_int(row, "#")
            qname = (row.get("Name") or "").strip()
            if qid > 0 and qname:
                valid_quests.add(qid)
                er = as_int(row, "EmoteReward")
                if er > 0:
                    quests_by_emote[er].append(qid)

    # 4. Achievements, BannerCondition (UnlockType1 == 5), BannerObtainHintType, ContentFinderCondition.
    achievements: dict[int, tuple[str, str]] = {}
    ach_csv = csv_dir / "Achievement.csv"
    if ach_csv.is_file():
        for row in sheet(ach_csv):
            aid = as_int(row, "#")
            name = (row.get("Name") or "").strip()
            if aid > 0 and name:
                achievements[aid] = (name, (row.get("Description") or "").strip())

    hint_texts: dict[int, str] = {}
    hint_csv = csv_dir / "BannerObtainHintType.csv"
    if hint_csv.is_file():
        for row in sheet(hint_csv):
            hid = as_int(row, "#")
            txt = (row.get("Text") or "").strip()
            if hid > 0 and txt:
                hint_texts[hid] = txt

    cfc_names: dict[int, str] = {}
    cfc_csv = csv_dir / "ContentFinderCondition.csv"
    if cfc_csv.is_file():
        for row in sheet(cfc_csv):
            cid = as_int(row, "#")
            name = (row.get("Name") or "").strip()
            if cid > 0 and name:
                cfc_names[cid] = name

    banner_by_emote: dict[int, list[dict[str, str]]] = defaultdict(list)
    bc_csv = csv_dir / "BannerCondition.csv"
    if bc_csv.is_file():
        for row in sheet(bc_csv):
            if as_int(row, "UnlockType1") == 5:
                eid = as_int(row, "UnlockCriteria10")
                if eid > 0:
                    banner_by_emote[eid].append(row)

    # 5. Scan Emote.csv once: split valid player emotes vs companion variants sharing UnlockLink.
    valid_rows: list[dict[str, str]] = []
    variants_by_unlock: dict[int, list[dict]] = defaultdict(list)

    for row in sheet(emote_csv):
        eid = as_int(row, "#")
        if eid <= 0:
            continue
        order = as_int(row, "Order")
        tc_id = as_int(row, "TextCommand")
        cat = as_int(row, "EmoteCategory")
        ul = as_int(row, "UnlockLink")

        if order > 0 and tc_id > 0 and cat in VALID_CATEGORIES:
            valid_rows.append(row)
        elif ul > 0:
            v_tls = [
                [tid, timelines_map[tid], slot]
                for slot in range(7)
                if (tid := as_int(row, f"ActionTimeline{slot}")) > 0 and tid in timelines_map
            ]
            if v_tls or (row.get("Name") or "").strip():
                variants_by_unlock[ul].append({
                    "emote": eid,
                    "name": (row.get("Name") or "").strip(),
                    "timelines": v_tls,
                })

    if not valid_rows:
        return None

    emotes_out: list[dict] = []
    sources_out: list[tuple[int, str, int, int, dict | None]] = []

    for row in valid_rows:
        eid = as_int(row, "#")
        name = (row.get("Name") or "").strip()
        if not name:
            continue
        cat = as_int(row, "EmoteCategory")
        sort_order = as_int(row, "Order")
        icon = as_int(row, "Icon")
        patch = as_int(row, "Patch", default=1) or 1
        emote_mode = as_int(row, "EmoteMode")
        unlock_link = as_int(row, "UnlockLink")
        tc_id = as_int(row, "TextCommand")

        timelines = [
            [tid, timelines_map[tid], slot]
            for slot in range(7)
            if (tid := as_int(row, f"ActionTimeline{slot}")) > 0 and tid in timelines_map
        ]

        flags = 0
        if as_int(row, "ActionTimeline2") > 0:
            flags |= FLAG_CHAIR
        if as_int(row, "ActionTimeline3") > 0:
            flags |= FLAG_GROUND
        if as_flag(row, "UsableWhenMounted"):
            flags |= FLAG_MOUNTED
        if emote_mode in (1, 2) or as_flag(row, "UsableWhenFishing"):
            flags |= FLAG_SIT
        if as_flag(row, "DrawsWeapon"):
            flags |= FLAG_DRAWS_WEAPON
        if as_flag(row, "SheathesWeapon"):
            flags |= FLAG_SHEATHES_WEAPON
        if emote_mode > 0 or any(tl[1].endswith("_loop") for tl in timelines):
            flags |= FLAG_LOOP
        if as_flag(row, "UsableWhenSwimming"):
            flags |= FLAG_SWIMMING
        if as_flag(row, "UsableWhenDiving"):
            flags |= FLAG_DIVING
        if cat == 3:
            flags |= FLAG_FACIAL

        tc = text_commands.get(tc_id, {})
        cmd_en = (tc.get("Command") or "").strip()
        cmd_en_short = (tc.get("ShortCommand") or "").strip()
        if cmd_en_short == cmd_en:
            cmd_en_short = ""
        cmd_zh = (tc.get("Alias") or "").strip()
        cmd_zh_short = (tc.get("ShortAlias") or "").strip()
        if cmd_zh_short == cmd_zh:
            cmd_zh_short = ""
        cmd_desc = clean_command_description(tc.get("Description") or "")

        log_targeted = clean_log_message(log_messages.get(as_int(row, "LogMessageTargeted"), ""))
        log_untargeted = clean_log_message(log_messages.get(as_int(row, "LogMessageUntargeted"), ""))

        variants = variants_by_unlock.get(unlock_link) if unlock_link > 0 else None

        emotes_out.append({
            "id": eid,
            "name": name,
            "category": cat,
            "sortOrder": sort_order,
            "icon": icon,
            "patch": patch,
            "emoteMode": emote_mode,
            "unlockLink": unlock_link,
            "flags": flags,
            "textCommandId": tc_id,
            "cmdZh": cmd_zh,
            "cmdZhShort": cmd_zh_short,
            "cmdEn": cmd_en,
            "cmdEnShort": cmd_en_short,
            "cmdDesc": cmd_desc,
            "logTargeted": log_targeted,
            "logUntargeted": log_untargeted,
            "timelines": timelines,
            "variants": variants if variants else None,
        })

        # Build deduplicated native obtainment sources.
        seen_src: set[tuple[str, int]] = set()
        pos = 0

        def add_source(kind: str, target_id: int, meta: dict | None = None) -> None:
            nonlocal pos
            key = (kind, target_id)
            if key in seen_src:
                return
            seen_src.add(key)
            sources_out.append((eid, kind, target_id, pos, meta))
            pos += 1

        if unlock_link == 0:
            add_source("default", 0)
        else:
            for iid in items_by_unlock.get(unlock_link, ()):
                add_source("item", iid)
            for qid in sorted(set(quests_by_emote.get(eid, ()))):
                add_source("quest", qid)
            for bc in banner_by_emote.get(eid, ()):
                ut2 = as_int(bc, "UnlockType2")
                uc2 = as_int(bc, "UnlockCriteria2")
                prereq_type = as_int(bc, "PrerequisiteType")
                prereq = as_int(bc, "Prerequisite")
                hint_id = as_int(bc, "UnlockHint")
                prereq_quest = prereq if (prereq_type == 1 and prereq in valid_quests) else 0
                hint_text = hint_texts.get(hint_id, "")

                if ut2 == 11 and uc2 in achievements:
                    ach_name, ach_desc = achievements[uc2]
                    meta: dict = {"name": ach_name}
                    if ach_desc:
                        meta["description"] = ach_desc
                    if prereq_quest:
                        meta["prereqQuest"] = prereq_quest
                    if hint_text:
                        meta["hintText"] = hint_text
                    add_source("achievement", uc2, meta)
                elif ut2 == 2 and uc2 in valid_quests:
                    meta = {"via": "banner_condition"}
                    if prereq_quest:
                        meta["prereqQuest"] = prereq_quest
                    if hint_text:
                        meta["hintText"] = hint_text
                    add_source("quest", uc2, meta)
                elif ut2 in BANNER_HINT_LABELS:
                    meta = {"label": BANNER_HINT_LABELS[ut2]}
                    if ut2 == 32 and uc2 > 0:
                        meta["dutyId"] = uc2
                        if uc2 in cfc_names:
                            meta["dutyName"] = cfc_names[uc2]
                    if prereq_quest:
                        meta["prereqQuest"] = prereq_quest
                    if hint_text:
                        meta["hintText"] = hint_text
                    add_source("banner_hint", ut2, meta)

    emotes_out.sort(key=lambda e: (e["category"], e["sortOrder"], e["id"]))
    return {
        "emotes": emotes_out,
        "sources": sources_out,
        "lookups": {
            "emote_categories": categories,
        },
    }
