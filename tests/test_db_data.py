import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from scripts import db_data


def _write_csv(path: Path, columns: list[str], rows: list[list]):
    lines = [
        "key," + ",".join(map(str, range(len(columns)))),
        ",".join(columns),
        ",".join(["str"] * len(columns)),
    ]
    for row in rows:
        lines.append(",".join(f'"{v}"' if "," in str(v) else str(v) for v in row))
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _read_items(db_path: Path) -> dict[int, dict]:
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        out = {}
        for row in conn.execute("SELECT * FROM items"):
            rec = dict(row)
            rec["preview"] = json.loads(rec["preview_json"]) if rec["preview_json"] else None
            out[rec["id"]] = rec
        return out
    finally:
        conn.close()


class DbDataTests(unittest.TestCase):
    def test_build_outputs_sqlite_and_resolves_preview_specs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            csv_dir = root / "csv"
            csv_dir.mkdir()
            out_dir = root / "data"

            _write_csv(csv_dir / "Item.csv", [
                "#", "Name", "Description", "Icon", "ItemUICategory", "ItemSearchCategory",
                "Level{Equip}", "Level{Item}", "Rarity", "StackSize", "IsUnique", "IsUntradable",
                "CanBeHq", "DyeCount", "EquipSlotCategory", "ClassJobCategory", "ItemAction",
                "AdditionalData", "Model{Main}", "Model{Sub}",
            ], [
                [708, "过期草布僧袍", "头部无法装备其他物品", 43601, 35, 0, 14, 14, 1, 1, "False", "True", "True", 0, 15, 1, 0, 0, "29, 1, 0, 0", "0, 0, 0, 0"],
                [51778, "群星手锯", "宇宙工具", 39014, 12, 0, 100, 780, 4, 1, "True", "True", "False", 2, 1, 1, 0, 0, "5004, 8, 4, 0", "5081, 1, 1, 0"],
                [10084, "发型样式：马尾辫", "解锁发型", 26178, 61, 0, 1, 1, 1, 1, "True", "True", "False", 0, 0, 0, 612, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [23363, "演技教材·究极", "解锁情感动作", 26435, 61, 0, 1, 1, 1, 1, "True", "True", "False", 0, 0, 0, 1639, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [32838, "真月魔导鲸认证密钥", "坐骑", 26014, 63, 0, 1, 1, 1, 1, "True", "True", "False", 0, 0, 0, 2329, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [14221, "管弦乐琴乐谱：雪风", "乐谱", 25945, 94, 0, 1, 1, 1, 1, "True", "True", "False", 0, 0, 0, 2235, 1, "0, 0, 0, 0", "0, 0, 0, 0"],
            ])
            _write_csv(csv_dir / "ItemAction.csv", ["#", "Type", "Data[0]", "Data[1]", "Data[2]"], [
                [0, 0, 0, 0, 0],
                [612, 2633, 0, 0, 0],
                [1639, 2633, 42, 0, 175],
                [2329, 1322, 233, 0, 0],
                [2235, 25183, 0, 0, 0],
            ])
            _write_csv(csv_dir / "Mount.csv", ["#", "ModelChara"], [[233, 900]])
            _write_csv(csv_dir / "ModelChara.csv", ["#", "Type", "Model", "Base", "Variant"], [[900, 3, 685, 1, 1]])
            _write_csv(csv_dir / "CharaMakeCustomize.csv", ["#", "FeatureID", "HintItem"], [[28, 112, 10084]])
            _write_csv(csv_dir / "Emote.csv", ["#", "Name", "UnlockLink", "TextCommand", "ActionTimeline[0]"],
                       [[175, "究极", 42, 501, 6251]])
            _write_csv(csv_dir / "ActionTimeline.csv", ["#", "Key"], [[6251, "emote_sp/sp13"]])
            _write_csv(csv_dir / "OrchestrionPath.csv", ["#", "File"], [[1, "music/ffxiv/Orchestrion/BGM_ORCH_001.scd"]])
            _write_csv(csv_dir / "Stain.csv", ["#", "Color", "Shade", "Name"], [[1, 0xFFFFFF, 1, "素雪白"]])

            manifest = db_data.build(csv_dir, out_dir, commit="deadbeef" * 5)
            self.assertEqual(manifest["schemaVersion"], 3)
            self.assertEqual(manifest["files"]["database"]["items"], 6)
            self.assertTrue((out_dir / "icexiv.sqlite").is_file())
            self.assertTrue((out_dir / "profiles/market.json").is_file())
            self.assertFalse((out_dir / "items.json").exists())

            conn = sqlite3.connect(out_dir / "icexiv.sqlite")
            try:
                stain_json = conn.execute("SELECT value_json FROM lookups WHERE kind = 'stains' AND id = '1'").fetchone()[0]
                self.assertEqual(json.loads(stain_json)["name"], "素雪白")
            finally:
                conn.close()

            by_id = _read_items(out_dir / "icexiv.sqlite")
            self.assertEqual(by_id[708]["preview"], {"kind": "equipment", "slot": 15, "modelMain": "65565"})
            self.assertEqual(by_id[51778]["dye_count"], 2)
            self.assertEqual(by_id[51778]["preview"], {
                "kind": "weapon", "slot": 1, "modelMain": "17180398476", "modelSub": "4295037913",
            })
            self.assertEqual(by_id[10084]["preview"], {"kind": "customize", "featureKind": "hairstyle", "featureId": 112})
            self.assertEqual(by_id[23363]["preview"], {
                "kind": "emote", "emotes": [{"emote": 175, "name": "究极", "timelines": [[6251, "emote_sp/sp13"]]}],
            })
            self.assertEqual(by_id[32838]["preview"], {"kind": "mount", "target": 233, "modelChara": [3, 685, 1, 1]})
            self.assertEqual(by_id[14221]["orchestrion"], "music/ffxiv/Orchestrion/BGM_ORCH_001.scd")

            market = json.loads((out_dir / "profiles/market.json").read_text(encoding="utf-8"))
            self.assertEqual(market["708"], {"name": "过期草布僧袍", "icon": 43601, "canBeHq": True})

    def test_shared_unlocks_and_grouped_preview_targets(self):
        with tempfile.TemporaryDirectory() as tmp:
            csv_dir = Path(tmp)
            out = csv_dir / "data"
            _write_csv(csv_dir / "Item.csv",
                       ["#", "Name", "ItemUICategory", "ItemAction", "AdditionalData", "EquipSlotCategory", "Model{Main}"], [
                           [30111, "演技教材·看书", 61, 1, 0, 0, 0],
                           [20585, "地图", 61, 2, 0, 0, 9901],
                           [500, "语音", 61, 3, 0, 0, 0],
                           [501, "没有解锁键", 61, 4, 0, 0, 0],
                           [36345, "幻象椭圆眼镜", 61, 5, 0, 0, 0],
                           [44259, "面部配饰椭圆眼镜", 61, 6, 1, 0, 0],
                           [45094, "梦幻套装", 112, 0, 0, 0, 0],
                           [45095, "缺少成员表记录的套装", 112, 0, 0, 0, 9901],
                           [6107, "尖啸幽灵套装", 35, 0, 0, 19, 123],
                           [2642, "梦幻帽", 34, 0, 0, 3, 124],
                           [2965, "梦幻装", 35, 0, 0, 4, 125],
                       ])
            _write_csv(csv_dir / "ItemAction.csv", ["#", "Type", "Data[0]", "Data[2]"], [
                [1, 2633, 70, 0], [2, 2633, 360, 207], [3, 2633, 497, 296], [4, 2633, 0, 207],
                [5, 20086, 22, 0], [6, 37312, 0, 0],
            ])
            _write_csv(csv_dir / "Emote.csv", ["#", "Name", "UnlockLink", "TextCommand", "ActionTimeline[0]"], [
                [207, "看书", 70, 608, 111], [296, "认真看书", 70, 697, 0],
                [900, "", 70, 0, 112], [63, "普通动作", 0, 123, 111],
            ])
            _write_csv(csv_dir / "ActionTimeline.csv", ["#", "Key"], [[111, "read"], [112, "read_variant"]])
            _write_csv(csv_dir / "MountSpeed.csv", ["#", "Quest", "", ""], [[17, 66260, 360, 2]])
            _write_csv(csv_dir / "EmjVoiceNpc.csv", ["#", ""], [[4, 497]])
            _write_csv(csv_dir / "HousingFurniture.csv", ["#", "Item", "ModelKey"], [[1, 500, 200]])
            _write_csv(csv_dir / "Glasses.csv", ["#", "", "GlassesStyle"], [[1, 9001, 7]])
            _write_csv(csv_dir / "MirageStoreSetItem.csv", ["#", "", "", "Item[0]", "Item[1]", "Item[2]"], [
                [45094, 0, 0, 2642, 0, 2965],
            ])

            manifest = db_data.build(csv_dir, out)
            items = _read_items(out / "icexiv.sqlite")
            self.assertEqual(items[30111]["preview"], {
                "kind": "emote", "emotes": [
                    {"emote": 207, "name": "看书", "timelines": [[111, "read"]]},
                    {"emote": 296, "name": "认真看书", "timelines": []},
                ], "variants": [{"emote": 900, "name": "", "timelines": [[112, "read_variant"]]}],
            })
            for iid, label in [(20585, "详细地图"), (500, "方城声援"), (501, "其他解锁")]:
                self.assertEqual(items[iid]["unlock"], label)
                self.assertIsNone(items[iid]["preview"])
            self.assertEqual(items[36345]["unlock"], "面部配饰")
            self.assertEqual(items[36345]["preview"], items[44259]["preview"])
            self.assertEqual(items[44259]["preview"], {"kind": "facewear", "glasses": 1, "model": "9001", "style": 7})
            self.assertEqual(items[45094]["preview"], {"kind": "outfit", "itemIds": [2642, 2965]})
            self.assertIsNone(items[45095]["preview"])
            self.assertEqual(items[6107]["preview"]["kind"], "equipment")
            self.assertIn("MirageStoreSetItem.csv", manifest["source"]["files"])
