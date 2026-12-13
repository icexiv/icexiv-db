"""Cross-check preview targets against raw game tables and documented migration cases."""

from collections import Counter, defaultdict
import re

from db_data.csv_io import as_int, find_col, raw_rows, sheet
from db_data.tables import OUTFIT_SLOT_COLS


# The 7.0 notes name these four styles. Pair each historical item with its
# current, same-style unlock item and resolve the latter's actual Glasses link.
# https://na.finalfantasyxiv.com/lodestone/topics/detail/d7db61f938f9cea65e4c5cd261918edb036b3004/
MIGRATED_FACEWEAR = {36345: 44259, 37486: 44260, 37487: 44261, 40364: 44262}

# The root Companion rows have no model of their own. Check the individual forms.
COMPANION_FORMS = {67: (68, 69, 70), 71: (72, 73, 74)}
CHARACTER_TYPES = {
    1322: ("mount", "Mount", "ModelChara"),
    853: ("companion", "Companion", "Model"),
    20086: ("ornament", "Ornament", "Model"),
}
EMOTE_IN_LOG = re.compile(r"Sheet\(Emote,(IntegerParameter\(1\)|\d+),")
NO_PREVIEW = {"mahjongVoice", "ridingMap"}


def result(kind, target, preview, matches, evidence, *, conflict=False, difference="wrong-target"):
    current = (preview or {}).get("kind")
    if conflict:
        status = "conflict"
    elif current is None and kind not in NO_PREVIEW:
        status = "missing"
    elif current != (None if kind in NO_PREVIEW else kind):
        status = "wrong-kind"
    elif not matches:
        status = difference
    else:
        status = "match"
    return {"kind": kind, "status": status, "target": target, "evidence": evidence}


def check_targets(kind, target, preview, actual, expected, evidence, *, conflict=False):
    # Counting occurrences also detects accidentally duplicated options or members.
    found, wanted = Counter(actual), Counter(expected)
    difference = "wrong-target"
    if found < wanted:
        difference = "missing-targets"
    elif found > wanted:
        difference = "extra-targets"
    return result(kind, target, preview, found == wanted, evidence, conflict=conflict, difference=difference)


