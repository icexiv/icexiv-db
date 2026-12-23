import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from scripts import db_data


def _write_csv(path: Path, columns: list[str], rows: list[list]):
    import csv
    import io

    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(columns)
    writer.writerow(["str"] * len(columns))
    for row in rows:
        writer.writerow([str(v) for v in row])
    path.write_text(buf.getvalue(), encoding="utf-8-sig")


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
                "LevelEquip", "LevelItem", "Rarity", "StackSize", "IsUnique", "IsUntradable",
                "CanBeHq", "DyeCount", "EquipSlotCategory", "ClassJobCategory", "ItemAction",
                "AdditionalData", "ModelMain", "ModelSub",
            ], [
                [708, "过期草布僧袍", "头部无法装备其他物品", 43601, 35, 0, 14, 14, 1, 1, "False", "True", "True", 0, 15, 1, 0, 0, "29, 1, 0, 0", "0, 0, 0, 0"],
                [51778, "群星手锯", "宇宙工具", 39014, 12, 0, 100, 780, 4, 1, "True", "True", "False", 2, 1, 1, 0, 0, "5004, 8, 4, 0", "5081, 1, 1, 0"],
                [10084, "发型样式：马尾辫", "解锁发型", 26178, 61, 0, 1, 1, 1, 1, "True", "True", "False", 0, 0, 0, 612, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [23363, "演技教材·究极", "解锁情感动作", 26435, 61, 0, 1, 1, 1, 1, "True", "True", "False", 0, 0, 0, 1639, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [32838, "真月魔导鲸认证密钥", "坐骑", 26014, 63, 0, 1, 1, 1, 1, "True", "True", "False", 0, 0, 0, 2329, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [14221, "管弦乐琴乐谱：雪风", "乐谱", 25945, 94, 0, 1, 1, 1, 1, "True", "True", "False", 0, 0, 0, 2235, 1, "0, 0, 0, 0", "0, 0, 0, 0"],
            ])
            _write_csv(csv_dir / "ItemAction.csv", ["#", "Action", "Data0", "Data1", "Data2"], [
                [0, 0, 0, 0, 0],
                [612, 2633, 0, 0, 0],
                [1639, 2633, 42, 0, 175],
                [2329, 1322, 233, 0, 0],
                [2235, 25183, 0, 0, 0],
            ])
            _write_csv(csv_dir / "Mount.csv", ["#", "ModelChara"], [[233, 900]])
            _write_csv(csv_dir / "ModelChara.csv", ["#", "Type", "Model", "Base", "Variant"], [[900, 3, 685, 1, 1]])
            _write_csv(csv_dir / "CharaMakeCustomize.csv", ["#", "FeatureID", "HintItem"], [[28, 112, 10084]])
            _write_csv(csv_dir / "Emote.csv", ["#", "Name", "UnlockLink", "TextCommand", "ActionTimeline0"],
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
                       ["#", "Name", "ItemUICategory", "ItemAction", "AdditionalData", "EquipSlotCategory", "ModelMain"], [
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
            _write_csv(csv_dir / "ItemAction.csv", ["#", "Action", "Data0", "Data2"], [
                [1, 2633, 70, 0], [2, 2633, 360, 207], [3, 2633, 497, 296], [4, 2633, 0, 207],
                [5, 20086, 22, 0], [6, 37312, 0, 0],
            ])
            _write_csv(csv_dir / "Emote.csv", ["#", "Name", "UnlockLink", "TextCommand", "ActionTimeline0"], [
                [207, "看书", 70, 608, 111], [296, "认真看书", 70, 697, 0],
                [900, "", 70, 0, 112], [63, "普通动作", 0, 123, 111],
            ])
            _write_csv(csv_dir / "ActionTimeline.csv", ["#", "Key"], [[111, "read"], [112, "read_variant"]])
            _write_csv(csv_dir / "MountSpeed.csv", ["#", "Quest", "", ""], [[17, 66260, 360, 2]])
            _write_csv(csv_dir / "EmjVoiceNpc.csv", ["#", ""], [[4, 497]])
            _write_csv(csv_dir / "HousingFurniture.csv", ["#", "Item", "ModelKey"], [[1, 500, 200]])
            _write_csv(csv_dir / "Glasses.csv", ["#", "", "Style"], [[1, 9001, 7]])
            _write_csv(csv_dir / "MirageStoreSetItem.csv", ["#", "MainHand", "OffHand", "Head", "Body"], [
                [45094, 0, 0, 2642, 2965],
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
                "RewardItem0", "RewardItem1", "RewardItem2", "RewardItem3",
                "RewardAmount0", "RewardAmount1", "RewardAmount2", "RewardAmount3",
                "RequiredItem0", "RequiredItem1", "RequiredItem2", "RequiredItem3",
                "RequiredAmount0", "RequiredAmount1", "RequiredAmount2", "RequiredAmount3",
            ], [
                ["4.0", 20, 13597, 0, 0, 0, 1, 0, 0, 0, 13590, 0, 0, 0, 1, 0, 0, 0],
            ])
            _write_csv(csv_dir / "QuestClassJobSupply.csv", [
                "#", "ClassJobCategory", "", "ENpcResident", "Item", "AmountRequired", "ItemHQ",
            ], [
                ["5.0", 33, 0, 101, 30001, 3, "True"],
            ])
            _write_csv(csv_dir / "BeastRankBonus.csv", [
                "#", "Neutral", "Recognized", "Friendly", "Trusted", "Respected", "Honored", "Sworn", "AlliedBloodsworn",
                "Item", "ItemQuantity0", "ItemQuantity1", "ItemQuantity2", "ItemQuantity3",
                "ItemQuantity4", "ItemQuantity5", "ItemQuantity6", "ItemQuantity7",
            ], [
                [2, 240, 240, 290, 290, 340, 390, 390, 430, 21080, 1, 1, 1, 2, 2, 2, 3, 3],
            ])

            q_cols = [
                "#", "Name", "Expansion", "ClassJobLevel0", "ClassJobLevel1",
                "PreviousQuestJoin", "QuestLockJoin", "IssuerStart", "IssuerLocation", "TargetEnd",
                "IsRepeatable", "RepeatIntervalType", "Type", "Festival", "FestivalBegin", "FestivalEnd",
                "BeastTribe", "BeastReputationRank", "QuestClassJobSupply",
                "LevelMax", "ClassJobRequired", "QuestRewardOtherDisplay", "ExpFactor", "GilReward",
                "ItemRewardType", "EmoteReward", "ActionReward", "OtherReward",
                "PlaceName", "JournalGenre", "Icon", "EventIconType", "SortKey", "HideOfferIcon",
                *(f"PreviousQuest{i}" for i in range(3)),
                *(f"QuestLock{i}" for i in range(2)),
                *(f"InstanceContent{i}" for i in range(3)),
                *(f"Reward{i}" for i in range(7)),
                *(f"ItemCountReward{i}" for i in range(7)),
                *(f"OptionalItemReward{i}" for i in range(5)),
                *(f"OptionalItemCountReward{i}" for i in range(5)),
                *(f"OptionalItemIsHQReward{i}" for i in range(5)),
            ]

            def q_row(qid, name, **kw):
                vals = {c: 0 for c in q_cols}
                vals.update({
                    "#": qid, "Name": name, "JournalGenre": 1, "PlaceName": 1,
                    "IssuerStart": 100, "TargetEnd": 100, "IsRepeatable": "False", "HideOfferIcon": "False",
                    **{f"OptionalItemIsHQReward{i}": "False" for i in range(5)},
                })
                vals.update(kw)
                return [vals[c] for c in q_cols]

            _write_csv(csv_dir / "Quest.csv", q_cols, [
                q_row(65810, "\ue0be 基础任务", **{"ItemRewardType": 1, "Reward0": 5106, "ItemCountReward0": 10,
                                         "OptionalItemReward0": 30002, "OptionalItemCountReward0": 1,
                                         "OptionalItemIsHQReward0": "True", "QuestClassJobSupply": 5, "SortKey": 1}),
                q_row(67749, "\ue0bf 英雄的轨迹", **{"PreviousQuest0": 65810, "ItemRewardType": 6, "Reward0": 4, "SortKey": 2}),
                q_row(67826, "部族任务", **{"BeastTribe": 8, "ItemRewardType": 7, "Reward0": 2, "SortKey": 3}),
            ])

            db_data.build(csv_dir, out)
            conn = sqlite3.connect(out / "icexiv.sqlite")
            try:
                q_names = dict(conn.execute("SELECT id, name FROM quests").fetchall())
                self.assertEqual(q_names[65810], "基础任务")
                self.assertEqual(q_names[67749], "英雄的轨迹")
                self.assertEqual(q_names[67826], "部族任务")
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

    def test_quest_todos_script_turnins_coords_requirements_and_unlocks(self):
        with tempfile.TemporaryDirectory() as tmp:
            csv_dir = Path(tmp)
            out = csv_dir / "data"
            _write_csv(csv_dir / "Item.csv", ["#", "Name", "ItemUICategory"], [
                [4, "风之碎晶", 59],
                [21, "双蛇党军票", 61],
                [28, "亚拉戈诗学神典石", 61],
                [5498, "枫树树汁", 45],
            ])
            _write_csv(csv_dir / "JournalCategory.csv", ["#", "Name", "", "", "DataType"], [[1, "职业", 0, 0, 6]])
            _write_csv(csv_dir / "JournalGenre.csv", ["#", "Icon", "JournalCategory", "", "Name"], [[1, 10, 1, 0, "园艺工任务"]])
            _write_csv(csv_dir / "PlaceName.csv", ["#", "Name"], [[53, "格里达尼亚旧街"]])
            _write_csv(csv_dir / "ENpcResident.csv", ["#", "Singular"], [[1000815, "西塞莉"]])
            _write_csv(csv_dir / "BeastTribe.csv",
                       ["#", "", "", "", "", "", "", "", "", "", "", "", "Name"],
                       [[1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, "1", "蜥蜴人族：灰党"]])
            _write_csv(csv_dir / "Festival.csv", ["#", "Name"], [[0, ""]])
            _write_csv(csv_dir / "ClassJob.csv", ["#", "Name"], [[17, "园艺工"], [5, "弓箭手"]])
            _write_csv(csv_dir / "GrandCompany.csv", ["#", "Name"], [[2, "双蛇党"]])
            _write_csv(csv_dir / "GCRankGridaniaMaleText.csv", ["#", "Singular"], [[4, "牙兵长"]])
            _write_csv(csv_dir / "BeastReputationRank.csv", ["#", "RequiredReputation", "Name"], [[3, 510, "友好"]])
            _write_csv(csv_dir / "QuestRewardOther.csv", ["#", "Icon", "Name"], [[2, 60033, "风脉泉"], [9, 26113, "？？？？"]])
            _write_csv(csv_dir / "Emote.csv", ["#", "Name"], [[1, "惊讶"]])
            _write_csv(csv_dir / "Action.csv", ["#", "Name"], [[215, "采伐"]])
            _write_csv(csv_dir / "GeneralAction.csv", ["#", "Name"], [[12, "魔晶石镶嵌"]])
            _write_csv(csv_dir / "ContentFinderCondition.csv",
                       [
                           "#", "ShortCode", "TerritoryType", "ContentLinkType", "Content", *([""] * 10),
                           "UnlockCriteria", "", "", "ClassJobLevelRequired", "ClassJobLevelSync",
                           *([""] * 24), "Name", "", "ContentType",
                       ],
                       [
                           [4, "sastasha", 1, 1, 4, *([0] * 10), 0, 0, 0, 15, 18, *([0] * 24), "天然要害沙斯塔夏溶洞", 0, 2],
                           [99, "palace", 2, 2, 10, *([0] * 10), 65540, 0, 0, 17, 60, *([0] * 24), "死者宫殿", 0, 21],
                           [865, "rhitahtyn", 1, 1, 5060, *([0] * 10), 0, 0, 0, 50, 50, *([0] * 24), "里塔提恩强攻战", 0, 7],
                       ])
            _write_csv(csv_dir / "InstanceContent.csv",
                       ["#", "InstanceContentType", "", "TimeLimitmin"],
                       [[5060, 7, 0, 30]])
            _write_csv(csv_dir / "QuestBattle.csv",
                       ["#", "Quest", "QuestBattleScene", "TimeLimit", "LevelSync"],
                       [[11, 65540, 1, 30, 19]])
            _write_csv(csv_dir / "ParamGrow.csv",
                       ["#", "", "", "", "ScaledQuestXP", "", "", "", "QuestExpModifier"],
                       [[1, 0, 0, 0, 50, 0, 0, 0, 2], [59, 0, 0, 0, 345, 0, 0, 0, 39]])
            _write_csv(csv_dir / "MountSpeed.csv", ["#", "Quest"], [[1, 65540]])
            _write_csv(csv_dir / "TerritoryType.csv",
                       ["#", *([""] * 4), "PlaceName", *([""] * 28), "MountSpeed"],
                       [[1, *([0] * 4), 53, *([0] * 28), 1]])
            _write_csv(csv_dir / "GilShop.csv", ["#", "Name", "", "Quest"], [[1, "幻化专用商店", 0, 65540]])
            _write_csv(csv_dir / "SatisfactionNpc.csv", ["#", "Npc"], [[1, 1000815]])
            _write_csv(csv_dir / "Mount.csv", ["#", "Singular"], [[6, "魔导装甲"]])
            _write_csv(csv_dir / "TomestonesItem.csv", ["#", "Item", "", "Tomestones"], [[3, 28, 6, 1]])
            _write_csv(csv_dir / "Map.csv",
                       ["#", "", "", "", "", "", "", "", "SizeFactor", "OffsetX", "OffsetY", "", "PlaceName"],
                       [[3, 0, 0, 0, 0, 0, 0, 0, 200, 0, 0, 0, 53]])
            _write_csv(csv_dir / "Level.csv",
                       ["#", "X", "Y", "Z", "", "", "", "", "Map"],
                       [[100, -234.0, 0.0, -175.0, 0, 0, 0, 0, 3]])

            q_text_dir = csv_dir / "quest" / "000"
            q_text_dir.mkdir(parents=True)
            _write_csv(q_text_dir / "ClsBot004_00004.csv", ["#", "key", "value"], [
                [0, "TEXT_CLSBOT004_00004_SEQ_00", "园艺工行会的西塞莉正在为某事发愁。"],
                [1, "TEXT_CLSBOT004_00004_SEQ_01", "空"],
                [2, "TEXT_CLSBOT004_00004_SEQ_02", "空栏"],
                [3, "TEXT_CLSBOT004_00004_TODO_00", "采伐<Sheet(Item,5498,0)/>"],
                [4, "TEXT_CLSBOT004_00004_TODO_01", "将<Sheet(Item,5498,0)/>交给西塞莉"],
                [5, "TEXT_CLSBOT004_00004_TODO_02", "空"],
                [6, "TEXT_CLSBOT004_00004_TODO_03", "空栏"],
                [7, "TEXT_CLSBOT004_00004_CECILY_100_000", "欢迎光临，<If(PlayerParameter(4))>小姐<Else/>先生</If>！"],
                [8, "TEXT_CLSBOT004_00004_CECILY_100_001", "(CUT)"],
            ])

            q_cols = [
                "#", "Name", "Expansion", "ClassJobCategory0", "ClassJobLevel0", "ClassJobLevel1",
                "PreviousQuestJoin", "QuestLockJoin", "ClassJobUnlock", "GrandCompany", "GrandCompanyRank",
                "BellStart", "BellEnd", "SatisfactionNpc", "SatisfactionLevel", "MountRequired", "IsHouseRequired",
                "IssuerStart", "IssuerLocation", "TargetEnd",
                "IsRepeatable", "RepeatIntervalType", "Type", "Festival", "FestivalBegin", "FestivalEnd",
                "BeastTribe", "BeastReputationRank", "QuestClassJobSupply",
                "LevelMax", "ClassJobRequired", "QuestRewardOtherDisplay", "ExpFactor", "GilReward",
                "CurrencyReward", "CurrencyRewardCount",
                "ItemRewardType", "EmoteReward", "ActionReward", "OtherReward",
                "InstanceContentUnlock", "ReputationReward", "TomestoneReward", "TomestoneCountReward",
                "PlaceName", "JournalGenre", "Icon", "EventIconType", "SortKey", "HideOfferIcon",
                *(f"PreviousQuest{i}" for i in range(3)),
                *(f"QuestLock{i}" for i in range(2)),
                *(f"InstanceContent{i}" for i in range(3)),
                *(f"Reward{i}" for i in range(7)),
                *(f"ItemCountReward{i}" for i in range(7)),
                *(f"ItemCatalyst{i}" for i in range(3)),
                *(f"ItemCountCatalyst{i}" for i in range(3)),
                *(f"OptionalItemReward{i}" for i in range(5)),
                *(f"OptionalItemCountReward{i}" for i in range(5)),
                *(f"OptionalItemIsHQReward{i}" for i in range(5)),
                *(f"GeneralActionReward{i}" for i in range(2)),
                "QuestParams0ScriptInstruction", "QuestParams0ScriptArg",
                "QuestParams1ScriptInstruction", "QuestParams1ScriptArg",
                "QuestParams2ScriptInstruction", "QuestParams2ScriptArg",
                "TodoParams0ToDoQty", "TodoParams1ToDoQty",
                "TodoParams0ToDoLocation0", "TodoParams1ToDoLocation0",
            ]
            vals = {c: 0 for c in q_cols}
            vals.update({
                "#": 65540, "Name": "带上笑容", "ClassJobCategory0": 18, "ClassJobLevel0": 1,
                "ClassJobUnlock": 5, "GrandCompany": 2, "GrandCompanyRank": 4,
                "BellStart": 1800, "BellEnd": 600,
                "SatisfactionNpc": 1, "SatisfactionLevel": 4, "MountRequired": 6, "IsHouseRequired": "True",
                "IssuerStart": 1000815, "IssuerLocation": 100, "TargetEnd": 1000815,
                "IsRepeatable": "True", "RepeatIntervalType": 1,
                "BeastTribe": 1, "BeastReputationRank": 3,
                "LevelMax": 59, "ClassJobRequired": 17, "ExpFactor": 400,
                "CurrencyReward": 21, "CurrencyRewardCount": 300,
                "ItemRewardType": 1, "ItemCatalyst0": 4, "ItemCountCatalyst0": 10,
                "EmoteReward": 1, "ActionReward": 215, "OtherReward": 2,
                "GeneralActionReward0": 12, "InstanceContentUnlock": 4,
                "ReputationReward": 60, "TomestoneReward": 1, "TomestoneCountReward": 15,
                "InstanceContent0": 4,
                "PlaceName": 53, "JournalGenre": 1, "HideOfferIcon": "False",
                **{f"OptionalItemIsHQReward{i}": "False" for i in range(5)},
                "QuestParams0ScriptInstruction": "RITEM0", "QuestParams0ScriptArg": 5498,
                "QuestParams1ScriptInstruction": "QUESTBATTLE0", "QuestParams1ScriptArg": 5060,
                "QuestParams2ScriptInstruction": "QUESTBATTLE1", "QuestParams2ScriptArg": 11,
                "TodoParams0ToDoQty": 10, "TodoParams1ToDoQty": 1,
                "TodoParams0ToDoLocation0": 100, "TodoParams1ToDoLocation0": 0,
            })
            _write_csv(csv_dir / "Quest.csv", q_cols, [[vals[c] for c in q_cols]])

            db_data.build(csv_dir, out)
            conn = sqlite3.connect(out / "icexiv.sqlite")
            try:
                row = conn.execute(
                    "SELECT rewards_json, todos_json, requirements_json FROM quests WHERE id = 65540"
                ).fetchone()
                rewards = json.loads(row[0])
                todos = json.loads(row[1])
                reqs = json.loads(row[2])

                self.assertEqual(todos[0]["text"], "采伐「枫树树汁」")
                self.assertEqual(todos[0]["qty"], 10)
                self.assertEqual(todos[0]["loc"][0], 53)
                self.assertEqual(todos[1], {"text": "将「枫树树汁」交给西塞莉", "qty": 1})
                self.assertEqual(reqs["jobCategory"], 18)
                self.assertEqual(reqs["jobRequired"], 17)
                self.assertEqual(reqs["levelMax"], 59)
                self.assertEqual(reqs["grandCompany"], 2)
                self.assertEqual(reqs["grandCompanyRank"], 4)
                self.assertEqual(reqs["beastRank"], 3)
                self.assertEqual(reqs["instances"], [4])
                self.assertEqual(reqs["repeatInterval"], 1)
                self.assertEqual(reqs["bell"], [1800, 600])
                self.assertEqual(reqs["satisfactionNpc"], 1000815)
                self.assertEqual(reqs["satisfactionLevel"], 4)
                self.assertEqual(reqs["mountRequired"], 6)
                self.assertTrue(reqs["houseRequired"])
                self.assertEqual(reqs["issuerCoord"][0], 53)

                self.assertEqual(rewards["expValue"], 400)
                self.assertEqual(rewards["expMaxValue"], 53820)
                self.assertEqual(rewards["dutyUnlocks"], ["死者宫殿"])
                self.assertEqual(rewards["mountSpeedZones"], [53])
                self.assertEqual(rewards["shopUnlocks"], ["幻化专用商店"])
                self.assertEqual(rewards["emote"], 1)
                self.assertEqual(rewards["action"], 215)
                self.assertEqual(rewards["other"], 2)
                self.assertEqual(rewards["generalActions"], [12])
                self.assertEqual(rewards["instanceUnlock"], 4)
                self.assertEqual(rewards["classJobUnlock"], 5)
                self.assertEqual(rewards["reputation"], 60)
                self.assertEqual(rewards["currency"], 21)
                self.assertEqual(rewards["currencyCount"], 300)
                self.assertEqual(rewards["tomestone"], 28)
                self.assertEqual(rewards["tomestoneCount"], 15)

                dlg = json.loads(conn.execute("SELECT lines_json FROM quest_dialogues WHERE quest_id = 65540").fetchone()[0])
                self.assertEqual(dlg, [["CECILY", "欢迎光临，小姐/先生！"]])
                gc_rank = json.loads(conn.execute("SELECT value_json FROM lookups WHERE kind = 'gc_ranks' AND id = '2:4'").fetchone()[0])
                self.assertEqual(gc_rank, "牙兵长")

                duties = conn.execute("SELECT id, name FROM duties ORDER BY id").fetchall()
                self.assertIn((4, "天然要害沙斯塔夏溶洞"), duties)
                self.assertIn((99, "死者宫殿"), duties)
                q_duties = conn.execute("SELECT quest_id, duty_id, role FROM quest_duties ORDER BY duty_id, role").fetchall()
                self.assertIn((65540, 4, "unlock"), q_duties)
                self.assertIn((65540, 4, "require_clear"), q_duties)
                self.assertIn((65540, 99, "unlock"), q_duties)
                self.assertNotIn((65540, 865, "unlock_and_clear"), q_duties)

                q_battles = conn.execute(
                    """
                    SELECT quest_id, pos, kind, battle_id, content_id, name, level_req, level_sync, time_limit, scene
                    FROM quest_battles
                    ORDER BY pos
                    """
                ).fetchall()
                self.assertEqual(q_battles, [
                    (65540, 0, "instance", 865, 5060, "里塔提恩强攻战", 50, 50, 30, 0),
                    (65540, 1, "legacy", 11, 0, "", 0, 19, 30, 1),
                ])

                rels = conn.execute(
                    "SELECT direction, role, item_id, qty FROM item_relations WHERE kind = 'quest' AND target_id = 65540"
                ).fetchall()
                self.assertIn(("source", "catalyst", 4, 10), rels)
                self.assertIn(("use", "script_turn_in", 5498, 0), rels)

                tribe = json.loads(conn.execute("SELECT value_json FROM lookups WHERE kind = 'beast_tribes' AND id = '1'").fetchone()[0])
                self.assertEqual(tribe, "蜥蜴人族：灰党")
            finally:
                conn.close()

    def test_build_writes_all_npc_shops_and_item_relations(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            csv_dir = Path(tmp) / "csv"
            csv_dir.mkdir()
            out_dir = Path(tmp) / "out"
            _write_csv(
                csv_dir / "Item.csv",
                [
                    "#", "Name", "Description", "Icon", "ItemUICategory", "ItemSearchCategory",
                    "LevelEquip", "LevelItem", "Rarity", "StackSize", "IsUnique", "IsUntradable",
                    "CanBeHq", "EquipSlotCategory", "ClassJobCategory", "ItemAction", "AdditionalData",
                    "ModelMain", "ModelSub", "DyeCount", "PriceMid", "PriceLow", "FilterGroup",
                ],
                [
                    [1, "金币", "", 65002, 63, 0, 1, 1, 1, 999999999, "False", "False", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 1, 0, 0],
                    [20, "黑涡团军票", "", 65005, 63, 0, 1, 1, 1, 90000, "False", "True", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 0, 0],
                    [28, "亚拉戈诗学神典石", "", 65023, 63, 0, 1, 1, 1, 2000, "False", "True", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 1, 0, 16],
                    [4551, "恢复药", "", 20601, 44, 43, 1, 1, 1, 999, "False", "False", "True", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 28, 2, 0],
                    [5379, "硬化云杉木材", "", 22416, 53, 52, 1, 70, 1, 999, "False", "False", "True", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 10, 0],
                    [7778, "木工秘籍第一卷", "", 26001, 61, 0, 1, 70, 2, 1, "True", "True", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 0, 0],
                    [8876, "改良型加隆德御敌头盔", "", 40100, 34, 31, 50, 130, 3, 1, "True", "True", "False", 3, 1, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 1, 0, 0, 0],
                    [10155, "简易军用指南", "", 26010, 61, 0, 1, 1, 1, 99, "False", "True", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 0, 0],
                    [13381, "旧式护手", "", 40200, 37, 0, 50, 100, 1, 1, "False", "False", "True", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 5, 0],
                    [13630, "兑换证书", "", 26011, 61, 0, 1, 1, 1, 999, "False", "True", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 0, 0],
                    [15841, "水晶砂", "", 26012, 61, 0, 1, 1, 1, 999, "False", "True", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 0, 0],
                    [16170, "铜饰宝藏", "", 26013, 61, 0, 1, 1, 1, 999, "False", "True", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 0, 0],
                    [23310, "天青图腾", "", 26014, 61, 0, 1, 1, 1, 1, "True", "True", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 0, 0],
                    [28063, "天穹街振兴票", "", 65073, 100, 0, 1, 1, 1, 10000, "False", "True", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 0, 29],
                    [29842, "重建铜矿（检）", "", 21201, 48, 0, 1, 1, 1, 999, "False", "False", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 1, 0],
                    [29896, "重建铜矿", "", 21202, 48, 0, 1, 1, 1, 999, "False", "False", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 1, 0],
                    [31101, "收藏用铁矿", "", 21203, 48, 0, 1, 1, 1, 1, "False", "True", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 0, 0],
                    [33913, "巧手紫票", "", 65088, 100, 0, 1, 1, 1, 4000, "False", "True", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 2, 0, 29],
                    [41784, "巧手橙票", "", 65110, 100, 0, 1, 1, 1, 4000, "False", "True", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 2, 0, 29],
                    [41778, "名匠魔晶石拾贰型", "", 20290, 58, 57, 1, 690, 1, 999, "False", "False", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0", 0, 0, 50, 0],
                ],
            )
            _write_csv(csv_dir / "ItemUICategory.csv", ["#", "Name", "Icon"], [[44, "药品", 60136], [63, "货币", 60150], [100, "货币", 60150]])
            _write_csv(csv_dir / "TomestonesItem.csv", ["#", "Item", "", "Tomestones"], [[3, 28, 6, 1]])
            _write_csv(csv_dir / "PlaceName.csv", ["#", "Name"], [[53, "田园郡"], [54, "利姆萨·罗敏萨下层甲板"], [783, "市场（制革匠行会前）"]])
            _write_csv(csv_dir / "Map.csv", ["#", "MapMarkerRange", "Id", "SizeFactor", "OffsetX", "OffsetY", "PlaceNameRegion", "PlaceName", "PlaceNameSub"], [[10, 3, "d2t1/00", 200, 0, 0, 0, 53, 0], [11, 4, "s1t2/00", 200, 0, 0, 0, 54, 0]])
            _write_csv(csv_dir / "Aetheryte.csv", ["#", "PlaceName"], [[2, 53]])
            _write_csv(
                csv_dir / "MapMarker.csv",
                ["#", "X", "Y", "Icon", "PlaceNameSubtext", "DataType", "DataKey"],
                [["3.0", 1024, 1024, 60453, 53, 3, 2], ["4.0", 1222, 802, 60430, 0, 4, 783]],
            )
            _write_csv(
                csv_dir / "Level.csv",
                ["#", "X", "Y", "Z", "Yaw", "Radius", "Type", "Object", "Map", "EventId", "Territory"],
                [
                    [1001, 0.0, 0.0, 0.0, 0.0, 1.0, 8, 1001001, 11, 0, 1],
                    [1002, 0.0, 0.0, 0.0, 0.0, 1.0, 8, 1017108, 10, 0, 1],
                    [1003, 0.0, 0.0, 0.0, 0.0, 1.0, 8, 1031693, 10, 0, 1],
                ],
            )
            _write_csv(
                csv_dir / "ENpcResident.csv",
                ["#", "Singular"],
                [
                    [1001001, "道具商"],
                    [1001002, "黑涡团补给官"],
                    [1001003, "收藏品交易员"],
                    [1001004, "调查队鉴定师"],
                    [1017108, "乌兰"],
                    [1031693, "弗洛帕桑"],
                ],
            )
            _write_csv(csv_dir / "EObjName.csv", ["#", "Singular"], [[2000100, "熔炉"]])
            _write_csv(csv_dir / "Achievement.csv", ["#", "AchievementCategory", "Name"], [[2246, 1, "青魔导师的试炼"]])
            _write_csv(
                csv_dir / "ENpcBase.csv",
                ["#", "ENpcData0", "ENpcData1", "ENpcData2", "ENpcData3", "ENpcData4"],
                [
                    [1001001, 3538946, 3276802, 3473409, 2752513, 0],
                    [1001002, 1441793, 0, 0, 0, 0],
                    [1001003, 721585, 0, 0, 0, 0],
                    [1001004, 3407881, 0, 0, 0, 0],
                ],
            )
            _write_csv(csv_dir / "EObj.csv", ["#", "Data"], [[2000100, 1769933]])
            _write_csv(csv_dir / "PreHandler.csv", ["#", "Target", "UnlockQuest"], [[3538946, 262151, 65536]])
            _write_csv(csv_dir / "TopicSelect.csv", ["#", "Name", "Shop0", "Shop1"], [[3276802, "特殊交易", 1769533, 3801090]])
            _write_csv(csv_dir / "CustomTalk.csv", ["#", "Name", "Script0ScriptArg", "SpecialLinks"], [[721585, "", 0, 3866626]])
            _write_csv(csv_dir / "InclusionShop.csv", ["#", "Category0"], [[3801090, 1]])
            _write_csv(csv_dir / "InclusionShopCategory.csv", ["#", "Name", "InclusionShopSeries"], [[1, "橙票交易", 1]])
            _write_csv(csv_dir / "InclusionShopSeries.csv", ["#", "SpecialShop"], [["1.0", 1770507]])

            # 1. GilShop (linked 262151 + unlinked 262999 which must be filtered)
            _write_csv(csv_dir / "GilShop.csv", ["#", "Name", "Quest"], [[262151, "购买道具", 0], [262999, "未挂载测试店", 0]])
            _write_csv(
                csv_dir / "GilShopItem.csv",
                ["#", "Item", "QuestRequired0", "QuestRequired1", "AchievementRequired"],
                [["262151.0", 4551, 0, 0, 0], ["262999.0", 4551, 0, 0, 0]],
            )

            # 2. SpecialShop: 1769533 (tome + HQ item + retired placeholder), 1770507 (orange scrip), 1769933 (free claim on EObj)
            ss_headers = [
                "#", "Name",
                "Item0Item0", "Item1Item0", "Item2Item0",
                "Item0ReceiveCount0", "Item1ReceiveCount0", "Item2ReceiveCount0",
                "Item0ReceiveHq0", "Item1ReceiveHq0", "Item2ReceiveHq0",
                "Item0ItemCost0", "Item1ItemCost0", "Item2ItemCost0",
                "Item0CurrencyCost0", "Item1CurrencyCost0", "Item2CurrencyCost0",
                "Item0CostType0", "Item1CostType0", "Item2CostType0",
                "Item0CollectabilityCost0", "Item1CollectabilityCost0", "Item2CollectabilityCost0",
                "Item0Quest", "Item1Quest", "Item2Quest",
                "Item0AchievementUnlock", "Item1AchievementUnlock", "Item2AchievementUnlock",
                "UseCurrencyType", "Quest",
            ]
            _write_csv(
                csv_dir / "SpecialShop.csv",
                ss_headers,
                [
                    [
                        1769533, "诗学与秘籍",
                        8876, 7778, 4551,
                        1, 1, 1,
                        "False", "False", "False",
                        1, 5379, 2,
                        345, 5, 999,
                        2, 1, 3,
                        0, 0, 0,
                        0, 0, 0,
                        0, 0, 0,
                        4, 0,
                    ],
                    [
                        1770507, "橙票交易（魔晶石）",
                        41778, 0, 0,
                        1, 0, 0,
                        "False", "False", "False",
                        6, 0, 0,
                        500, 0, 0,
                        3, 0, 0,
                        0, 0, 0,
                        0, 0, 0,
                        0, 0, 0,
                        16, 0,
                    ],
                    [
                        1769933, "青魔图腾领取",
                        23310, 0, 0,
                        1, 0, 0,
                        "False", "False", "False",
                        1, 0, 0,
                        0, 0, 0,
                        0, 0, 0,
                        0, 0, 0,
                        0, 0, 0,
                        2246, 0, 0,
                        8, 0,
                    ],
                ],
            )

            # 3. GCShop
            _write_csv(csv_dir / "GCShop.csv", ["#", "GrandCompany"], [[1441793, 1]])
            _write_csv(csv_dir / "GCScripShopCategory.csv", ["#", "GrandCompany", "Tier", "SubCategory"], [[1, 1, 1, 1]])
            _write_csv(csv_dir / "GCScripShopItem.csv", ["#", "Item", "RequiredGrandCompanyRank", "CostGCSeals"], [["1.0", 4551, 5, 200]])

            # 4. FccShop
            _write_csv(csv_dir / "FccShop.csv", ["#", "Name", "ItemData0Item", "ItemData0Cost", "ItemData0FCRankRequired"], [[2752513, "部队战绩交易", 10155, 100, 5]])

            # 5. DisposalShop
            _write_csv(csv_dir / "DisposalShop.csv", ["#", "ShopName"], [[3473409, "特殊商品交易员"]])
            _write_csv(csv_dir / "DisposalShopItem.csv", ["#", "ItemDisposed", "", "ItemReceived", "", "QuantityReceived"], [["3473409.0", 13381, "True", 13630, "False", 2]])

            # 6. CollectablesShop (linked 3866626 + unlinked debug 3866627)
            _write_csv(
                csv_dir / "CollectablesShop.csv",
                ["#", "Name", "Quest", "RewardType", "ShopItems0"],
                [[3866626, "収集品納品", 67631, 1, 23], [3866627, "●収集品回収", 0, 1, 23]],
            )
            _write_csv(csv_dir / "CollectablesShopItemGroup.csv", ["#", "Name"], [[2, "50～60级"]])
            _write_csv(csv_dir / "CollectablesShopRefine.csv", ["#", "LowCollectability", "MidCollectability", "HighCollectability"], [[1, 110, 160, 200]])
            _write_csv(csv_dir / "CollectablesShopRewardScrip.csv", ["#", "Currency", "LowReward", "MidReward", "HighReward"], [[1, 2, 10, 20, 30]])
            _write_csv(
                csv_dir / "CollectablesShopItem.csv",
                ["#", "Item", "CollectablesShopItemGroup", "LevelMin", "LevelMax", "CollectablesShopRefine", "CollectablesShopRewardScrip"],
                [["23.0", 31101, 2, 80, 80, 1, 1]],
            )

            # 7. AnimaWeapon5TradeItem
            _write_csv(csv_dir / "AnimaWeapon5TradeItem.csv", ["#", "", "CrystalSand", "ReceiveQuantity", "Item0", "IsHQ0", "Quantity0"], [[1, 1, 15841, 2, 5379, "False", 3]])

            # 8. HWDGathererInspection
            _write_csv(csv_dir / "GatheringItem.csv", ["#", "Item"], [[10468, 29896]])
            _write_csv(csv_dir / "HWDGathererInspectionReward.csv", ["#", "Scrips", "Points"], [[1, 4, 0]])
            _write_csv(
                csv_dir / "HWDGathererInspection.csv",
                ["#", "HWDGathererInspectionData0RequiredItem", "HWDGathererInspectionData0FishParameter", "HWDGathererInspectionData0AmountRequired", "HWDGathererInspectionData0ItemReceived", "HWDGathererInspectionData0Reward0"],
                [[1, 10468, 0, 10, 29842, 1]],
            )

            # 9. LotteryExchangeShop
            _write_csv(csv_dir / "LotteryExchangeShop.csv", ["#", "", "LotteryExchangeParams0ItemAccepted", "LotteryExchangeParams0AmountAccepted"], [[3407881, "宝藏鉴定", 16170, 1]])

            manifest = db_data.build(csv_dir, out_dir, commit="0123456789abcdef0123456789abcdef01234567")
            self.assertEqual(manifest["files"]["database"]["shops"], 11)

            conn = sqlite3.connect(out_dir / "icexiv.sqlite")
            try:
                self.assertEqual(conn.execute("SELECT value FROM meta WHERE key = 'schema_version'").fetchone()[0], "9")
                # Prices stored on items table
                self.assertEqual(conn.execute("SELECT price_mid, price_low FROM items WHERE id = 4551").fetchone(), (28, 2))

                # Unlinked GilShop 262999 & debug CollectablesShop 3866627 filtered out
                shop_ids = {row[0] for row in conn.execute("SELECT id FROM shops").fetchall()}
                self.assertIn(262151, shop_ids)
                self.assertNotIn(262999, shop_ids)
                self.assertIn(3866626, shop_ids)
                self.assertNotIn(3866627, shop_ids)

                # GilShop source + Gil use
                gil_src = conn.execute(
                    "SELECT target_id, role, qty FROM item_relations WHERE item_id = 4551 AND direction = 'source' AND kind = 'shop_gil'"
                ).fetchall()
                self.assertEqual(len(gil_src), 1)
                self.assertEqual(gil_src[0][1:], ("buy", 1))
                gil_use = conn.execute(
                    "SELECT role, qty, group_id FROM item_relations WHERE item_id = 1 AND direction = 'use' AND kind = 'shop_gil'"
                ).fetchall()
                self.assertEqual(gil_use, [("currency", 28, 4551)])

                # SpecialShop: Tomestone (28 -> 8876), HQ material (5379 HQ -> 7778), Orange Scrip (41784 -> 41778), Free Claim (23310, no Gil use!)
                self.assertEqual(
                    conn.execute(
                        "SELECT qty, group_id FROM item_relations WHERE item_id = 28 AND direction = 'use' AND kind = 'shop_exchange'"
                    ).fetchall(),
                    [(345, 8876)],
                )
                self.assertEqual(
                    conn.execute(
                        "SELECT qty, hq, group_id FROM item_relations WHERE item_id = 5379 AND direction = 'use' AND kind = 'shop_exchange' AND role = 'special'"
                    ).fetchall(),
                    [(5, 1, 7778)],
                )
                self.assertEqual(
                    conn.execute(
                        "SELECT qty, group_id FROM item_relations WHERE item_id = 41784 AND direction = 'use' AND kind = 'shop_exchange'"
                    ).fetchall(),
                    [(500, 41778)],
                )
                # Free claim exists on 23310, and did NOT emit a 0-cost use edge on item 1 (Gil)
                free_trade_id = conn.execute(
                    "SELECT target_id FROM item_relations WHERE item_id = 23310 AND direction = 'source' AND kind = 'shop_exchange'"
                ).fetchone()[0]
                self.assertEqual(
                    conn.execute("SELECT costs_json FROM shop_trades WHERE id = ?", (free_trade_id,)).fetchone()[0],
                    "[]",
                )
                self.assertEqual(
                    conn.execute("SELECT COUNT(*) FROM item_relations WHERE item_id = 1 AND kind = 'shop_exchange'").fetchone()[0],
                    0,
                )
                # Retired placeholder 4551 x999 was skipped (4551 has only GC exchange, no SpecialShop source)
                self.assertEqual(
                    conn.execute(
                        "SELECT role FROM item_relations WHERE item_id = 4551 AND direction = 'source' AND kind = 'shop_exchange'"
                    ).fetchall(),
                    [("gc_scrip",)],
                )

                # GCShop, FccShop, DisposalShop, Collectables, Anima Sand, HWD Inspect, Lottery
                self.assertEqual(
                    conn.execute(
                        "SELECT qty, group_id FROM item_relations WHERE item_id = 20 AND direction = 'use' AND kind = 'shop_exchange'"
                    ).fetchall(),
                    [(200, 4551)],
                )
                self.assertEqual(
                    conn.execute(
                        "SELECT role FROM item_relations WHERE item_id = 10155 AND direction = 'source' AND kind = 'shop_exchange'"
                    ).fetchall(),
                    [("fcc",)],
                )
                self.assertEqual(
                    conn.execute(
                        "SELECT hq, group_id FROM item_relations WHERE item_id = 13381 AND direction = 'use' AND kind = 'shop_exchange'"
                    ).fetchall(),
                    [(1, 13630)],
                )
                self.assertEqual(
                    conn.execute(
                        "SELECT qty, group_id FROM item_relations WHERE item_id = 31101 AND direction = 'use' AND kind = 'shop_exchange'"
                    ).fetchall(),
                    [(1, 33913)],
                )
                self.assertEqual(
                    conn.execute(
                        "SELECT qty FROM item_relations WHERE item_id = 15841 AND direction = 'source' AND kind = 'shop_exchange' AND role = 'anima_sand'"
                    ).fetchall(),
                    [(2,)],
                )
                self.assertEqual(
                    conn.execute(
                        "SELECT item_id, qty FROM item_relations WHERE direction = 'source' AND kind = 'shop_exchange' AND role = 'hwd_inspect' ORDER BY item_id"
                    ).fetchall(),
                    [(28063, 4), (29842, 10)],
                )
                lot_use = conn.execute(
                    "SELECT role, qty, group_id FROM item_relations WHERE item_id = 16170 AND direction = 'use' AND kind = 'shop_exchange'"
                ).fetchone()
                self.assertEqual(lot_use[:2], ("lottery", 1))
                self.assertLess(lot_use[2], 0)

                # NPC / EObj / PreHandler / InclusionShop metadata captured (including map_id & maps table)
                gil_npc = conn.execute(
                    "SELECT actor_type, actor_id, map_id, place_id, unlock_quest FROM shop_npcs WHERE shop_id = 262151"
                ).fetchone()
                self.assertEqual(gil_npc, ("npc", 1001001, 11, 54, 65536))
                map10 = conn.execute("SELECT tex_id, size_factor, markers_json FROM maps WHERE id = 10").fetchone()
                self.assertEqual(map10[:2], ("d2t1/00", 200))
                self.assertEqual(json.loads(map10[2]), [["aetheryte", "田园郡", 11.2, 11.2, 60453]])
                map11 = conn.execute("SELECT tex_id, markers_json FROM maps WHERE id = 11").fetchone()
                self.assertEqual(map11[0], "s1t2/00")
                self.assertEqual(json.loads(map11[1])[0][0:2], ["aethernet", "市场（制革匠行会前）"])
                inc_npc = conn.execute(
                    "SELECT actor_id, tab_name FROM shop_npcs WHERE shop_id = 1770507"
                ).fetchone()
                self.assertEqual(inc_npc, (1001001, "橙票交易"))
                eobj_npc = conn.execute(
                    "SELECT actor_type, actor_id FROM shop_npcs WHERE shop_id = 1769933"
                ).fetchone()
                self.assertEqual(eobj_npc, ("eobj", 2000100))
                self.assertEqual(
                    json.loads(conn.execute("SELECT value_json FROM lookups WHERE kind = 'eobjs' AND id = '2000100'").fetchone()[0]),
                    "熔炉",
                )
                self.assertEqual(
                    json.loads(conn.execute("SELECT value_json FROM lookups WHERE kind = 'achievements' AND id = '2246'").fetchone()[0]),
                    "青魔导师的试炼",
                )
            finally:
                conn.close()

    def test_market_profile_projects_recipes_and_sources_from_sqlite(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            csv_dir = root / "csv"
            csv_dir.mkdir()
            out_dir = root / "data"

            _write_csv(csv_dir / "Item.csv", [
                "#", "Name", "Icon", "ItemUICategory", "ItemSearchCategory",
                "LevelItem", "Rarity", "EquipSlotCategory", "ClassJobCategory",
                "IsUntradable", "CanBeHq", "PriceMid", "ItemAction",
            ], [
                [1, "金币", 65002, 100, 0, 1, 1, 0, 0, "True", "False", 0, 0],
                [20, "黑涡团军票", 65005, 63, 0, 1, 1, 0, 0, "True", "False", 0, 0],
                [21, "双蛇党军票", 65006, 63, 0, 1, 1, 0, 0, "True", "False", 0, 0],
                [22, "恒辉队军票", 65007, 63, 0, 1, 1, 0, 0, "True", "False", 0, 0],
                [25, "狼印战绩", 65025, 63, 0, 1, 1, 0, 0, "True", "False", 0, 0],
                [2, "火之碎晶", 20001, 59, 58, 1, 1, 0, 0, "False", "False", 0, 0],
                [5111, "铁矿", 21201, 48, 47, 15, 1, 0, 0, "False", "False", 18, 0],
                [5057, "黑铁锭", 20802, 49, 48, 16, 1, 0, 0, "False", "True", 68, 0],
                [21800, "幻象棱晶", 26235, 61, 60, 1, 1, 0, 0, "False", "False", 0, 0],
                [6526, "碧海储物椅", 52001, 65, 68, 1, 1, 0, 0, "False", "False", 0, 0],
                [49249, "宫廷爱人之剑", 30703, 2, 10, 770, 2, 1, 1, "False", "True", 0, 0],
                [9999, "不可交易成品", 20803, 49, 0, 740, 3, 1, 1, "True", "False", 100, 0],
            ])
            _write_csv(csv_dir / "ClassJob.csv", ["#", "Name"], [[1, "剑术师"]])
            _write_csv(csv_dir / "EquipSlotCategory.csv", ["#", "MainHand"], [[1, 1]])
            _write_csv(csv_dir / "ClassJobCategory.csv", ["#", "Name", "ADV", "GLA"], [[1, "全职业", "False", "True"]])
            _write_csv(csv_dir / "ItemAction.csv", ["#", "Action", "Data0", "Data1", "Data2"], [
                [0, 0, 0, 0, 0],
            ])
            _write_csv(csv_dir / "RecipeLevelTable.csv", ["#", "ClassJobLevel", "Stars"], [
                [16, 16, 0],
                [700, 100, 3],
            ])
            _write_csv(csv_dir / "Recipe.csv", [
                "#", "CraftType", "RecipeLevelTable", "ItemResult", "AmountResult",
                "SecretRecipeBook",
                "Ingredient0", "AmountIngredient0",
                "Ingredient1", "AmountIngredient1",
            ], [
                [43, 1, 16, 5057, 1, 0, 5111, 3, 2, 1],
                [44, 1, 700, 21800, 2, 0, 5057, 1, 0, 0],
                [45, 1, 16, 9999, 1, 0, 5111, 1, 0, 0],
            ])
            # Shops: unrestricted gil shop for 5111, restricted gil shop for 5057,
            # 3-faction GC seals + wolf marks for 21800, single-faction GC seal for 6526.
            _write_csv(csv_dir / "GilShop.csv", ["#", "Name", "Quest"], [
                [262145, "素材商", 0],
                [262146, "限定素材商", 65536],
            ])
            _write_csv(csv_dir / "GilShopItem.csv", ["#", "Item", "QuestRequired0"], [
                ["262145.0", 5111, 0],
                ["262146.0", 5057, 0],
            ])
            _write_csv(csv_dir / "GCShop.csv", ["#", "GrandCompany"], [
                [1441793, 1],
                [1441794, 2],
                [1441795, 3],
            ])
            _write_csv(csv_dir / "GCScripShopCategory.csv", ["#", "GrandCompany", "Tier", "SubCategory"], [
                [1, 1, 1, 1],
                [2, 2, 1, 1],
                [3, 3, 1, 1],
            ])
            _write_csv(csv_dir / "GCScripShopItem.csv", [
                "#", "Item", "RequiredGrandCompanyRank", "CostGCSeals", "SortKey",
            ], [
                ["1.0", 21800, 1, 200, 1],
                ["2.0", 21800, 1, 200, 1],
                ["3.0", 21800, 1, 200, 1],
                ["1.1", 6526, 5, 5050, 2],
            ])
            _write_csv(csv_dir / "SpecialShop.csv", [
                "#", "Name", "UseCurrencyType",
                "Item0Item0", "Item0ReceiveCount0", "Item0ReceiveHq0",
                "Item0ItemCost0", "Item0CurrencyCost0", "Item0CostType0",
                "Item0Quest", "Item0AchievementUnlock",
            ], [
                [1769500, "狼印兑换", 0, 21800, 1, "False", 25, 100, 0, 0, 0],
            ])
            _write_csv(csv_dir / "ENpcBase.csv", ["#", "ENpcData0", "ENpcData1", "ENpcData2", "ENpcData3", "ENpcData4", "ENpcData5"], [
                [1001001, 262145, 262146, 1441793, 1441794, 1441795, 1769500],
            ])
            _write_csv(csv_dir / "ENpcResident.csv", ["#", "Singular"], [
                [1001001, "测试商人"],
            ])

            manifest = db_data.build(csv_dir, out_dir)
            self.assertIn("RecipeLevelTable.csv", manifest["source"]["files"])

            market = json.loads((out_dir / "profiles/market.json").read_text(encoding="utf-8"))
            # Backward-compatible base fields preserved
            self.assertEqual(market["5057"]["name"], "黑铁锭")
            self.assertEqual(market["5057"]["icon"], 20802)
            self.assertTrue(market["5057"]["canBeHq"])
            # Marketable catalog metadata projected compactly; common rarity (1) & untradable omitted
            self.assertEqual(market["5057"]["c"], 48)
            self.assertNotIn("il", market["5057"])
            self.assertNotIn("ra", market["5057"])
            self.assertEqual(market["49249"]["c"], 10)
            self.assertEqual(market["49249"]["il"], 770)
            self.assertEqual(market["49249"]["ra"], 2)
            self.assertNotIn("c", market["9999"])
            self.assertNotIn("il", market["9999"])
            self.assertNotIn("ra", market["9999"])

            # Marketable recipes projected with level & optional stars; untradable 9999 excluded
            self.assertEqual(market["5057"]["r"], [[43, 1, 16, 1, [[5111, 3], [2, 1]]]])
            self.assertEqual(market["21800"]["r"], [[44, 1, 100, 2, [[5057, 1]], 3]])
            self.assertNotIn("r", market["9999"])

            # Gil shop unrestricted vs restricted
            self.assertEqual(market["5111"]["s"], {"g": 18})
            self.assertEqual(market["5057"]["s"], {"g": [68, 1]})

            # All-3-faction GC seals collapse to "gc_seal", sorted ahead of wolf marks (25)
            self.assertEqual(market["21800"]["s"], {"e": [["gc_seal", 200], [25, 100]]})
            # Single-faction GC seal keeps exact itemId 20
            self.assertEqual(market["6526"]["s"], {"e": [[20, 5050]]})

    def test_market_profile_projects_equip_level_and_job_category(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            csv_dir = root / "csv"
            csv_dir.mkdir()
            out_dir = root / "data"

            _write_csv(csv_dir / "ClassJob.csv", ["#", "Name"], [
                [0, "冒险者"],
                [1, "剑术师"],
                [19, "骑士"],
                [24, "白魔法师"],
            ])
            _write_csv(csv_dir / "ClassJobCategory.csv", [
                "#", "Name", "ADV", "GLA", "PLD", "WHM",
            ], [
                [0, "", "False", "False", "False", "False"],
                [1, "所有职业", "False", "True", "True", "True"],
                [59, "剑术师 骑士", "False", "True", "True", "False"],
                [64, "白魔法师", "False", "False", "False", "True"],
            ])
            _write_csv(csv_dir / "EquipSlotCategory.csv", [
                "#", "MainHand", "OffHand", "Head", "Body",
            ], [
                [0, 0, 0, 0, 0],
                [4, 0, 0, 0, 1],
            ])
            _write_csv(csv_dir / "Item.csv", [
                "#", "Name", "Icon", "ItemUICategory", "ItemSearchCategory",
                "LevelEquip", "LevelItem", "Rarity", "IsUntradable", "CanBeHq",
                "EquipSlotCategory", "ClassJobCategory", "ItemAction",
            ], [
                # Marketable level-100 green tank armor -> emits c, il, el=100, jc=59, ra=2
                [42001, "御敌上衣", 43001, 35, 34, 100, 710, 2, "False", "True", 4, 59, 0],
                # Marketable level-1 white glamour gear -> explicitly emits el=1, jc=1 (omits ra=1)
                [42002, "礼服外套", 43002, 35, 34, 1, 1, 1, "False", "False", 4, 1, 0],
                # Marketable non-wearable bait with LevelEquip > 1 -> emits c, omits il/el/jc
                [2606, "极地磷虾", 27001, 33, 30, 50, 1, 1, "False", "False", 0, 0, 0],
                # Untradable equipment -> omits c/il/el/jc/ra
                [42003, "不可交易护甲", 43003, 35, 0, 100, 730, 3, "True", "False", 4, 59, 0],
                # Tradable but non-searchable equipment -> omits c/il/el/jc/ra
                [42004, "不上板装备", 43004, 35, 0, 90, 620, 2, "False", "False", 4, 64, 0],
            ])
            _write_csv(csv_dir / "ItemAction.csv", ["#", "Action", "Data0", "Data1", "Data2"], [
                [0, 0, 0, 0, 0],
            ])

            manifest = db_data.build(csv_dir, out_dir)
            self.assertEqual(manifest["schemaVersion"], 3)

            market = json.loads((out_dir / "profiles/market.json").read_text(encoding="utf-8"))
            self.assertEqual(market["42001"], {
                "name": "御敌上衣",
                "icon": 43001,
                "canBeHq": True,
                "c": 34,
                "il": 710,
                "el": 100,
                "jc": 59,
                "ra": 2,
            })
            self.assertEqual(market["42002"], {
                "name": "礼服外套",
                "icon": 43002,
                "c": 34,
                "il": 1,
                "el": 1,
                "jc": 1,
            })
            self.assertEqual(market["2606"], {"name": "极地磷虾", "icon": 27001, "c": 30})
            self.assertEqual(market["42003"], {"name": "不可交易护甲", "icon": 43003})
            self.assertEqual(market["42004"], {"name": "不上板装备", "icon": 43004})

    def test_exd_schema_two_row_headers_and_column_names(self):
        import csv

        def write_exd_csv(path: Path, header: list[str], rows: list[list]):
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("w", encoding="utf-8-sig", newline="") as f:
                w = csv.writer(f)
                w.writerow(header)
                w.writerow(["str"] * len(header))
                w.writerows(rows)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            csv_dir = root / "csv"
            csv_dir.mkdir()
            out_dir = root / "data"

            write_exd_csv(csv_dir / "Item.csv", [
                "#", "Name", "Description", "Icon", "ItemUICategory", "ItemSearchCategory",
                "LevelEquip", "LevelItem", "Rarity", "StackSize", "IsUnique", "IsUntradable",
                "CanBeHq", "PriceMid", "PriceLow", "EquipSlotCategory", "ClassJobCategory",
                "ItemAction", "AdditionalData", "ModelMain", "ModelSub",
            ], [
                [1, "金币", "", 65002, 100, 0, 1, 1, 1, 1, "True", "True", "False", 0, 0, 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [100, "测试长剑", "EXDSchema 武器", 30703, 2, 10, 50, 120, 2, 1, "False", "False", "True", 500, 25, 1, 1, 0, 0, "201, 1, 1, 0", "0, 0, 0, 0"],
                [200, "测试矿石", "", 21201, 48, 47, 1, 1, 1, 999, "False", "False", "False", 20, 5, 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [300, "测试套装", "", 26000, 112, 0, 1, 1, 1, 1, "False", "False", "False", 0, 0, 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
            ])
            write_exd_csv(csv_dir / "Stain.csv", ["#", "Color", "Shade", "Name"], [
                [1, 0xE4DFD0, 2, "素雪白"],
            ])
            write_exd_csv(csv_dir / "ClassJob.csv", ["#", "Name"], [[1, "剑术师"]])
            write_exd_csv(csv_dir / "EquipSlotCategory.csv", ["#", "MainHand"], [[1, 1]])
            write_exd_csv(csv_dir / "ClassJobCategory.csv", ["#", "Name", "ADV", "GLA"], [[1, "全职业", "False", "True"]])
            write_exd_csv(csv_dir / "ItemAction.csv", ["#", "Action", "Data0", "DataHQ0"], [[0, 0, 0, 0]])
            write_exd_csv(csv_dir / "MirageStoreSetItem.csv", [
                "#", "MainHand", "OffHand", "Head", "Body", "Hands", "Legs", "Feet",
                "Earrings", "Necklace", "Bracelets", "Ring",
            ], [
                [300, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0, 0],
            ])
            write_exd_csv(csv_dir / "Recipe.csv", [
                "#", "CraftType", "RecipeLevelTable", "ItemResult", "AmountResult",
                "SecretRecipeBook", "Ingredient0", "AmountIngredient0",
            ], [
                [50, 1, 1, 100, 1, 0, 200, 3],
            ])
            write_exd_csv(csv_dir / "RecipeLevelTable.csv", ["#", "ClassJobLevel", "Stars"], [[1, 50, 0]])
            # Currency.csv is no longer needed; all active sheets use 2-row EXDSchema headers.
            write_exd_csv(csv_dir / "SpecialShop.csv", [
                "#", "Name", "UseCurrencyType", "Quest",
                "Item0Item0", "Item0ReceiveCount0", "Item0ReceiveHq0",
                "Item0ItemCost0", "Item0CurrencyCost0", "Item0CostType0", "Item0CollectabilityCost0",
                "Item0Quest", "Item0AchievementUnlock",
            ], [
                [1769501, "EXD兑换", 0, 0, 100, 1, "False", 200, 5, 0, 0, 0, 0],
            ])
            write_exd_csv(csv_dir / "ENpcBase.csv", ["#", "ENpcData0"], [[1001001, 1769501]])
            write_exd_csv(csv_dir / "ENpcResident.csv", ["#", "Singular"], [[1001001, "测试商贩"]])

            db_data.build(csv_dir, out_dir, commit="1338b19a800d0ecf5ea14e3a433003c687110a11")
            conn = sqlite3.connect(out_dir / "icexiv.sqlite")
            try:
                stain = json.loads(conn.execute("SELECT value_json FROM lookups WHERE kind = 'stains' AND id = '1'").fetchone()[0])
                self.assertEqual(stain["name"], "素雪白")
                item100 = conn.execute("SELECT equip_level, item_level, price_mid, price_low, preview_json FROM items WHERE id = 100").fetchone()
                self.assertEqual(item100[:4], (50, 120, 500, 25))
                self.assertEqual(json.loads(item100[4])["kind"], "weapon")
                outfit = json.loads(conn.execute("SELECT preview_json FROM items WHERE id = 300").fetchone()[0])
                self.assertEqual(outfit, {"kind": "outfit", "itemIds": [100]})
                rec = conn.execute("SELECT result_item_id, craft, level FROM recipes WHERE id = 50").fetchone()
                self.assertEqual(rec, (100, "锻铁匠", 50))
                ex = conn.execute("SELECT qty FROM item_relations WHERE item_id = 100 AND kind = 'shop_exchange'").fetchone()
                self.assertEqual(ex, (1,))
            finally:
                conn.close()

    def test_build_writes_npcs_locations_appearance_and_functions(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            csv_dir = root / "csv"
            csv_dir.mkdir()
            out_dir = root / "data"

            _write_csv(csv_dir / "Item.csv", ["#", "Name", "ItemUICategory"], [
                [9801, "幻卡：缪恩", 61],
                [4551, "恢复药", 44],
            ])
            _write_csv(csv_dir / "Race.csv", ["#", "Masculine", "Feminine"], [[2, "精灵族", "精灵族"]])
            _write_csv(csv_dir / "Tribe.csv", ["#", "Masculine", "Feminine"], [[3, "森林之民", "森林之民"]])
            _write_csv(csv_dir / "ModelChara.csv", ["#", "Type", "Model", "Base", "Variant"], [
                [0, 1, 0, 1, 1],
                [8, 2, 1006, 1, 1],
            ])
            _write_csv(csv_dir / "Balloon.csv", ["#", "Slowly", "Dialogue"], [[267, "False", "欢迎光临魔女咖啡馆！"]])
            _write_csv(csv_dir / "PlaceName.csv", ["#", "Name"], [[52, "格里达尼亚新街"]])
            _write_csv(csv_dir / "Map.csv", ["#", "MapMarkerRange", "Id", "SizeFactor", "OffsetX", "OffsetY", "PlaceNameRegion", "PlaceName", "PlaceNameSub"], [
                [2, 0, "f1t1/00", 200, 0, 0, 0, 52, 0],
            ])
            _write_csv(csv_dir / "Level.csv", ["#", "X", "Y", "Z", "Yaw", "Radius", "Type", "Object", "Map"], [
                [1140490, 23.85, -8.0, 115.92, 1.5, 1.0, 8, 1000100, 2],
            ])
            _write_csv(csv_dir / "NpcEquip.csv", [
                "#", "ModelMainHand", "DyeMainHand", "Dye2MainHand",
                "ModelBody", "DyeBody", "Dye2Body", "Visor", "Glasses0", "Glasses1",
            ], [
                [50, "0, 0, 0, 0", 0, 0, 65536 + 100, 1, 2, "False", 12, 0],
            ])
            _write_csv(csv_dir / "TripleTriadCard.csv", ["#", "Name"], [[30, "缪恩"], [35, "陆行鸟"]])
            _write_csv(csv_dir / "TripleTriadRule.csv", ["#", "Name"], [[3, "三明牌"]])
            _write_csv(csv_dir / "TripleTriad.csv", [
                "#", "TripleTriadCardFixed0", "TripleTriadCardVariable0",
                "TripleTriadRule0", "UsesRegionalRules", "Fee", "PreviousQuest0",
                "StartTime", "EndTime", "ItemPossibleReward0",
            ], [
                [2293767, 30, 35, 3, "True", 15, 66046, 0, 0, 9801],
            ])
            _write_csv(csv_dir / "SatisfactionNpc.csv", ["#", "Npc", "QuestRequired", "LevelUnlock", "DeliveriesPerWeek"], [
                [1, 1000100, 68000, 60, 6],
            ])
            _write_csv(csv_dir / "ENpcResident.csv", ["#", "Singular", "Title", "Map"], [
                [1000100, "缪恩", "冒险者行会", 3],
                [1003069, "库啵洛·叩普", "", 0],
                [1009999, "", "", 0],
            ])
            _write_csv(csv_dir / "ENpcBase.csv", [
                "#", "ENpcData0", "Scale", "ModelChara", "Race", "Gender", "BodyType", "Height", "Tribe",
                "NpcEquip", "ModelMainHand", "ModelHead", "DyeHead", "ModelBody", "Visor", "Balloon",
            ], [
                [1000100, 2293767, 1.0, 0, 2, 1, 1, 50, 3, 50, "1703, 1, 1, 0", 65536 + 90, 5, 0, "True", 267],
                [1003069, 0, 1.0, 8, 0, 0, 0, 0, 0, 0, "0, 0, 0, 0", 0, 0, 0, "False", 0],
                [1009999, 0, 1.0, 0, 0, 0, 0, 0, 0, 0, "0, 0, 0, 0", 0, 0, 0, "False", 0],
            ])

            manifest = db_data.build(csv_dir, out_dir)
            self.assertEqual(manifest["files"]["database"]["npcs"], 2)

            conn = sqlite3.connect(out_dir / "icexiv.sqlite")
            try:
                rows = conn.execute(
                    "SELECT id, name, title, race, tribe, gender, balloon, flags, model_chara_json, customize_json, equip_json, triple_triad_json, satisfaction_json FROM npcs ORDER BY id"
                ).fetchall()
                self.assertEqual(len(rows), 2)
                m = rows[0]
                self.assertEqual(m[:7], (1000100, "缪恩", "冒险者行会", 2, 3, 1, "欢迎光临魔女咖啡馆！"))
                # flags: has_location(1) | has_tt(8) | has_sat(16) | is_humanoid(32) = 57
                self.assertEqual(m[7], 1 | 8 | 16 | 32)
                self.assertEqual(json.loads(m[8]), [1, 0, 1, 1])
                self.assertEqual(len(json.loads(m[9])), 26)
                equip = json.loads(m[10])
                self.assertEqual(equip["mainHand"], {"model": "1703, 1, 1, 0"})
                self.assertEqual(equip["head"], {"modelId": 90, "variant": 1, "dye": 5})
                # Body fell back to NpcEquip #50 with dual dyes + glasses
                self.assertEqual(equip["body"], {"modelId": 100, "variant": 1, "dye": 1, "dye2": 2})
                self.assertEqual(equip["glasses"], [12])
                self.assertTrue(equip["visor"])
                tt = json.loads(m[11])
                self.assertEqual(tt["fee"], 15)
                self.assertEqual(tt["rules"], ["三明牌"])
                self.assertEqual(tt["fixedCards"], [[30, "缪恩"]])
                self.assertEqual(tt["rewards"], [9801])
                sat = json.loads(m[12])
                self.assertEqual(sat, {"id": 1, "level": 60, "deliveriesPerWeek": 6, "questRequired": 68000})

                # Non-humanoid Moogle
                moogle = rows[1]
                self.assertEqual(moogle[:2], (1003069, "库啵洛·叩普"))
                self.assertEqual(moogle[7], 0)
                self.assertEqual(json.loads(moogle[8]), [2, 1006, 1, 1])
                self.assertIsNone(moogle[9])

                locs = conn.execute("SELECT npc_id, map_id, place_id FROM npc_locations").fetchall()
                self.assertEqual(locs, [(1000100, 2, 52)])
                race = json.loads(conn.execute("SELECT value_json FROM lookups WHERE kind = 'races' AND id = '2'").fetchone()[0])
                self.assertEqual(race["f"], "精灵族")
            finally:
                conn.close()

    def test_phase1_sources_schema_v7(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            csv_dir = root / "csv"
            csv_dir.mkdir()
            out_dir = root / "data"

            _write_csv(csv_dir / "Item.csv", [
                "#", "Name", "ItemUICategory", "PriceMid", "ItemAction",
            ], [
                [1, "金币", 61, 0, 0],
                [21, "双蛇党军票", 61, 0, 0],
                [28, "亚拉戈诗学神典石", 61, 0, 0],
                [6174, "小松鼠", 81, 2400, 0],
                [6320, "木制海滨小屋房产证书", 61, 450000, 0],
                [7848, "战狮角笛", 63, 0, 0],
                [9772, "九宫幻卡：渡渡鸟", 86, 0, 101],
                [9773, "九宫幻卡：冬贝利", 86, 0, 102],
                [9776, "九宫幻卡：软糊怪", 86, 0, 103],
                [9780, "九宫幻卡：魔界花", 86, 0, 104],
                [9840, "九宫幻卡：弗利奥尼尔", 86, 0, 105],
                [9846, "九宫幻卡：斯考尔·莱昂哈特", 86, 0, 106],
                [10128, "铜幻卡包", 61, 0, 0],
                [12273, "九宫幻卡：胖陆行鸟", 86, 0, 107],
                [23044, "九宫幻卡：轮入道&片轮车", 86, 0, 108],
                [23223, "白银宝藏", 61, 0, 0],
                [27288, "水晶都挂钟", 57, 0, 0],
                [26807, "双色宝石", 61, 0, 0],
                [33138, "", 61, 0, 0],  # unnamed item must be filtered out from Quest rewards
                [45094, "梦幻套装", 112, 0, 0],
                [2642, "梦幻帽", 34, 0, 0],
                [2965, "梦幻装", 35, 0, 0],
                [50414, "俄匊斯能源包", 61, 0, 0],
                [50415, "俄匊斯无人机晶片", 61, 0, 0],
                [4551, "恢复药", 44, 10, 0],
                [99901, "退役天文装备", 35, 0, 0],
            ])
            _write_csv(csv_dir / "ItemAction.csv", ["#", "Action", "Data0"], [
                [101, 3357, 1],
                [102, 3357, 2],
                [103, 3357, 5],
                [104, 3357, 9],
                [105, 3357, 69],
                [106, 3357, 75],
                [107, 3357, 85],
                [108, 3357, 221],
            ])
            _write_csv(csv_dir / "MirageStoreSetItem.csv", ["#", "Head", "Body"], [
                [45094, 2642, 2965],
            ])
            _write_csv(csv_dir / "AchievementKind.csv", ["#", "Name", "Order"], [[1, "战斗", 1]])
            _write_csv(csv_dir / "AchievementCategory.csv", ["#", "Name", "AchievementKind"], [[2, "迷宫探险", 1]])
            _write_csv(csv_dir / "Title.csv", ["#", "Masculine", "Feminine"], [[10, "顽强骑士", "顽强骑士"]])
            _write_csv(csv_dir / "Achievement.csv", ["#", "AchievementCategory", "Name", "Description", "Points", "Title", "Item"], [
                [921, 2, "顽强骑士", "以骑士身份完成高难度任务200次。", 20, 10, 7848],
                [1104, 2, "收集幻卡", "收集一定数量幻卡。", 10, 0, 9846],
            ])
            _write_csv(csv_dir / "PlaceName.csv", ["#", "Name"], [[2000, "龙堡参天高地"], [3000, "水晶都"]])
            _write_csv(csv_dir / "TerritoryType.csv", ["#", "PlaceName"], [[398, 2000]])
            _write_csv(csv_dir / "Fate.csv", ["#", "Name"], [[838, "坚甲铁龙——塔拉斯克"]])
            _write_csv(csv_dir / "TripleTriadCompetition.csv", ["#", "Name"], [[3, "奥兰纪念赛"]])
            _write_csv(csv_dir / "ContentFinderCondition.csv", [
                "#", "ShortCode", "TerritoryType", "ContentLinkType", "Content",
                "UnlockCriteria", "ClassJobLevelRequired", "ClassJobLevelSync", "Name", "ContentType",
            ], [
                [5, "tam", 398, 1, 5, 0, 16, 19, "地下灵殿塔姆·塔拉墓园", 2],
            ])
            _write_csv(csv_dir / "ContentType.csv", ["#", "Name"], [[2, "迷宫挑战"]])
            _write_csv(csv_dir / "JournalCategory.csv", ["#", "Name", "", "", "DataType"], [[1, "主线", 0, 0, 0]])
            _write_csv(csv_dir / "JournalGenre.csv", ["#", "Icon", "JournalCategory", "", "Name"], [[1, 10, 1, 0, "测试系列"]])
            _write_csv(csv_dir / "Festival.csv", ["#", "Name"], [[0, ""]])
            _write_csv(csv_dir / "BeastTribe.csv", ["#", "", "", "", "", "", "", "", "", "", "", "Name"], [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ""]])
            _write_csv(csv_dir / "TomestonesItem.csv", ["#", "Item", "Tomestones"], [[3, 28, 1]])
            _write_csv(csv_dir / "ENpcResident.csv", ["#", "Singular"], [
                [1005249, "间接幻卡对手"],
                [1027998, "广域交易商 古拉姆索"],
            ])
            _write_csv(csv_dir / "TopicSelect.csv", ["#", "Name", "Shop0"], [
                [3276801, "对战", 2293765],
            ])
            _write_csv(csv_dir / "TripleTriad.csv", ["#", "Fee", "ItemPossibleReward0"], [
                [2293765, 50, 9773],
            ])
            _write_csv(csv_dir / "ENpcBase.csv", ["#", "ENpcData0"], [
                [1005249, 3276801],  # indirectly linked to TripleTriad 2293765 via TopicSelect
                [1027998, 0],
            ])
            _write_csv(csv_dir / "TripleTriadCardResident.csv", ["#", "AcquisitionType", "Acquisition", "Location", "Quest"], [
                [1, 1, 0, 0, 65973],         # default
                [2, 6, 1005249, 0, 65973],   # npc_duel (dedup with TripleTriad)
                [5, 8, 10128, 0, 65973],     # card_pack
                [9, 3, 5, 0, 65973],         # duty
                [69, 7, 3, 0, 65973],        # tournament
                [75, 11, 1104, 0, 65973],    # achievement (dedup with Achievement.Item)
                [85, 5, 838, 398, 65973],    # fate (field)
                [221, 9, 23223, 0, 65973],   # treasure
            ])
            _write_csv(csv_dir / "ArrayEventHandler.csv", ["#", "Data0"], [[852094, 262406]])
            _write_csv(csv_dir / "WKSTreasure.csv", ["#", "Unknown1", "Unknown2", "Unknown0"], [[1, 2, 1, 1771006]])
            _write_csv(csv_dir / "GilShop.csv", ["#", "Name", "Quest"], [
                [262406, "", 0],
                [262434, "", 0],
            ])
            _write_csv(csv_dir / "GilShopItem.csv", ["#", "Item"], [
                ["262406.0", 6174],
                ["262434.0", 6320],
            ])
            _write_csv(csv_dir / "SpecialShop.csv", [
                "#", "Name", "UseCurrencyType", "Quest",
                "Item0Item0", "Item0ReceiveCount0", "Item0ReceiveHq0",
                "Item0ItemCost0", "Item0CurrencyCost0", "Item0CostType0", "Item0CollectabilityCost0",
                "Item0Quest", "Item0AchievementUnlock",
            ], [
                [1769957, "", 0, 0, 27288, 1, "False", 26807, 100, 0, 0, 0, 0],
                [1771006, "", 0, 0, 50414, 1, "False", 50415, 1, 0, 0, 0, 0],
                [1769474, "测试：交换货币", 0, 0, 4551, 1, "False", 26807, 1, 0, 0, 0, 0],
                [1770437, "亚拉戈天文神典石（战斗精英）", 0, 0, 99901, 1, "False", 28, 100, 0, 0, 0, 0],
            ])
            q_cols = [
                "#", "Name", "Expansion", "ClassJobLevel0", "ClassJobLevel1",
                "PreviousQuestJoin", "QuestLockJoin", "IssuerStart", "IssuerLocation", "TargetEnd",
                "IsRepeatable", "RepeatIntervalType", "Type", "Festival", "FestivalBegin", "FestivalEnd",
                "BeastTribe", "BeastReputationRank", "QuestClassJobSupply",
                "LevelMax", "ClassJobRequired", "QuestRewardOtherDisplay", "ExpFactor", "GilReward",
                "CurrencyReward", "CurrencyRewardCount",
                "ItemRewardType", "EmoteReward", "ActionReward", "OtherReward",
                "TomestoneReward", "TomestoneCountReward",
                "PlaceName", "JournalGenre", "Icon", "EventIconType", "SortKey", "HideOfferIcon",
                *(f"PreviousQuest{i}" for i in range(3)),
                *(f"QuestLock{i}" for i in range(2)),
                *(f"InstanceContent{i}" for i in range(3)),
                *(f"Reward{i}" for i in range(7)),
                *(f"ItemCountReward{i}" for i in range(7)),
                *(f"OptionalItemReward{i}" for i in range(5)),
                *(f"OptionalItemCountReward{i}" for i in range(5)),
                *(f"OptionalItemIsHQReward{i}" for i in range(5)),
            ]
            q_vals = {c: 0 for c in q_cols}
            q_vals.update({
                "#": 65973, "Name": "幻卡入门", "JournalGenre": 1, "PlaceName": 2000,
                "IssuerStart": 1005249, "TargetEnd": 1005249,
                "IsRepeatable": "False", "HideOfferIcon": "False",
                "ItemRewardType": 1, "Reward0": 33138, "ItemCountReward0": 1,
                "CurrencyReward": 21, "CurrencyRewardCount": 300,
                "TomestoneReward": 1, "TomestoneCountReward": 15,
                **{f"OptionalItemIsHQReward{i}": "False" for i in range(5)},
            })
            _write_csv(csv_dir / "Quest.csv", q_cols, [[q_vals[c] for c in q_cols]])

            manifest = db_data.build(csv_dir, out_dir)
            self.assertEqual(manifest["files"]["database"]["achievements"], 2)

            conn = sqlite3.connect(out_dir / "icexiv.sqlite")
            try:
                self.assertEqual(conn.execute("SELECT value FROM meta WHERE key = 'schema_version'").fetchone()[0], "9")
                # 1. Zero dangling item_id in item_relations (33138 filtered out)
                dangling = conn.execute(
                    "SELECT COUNT(*) FROM item_relations ir LEFT JOIN items i ON i.id = ir.item_id WHERE i.id IS NULL"
                ).fetchone()[0]
                self.assertEqual(dangling, 0)
                # 2. Quest currency & tomestone projected
                q_roles = conn.execute(
                    "SELECT item_id, role, qty FROM item_relations WHERE direction = 'source' AND kind = 'quest' ORDER BY item_id"
                ).fetchall()
                self.assertEqual(q_roles, [(21, "currency", 300), (28, "tomestone", 15)])
                # 3. Active unlinked shops recovered; test & retired Astronomy shops excluded
                shop_ids = {r[0] for r in conn.execute("SELECT id FROM shops")}
                self.assertTrue({262406, 262434, 1769957, 1771006}.issubset(shop_ids))
                self.assertNotIn(1769474, shop_ids)
                self.assertNotIn(1770437, shop_ids)
                self.assertEqual(conn.execute("SELECT name FROM shops WHERE id = 262434").fetchone()[0], "海雾村房产证书")
                # 4. Achievements table + reward relations + lookups
                ach = conn.execute("SELECT name, points, category_id, kind_id, title_id FROM achievements WHERE id = 921").fetchone()
                self.assertEqual(ach, ("顽强骑士", 20, 2, 1, 10))
                ach_rel = conn.execute(
                    "SELECT item_id, target_id, role FROM item_relations WHERE direction = 'source' AND kind = 'achievement' ORDER BY item_id"
                ).fetchall()
                self.assertEqual(ach_rel, [(7848, 921, "reward"), (9846, 1104, "reward")])
                # 5. TripleTriad indirect NPC link + all acquisition types (deduped)
                npc_tt = conn.execute("SELECT triple_triad_json FROM npcs WHERE id = 1005249").fetchone()[0]
                self.assertEqual(json.loads(npc_tt)["id"], 2293765)
                tt_rels = conn.execute(
                    "SELECT item_id, role, target_id, meta_json FROM item_relations WHERE direction = 'source' AND kind = 'triple_triad' ORDER BY item_id, role"
                ).fetchall()
                by_tt_item = {r[0]: (r[1], r[2], json.loads(r[3]) if r[3] else None) for r in tt_rels}
                self.assertEqual(by_tt_item[9772][0], "default")
                self.assertEqual(by_tt_item[9773], ("npc_duel", 1005249, None))
                self.assertEqual(len([r for r in tt_rels if r[0] == 9773]), 1)  # deduped
                self.assertEqual(by_tt_item[9776], ("card_pack", 10128, None))
                self.assertEqual(by_tt_item[9780], ("duty", 5, None))
                self.assertEqual(by_tt_item[9840], ("tournament", 3, {"competition": "奥兰纪念赛"}))
                self.assertNotIn(9846, by_tt_item)  # deduped against Achievement.Item
                self.assertEqual(by_tt_item[12273], ("fate", 838, {"fateName": "坚甲铁龙——塔拉斯克", "placeId": 2000}))
                self.assertEqual(by_tt_item[23044], ("treasure", 23223, None))
                # 6. MirageStoreSetItem pack & pack_material relations
                m_src = conn.execute(
                    "SELECT item_id, target_id, role FROM item_relations WHERE direction = 'source' AND kind = 'mirage_outfit' ORDER BY pos"
                ).fetchall()
                self.assertEqual(m_src, [(45094, 2642, "pack"), (45094, 2965, "pack")])
                m_use = conn.execute(
                    "SELECT item_id, target_id, role FROM item_relations WHERE direction = 'use' AND kind = 'mirage_outfit' ORDER BY item_id"
                ).fetchall()
                self.assertEqual(m_use, [(2642, 45094, "pack_material"), (2965, 45094, "pack_material")])
            finally:
                conn.close()

    def test_phase2_gathering_fishing_retainer_company_craft_and_leves(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            csv_dir = root / "csv"
            csv_dir.mkdir()
            out_dir = root / "data"

            _write_csv(csv_dir / "Item.csv", [
                "#", "Name", "Description", "Icon", "ItemUICategory", "ItemSearchCategory",
                "LevelEquip", "LevelItem", "Rarity", "StackSize", "IsUnique", "IsUntradable",
                "CanBeHq", "EquipSlotCategory", "ClassJobCategory", "ItemAction", "AdditionalData",
                "ModelMain", "ModelSub",
            ], [
                [12238, "矿物传承录·库尔札斯篇", "", 26001, 61, 0, 1, 1, 1, 1, "True", "True", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [16724, "钨华", "", 21201, 48, 47, 1, 160, 1, 999, "False", "False", "True", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [7715, "红辣椒种子", "", 27401, 61, 56, 1, 1, 1, 999, "False", "False", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [13728, "库尔札斯海若螺", "", 29001, 47, 46, 1, 160, 1, 999, "False", "False", "True", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [20144, "旋螺", "", 29002, 47, 46, 1, 200, 1, 999, "False", "False", "True", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [20003, "瞪羚的粗皮", "", 22001, 52, 51, 1, 200, 1, 999, "False", "False", "True", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [5066, "绿金锭", "", 20801, 49, 48, 1, 50, 1, 999, "False", "False", "True", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [12923, "斑铜矿", "", 21202, 48, 47, 1, 50, 1, 999, "False", "False", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [10372, "无敌级船体", "", 26002, 90, 80, 1, 1, 1, 1, "False", "False", "False", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [6141, "强心剂", "", 20601, 44, 43, 1, 50, 1, 999, "False", "False", "True", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [1823, "双蛇党训练长枪", "", 31001, 5, 13, 1, 1, 1, 1, "False", "False", "True", 0, 0, 0, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
            ])
            _write_csv(csv_dir / "PlaceName.csv", ["#", "Name"], [
                [2110, "库尔札斯西部高地"],
                [2111, "库尔札斯不冻池"],
                [2511, "红玉炮台附近"],
                [2500, "红玉海"],
                [39, "格里达尼亚"],
            ])
            _write_csv(csv_dir / "Map.csv", [
                "#", "MapMarkerRange", "Id", "SizeFactor", "OffsetX", "OffsetY",
                "PlaceNameRegion", "PlaceName", "PlaceNameSub",
            ], [
                [211, 0, "r2f1/00", 95, 0, 0, 2110, 2110, 0],
                [371, 0, "e3f2/00", 100, 0, 0, 2500, 2500, 0],
            ])
            _write_csv(csv_dir / "TerritoryType.csv", ["#", "Map"], [[397, 211], [613, 371]])

            # 1. Gathering (timed rare node + folklore + orphan item + dangling item filtered)
            _write_csv(csv_dir / "GatheringItemLevelConvertTable.csv", ["#", "GatheringItemLevel", "Stars"], [
                [160, 60, 2],
                [1, 1, 0],
            ])
            _write_csv(csv_dir / "GatheringSubCategory.csv", ["#", "Item"], [[2000, 12238]])
            _write_csv(csv_dir / "GatheringItem.csv", [
                "#", "Item", "GatheringItemLevel", "PerceptionReq", "RequiredQuest", "IsHidden",
            ], [
                [501, 16724, 160, 600, 0, "True"],
                [502, 7715, 1, 0, 0, "False"],
                [503, 999999, 1, 0, 0, "False"],
            ])
            _write_csv(csv_dir / "GatheringPointBase.csv", [
                "#", "GatheringType", "GatheringLevel",
                "Item0", "Item1", "Item2", "Item3", "Item4", "Item5", "Item6", "Item7",
            ], [
                [300, 0, 60, 501, 0, 0, 0, 0, 0, 0, 0],
                [464, 5, 65, 20000, 0, 0, 0, 0, 0, 0, 0],
            ])
            _write_csv(csv_dir / "GatheringPoint.csv", [
                "#", "Type", "GatheringPointBase", "TerritoryType", "PlaceName", "GatheringSubCategory",
            ], [
                [31001, 2, 300, 1, 0, 0],        # dummy TerritoryType=1 placeholder
                [31002, 2, 300, 397, 2110, 2000],
            ])
            _write_csv(csv_dir / "GatheringRarePopTimeTable.csv", [
                "#", "StartTime0", "Duration0", "StartTime1", "Duration1", "StartTime2", "Duration2",
            ], [
                [10, 200, 160, 1400, 160, 65535, 0],
            ])
            _write_csv(csv_dir / "GatheringPointTransient.csv", [
                "#", "EphemeralStartTime", "EphemeralEndTime", "GatheringRarePopTimeTable",
            ], [
                [31002, 65535, 65535, 10],
            ])
            _write_csv(csv_dir / "ExportedGatheringPoint.csv", ["#", "X", "Y", "Radius"], [
                [300, -540.0, -580.0, 40],
            ])

            # 2. Fishing (regular spot + FishingNoteInfo + SpearfishingNotebook row #=0!)
            _write_csv(csv_dir / "FishingSpot.csv", [
                "#", "GatheringLevel", "FishingSpotCategory", "TerritoryType",
                "PlaceName", "X", "Z", "Radius",
                *(f"Item{i}" for i in range(10)),
            ], [
                [1, 15, 1, 0, 0, 0, 0, 0, 13728, 0, 0, 0, 0, 0, 0, 0, 0, 0],
                [101, 52, 2, 397, 2111, 1300, 800, 100, 13728, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            ])
            _write_csv(csv_dir / "FishParameter.csv", [
                "#", "Item", "GatheringItemLevel", "OceanStars", "IsHidden",
                "FishingSpot", "GatheringSubCategory",
            ], [
                [1001, 13728, 160, 0, "False", 101, 2000],
            ])
            _write_csv(csv_dir / "SpearfishingNotebook.csv", [
                "#", "GatheringLevel", "IsShadowNode", "TerritoryType",
                "X", "Y", "Radius", "PlaceName", "GatheringPointBase",
            ], [
                [0, 65, "True", 613, 1578, 1434, 800, 2511, 464],
            ])
            _write_csv(csv_dir / "SpearfishingItem.csv", [
                "#", "Item", "GatheringItemLevel", "IsHidden",
                "SpearfishingNotebook", "GatheringSubCategory",
            ], [
                [20000, 20144, 160, "False", 0, 0],
            ])
            _write_csv(csv_dir / "FishingNoteInfo.csv", [
                "#", "TimeRestriction", "WeatherRestriction", "SpecialConditions", "Item",
            ], [
                [1, 1, 1, 0, 13728],
            ])

            # 3. RetainerTask (non-random + random ignored)
            _write_csv(csv_dir / "RetainerTaskParameter.csv", [
                "#",
                *(f"ItemLevelDoW{i}" for i in range(4)),
                *(f"PerceptionDoL{i}" for i in range(4)),
                *(f"PerceptionFSH{i}" for i in range(4)),
            ], [
                [50, 285, 300, 305, 310, 0, 0, 0, 0, 0, 0, 0, 0],
            ])
            _write_csv(csv_dir / "RetainerTaskNormal.csv", [
                "#", "Item", *(f"Quantity{i}" for i in range(5)),
            ], [
                [77, 20003, 5, 7, 10, 12, 15],
            ])
            _write_csv(csv_dir / "RetainerTask.csv", [
                "#", "IsRandom", "ClassJobCategory", "RetainerLevel",
                "RetainerTaskParameter", "VentureCost", "MaxTimemin", "Experience",
                "RequiredItemLevel", "RequiredGathering", "Task",
            ], [
                [201, "False", 34, 70, 50, 1, 60, 50000, 270, 0, 77],
                [202, "True", 34, 70, 50, 2, 1080, 0, 0, 0, 77],
            ])

            # 4. CompanyCraft (with draft # = 0!)
            _write_csv(csv_dir / "CompanyCraftType.csv", ["#", "Name"], [[1, "船体"]])
            _write_csv(csv_dir / "CompanyCraftDraftCategory.csv", ["#", "Name"], [[1, "飞空艇"]])
            _write_csv(csv_dir / "CompanyCraftDraft.csv", [
                "#", "Name", "CompanyCraftDraftCategory",
                "RequiredItem0", "RequiredItemCount0",
                "RequiredItem1", "RequiredItemCount1",
                "RequiredItem2", "RequiredItemCount2",
            ], [
                [0, "飞空艇设计图2", 1, 12923, 6, 0, 0, 0, 0],
            ])
            _write_csv(csv_dir / "CompanyCraftSupplyItem.csv", ["#", "Item"], [[10, 5066]])
            _write_csv(csv_dir / "CompanyCraftProcess.csv", [
                "#", "SupplyItem0", "SetQuantity0", "SetsRequired0",
            ], [
                [1, 10, 3, 4],
            ])
            _write_csv(csv_dir / "CompanyCraftPart.csv", [
                "#", "CompanyCraftType", "CompanyCraftProcess0", "CompanyCraftProcess1", "CompanyCraftProcess2",
            ], [
                [1, 1, 1, 0, 0],
            ])
            _write_csv(csv_dir / "CompanyCraftSequence.csv", [
                "#", "ResultItem", "CompanyCraftDraftCategory", "CompanyCraftType", "CompanyCraftDraft",
                *(f"CompanyCraftPart{i}" for i in range(8)),
            ], [
                [501, 10372, 1, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0],
            ])

            # 5. Leve (reward + CraftLeve turn-in)
            _write_csv(csv_dir / "LeveAssignmentType.csv", ["#", "Name"], [[5, "刻木匠"]])
            _write_csv(csv_dir / "LeveRewardItemGroup.csv", [
                "#", "Item0", "Count0", "IsHQ0", "Item1", "Count1", "IsHQ1",
            ], [
                [1, 6141, 2, "True", 5066, 3, "False"],
            ])
            _write_csv(csv_dir / "LeveRewardItem.csv", [
                "#", "LeveRewardItemGroup0", "ProbabilityPercent0",
            ], [
                [2, 1, 50],
            ])
            _write_csv(csv_dir / "Leve.csv", [
                "#", "Name", "LeveAssignmentType", "Town", "ClassJobLevel",
                "AllowanceCost", "PlaceNameStart", "PlaceNameIssued", "PlaceNameStartZone",
                "ClassJobCategory", "ExpReward", "GilReward", "LeveRewardItem",
            ], [
                [21, "制作委托：长枪", 5, 39, 10, 1, 39, 39, 39, 9, 1000, 200, 2],
            ])
            _write_csv(csv_dir / "CraftLeve.csv", [
                "#", "Leve", "Repeats", "Item0", "ItemCount0",
            ], [
                [917505, 21, 2, 1823, 1],
            ])

            manifest = db_data.build(csv_dir, out_dir)
            db_meta = manifest["files"]["database"]
            self.assertEqual(db_meta["gatheringPoints"], 1)
            self.assertEqual(db_meta["fishingSpots"], 2)
            self.assertEqual(db_meta["retainerTasks"], 1)
            self.assertEqual(db_meta["companyCrafts"], 1)
            self.assertEqual(db_meta["leves"], 1)

            conn = sqlite3.connect(out_dir / "icexiv.sqlite")
            try:
                self.assertEqual(conn.execute("SELECT value FROM meta WHERE key = 'schema_version'").fetchone()[0], "9")
                dangling = conn.execute(
                    "SELECT COUNT(*) FROM item_relations ir LEFT JOIN items i ON i.id = ir.item_id WHERE i.id IS NULL"
                ).fetchone()[0]
                self.assertEqual(dangling, 0)

                # Gathering point + timed + folklore + orphan
                gp = conn.execute(
                    "SELECT gathering_type, level, map_id, folklore_item_id, timed_json, map_x, map_y FROM gathering_points WHERE id = 300"
                ).fetchone()
                self.assertEqual(gp[:4], (0, 60, 211, 12238))
                self.assertEqual(json.loads(gp[4]), {"kind": "rare", "windows": [["02:00", "04:00"], ["14:00", "16:00"]]})
                self.assertIsNotNone(gp[5])
                orphan = conn.execute(
                    "SELECT target_id, role FROM item_relations WHERE item_id = 7715 AND direction = 'source' AND kind = 'gathering'"
                ).fetchone()
                self.assertEqual(orphan, (0, "orphan"))

                # Fishing spot + SpearfishingNotebook row 0 (offset 100000)
                f_spot = conn.execute("SELECT kind, name, map_id, map_x, map_y FROM fishing_spots WHERE id = 101").fetchone()
                self.assertEqual(f_spot[:3], ("spot", "库尔札斯不冻池", 211))
                self.assertIsNotNone(f_spot[3])
                sp_spot = conn.execute("SELECT kind, name, is_shadow FROM fishing_spots WHERE id = 100000").fetchone()
                self.assertEqual(sp_spot, ("spear", "红玉炮台附近", 1))
                sp_rel = conn.execute(
                    "SELECT target_id, role FROM item_relations WHERE item_id = 20144 AND direction = 'source' AND kind = 'fishing'"
                ).fetchone()
                self.assertEqual(sp_rel, (100000, "spear"))

                # RetainerTask
                rt = conn.execute("SELECT level, venture_cost, req_ilvl, qtys_json, thresholds_json FROM retainer_tasks WHERE id = 201").fetchone()
                self.assertEqual(rt[:3], (70, 1, 270))
                self.assertEqual(json.loads(rt[3]), [5, 7, 10, 12, 15])
                self.assertEqual(json.loads(rt[4]), {"stat": "ilvl", "values": [285, 300, 305, 310]})

                # CompanyCraft draft # = 0 + product/material/draft edges
                cc = conn.execute("SELECT draft_id, draft_name, draft_items_json FROM company_crafts WHERE id = 501").fetchone()
                self.assertEqual(cc[:2], (0, "飞空艇设计图2"))
                self.assertEqual(json.loads(cc[2]), [[12923, 6]])
                cc_use = conn.execute(
                    "SELECT item_id, role, qty, group_id FROM item_relations WHERE direction = 'use' AND kind = 'company_craft' ORDER BY item_id"
                ).fetchall()
                self.assertEqual(cc_use, [(5066, "material", 12, 10372), (12923, "draft", 6, 10372)])

                # Leve reward probability (50% / 2 slots = 25.0%) + CraftLeve turn-in
                lv_src = conn.execute(
                    "SELECT qty, hq, meta_json FROM item_relations WHERE item_id = 6141 AND direction = 'source' AND kind = 'leve'"
                ).fetchone()
                self.assertEqual((lv_src[0], lv_src[1], json.loads(lv_src[2])), (2, 1, {"prob": 25.0}))
                lv_use = conn.execute(
                    "SELECT target_id, role, qty, meta_json FROM item_relations WHERE item_id = 1823 AND direction = 'use' AND kind = 'leve'"
                ).fetchone()
                self.assertEqual((lv_use[0], lv_use[1], lv_use[2], json.loads(lv_use[3])), (21, "turn_in", 1, {"repeats": 2}))
            finally:
                conn.close()

            # Market profile includes lightweight Phase 2 source flags
            market = json.loads((out_dir / "profiles/market.json").read_text(encoding="utf-8"))
            self.assertEqual(market["16724"]["s"]["ga"], 1)
            self.assertEqual(market["13728"]["s"]["fi"], 1)
            self.assertEqual(market["20003"]["s"]["rt"], 1)
            self.assertEqual(market["10372"]["s"]["cc"], 1)
            self.assertEqual(market["6141"]["s"]["lv"], 1)

    def test_v9_leve_entity_and_prepare(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            csv_dir = root / "csv"
            out_dir = root / "cdn/data"
            csv_dir.mkdir(parents=True)

            _write_csv(csv_dir / "Item.csv", [
                "#", "Name", "Icon", "ItemUICategory", "ItemSearchCategory",
                "LevelEquip", "Rarity", "StackSize", "IsUnique", "IsUntradable", "CanBeHq",
            ], [
                [36115, "巨匠药酒", 20654, 44, 44, 1, 1, 999, "False", "False", "True"],
                [10604, "灵银三尖枪", 32200, 5, 5, 50, 1, 1, "False", "False", "True"],
                [43769, "极品白肉鱼", 29000, 47, 47, 1, 1, 999, "False", "False", "False"],
                [6141, "强心剂", 20601, 44, 44, 1, 1, 999, "False", "False", "True"],
            ])
            _write_csv(csv_dir / "PlaceName.csv", ["#", "Name"], [
                [3706, "旧萨雷安"],
                [4504, "图莱尤拉"],
                [4516, "遗产之地"],
                [16, "拉诺西亚低地"],
                [27, "利姆萨·罗敏萨"],
                [28, "利姆萨·罗敏萨上层甲板"],
            ])
            _write_csv(csv_dir / "ExVersion.csv", ["#", "Name"], [
                [0, "重生之境"],
                [4, "晓月之终途"],
                [5, "金曦之遗辉"],
            ])
            _write_csv(csv_dir / "TerritoryType.csv", ["#", "Map", "ExVersion"], [
                [962, 693, 4],
                [1185, 855, 5],
                [1191, 861, 5],
                [135, 16, 0],
            ])
            _write_csv(csv_dir / "Map.csv", ["#", "Id", "SizeFactor", "OffsetX", "OffsetY", "PlaceName", "PlaceNameSub", "PlaceNameRegion"], [
                [693, "k5t1/00", 200, 0, 0, 3706, 0, 3706],
                [855, "x6t1/00", 200, 0, 0, 4504, 0, 4504],
                [861, "x6f5/00", 100, 0, 0, 4516, 0, 4516],
                [16, "s1f2/00", 100, 0, 0, 16, 0, 16],
            ])
            _write_csv(csv_dir / "ENpcResident.csv", ["#", "Singular", "Title", "Map"], [
                [1037263, "格里格", "理符发行人", 0],
                [1037264, "阿尔德伊恩", "", 0],
                [1048390, "玛利哈利", "理符发行人", 0],
                [1048392, "布鲁克·佐恩", "", 0],
                [1004735, "尤金", "军队理符发行人", 0],
            ])
            _write_csv(csv_dir / "ENpcBase.csv", ["#", "ModelChara", "ENpcData0"], [
                [1037263, 0, 393251],
                [1037264, 0, 0],
                [1048390, 0, 393252],
                [1048392, 0, 0],
                [1004735, 0, 393239],
            ])
            _write_csv(csv_dir / "GuildleveAssignment.csv", ["#", "Type", "Unknown0", "Quest0", "RequiredGrandCompanyRank"], [
                [393251, "行会理符发行处", 7, 69706, 0],
                [393252, "行会理符发行处", 8, 70539, 0],
                [393239, "军队理符发行处", 2, 0, 1],
            ])
            _write_csv(csv_dir / "Level.csv", ["#", "X", "Y", "Z", "Yaw", "Radius", "Type", "Object", "Map", "EventId", "Territory"], [
                [1001, 50, 0, 60, 0, 0, 8, 1037263, 693, 0, 962],
                [1002, 55, 0, 60, 0, 0, 8, 1037264, 693, 0, 962],
                [1003, 120, 0, 90, 0, 0, 8, 1048390, 855, 0, 1185],
                [1004, 130, 0, 90, 0, 0, 8, 1048392, 855, 0, 1185],
                [1005, 100, 0, 200, 0, 0, 8, 1004735, 16, 0, 135],
                # Out-of-bounds LevelStart for fishing leve (#1806 regression test)
                [2001, 10, 0, -9999, 0, 0, 51, 0, 861, 0, 1191],
                [2002, 110, 0, 220, 0, 0, 51, 0, 16, 0, 135],
            ])
            _write_csv(csv_dir / "FishingSpot.csv", ["#", "GatheringLevel", "TerritoryType", "PlaceName", "FishingSpotCategory", "X", "Z", "Radius", "Item0"], [
                [324, 98, 1191, 4516, 0, 600, 800, 50, 43769],
            ])
            _write_csv(csv_dir / "FishParameter.csv", ["#", "Item", "GatheringItemLevel", "GatheringSubCategory", "FishingSpot", "IsHidden", "OceanStars"], [
                [900, 43769, 0, 0, 324, "False", 0],
            ])
            _write_csv(csv_dir / "LeveAssignmentType.csv", ["#", "Icon", "Name"], [
                [3, 62511, "园艺工"],
                [4, 62512, "捕鱼人"],
                [11, 62508, "炼金术士"],
                [13, 61461, "黑涡团"],
            ])
            _write_csv(csv_dir / "Town.csv", ["#", "Name", "Icon"], [
                [1, "利姆萨·罗敏萨", 60881],
                [12, "旧萨雷安", 60887],
                [14, "图莱尤拉", 60888],
            ])
            _write_csv(csv_dir / "LeveClient.csv", ["#", "Name"], [
                [1, "复读生 本格尔"],
                [2, "黑涡团补给官"],
            ])
            _write_csv(csv_dir / "LeveVfx.csv", ["#", "Effect", "Icon"], [
                [2, "frame2", 80002],
                [3, "frame3", 80003],
                [5, "frame5", 80005],
                [18, "vfx18", 80033],
                [36, "vfx36", 80051],
                [59, "vfx59", 80074],
            ])
            _write_csv(csv_dir / "LeveString.csv", ["#", "Objective"], [
                [12, "到所有目标地点进行采集，并获得目标物品"],
                [26, "保护目标的同时击退敌人"],
                [33, "失败条件：失去所有<Sheet(BNpcName,IntegerParameter(1),0)/>"],
            ])
            _write_csv(csv_dir / "EventItem.csv", ["#", "Singular"], [
                [2003145, "奶茶用的桂皮"],
            ])
            _write_csv(csv_dir / "BNpcName.csv", ["#", "Singular"], [
                [500, "脏乱黑豺"],
            ])
            _write_csv(csv_dir / "GatheringLeveRule.csv", ["#", "Rule"], [
                [3, "GatheringLeveSearchProcurance"],
            ])
            _write_csv(csv_dir / "GatheringLeve.csv", ["#", "Rule", "RequiredItem0", "RequiredItemQuantity0", "Objective0", "UseSecondaryTool"], [
                [131289, 3, 2003145, 35, 12, "False"],
            ])
            _write_csv(csv_dir / "CompanyLeveRule.csv", ["#", "Type", "Objective", "Help"], [
                [1, "CompanyLeveProtection", 26, 33],
            ])
            _write_csv(csv_dir / "CompanyLeve.csv", ["#", "Rule", "CompanyLeveStruct0BNpcName"], [
                [196619, 1, 500],
            ])
            _write_csv(csv_dir / "CraftLeve.csv", ["#", "Leve", "Repeats", "Item0", "ItemCount0", "Item1", "ItemCount1", "Item2", "ItemCount2"], [
                [918632, 1635, 0, 36115, 3, 0, 0, 0, 0],
                # Multi-slot duplicate item (54 3.0 large-scale gear leves fix)
                [918029, 912, 0, 10604, 1, 10604, 1, 10604, 1],
                [918743, 1806, 0, 43769, 3, 0, 0, 0, 0],
            ])
            _write_csv(csv_dir / "Leve.csv", [
                "#", "Name", "Description", "LeveClient", "LeveAssignmentType", "Town",
                "ClassJobLevel", "TimeLimit", "AllowanceCost", "PlaceNameStart", "PlaceNameIssued",
                "FishingSpot", "SpearfishingNotebook", "ClassJobCategory", "PlaceNameStartZone",
                "IconCityState", "DataId", "MaxDifficulty", "ExpFactor", "ExpReward", "GilReward",
                "LeveRewardItem", "LeveVfx", "LeveVfxFrame", "LevelLevemete", "IconIssuer", "LevelStart",
            ], [
                [1657, "大量采集：奶茶", "采集说明", 1, 3, 12, 86, 20, 1, 3706, 3706, 0, 0, 18, 3706, 80017, 131289, 1, 72, 0, 1000, 0, 18, 5, 1001, 110132, 0],
                [1635, "制作委托：提高品质用的炼金药", "考试的日子近在眼前了。", 1, 11, 12, 86, 0, 1, 3706, 3706, 0, 0, 15, 3706, 80017, 918632, 0, 1, 1248870, 5000, 0, 18, 5, 1002, 110135, 0],
                [912, "大规模制作委托：皇都防卫队的训练枪", "重整防卫体制。", 1, 11, 12, 50, 0, 10, 3706, 3706, 0, 0, 15, 3706, 80017, 918029, 0, 1, 500000, 2500, 0, 18, 2, 1002, 110089, 0],
                [1806, "指定采集：极品夹饼的白肉鱼", "<UIForeground>F201F4</UIForeground><UIGlow>F201F5</UIGlow>采集方法：钓鱼<UIGlow>01</UIGlow><UIForeground>01</UIForeground>\n夹饼里面夹鱼肉！", 1, 4, 14, 98, 0, 1, 4516, 4504, 324, 0, 19, 4516, 80018, 918743, 0, 1, 2000000, 6000, 0, 59, 5, 1004, 110195, 2001],
                [1777, "大量采集：图莱尤拉", "煎药。", 1, 3, 14, 96, 20, 1, 4504, 4504, 0, 0, 18, 4504, 80018, 131289, 1, 109, 0, 1200, 0, 18, 5, 1003, 110188, 0],
                [794, "防卫指令：被野兽盯上的补给物资", "货物遭袭。", 2, 13, 1, 20, 20, 1, 16, 16, 0, 0, 34, 16, 80011, 196619, 4, 0.8, 0, 0, 0, 36, 3, 1005, 110048, 2002],
            ])

            manifest = db_data.build(csv_dir, out_dir)
            self.assertEqual(manifest["files"]["database"]["leves"], 6)

            conn = sqlite3.connect(out_dir / "icexiv.sqlite")
            try:
                # 1. Craft leve #1635: issuer=1037263, turnin=1037264, expansion=4, canHq=True
                r1635 = conn.execute(
                    "SELECT category, sub_kind, expansion, issuer_npc_id, turnin_npc_id, vfx_icon, frame_icon, city_icon, detail_json FROM leves WHERE id = 1635"
                ).fetchone()
                self.assertEqual(r1635[:8], ("craft", "craft", 4, 1037263, 1037264, 80033, 80005, 80017))
                self.assertEqual(json.loads(r1635[8]), {"turnIns": [{"itemId": 36115, "qty": 3}], "canHq": True})

                # 2. Multi-slot duplicate CraftLeve #912 aggregated to qty=3 (single use:leve edge)
                use_912 = conn.execute(
                    "SELECT item_id, qty FROM item_relations WHERE direction = 'use' AND kind = 'leve' AND target_id = 912"
                ).fetchall()
                self.assertEqual(use_912, [(10604, 3)])

                # 3. Fishing leve #1806: category=gathering, sub_kind=craft, canHq=False, SeString stripped cleanly, FishingSpot coords used
                r1806 = conn.execute(
                    "SELECT category, sub_kind, description, start_map_id, start_x, start_y, fishing_spot_id, detail_json FROM leves WHERE id = 1806"
                ).fetchone()
                self.assertEqual(r1806[:2], ("gathering", "craft"))
                self.assertEqual(r1806[2], "采集方法：钓鱼\n夹饼里面夹鱼肉！")
                self.assertNotIn("F201", r1806[2])
                self.assertEqual(r1806[3], 861)
                self.assertIsNotNone(r1806[4])
                self.assertEqual(r1806[6], 324)
                self.assertFalse(json.loads(r1806[7])["canHq"])

                # 4. Company leve #794: issuer==turnin==1004735, clean help text with no raw Sheet tag
                r794 = conn.execute("SELECT issuer_npc_id, turnin_npc_id, detail_json FROM leves WHERE id = 794").fetchone()
                self.assertEqual(r794[:2], (1004735, 1004735))
                d794 = json.loads(r794[2])
                self.assertEqual(d794["grandCompanyName"], "黑涡团")
                self.assertEqual(d794["helps"], ["失败条件：失去所有护卫目标"])

                # 5. FLAG_HAS_LEVE = 64 set on all 5 participating NPCs
                flagged = {r[0] for r in conn.execute("SELECT id FROM npcs WHERE (flags & 64) != 0").fetchall()}
                self.assertEqual(flagged, {1037263, 1037264, 1048390, 1048392, 1004735})

                # 6. Lookups populated
                lat = dict(conn.execute("SELECT id, value_json FROM lookups WHERE kind = 'leve_assignment_types'").fetchall())
                self.assertEqual(json.loads(lat["4"]), {"name": "捕鱼人", "icon": 62512, "category": "gathering"})
                towns = dict(conn.execute("SELECT id, value_json FROM lookups WHERE kind = 'towns'").fetchall())
                self.assertEqual(json.loads(towns["12"]), {"name": "旧萨雷安", "icon": 60887})
            finally:
                conn.close()

            # 7. Stage 2 prepare emits leveAssetPath + index.json + filters.json
            from scripts import prepare as stage2_prepare
            stage2_prepare.prepare(out_dir, root=root)
            receipt = json.loads((root / "content/.data/prepared.json").read_text(encoding="utf-8"))
            self.assertTrue(receipt["leveAssetPath"].startswith("generated/leves-"))
            leve_idx = json.loads((root / "static" / receipt["leveAssetPath"] / "index.json").read_text(encoding="utf-8"))
            leve_flt = json.loads((root / "static" / receipt["leveAssetPath"] / "filters.json").read_text(encoding="utf-8"))
            self.assertEqual(len(leve_idx), 6)
            self.assertEqual(leve_flt["counts"]["largeScale"], 1)
            self.assertEqual(leve_flt["counts"]["craft"], 2)
            self.assertEqual(leve_flt["counts"]["gathering"], 3)
            self.assertEqual(leve_flt["counts"]["company"], 1)
