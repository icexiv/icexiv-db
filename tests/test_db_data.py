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
            # Simulate CN shifted BeastTribe.csv (col 11 is DisplayOrder digit, col 12 is Name)
            _write_csv(csv_dir / "BeastTribe.csv",
                       ["#", "", "", "", "", "", "", "", "", "", "", "Name", "Adjective"],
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
                       ["#", "ShortCode", "TerritoryType", "ContentLinkType", "Content", *([""] * 10), "UnlockQuest", *([""] * 28), "Name"],
                       [
                           [4, "sastasha", 1, 1, 4, *([0] * 10), 0, *([0] * 28), "天然要害沙斯塔夏溶洞"],
                           [99, "palace", 2, 2, 10, *([0] * 10), 65540, *([0] * 28), "死者宫殿"],
                       ])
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
                       ["#", "", "", "", "", "", "", "", "SizeFactor", "Offset{X}", "Offset{Y}", "", "PlaceName"],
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
                "#", "Name", "Expansion", "ClassJobCategory[0]", "ClassJobLevel[0]", "ClassJobLevel[1]",
                "PreviousQuestJoin", "QuestLockJoin", "ClassJob{Unlock}", "GrandCompany", "GrandCompanyRank",
                "Bell{Start}", "Bell{End}", "SatisfactionNpc", "SatisfactionLevel", "Mount{Required}", "IsHouseRequired",
                "Issuer{Start}", "Issuer{Location}", "Target{End}",
                "IsRepeatable", "RepeatIntervalType", "Type", "Festival", "FestivalBegin", "FestivalEnd",
                "BeastTribe", "BeastReputationRank", "QuestClassJobSupply",
                "Level{Max}", "ClassJob{Required}", "QuestRewardOtherDisplay", "ExpFactor", "GilReward",
                "CurrencyReward", "CurrencyRewardCount",
                "ItemRewardType", "Emote{Reward}", "Action{Reward}", "Other{Reward}",
                "InstanceContent{Unlock}", "ReputationReward", "Tomestone{Reward}", "TomestoneCount{Reward}",
                "PlaceName", "JournalGenre", "Icon", "EventIconType", "SortKey", "HideOfferIcon",
                *(f"PreviousQuest[{i}]" for i in range(4)),
                *(f"QuestLock[{i}]" for i in range(2)),
                *(f"InstanceContent[{i}]" for i in range(3)),
                *(f"Item{{Reward}}[{i}]" for i in range(7)),
                *(f"ItemCount{{Reward}}[{i}]" for i in range(7)),
                *(f"Item{{Catalyst}}[{i}]" for i in range(3)),
                *(f"ItemCount{{Catalyst}}[{i}]" for i in range(3)),
                *(f"OptionalItem{{Reward}}[{i}]" for i in range(5)),
                *(f"OptionalItemCount{{Reward}}[{i}]" for i in range(5)),
                *(f"OptionalItemIsHQ{{Reward}}[{i}]" for i in range(5)),
                *(f"GeneralAction{{Reward}}[{i}]" for i in range(2)),
                "Script{Instruction}[0]", "Script{Arg}[0]",
                "ToDoQty[0]", "ToDoQty[1]",
                "ToDoLocation[0][0]", "ToDoLocation[1][0]",
            ]
            vals = {c: 0 for c in q_cols}
            vals.update({
                "#": 65540, "Name": "带上笑容", "ClassJobCategory[0]": 18, "ClassJobLevel[0]": 1,
                "ClassJob{Unlock}": 5, "GrandCompany": 2, "GrandCompanyRank": 4,
                "Bell{Start}": 1800, "Bell{End}": 600,
                "SatisfactionNpc": 1, "SatisfactionLevel": 4, "Mount{Required}": 6, "IsHouseRequired": "True",
                "Issuer{Start}": 1000815, "Issuer{Location}": 100, "Target{End}": 1000815,
                "IsRepeatable": "True", "RepeatIntervalType": 1,
                "BeastTribe": 1, "BeastReputationRank": 3,
                "Level{Max}": 59, "ClassJob{Required}": 17, "ExpFactor": 400,
                "CurrencyReward": 21, "CurrencyRewardCount": 300,
                "ItemRewardType": 1, "Item{Catalyst}[0]": 4, "ItemCount{Catalyst}[0]": 10,
                "Emote{Reward}": 1, "Action{Reward}": 215, "Other{Reward}": 2,
                "GeneralAction{Reward}[0]": 12, "InstanceContent{Unlock}": 4,
                "ReputationReward": 60, "Tomestone{Reward}": 1, "TomestoneCount{Reward}": 15,
                "InstanceContent[0]": 4,
                "PlaceName": 53, "JournalGenre": 1, "HideOfferIcon": "False",
                **{f"OptionalItemIsHQ{{Reward}}[{i}]": "False" for i in range(5)},
                "Script{Instruction}[0]": "RITEM0", "Script{Arg}[0]": 5498,
                "ToDoQty[0]": 10, "ToDoQty[1]": 1,
                "ToDoLocation[0][0]": 100, "ToDoLocation[1][0]": 0,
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
                    "Level{Equip}", "Level{Item}", "Rarity", "StackSize", "IsUnique", "IsUntradable",
                    "CanBeHq", "EquipSlotCategory", "ClassJobCategory", "ItemAction", "AdditionalData",
                    "Model{Main}", "Model{Sub}", "DyeCount", "Price{Mid}", "Price{Low}", "FilterGroup",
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
            _write_csv(csv_dir / "Map.csv", ["#", "MapMarkerRange", "Id", "SizeFactor", "Offset{X}", "Offset{Y}", "PlaceName{Region}", "PlaceName", "PlaceName{Sub}"], [[10, 3, "d2t1/00", 200, 0, 0, 0, 53, 0], [11, 4, "s1t2/00", 200, 0, 0, 0, 54, 0]])
            _write_csv(csv_dir / "Aetheryte.csv", ["#", "PlaceName"], [[2, 53]])
            _write_csv(
                csv_dir / "MapMarker.csv",
                ["#", "X", "Y", "Icon", "PlaceName{Subtext}", "Data{Type}", "Data{Key}"],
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
                ["#", "ENpcData[0]", "ENpcData[1]", "ENpcData[2]", "ENpcData[3]", "ENpcData[4]"],
                [
                    [1001001, 3538946, 3276802, 3473409, 2752513, 0],
                    [1001002, 1441793, 0, 0, 0, 0],
                    [1001003, 721585, 0, 0, 0, 0],
                    [1001004, 3407881, 0, 0, 0, 0],
                ],
            )
            _write_csv(csv_dir / "EObj.csv", ["#", "Data"], [[2000100, 1769933]])
            _write_csv(csv_dir / "PreHandler.csv", ["#", "Target", "UnlockQuest"], [[3538946, 262151, 65536]])
            _write_csv(csv_dir / "TopicSelect.csv", ["#", "Name", "Shop[0]", "Shop[1]"], [[3276802, "特殊交易", 1769533, 3801090]])
            _write_csv(csv_dir / "CustomTalk.csv", ["#", "Name", "Script{Arg}[0]", "SpecialLinks"], [[721585, "", 0, 3866626]])
            _write_csv(csv_dir / "InclusionShop.csv", ["#", "Category[0]"], [[3801090, 1]])
            _write_csv(csv_dir / "InclusionShopCategory.csv", ["#", "Name", "InclusionShopSeries"], [[1, "橙票交易", 1]])
            _write_csv(csv_dir / "InclusionShopSeries.csv", ["#", "SpecialShop"], [["1.0", 1770507]])

            # 1. GilShop (linked 262151 + unlinked 262999 which must be filtered)
            _write_csv(csv_dir / "GilShop.csv", ["#", "Name", "Quest"], [[262151, "购买道具", 0], [262999, "未挂载测试店", 0]])
            _write_csv(
                csv_dir / "GilShopItem.csv",
                ["#", "Item", "Quest{Required}[0]", "Quest{Required}[1]", "Achievement{Required}"],
                [["262151.0", 4551, 0, 0, 0], ["262999.0", 4551, 0, 0, 0]],
            )

            # 2. SpecialShop: 1769533 (tome + HQ item + retired placeholder), 1770507 (orange scrip), 1769933 (free claim on EObj)
            ss_headers = [
                "#", "Name",
                "Item{Receive}[0][0]", "Item{Receive}[1][0]", "Item{Receive}[2][0]",
                "Count{Receive}[0][0]", "Count{Receive}[1][0]", "Count{Receive}[2][0]",
                "HQ{Receive}[0][0]", "HQ{Receive}[1][0]", "HQ{Receive}[2][0]",
                "Item{Cost}[0][0]", "Item{Cost}[1][0]", "Item{Cost}[2][0]",
                "Count{Cost}[0][0]", "Count{Cost}[1][0]", "Count{Cost}[2][0]",
                "HQ{Cost}[0][0]", "HQ{Cost}[1][0]", "HQ{Cost}[2][0]",
                "CollectabilityRating{Cost}[0][0]", "CollectabilityRating{Cost}[1][0]", "CollectabilityRating{Cost}[2][0]",
                "Quest{Item}[0]", "Quest{Item}[1]", "Quest{Item}[2]",
                "AchievementUnlock[0]", "AchievementUnlock[1]", "AchievementUnlock[2]",
                "UseCurrencyType", "Quest{Unlock}",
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
            _write_csv(csv_dir / "GCScripShopItem.csv", ["#", "Item", "Required{GrandCompanyRank}", "Cost{GCSeals}"], [["1.0", 4551, 5, 200]])

            # 4. FccShop
            _write_csv(csv_dir / "FccShop.csv", ["#", "Name", "Item[0]", "Cost[0]", "FCRank{Required}[0]"], [[2752513, "部队战绩交易", 10155, 100, 5]])

            # 5. DisposalShop
            _write_csv(csv_dir / "DisposalShop.csv", ["#", "ShopName"], [[3473409, "特殊商品交易员"]])
            _write_csv(csv_dir / "DisposalShopItem.csv", ["#", "Item{Disposed}", "", "Item{Received}", "", "Quantity{Received}"], [["3473409.0", 13381, "True", 13630, "False", 2]])

            # 6. CollectablesShop (linked 3866626 + unlinked debug 3866627)
            _write_csv(
                csv_dir / "CollectablesShop.csv",
                ["#", "Name", "Quest", "RewardType", "ShopItems[0]"],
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
            _write_csv(csv_dir / "AnimaWeapon5TradeItem.csv", ["#", "", "CrystalSand", "Qty", "ItemName[0]", "IsHQ[0]", "Quantity[0]"], [[1, 1, 15841, 2, 5379, "False", 3]])

            # 8. HWDGathererInspection
            _write_csv(csv_dir / "GatheringItem.csv", ["#", "Item"], [[10468, 29896]])
            _write_csv(csv_dir / "HWDGathererInspectionReward.csv", ["#", "Scrips", "Points"], [[1, 4, 0]])
            _write_csv(
                csv_dir / "HWDGathererInspection.csv",
                ["#", "ItemRequired[0]", "FishParameter[0]", "AmountRequired[0]", "ItemReceived[0]", "Reward[1][0]"],
                [[1, 10468, 0, 10, 29842, 1]],
            )

            # 9. LotteryExchangeShop
            _write_csv(csv_dir / "LotteryExchangeShop.csv", ["#", "", "ItemAccepted[0]", "AmountAccepted[0]"], [[3407881, "宝藏鉴定", 16170, 1]])

            manifest = db_data.build(csv_dir, out_dir, commit="0123456789abcdef0123456789abcdef01234567")
            self.assertEqual(manifest["files"]["database"]["shops"], 11)

            conn = sqlite3.connect(out_dir / "icexiv.sqlite")
            try:
                self.assertEqual(conn.execute("SELECT value FROM meta WHERE key = 'schema_version'").fetchone()[0], "4")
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
                "IsUntradable", "CanBeHq", "Price{Mid}", "ItemAction",
            ], [
                [1, "金币", 65002, 100, 0, "True", "False", 0, 0],
                [20, "黑涡团军票", 65005, 63, 0, "True", "False", 0, 0],
                [21, "双蛇党军票", 65006, 63, 0, "True", "False", 0, 0],
                [22, "恒辉队军票", 65007, 63, 0, "True", "False", 0, 0],
                [25, "狼印战绩", 65025, 63, 0, "True", "False", 0, 0],
                [2, "火之碎晶", 20001, 59, 59, "False", "False", 0, 0],
                [5111, "铁矿", 21201, 48, 48, "False", "False", 18, 0],
                [5057, "黑铁锭", 20802, 49, 49, "False", "True", 68, 0],
                [21800, "幻象棱晶", 26235, 61, 61, "False", "False", 0, 0],
                [6526, "碧海储物椅", 52001, 65, 65, "False", "False", 0, 0],
                [9999, "不可交易成品", 20803, 49, 0, "True", "False", 100, 0],
            ])
            _write_csv(csv_dir / "ItemAction.csv", ["#", "Type", "Data[0]", "Data[1]", "Data[2]"], [
                [0, 0, 0, 0, 0],
            ])
            _write_csv(csv_dir / "RecipeLevelTable.csv", ["#", "ClassJobLevel", "Stars"], [
                [16, 16, 0],
                [700, 100, 3],
            ])
            _write_csv(csv_dir / "Recipe.csv", [
                "#", "CraftType", "RecipeLevelTable", "Item{Result}", "Amount{Result}",
                "SecretRecipeBook",
                "Item{Ingredient}[0]", "Amount{Ingredient}[0]",
                "Item{Ingredient}[1]", "Amount{Ingredient}[1]",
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
            _write_csv(csv_dir / "GilShopItem.csv", ["#", "Item", "Quest{Required}[0]"], [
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
                "#", "Item", "Required{GrandCompanyRank}", "Cost{GCSeals}", "SortKey",
            ], [
                ["1.0", 21800, 1, 200, 1],
                ["2.0", 21800, 1, 200, 1],
                ["3.0", 21800, 1, 200, 1],
                ["1.1", 6526, 5, 5050, 2],
            ])
            _write_csv(csv_dir / "SpecialShop.csv", [
                "#", "Name", "UseCurrencyType",
                "Item{Receive}[0][0]", "Count{Receive}[0][0]", "HQ{Receive}[0][0]",
                "Item{Cost}[0][0]", "Count{Cost}[0][0]", "HQ{Cost}[0][0]",
                "Quest{Item}[0]", "Achievement{Unlock}[0]",
            ], [
                [1769500, "狼印兑换", 0, 21800, 1, "False", 25, 100, 0, 0, 0],
            ])
            _write_csv(csv_dir / "ENpcBase.csv", ["#", "ENpcData[0]", "ENpcData[1]", "ENpcData[2]", "ENpcData[3]", "ENpcData[4]", "ENpcData[5]"], [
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
                "Level{Equip}", "Level{Item}", "Rarity", "IsUntradable", "CanBeHq",
                "EquipSlotCategory", "ClassJobCategory", "ItemAction",
            ], [
                # Marketable level-100 green tank armor -> emits c, il, el=100, jc=59, ra=2
                [42001, "御敌上衣", 43001, 35, 34, 100, 710, 2, "False", "True", 4, 59, 0],
                # Marketable level-1 white glamour gear -> explicitly emits el=1, jc=1 (omits ra=1)
                [42002, "礼服外套", 43002, 35, 34, 1, 1, 1, "False", "False", 4, 1, 0],
                # Marketable non-wearable bait with Level{Equip} > 1 -> emits c, omits il/el/jc
                [2606, "极地磷虾", 27001, 33, 30, 50, 1, 1, "False", "False", 0, 0, 0],
                # Untradable equipment -> omits c/il/el/jc/ra
                [42003, "不可交易护甲", 43003, 35, 0, 100, 730, 3, "True", "False", 4, 59, 0],
                # Tradable but non-searchable equipment -> omits c/il/el/jc/ra
                [42004, "不上板装备", 43004, 35, 0, 90, 620, 2, "False", "False", 4, 64, 0],
            ])
            _write_csv(csv_dir / "ItemAction.csv", ["#", "Type", "Data[0]", "Data[1]", "Data[2]"], [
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