class RouteEvidence:
    def __init__(self, directory, equipment_ids):
        def indexed(name):
            return {as_int(row, "#"): row for row in sheet(directory / (name + ".csv")) if as_int(row, "#")}

        self.logs = indexed("LogMessage")
        self.places = indexed("PlaceName")
        self.bardings = indexed("BuddyEquip")
        self.equipment_ids = equipment_ids
        self.outfits = {
            key: [member for col in OUTFIT_SLOT_COLS if col in row and (member := as_int(row, col))]
            for key, row in indexed("MirageStoreSetItem").items()
        }
        self.creatures = {name: indexed(name) for _, name, _ in CHARACTER_TYPES.values()}
        self.models = {
            key: [as_int(row, col) for col in ("Type", "Model", "Base", "Variant")]
            for key, row in indexed("ModelChara").items()
        }

        self.emotes = defaultdict(list)
        for key, row in indexed("Emote").items():
            if link := as_int(row, "UnlockLink"):
                self.emotes[link].append((key, as_int(row, "TextCommand"), as_int(row, "Order")))
        self.customize = defaultdict(list)
        for row in sheet(directory / "CharaMakeCustomize.csv"):
            if as_int(row, "HintItem") and as_int(row, "FeatureID"):
                self.customize[as_int(row, "HintItem")].append((as_int(row, "UnlockLink"), as_int(row, "FeatureID")))

        # These CN CSV columns are unnamed. Index zero is the row ID.
        self.speeds = defaultdict(set)
        for row in raw_rows(directory / "MountSpeed.csv")[1]:
            for link in map(int, row[1:3]):
                if link and int(row[0]):
                    self.speeds[link].add(int(row[0]))
        self.speed_places = defaultdict(set)
        for row in sheet(directory / "TerritoryType.csv"):
            if speed := as_int(row, "MountSpeed"):
                self.speed_places[speed].update([as_int(row, "PlaceName"), as_int(row, "PlaceNameZone")])
        self.voices = defaultdict(list)
        v_hdr, v_rows = raw_rows(directory / "EmjVoiceNpc.csv")
        v_name_i = find_col(v_hdr, "Name", default=29)
        for row in v_rows:
            if int(row[1]):
                self.voices[int(row[1])].append((int(row[0]), row[v_name_i]))
        header, rows = raw_rows(directory / "Glasses.csv")
        style_idx = find_col(header, "Style")
        singular_idx = find_col(header, "Singular")
        self.glasses = {
            int(row[0]): (row[1], int(row[style_idx]), row[singular_idx])
            for row in rows if int(row[0]) and int(row[1])
        }
        replacement_ids = set(MIGRATED_FACEWEAR.values())
        self.replacements = {
            as_int(row, "#"): row for row in sheet(directory / "Item.csv") if as_int(row, "#") in replacement_ids
        }

    def emote(self, raw, action, preview, log):
        linked = sorted(self.emotes[action.data[0]])
        commands = [eid for eid, command, _ in linked if command]
        variants = [eid for eid, command, _ in linked if not command]
        logged = sorted({action.data[2] if arg.startswith("Integer") else int(arg)
                         for arg in EMOTE_IN_LOG.findall(log)})
        menu = [eid for eid, _, order in linked if order]
        target = {"selectable": commands, "variants": variants, "logEmotes": logged, "unlock": "情感动作"}
        agreement = (
            bool(linked) and logged == commands == menu
            and raw["Name"].startswith("演技教材") and "情感动作" in raw["Description"]
        )
        actual = [(role, entry["emote"]) for role in ("emotes", "variants")
                  for entry in (preview or {}).get(role, [])]
        wanted = [("emotes", key) for key in commands] + [("variants", key) for key in variants]
        evidence = (
            f"Emote.UnlockLink = {action.data[0]}；带 TextCommand 的动作与菜单 Order、"
            f"LogMessage #{action.data[1]} 对照。无指令的关联行单列为变体。"
        )
        return check_targets("emote", target, preview, actual, wanted, evidence, conflict=not agreement)

    def appearance(self, item_id, raw, action, preview):
        rows = self.customize[item_id]
        ids = sorted({feature for _, feature in rows})
        actual = preview or {}
        exported_ids = actual.get("featureIds", [actual.get("featureId")])
        feature_kind = {"发型样式": "hairstyle", "面妆样式": "facepaint"}.get(raw["Name"][:4])
        evidence = f"CharaMakeCustomize.HintItem = {item_id}；关联行的 Data 与解锁键 {action.data[0]} 对照。"
        return result("customize", {"featureIds": ids, "featureKind": feature_kind}, preview,
                      ids == sorted(exported_ids) and feature_kind == actual.get("featureKind"), evidence,
                      conflict=not feature_kind or any(link != action.data[0] for link, _ in rows))

    def riding_map(self, raw, action, preview, log):
        link, _, place = action.data[:3]
        speeds = sorted(self.speeds[link])
        name = self.places.get(place, {}).get("Name", "")
        ok = (name and name in raw["Name"] and "Sheet(PlaceName,IntegerParameter(1)" in log
              and any(place in self.speed_places[speed] for speed in speeds))
        evidence = f"MountSpeed 的条件值 {link}；TerritoryType 地名和提示都指向 PlaceName #{place}（{name}）。"
        return result("ridingMap", {"mountSpeed": speeds, "placeName": place, "unlock": "详细地图"}, preview, True, evidence,
                      conflict=not ok)

    def mahjong_voice(self, raw, action, preview, log):
        rows = self.voices[action.data[0]]
        voice = action.data[2]
        ok = (len(rows) == 1 and rows[0][0] == voice and rows[0][1] in raw["Name"]
              and "Sheet(EmjVoiceNpc,IntegerParameter(1)" in log)
        ids = [key for key, _ in rows]
        target = {"voice": ids[0]} if len(ids) == 1 else {"voices": ids}
        target["unlock"] = "方城声援"
        evidence = f"EmjVoiceNpc 的解锁键 {action.data[0]}；解锁提示通过 Data[2] 显示对应语音角色。"
        return result("mahjongVoice", target, preview, True, evidence, conflict=not ok)

    def universal_unlock(self, item_id, raw, action, preview):
        link, message = action.data[:2]
        log = self.logs.get(message, {}).get("Text", "")
        candidates = []
        if self.emotes.get(link) or EMOTE_IN_LOG.search(log) or raw["Name"].startswith("演技教材"):
            candidates.append(self.emote(raw, action, preview, log))
        if item_id in self.customize:
            candidates.append(self.appearance(item_id, raw, action, preview))
        if link in self.speeds or "Sheet(PlaceName,IntegerParameter(1)" in log:
            candidates.append(self.riding_map(raw, action, preview, log))
        if link in self.voices or "Sheet(EmjVoiceNpc,IntegerParameter(1)" in log:
            candidates.append(self.mahjong_voice(raw, action, preview, log))
        if len(candidates) > 1:
            return result("conflict", {"branches": [row["kind"] for row in candidates]}, preview, False,
                          "同一解锁键命中多类原表，请复核所有关联。", conflict=True)
        if not candidates and (preview or {}).get("kind") == "emote":
            return result("conflict", {"emotes": []}, preview, False,
                          "当前有动作配方，原表的解锁键及解锁提示均无对应 Emote。", conflict=True)
        return candidates[0] if candidates else None

    def character(self, raw, action, preview):
        kind, name, model_column = CHARACTER_TYPES[action.kind]
        key = action.data[0]
        records = self.creatures[name]
        owner = records.get(key, {})
        actual = preview or {}
        target = {"target": key}
        model = as_int(owner, model_column)
        evidence = f"Data[0] → {name} #{key}（{owner.get('Singular', '')}）→ ModelChara。"
        label = owner.get("Singular")
        if label and (label in raw["Name"] or label in raw["Description"]):
            evidence += "物品名称或描述也包含目标名称。"
        if kind == "companion" and not model and key in COMPANION_FORMS:
            forms = [{"target": form, "modelCharaId": as_int(records.get(form, {}), model_column)}
                     for form in COMPANION_FORMS[key]]
            target["forms"] = forms
            checked = [{"target": form["target"], "modelChara": self.models.get(form["modelCharaId"])}
                       for form in forms]
            ok = actual.get("target") == key and actual.get("forms") == checked and actual.get("modelChara") == checked[0]["modelChara"]
            evidence += "组合宠物主行无模型，按已知三种外形分别核对模型行。"
            valid = bool(owner) and all(x["modelChara"] for x in checked)
        else:
            target["modelCharaId"] = model
            valid = bool(owner and model and model in self.models)
            ok = actual.get("target") == key and actual.get("modelChara") == self.models.get(model)
        return result(kind, target, preview, ok, evidence, conflict=not valid)

    def facewear(self, raw, preview, replacement_id=None):
        item = self.replacements.get(replacement_id, {}) if replacement_id else raw
        key = as_int(item, "AdditionalData")
        actual = preview or {}
        row = self.glasses.get(key)
        ok = bool(row and (actual.get("glasses"), actual.get("model"), actual.get("style")) == (key, row[0], row[1]))
        target = {"glasses": key, "unlock": "面部配饰"}
        evidence = "Item.AdditionalData 指向 Glasses，核对款式及入口模型。"
        valid = bool(row and row[2] and row[2] in item["Name"])
        if replacement_id:
            target["replacementItemId"] = replacement_id
            evidence = f"7.0 迁移的旧眼镜；按同款新物品 #{replacement_id} 的 AdditionalData 查 Glasses 并核对名称。"
            valid = valid and row[2] in raw["Name"]
        return result("facewear", target, preview, ok, evidence, conflict=not valid)

    def outfit(self, item_id, raw, preview):
        members = self.outfits.get(item_id, [])
        missing = [member for member in members if member not in self.equipment_ids]
        target = {"itemIds": members}
        evidence = f"MirageStoreSetItem #{item_id} 的 Item[0…8] 非零值逐件对应装备物品。"
        if missing:
            target["missingEquipmentPreviews"] = missing
            evidence += "部分成员缺少可引用的装备配方。"
        checked = check_targets("outfit", target, preview, (preview or {}).get("itemIds", []), members, evidence,
                                conflict=not members or as_int(raw, "ItemUICategory") != 112)
        if missing and checked["status"] == "match":
            checked["status"] = "missing-targets"
        return checked

    def check(self, item_id, raw, action, preview):
        if as_int(raw, "ItemUICategory") == 112 or self.outfits.get(item_id):
            return self.outfit(item_id, raw, preview)
        if not action:
            return None
        if action.kind == 2633:
            return self.universal_unlock(item_id, raw, action, preview)
        if item_id in MIGRATED_FACEWEAR:
            return self.facewear(raw, preview, MIGRATED_FACEWEAR[item_id])
        if action.kind in CHARACTER_TYPES:
            return self.character(raw, action, preview)
        if action.kind == 37312:
            return self.facewear(raw, preview)
        if action.kind == 1013:
            key = action.data[0]
            row = self.bardings.get(key, {})
            parts = [as_int(row, f"Model{part}") for part in ("Top", "Body", "Legs")]
            actual = preview or {}
            return result("barding", {"target": key, "parts": parts}, preview,
                          actual.get("target") == key and parts == actual.get("parts"),
                          f"Data[0] → BuddyEquip #{key}；逐项核对头、身、腿的模型编号，零表示该部位无模型。",
                          conflict=not row or not any(parts))
        return None
