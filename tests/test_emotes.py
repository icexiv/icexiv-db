import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from scripts import db_data
from scripts.db_data.emotes import clean_command_description, clean_log_message
from scripts.export_loader import prepared_emotes
from scripts.prepare import prepare


def _write_csv(path: Path, columns: list[str], rows: list[list]):
    lines = [
        ",".join(columns),
        ",".join(["str"] * len(columns)),
    ]
    for row in rows:
        encoded = []
        for v in row:
            s = str(v)
            if any(ch in s for ch in (",", '"', "\n", "\r")):
                s = '"' + s.replace('"', '""') + '"'
            encoded.append(s)
        lines.append(",".join(encoded))
    path.write_text("\n".join(lines) + "\n", encoding="utf-8-sig")


class EmotePipelineTests(unittest.TestCase):
    def test_sestring_cleaners(self):
        raw_desc = (
            "/惊讶 子命令\r\n/surprised\r\n做出惊讶的动作。\r\n>>子命令\r\n"
            "<UIForeground>F201FA</UIForeground><UIGlow>F201FB</UIGlow>动作(motion)"
            "<UIGlow>01</UIGlow><UIForeground>01</UIForeground>\r\n只做动作。"
        )
        cleaned = clean_command_description(raw_desc)
        self.assertNotIn("<UIForeground>", cleaned)
        self.assertNotIn("<UIGlow>", cleaned)
        self.assertIn("动作(motion)", cleaned)
        self.assertNotIn("\r", cleaned)

        raw_log = (
            "<If(PlayerParameter(7))><Sheet(ObjStr,PlayerParameter(7),0)/><Else/>ObjectParameter(2)</If>"
            "对<If(PlayerParameter(8))><Sheet(ObjStr,PlayerParameter(8),0)/><Else/>ObjectParameter(3)</If>表示惊讶。"
        )
        self.assertEqual(clean_log_message(raw_log), "〈玩家〉对〈目标〉表示惊讶。")

    def test_build_and_prepare_emotes_full_sources_and_variants(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            csv_dir = root / "csv"
            csv_dir.mkdir()
            data_dir = root / "cdn" / "data"

            _write_csv(csv_dir / "Item.csv", [
                "#", "Name", "Description", "Icon", "ItemUICategory", "ItemSearchCategory",
                "LevelEquip", "LevelItem", "Rarity", "StackSize", "IsUnique", "IsUntradable",
                "CanBeHq", "DyeCount", "EquipSlotCategory", "ClassJobCategory", "ItemAction",
                "AdditionalData", "ModelMain", "ModelSub",
            ], [
                [30111, "演技教材·看书", "学习看书", 26435, 61, 0, 1, 1, 1, 1, "True", "True", "False", 0, 0, 0, 10, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
                [21307, "演技教材·表达爱意", "学习表达爱意", 26435, 61, 0, 1, 1, 1, 1, "True", "True", "False", 0, 0, 0, 11, 0, "0, 0, 0, 0", "0, 0, 0, 0"],
            ])
            _write_csv(csv_dir / "ItemAction.csv", ["#", "Action", "Data0", "Data1", "Data2"], [
                [0, 0, 0, 0, 0],
                [10, 2633, 70, 0, 0],
                [11, 2633, 333, 0, 0],
            ])
            _write_csv(csv_dir / "EmoteCategory.csv", ["#", "Name"], [
                [1, "通常"],
                [2, "特别"],
                [3, "表情"],
            ])
            _write_csv(csv_dir / "EmoteMode.csv", ["#", "StartEmote", "EndEmote"], [
                [0, 0, 0],
                [12, 0, 0],
            ])
            _write_csv(csv_dir / "ActionTimeline.csv", ["#", "Key"], [
                [604, "facial/pose/base"],
                [7357, "emote_sp/sp23"],
                [8164, "emote_sp/sp71_loop"],
                [5001, "emote_sp/sp04"],
                [5002, "emote_sp/sp04_no_target"],
                [4808, "emote/swim_under_emot01"],
                [5555, "emote/breath_loop"],
            ])
            _write_csv(csv_dir / "TextCommand.csv", [
                "#", "Command", "ShortCommand", "Description", "Alias", "ShortAlias",
            ], [
                [1, "/surprised", "", "/惊讶\r\n做出惊讶动作。", "/惊讶", ""],
                [2, "/read", "", "/看书\r\n看书。", "/看书", ""],
                [3, "/readloop", "", "/认真看书\r\n持续看书。", "/认真看书", ""],
                [4, "/breathcontrol", "", "/深呼吸\r\n深呼吸。", "/深呼吸", ""],
                [5, "/embrace", "", "/深情拥抱\r\n拥抱。", "/深情拥抱", ""],
                [6, "/dote", "", "/表达爱意\r\n表达爱意。", "/表达爱意", ""],
                [7, "/waterflip", "", "/水中翻跟头\r\n翻跟头。", "/水中翻跟头", ""],
                [8, "/straightface", "/straight", "/平常\r\n面无表情。", "/平常", "/平常"],
            ])
            _write_csv(csv_dir / "LogMessage.csv", ["#", "Text"], [
                [100, "<If(PlayerParameter(7))><Sheet(ObjStr,PlayerParameter(7),0)/><Else/>ObjectParameter(2)</If>深呼吸。"],
            ])
            _write_csv(csv_dir / "Emote.csv", [
                "#", "Name", "ActionTimeline0", "ActionTimeline1", "ActionTimeline2",
                "ActionTimeline3", "ActionTimeline4", "ActionTimeline5", "ActionTimeline6",
                "UsableWhenMounted", "UsableWhenSwimming", "UsableWhenDiving",
                "EmoteCategory", "EmoteMode", "UsableWhenFishing",
                "DrawsWeapon", "SheathesWeapon", "Order", "TextCommand", "Icon",
                "LogMessageTargeted", "LogMessageUntargeted", "UnlockLink", "Patch",
            ], [
                # Valid emotes
                [1, "惊讶", 7357, 0, 7357, 0, 0, 0, 0, "True", "True", "True", 1, 0, "False", "False", "False", 10, 1, 246201, 0, 100, 0, 1],
                [68, "表情：平常", 604, 0, 604, 604, 604, 604, 0, "True", "True", "True", 3, 0, "False", "False", "False", 20001, 8, 246101, 0, 0, 0, 1],
                [113, "深情拥抱", 7357, 0, 0, 0, 0, 0, 0, "False", "False", "False", 1, 0, "False", "False", "False", 2008, 5, 246278, 0, 0, 229, 1],
                [146, "表达爱意", 5001, 0, 0, 0, 0, 0, 0, "False", "False", "False", 1, 0, "False", "False", "False", 5000, 6, 246300, 0, 0, 333, 1],
                # Companion variant (Order=0, TextCommand=0, shares UnlockLink=333)
                [147, "表达爱意", 5002, 0, 0, 0, 0, 0, 0, "False", "False", "False", 1, 0, "False", "False", "False", 0, 0, 0, 0, 0, 333, 1],
                [151, "水中翻跟头", 0, 0, 0, 0, 4808, 0, 0, "False", "False", "True", 2, 0, "False", "False", "False", 10050, 7, 246310, 0, 0, 340, 1],
                [158, "深呼吸", 5555, 0, 0, 0, 0, 0, 0, "False", "False", "False", 2, 12, "False", "False", "False", 10100, 4, 246319, 0, 100, 373, 1],
                [207, "看书", 7357, 0, 0, 0, 0, 0, 0, "True", "False", "False", 2, 0, "False", "False", "False", 10200, 2, 246350, 0, 0, 70, 550],
                [296, "认真看书", 8164, 0, 0, 0, 0, 0, 0, "False", "False", "False", 2, 12, "False", "False", "False", 10201, 3, 246400, 0, 0, 70, 720],
                # Internal /cpose row (must be filtered out)
                [218, "改变姿势", 0, 0, 0, 0, 0, 0, 0, "False", "False", "False", 4, 0, "False", "False", "False", 0, 0, 0, 0, 0, 0, 1],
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
            def q_row(qid, name, emote_reward=0, event_icon=1, repeatable=False):
                vals = {c: 0 for c in q_cols}
                vals.update({
                    "#": qid,
                    "Name": name,
                    "IsRepeatable": "True" if repeatable else "False",
                    "HideOfferIcon": "False",
                    "EmoteReward": emote_reward,
                    "EventIconType": event_icon,
                    **{f"OptionalItemIsHQReward{i}": "False" for i in range(5)},
                })
                return [vals[c] for c in q_cols]
            _write_csv(csv_dir / "Quest.csv", q_cols, [
                q_row(66045, "拂晓血盟", 0, event_icon=3),
                q_row(66967, "遗失的挑战笔记", 0, event_icon=8),
                q_row(67114, "\ue0be 天长地久", 0, event_icon=1),
                q_row(67955, "恋人节的祝福", 146, event_icon=8),
            ])
            _write_csv(csv_dir / "Achievement.csv", ["#", "Name", "Description"], [
                [1966, "可靠的队长1", "完成10次分队攻略任务。"],
            ])
            _write_csv(csv_dir / "BannerObtainHintType.csv", ["#", "Text"], [
                [51, "推进“重生之境”的支线任务进度后解锁获取条件"],
            ])
            _write_csv(csv_dir / "BannerCondition.csv", [
                "#", "UnlockType1", "UnlockCriteria10", "UnlockType2", "UnlockCriteria2",
                "PrerequisiteType", "Prerequisite", "UnlockHint",
            ], [
                [28, 5, 113, 2, 67114, 1, 66045, 0],
                [116, 5, 158, 11, 1966, 1, 66967, 51],
                [200, 5, 146, 6, 21307, 0, 0, 0],
            ])

            manifest = db_data.build(csv_dir, data_dir, commit="1" * 40)
            self.assertEqual(manifest["files"]["database"]["emotes"], 8)

            db_path = data_dir / "icexiv.sqlite"
            conn = sqlite3.connect(db_path)
            try:
                schema_ver = conn.execute("SELECT value FROM meta WHERE key = 'schema_version'").fetchone()[0]
                self.assertEqual(schema_ver, "8")

                ids = [r[0] for r in conn.execute("SELECT id FROM emotes ORDER BY id").fetchall()]
                self.assertEqual(ids, [1, 68, 113, 146, 151, 158, 207, 296])

                # Duplicate ShortAlias == Alias should be collapsed to empty string
                zh, zh_short, en, en_short = conn.execute(
                    "SELECT cmd_zh, cmd_zh_short, cmd_en, cmd_en_short FROM emotes WHERE id = 68"
                ).fetchone()
                self.assertEqual((zh, zh_short, en, en_short), ("/平常", "", "/straightface", "/straight"))

                # Companion variant #147 attached to #146
                var_json = conn.execute("SELECT variants_json FROM emotes WHERE id = 146").fetchone()[0]
                variants = json.loads(var_json)
                self.assertEqual(len(variants), 1)
                self.assertEqual(variants[0]["emote"], 147)

                # Achievement source on #158
                src_158 = conn.execute(
                    "SELECT kind, target_id, meta_json FROM emote_sources WHERE emote_id = 158"
                ).fetchall()
                self.assertEqual(len(src_158), 1)
                self.assertEqual(src_158[0][:2], ("achievement", 1966))
                meta_158 = json.loads(src_158[0][2])
                self.assertEqual(meta_158["name"], "可靠的队长1")
                self.assertEqual(meta_158["prereqQuest"], 66967)

                # BannerCondition quest source on #113
                src_113 = conn.execute(
                    "SELECT kind, target_id, meta_json FROM emote_sources WHERE emote_id = 113"
                ).fetchall()
                self.assertEqual(src_113[0][:2], ("quest", 67114))

                # 1:N textbook #30111 maps to both #207 and #296
                book_emotes = [
                    r[0]
                    for r in conn.execute(
                        "SELECT emote_id FROM emote_sources WHERE kind = 'item' AND target_id = 30111 ORDER BY emote_id"
                    ).fetchall()
                ]
                self.assertEqual(book_emotes, [207, 296])

                # Dual source (item + quest + banner_hint) on #146
                kinds_146 = {
                    r[0]
                    for r in conn.execute("SELECT kind FROM emote_sources WHERE emote_id = 146").fetchall()
                }
                self.assertEqual(kinds_146, {"item", "quest", "banner_hint"})
            finally:
                conn.close()

            # Stage 2 prepare_emotes
            prepare(data_dir, root=root)
            prep = prepared_emotes(root=root, data_dir=data_dir)
            self.assertIsNotNone(prep)
            self.assertEqual(prep["count"], 8)
            asset_dir = root / "static" / prep["assetPath"]
            idx = json.loads((asset_dir / "index.json").read_text(encoding="utf-8"))
            flt = json.loads((asset_dir / "filters.json").read_text(encoding="utf-8"))
            self.assertEqual(len(idx), 8)
            self.assertEqual(flt["counts"]["total"], 8)
            self.assertEqual(flt["counts"]["default"], 2)
            self.assertEqual(flt["counts"]["item"], 3)
            self.assertEqual(flt["counts"]["quest"], 2)
            self.assertEqual(flt["counts"]["achievement"], 1)
            self.assertEqual(flt["counts"]["other"], 1)
            self.assertIn("versionOrder", flt)
            self.assertIn("versions", flt)
            self.assertIn("expansions", flt)
            by_id = {row[0]: row for row in idx}
            # #207 native 550 -> '5.5', #296 native 720 -> '7.2', #113 non-seasonal exp=0 -> '2.x', #1 default -> '5.5 以前'
            self.assertEqual(by_id[207][12], "5.5")
            self.assertEqual(by_id[296][12], "7.2")
            self.assertEqual(by_id[113][12], "2.x")
            self.assertEqual(by_id[1][12], "5.5 以前")

            # Compact primary source metadata on index rows (PUA prefix cleaned from quest names, game icon keys attached)
            self.assertEqual(len(by_id[1]), 13)
            self.assertEqual(len(by_id[151]), 13)
            self.assertEqual(by_id[207][13], {"i": [30111, "演技教材·看书", 26435]})
            self.assertEqual(by_id[113][13], {"q": [67114, "天长地久", "side"]})
            self.assertEqual(by_id[146][13], {"i": [21307, "演技教材·表达爱意", 26435], "q": [67955, "恋人节的祝福", "feature"]})
            self.assertEqual(by_id[158][13], {"a": [1966, "可靠的队长1", "完成10次分队攻略任务。", "510"]})

    def test_emote_source_icon_resolvers(self):
        from scripts.emote_data import resolve_achievement_icon, resolve_quest_icon

        self.assertEqual(resolve_quest_icon(3, 0), "msq")
        self.assertEqual(resolve_quest_icon(8, 0), "feature")
        self.assertEqual(resolve_quest_icon(10, 0), "feature")
        self.assertEqual(resolve_quest_icon(8, 1), "feature-repeat")
        self.assertEqual(resolve_quest_icon(1, 0), "side")
        self.assertEqual(resolve_quest_icon(1, 1), "side-repeat")
        self.assertEqual(resolve_quest_icon(0, 0), "side")

        self.assertEqual(resolve_achievement_icon(1966), "510")
        self.assertEqual(resolve_achievement_icon(9999), "default")

    def test_emote_version_resolution_and_ordering(self):
        from scripts.emote_data import (
            emote_version_major,
            emote_version_sort_key,
            resolve_emote_version,
        )

        # Native Emote.Patch > 1 always wins
        self.assertEqual(resolve_emote_version(755, ["5.1"], True, [0]), ("7.55", "native"))
        self.assertEqual(resolve_emote_version(550, [], False, []), ("5.5", "native"))

        # Pure textbook emote reuses pre-5.5 item patch (ignoring 1.x anomalies and >=5.5 reruns)
        self.assertEqual(resolve_emote_version(1, ["5.21"], False, []), ("5.21", "item"))
        self.assertEqual(resolve_emote_version(1, ["4.45 及以前"], False, []), ("4.45 及以前", "item"))
        self.assertEqual(resolve_emote_version(1, ["1.x（具体版本未知）"], False, []), ("5.5 以前", "fallback"))
        self.assertEqual(resolve_emote_version(1, ["6.1"], False, []), ("5.5 以前", "fallback"))

        # Seasonal quest + rerun item must NOT use the later rerun item patch
        self.assertEqual(resolve_emote_version(1, ["5.0"], True, []), ("5.5 以前", "fallback"))

        # Non-seasonal quest without item maps cleanly to expansion bucket
        self.assertEqual(resolve_emote_version(1, [], True, [2]), ("4.x", "quest"))
        self.assertEqual(resolve_emote_version(1, [], True, [0]), ("2.x", "quest"))

        # Semantic chronological ordering
        labels = ["5.5 以前", "2.x", "3.x", "3.0", "4.45 及以前", "4.45", "5.5", "7.2", "7.21", "7.25", "7.5", "7.51", "7.55"]
        self.assertEqual(sorted(labels, key=emote_version_sort_key), labels)
        self.assertEqual(emote_version_major("7.55"), "7")
        self.assertEqual(emote_version_major("3.x"), "3")
        self.assertEqual(emote_version_major("5.5 以前"), "")


class ExportActionAssetsTests(unittest.TestCase):
    def test_face_base_and_weapon_detection(self):
        from scripts.export_action_assets import (
            FLAG_DRAWS_WEAPON,
            FLAG_SHEATHES_WEAPON,
            actor_face_set,
            default_weapon_for_emote,
            human_face_file_base,
            _fixup_bundle_skeletons,
        )

        self.assertEqual(human_face_file_base(1401), 1)
        self.assertEqual(human_face_file_base(301), 101)
        self.assertEqual(human_face_file_base(401), 101)
        self.assertEqual(human_face_file_base(1601), 5)
        self.assertEqual(actor_face_set(301, [1, 0, 1, 50, 2, 2]), 103)
        self.assertEqual(actor_face_set(1601, [7, 1, 1, 50, 13, 1]), 6)

        w = default_weapon_for_emote(FLAG_DRAWS_WEAPON, [[1, "emote/battle02", 0]])
        self.assertIsNotNone(w)
        self.assertEqual(w["style"], "bt_swd_sld")
        self.assertIsNotNone(default_weapon_for_emote(FLAG_SHEATHES_WEAPON, [[2, "event/event_bt_deactive", 0]]))
        self.assertIsNone(default_weapon_for_emote(0, [[3, "emote/loop_emot11_loop", 0]]))

        bundle = {
            "sklb": "chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb",
            "paps": {
                "cbem_sp23": "chara/human/c0801/animation/a0001/bt_common/emote_sp/sp23.pap",
                "cfxf_smile": "chara/human/c1401/animation/f0003/nonresident/smile.pap",
            },
            "papLayers": {"cfxf_smile": "face"},
            "papSkeletons": {
                "cbem_sp23": "chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb",
                "cfxf_smile": "chara/human/c1401/skeleton/face/f0003/skl_c1401f0003.sklb",
            },
            "files": {},
        }
        _fixup_bundle_skeletons(bundle)
        self.assertEqual(
            bundle["papSkeletons"]["cbem_sp23"],
            "chara/human/c0801/skeleton/base/b0001/skl_c0801b0001.sklb",
        )
        self.assertEqual(
            bundle["papSkeletons"]["cfxf_smile"],
            "chara/human/c1401/skeleton/face/f0003/skl_c1401f0003.sklb",
        )
        self.assertIn("chara/human/c0801/skeleton/base/b0001/skl_c0801b0001.sklb", bundle["files"])

    def test_plt_parser_resolves_human_redirect(self):
        import struct
        from scripts.export_action_assets import PapLoadTable

        # Minimal PLT with 1 entry ("bt_common", "emote_sp/sp23") redirecting c1401 -> c0801
        entry_count = 1
        skel_count = 1
        skel_start = 16 + entry_count * 12
        redir_start = skel_start + skel_count * 0xA8
        styles = b"bt_common\0"
        paps = b"emote_sp/sp23\0"
        style_off = redir_start + 4 * 8
        pap_off = style_off + len(styles)
        buf = bytearray(pap_off + len(paps))
        struct.pack_into("<HHII", buf, 0, entry_count, skel_count, 0, 0)
        struct.pack_into("<II", buf, 8, style_off, pap_off)
        struct.pack_into("<III", buf, 16, 0, 0, 0)
        struct.pack_into("<IHH", buf, skel_start, 1401, 1, 0)
        struct.pack_into("<I", buf, skel_start + 8, 1)  # bit 0 set
        struct.pack_into("<IHH", buf, redir_start, 801, 1, 0)
        buf[style_off:style_off + len(styles)] = styles
        buf[pap_off:pap_off + len(paps)] = paps

        plt = PapLoadTable(bytes(buf))
        self.assertEqual(plt.resolve(1401, "bt_common", "emote_sp/sp23"), (801, "bt_common", True))
        self.assertEqual(plt.resolve(101, "bt_common", "emote_sp/sp23"), (101, "bt_common", False))


if __name__ == "__main__":
    unittest.main()
