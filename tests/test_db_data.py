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

            # Verify unified gear_group_members handles outfit owner (is_member=0) vs pieces (is_member=1).
            conn = sqlite3.connect(out / "icexiv.sqlite")
            try:
                rows = conn.execute(
                    """
                    SELECT g.kind, m.item_id, m.is_member, m.member_pos, m.item_pos
                    FROM gear_group_members m
                    JOIN gear_groups g ON g.id = m.group_id
                    ORDER BY g.id, m.is_member, m.member_pos, m.item_id
                    """
                ).fetchall()
                self.assertIn(("outfit", 45094, 0, -1, 0), rows)
                self.assertIn(("outfit", 2642, 1, 0, None), rows)
                self.assertIn(("outfit", 2965, 1, 1, None), rows)
            finally:
                conn.close()

    def test_quest_polymorphic_rewards_turnins_and_links_in_schema_v2(self):
        with tempfile.TemporaryDirectory() as tmp:
            csv_dir = Path(tmp)
            out = csv_dir / "data"
            _write_csv(csv_dir / "Item.csv", ["#", "Name", "ItemUICategory"], [
                [2, "火之碎晶", 59],
                [4, "风之碎晶", 59],
                [5106, "铜矿", 48],
                [13597, "觉醒骑士剑", 2],
                [13590, "基础骑士剑", 2],
                [21080, "精雕库啵果币", 61],
                [30001, "交纳矿石", 48],
                [30002, "可选奖励装备", 35],
            ])
            _write_csv(csv_dir / "JournalCategory.csv", ["#", "Name", "", "", "DataType"], [[1, "主线", 0, 0, 0]])
            _write_csv(csv_dir / "JournalGenre.csv", ["#", "Icon", "JournalCategory", "", "Name"], [[1, 10, 1, 0, "测试系列"]])
            _write_csv(csv_dir / "PlaceName.csv", ["#", "Name"], [[1, "森都"]])
            _write_csv(csv_dir / "ENpcResident.csv", ["#", "Singular"], [[100, "发任务NPC"], [101, "交纳NPC"]])
            _write_csv(csv_dir / "BeastTribe.csv", ["#", "", "", "", "", "", "", "", "", "", "", "Name"], [[8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, "莫古力族"]])
            _write_csv(csv_dir / "Festival.csv", ["#", "Name"], [[0, ""]])
            _write_csv(csv_dir / "QuestClassJobReward.csv", [
                "#", "ClassJobCategory",
                "Reward{Item}[0]", "Reward{Item}[1]", "Reward{Item}[2]", "Reward{Item}[3]",
                "Reward{Amount}[0]", "Reward{Amount}[1]", "Reward{Amount}[2]", "Reward{Amount}[3]",
                "Required{Item}[0]", "Required{Item}[1]", "Required{Item}[2]", "Required{Item}[3]",
                "Required{Amount}[0]", "Required{Amount}[1]", "Required{Amount}[2]", "Required{Amount}[3]",
            ], [
                ["4.0", 20, 13597, 0, 0, 0, 1, 0, 0, 0, 13590, 0, 0, 0, 1, 0, 0, 0],
            ])
            _write_csv(csv_dir / "QuestClassJobSupply.csv", [
                "#", "ClassJobCategory", "", "ENpcResident", "Item", "AmountRequired", "ItemHQ",
            ], [
                ["5.0", 33, 0, 101, 30001, 3, "True"],
            ])
            _write_csv(csv_dir / "BeastRankBonus.csv", [
                "#", "Neutral", "Recognized", "Friendly", "Trusted", "Respected", "Honored", "Sworn", "Allied/Bloodsworn",
                "Item", "Item{Quantity}[0]", "Item{Quantity}[1]", "Item{Quantity}[2]", "Item{Quantity}[3]",
                "Item{Quantity}[4]", "Item{Quantity}[5]", "Item{Quantity}[6]", "Item{Quantity}[7]",
            ], [
                [2, 240, 240, 290, 290, 340, 390, 390, 430, 21080, 1, 1, 1, 2, 2, 2, 3, 3],
            ])

            # Construct minimal Quest.csv with the required headers (tail columns below 1439 -> no shift needed if placed < 1439).
            q_cols = [
                "#", "Name", "Expansion", "ClassJobLevel[0]", "ClassJobLevel[1]",
                "PreviousQuestJoin", "QuestLockJoin", "Issuer{Start}", "Issuer{Location}", "Target{End}",
                "IsRepeatable", "RepeatIntervalType", "Type", "Festival", "FestivalBegin", "FestivalEnd",
                "BeastTribe", "BeastReputationRank", "QuestClassJobSupply",
                "Level{Max}", "ClassJob{Required}", "QuestRewardOtherDisplay", "ExpFactor", "GilReward",
                "ItemRewardType", "Emote{Reward}", "Action{Reward}", "Other{Reward}",
                "PlaceName", "JournalGenre", "Icon", "EventIconType", "SortKey", "HideOfferIcon",
                *(f"PreviousQuest[{i}]" for i in range(4)),
                *(f"QuestLock[{i}]" for i in range(2)),
                *(f"InstanceContent[{i}]" for i in range(3)),
                *(f"Item{{Reward}}[{i}]" for i in range(7)),
                *(f"ItemCount{{Reward}}[{i}]" for i in range(7)),
                *(f"OptionalItem{{Reward}}[{i}]" for i in range(5)),
                *(f"OptionalItemCount{{Reward}}[{i}]" for i in range(5)),
                *(f"OptionalItemIsHQ{{Reward}}[{i}]" for i in range(5)),
            ]

            def q_row(qid, name, **kw):
                vals = {c: 0 for c in q_cols}
                vals.update({
                    "#": qid, "Name": name, "JournalGenre": 1, "PlaceName": 1,
                    "Issuer{Start}": 100, "Target{End}": 100, "IsRepeatable": "False", "HideOfferIcon": "False",
                    **{f"OptionalItemIsHQ{{Reward}}[{i}]": "False" for i in range(5)},
                })
                vals.update(kw)
                return [vals[c] for c in q_cols]

            _write_csv(csv_dir / "Quest.csv", q_cols, [
                q_row(65810, "基础任务", **{"ItemRewardType": 1, "Item{Reward}[0]": 5106, "ItemCount{Reward}[0]": 10,
                                         "OptionalItem{Reward}[0]": 30002, "OptionalItemCount{Reward}[0]": 1,
                                         "OptionalItemIsHQ{Reward}[0]": "True", "QuestClassJobSupply": 5, "SortKey": 1}),
                q_row(67749, "英雄的轨迹", **{"PreviousQuest[0]": 65810, "ItemRewardType": 6, "Item{Reward}[0]": 4, "SortKey": 2}),
                q_row(67826, "部族任务", **{"BeastTribe": 8, "ItemRewardType": 7, "Item{Reward}[0]": 2, "SortKey": 3}),
            ])

            db_data.build(csv_dir, out)
            conn = sqlite3.connect(out / "icexiv.sqlite")
            try:
                rels = conn.execute(
                    "SELECT target_id, direction, role, item_id, qty, hq, meta_json FROM item_relations WHERE kind = 'quest' ORDER BY target_id, direction, pos"
                ).fetchall()
                self.assertIn((65810, "source", "fixed", 5106, 10, 0, None), rels)
                self.assertIn((65810, "source", "optional", 30002, 1, 1, None), rels)
                self.assertIn((65810, "use", "turn_in", 30001, 3, 1, '{"classJobCategory":33,"npc":101}'), rels)
                self.assertIn((67749, "source", "class_job", 13597, 1, 0, '{"classJobCategory":20,"exchange":true}'), rels)
                self.assertIn((67749, "use", "class_job_required", 13590, 1, 0, '{"classJobCategory":20}'), rels)
                self.assertFalse(any(r[0] == 67749 and r[3] == 4 for r in rels))
                self.assertIn((67826, "source", "beast_rank", 21080, 1, 0, '{"quantities":[1,1,1,2,2,2,3,3],"minQty":1,"maxQty":3,"beastTribe":8}'), rels)
                self.assertFalse(any(r[0] == 67826 and r[3] == 2 for r in rels))

                links = conn.execute("SELECT quest_id, kind, target_quest_id FROM quest_links").fetchall()
                self.assertEqual(links, [(67749, "prev", 65810)])
            finally:
                conn.close()
