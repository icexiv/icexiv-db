"""Supply the routing chapter's Sankey from the item_routes table in canonical icexiv.sqlite."""

from collections import Counter
import csv
from io import StringIO
import json
from pathlib import Path
import sqlite3
import sys


DB_PATH = Path(__file__).resolve().parents[1] / "cdn/data/icexiv.sqlite"

# Diagram order. Keep the non-3D unlocks above equipment so Pele lays out
# the unmatched terminal at the bottom of the first branch column.
ROUTES = {
    "emote":     ("动作与外观", "2633 · Emote.UnlockLink", "情感动作"),
    "hairstyle": ("动作与外观", "HintItem", "发型"),
    "facepaint": ("动作与外观", "HintItem", "面妆"),
    "mount":     ("收藏品 ItemAction", "1322 · Mount", "坐骑"),
    "companion": ("收藏品 ItemAction", "853 · Companion", "宠物"),
    "ornament":  ("收藏品 ItemAction", "20086 · Ornament", "时尚配饰"),
    "barding":   ("收藏品 ItemAction", "1013 · BuddyEquip", "鸟甲"),
    "facewear":  ("收藏品 ItemAction", "37312 · Glasses", "面部配饰"),
    "old-facewear": ("收藏品 ItemAction", "20086 · 旧眼镜迁移", "面部配饰"),
    "outfit":    ("幻化套装成员表", "MirageStoreSetItem", "幻化套装"),
    "indoor":    ("家具表反查", "HousingFurniture", "室内家具"),
    "outdoor":   ("家具表反查", "HousingYardObject", "庭具"),
    "ridingMap": ("非 3D 解锁", "详细地图 · 地区骑速", "无 3D 配方"),
    "mahjongVoice": ("非 3D 解锁", "金句集 · 方城声援", "无 3D 配方"),
    "weapon":    ("装备槽与模型", "武器槽 · 主或副模型", "武器／工具"),
    "armor":     ("装备槽与模型", "防具首饰槽 · 主模型", "防具"),
    "accessory": ("装备槽与模型", "防具首饰槽 · 主模型", "首饰"),
    "heldProp":  ("装备槽与模型", "无槽 · 模型号 9901", "手持道具"),
    "unmatched": ("未命中 · 无 3D 配方",),
}


def branch(row):
    preview = row["preview"]
    if preview is None:
        fields = row["input"]
        if fields.get("unlock") == "详细地图":
            return "ridingMap"
        if fields.get("unlock") == "方城声援":
            return "mahjongVoice"
        return "unmatched"
    kind = preview["kind"]
    if kind == "facewear" and row["input"].get("actionType") == 20086:
        return "old-facewear"
    if kind == "customize":
        return preview["featureKind"]
    if kind == "equipment":
        return "accessory" if 9 <= preview["slot"] <= 12 else "armor"
    return kind


def sankey(rows):
    counts = Counter(branch(row) for row in rows)
    if unknown := counts.keys() - ROUTES.keys():
        raise ValueError(f"Unmapped preview routes: {sorted(unknown)}")
    edges = Counter()
    for key, route in ROUTES.items():
        if count := counts[key]:
            for source, target in zip(("Items", *route), route):
                edges[source, target] += count

    source = StringIO()
    source.write(
        "---\nconfig:\n  sankey:\n    width: 960\n    height: 840\n"
        "    nodeAlignment: left\n    nodePadding: 22\n    showValues: true\n"
        "    labelStyle: outlined\n---\nsankey\n"
    )
    writer = csv.writer(source, lineterminator="\n")
    for (origin, target), value in edges.items():
        writer.writerow([origin, target, value])
    return source.getvalue()


def load_rows(db_path: Path) -> list[dict]:
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        return [
            {
                "input": json.loads(input_json),
                "preview": json.loads(preview_json) if preview_json else None,
            }
            for input_json, preview_json in conn.execute(
                "SELECT input_json, preview_json FROM item_routes ORDER BY item_id"
            )
        ]
    finally:
        conn.close()


if __name__ == "__main__":
    for line in sys.stdin:
        request = json.loads(line)
        reply = {"version": request["version"], "event": request["event"]}
        if request["event"] == "before_compile":
            source = sankey(load_rows(DB_PATH))
            reply["data_files"] = {**request["data_files"], "_data/item-preview.sankey": source}
        print(json.dumps(reply, ensure_ascii=False), flush=True)
