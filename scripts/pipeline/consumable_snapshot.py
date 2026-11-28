"""Build structured food/medicine effects from the item action tables.

The exported item JSON only carries the localized description.  The actual
numbers live in ItemAction/ItemFood: food and stat potions share
``Data[1]`` (an ItemFood row) and ``Data[2]`` (duration in seconds), while
HP/MP and GP potions keep their restore values in ItemAction itself.

Usage:
    python3 scripts/pipeline/consumable_snapshot.py \
        CSV_DIR/Item.csv CSV_DIR/ItemAction.csv CSV_DIR/ItemFood.csv \
        CSV_DIR/BaseParam.csv CSV_DIR/Status.csv items.json
"""

import hashlib
import json
from pathlib import Path
import sys

if __package__:
    from .unlock_snapshot import sheet
else:
    from unlock_snapshot import sheet

FOOD_TYPES = {844, 845, 846}
HP_MP_TYPES = {847: "体力", 848: "魔力"}
ELIXIR_TYPE = 849
GP_TYPE = 1055
CURE_TYPE = 842


def _int(row, key):
    value = row.get(key, "")
    return int(value) if value not in ("", None) else 0


def _flag(row, key):
    return row.get(key, "") == "True"


def _stats(food, params):
    stats = []
    for slot in range(3):
        base_param = _int(food, f"BaseParam[{slot}]")
        if not base_param:
            continue
        stats.append({
            "name": params.get(base_param, f"参数 #{base_param}"),
            "relative": _flag(food, f"IsRelative[{slot}]"),
            "value": _int(food, f"Value[{slot}]"),
            "max": _int(food, f"Max[{slot}]"),
            "hqValue": _int(food, f"Value{{HQ}}[{slot}]"),
            "hqMax": _int(food, f"Max{{HQ}}[{slot}]"),
        })
    return stats


def _restore(name, data, data_hq, percent_index, max_index):
    if not (data[percent_index] or data[max_index]):
        return None
    return {
        "name": name,
        "percent": data[percent_index],
        "max": data[max_index],
        "hqPercent": data_hq[percent_index],
        "hqMax": data_hq[max_index],
    }


def build(items_csv, actions_csv, foods_csv, params_csv, status_csv, exported):
    raw = exported.read_bytes()
    exported_items = {item["id"]: item for item in json.loads(raw)}
    actions = {int(row["#"]): row for row in sheet(actions_csv)}
    foods = {int(row["#"]): row for row in sheet(foods_csv)}
    params = {int(row["#"]): row["Name"] for row in sheet(params_csv)}
    statuses = {int(row["#"]): row["Name"] for row in sheet(status_csv)} if status_csv else {}

    consumables = {}
    for row in sheet(items_csv):
        key = row.get("#", "")
        if not key or key == "0" or not row.get("Name", "").strip():
            continue
        item_id = int(key)
        item = exported_items.get(item_id)
        if not item or item.get("category") not in (44, 46):
            continue
        action = actions.get(_int(row, "ItemAction"))
        if not action:
            continue
        kind = _int(action, "Type")
        data = [_int(action, f"Data[{slot}]") for slot in range(9)]
        data_hq = [_int(action, f"Data{{HQ}}[{slot}]") for slot in range(9)]
        entry = {"type": kind}

        if kind in FOOD_TYPES:
            food = foods.get(data[1])
            if not food:
                continue
            stats = _stats(food, params)
            if not stats and not data[2]:
                continue
            if stats:
                entry["stats"] = stats
            if data[2]:
                entry["duration"] = data[2]
            if kind in (844, 845):
                exp = _int(food, "EXPBonus%")
                if exp:
                    entry["exp"] = exp
        elif kind in HP_MP_TYPES:
            restore = _restore(HP_MP_TYPES[kind], data, data_hq, 0, 1)
            if not restore:
                continue
            entry["restore"] = [restore]
        elif kind == ELIXIR_TYPE:
            restore = [restore for restore in (
                _restore("体力", data, data_hq, 0, 1),
                _restore("魔力", data, data_hq, 3, 4),
            ) if restore]
            if not restore:
                continue
            entry["restore"] = restore
        elif kind == GP_TYPE:
            if not data[0]:
                continue
            entry["restore"] = [{
                "name": "采集力", "flat": data[0], "hqFlat": data_hq[0],
            }]
        elif kind == CURE_TYPE:
            cures = []
            for value in (data[0], data[1]):
                name = statuses.get(value)
                if name and name not in cures:
                    cures.append(name)
            if not cures:
                continue
            entry["cures"] = cures
        else:
            continue

        consumables[str(item_id)] = entry

    return {"itemsSha256": hashlib.sha256(raw).hexdigest(), "consumables": consumables}


if __name__ == "__main__":
    from scripts.pipeline import bundle
    result = build(*map(Path, sys.argv[1:]))
    bundle.merge(bundle.DATAMINING, {
        "itemsSha256": result["itemsSha256"],
        "consumables": result["consumables"],
    })
    print(f"consumables: {len(result['consumables'])}")
