import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from scripts.export_loader import write_json
from scripts.quest_data import ATLAS_WIDTH, build_quest_atlas, prepare_quests


class QuestAtlasTest(unittest.TestCase):
    def test_prepare_emits_complete_deterministic_graph(self):
        conn = sqlite3.connect(":memory:")
        conn.execute(
            """
            CREATE TABLE quests (
              id INTEGER PRIMARY KEY, name TEXT NOT NULL, section TEXT NOT NULL,
              category INTEGER NOT NULL, genre INTEGER NOT NULL, level INTEGER NOT NULL,
              expansion INTEGER NOT NULL, place INTEGER NOT NULL, sort INTEGER NOT NULL,
              event_icon INTEGER NOT NULL DEFAULT 0, rewards_json TEXT NOT NULL,
              series_slug TEXT NOT NULL, series_index INTEGER NOT NULL DEFAULT 0,
              prev_json TEXT NOT NULL, next_json TEXT NOT NULL, lock_json TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE quest_series (
              slug TEXT PRIMARY KEY, name TEXT NOT NULL, section TEXT NOT NULL, total INTEGER NOT NULL
            )
            """
        )
        conn.executemany(
            "INSERT INTO quest_series VALUES (?, ?, ?, ?)",
            [("s1", "主线系列", "main", 2), ("s2", "支线系列", "side", 2)],
        )
        rows = [
            (1, "起点", "main", 1, 1, 1, 0, 1, 1, "s1", 0, "[]", "[2]", "[]"),
            (2, "抵达", "main", 1, 1, 2, 0, 1, 2, "s1", 1, "[1]", "[]", "[]"),
            (3, "支线起点", "side", 2, 2, 3, 1, 1, 1, "s2", 0, "[]", "[4]", "[]"),
            (4, "支线终点", "side", 2, 2, 4, 1, 1, 2, "s2", 1, "[3]", "[]", "[1]"),
            (5, "未分类任务", "unknown", 0, 0, 1, 0, 1, 1, "c0", 0, "[]", "[]", "[]"),
        ]
        for row in rows:
            conn.execute(
                """
                INSERT INTO quests (
                  id, name, section, category, genre, level, expansion, place, sort,
                  rewards_json, series_slug, series_index, prev_json, next_json, lock_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (*row[:9], json.dumps({"gil": 0, "exp": 0}), *row[9:]),
            )
        lookups = {
            "expansions": {"0": "重生之境", "1": "苍穹之禁城"},
            "quest_categories": {
                "0": {"name": "未分类", "section": "unknown"},
                "1": {"name": "主线任务", "section": "main"},
                "2": {"name": "支线任务", "section": "side"},
            },
            "quest_genres": {
                "0": {"name": "未分类", "category": "0"},
                "1": {"name": "主线系列", "category": "1"},
                "2": {"name": "支线系列", "category": "2"},
            },
            "places": {"1": "测试城市"},
        }

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            asset_path = prepare_quests(
                root=root, conn=conn, lookups=lookups, emit_json=write_json, digest="test-digest",
            )
            assets = root / "static" / asset_path
            graph = json.loads((assets / "graph.json").read_text(encoding="utf-8"))
            index = json.loads((assets / "index.json").read_text(encoding="utf-8"))
            filters = json.loads((assets / "filters.json").read_text(encoding="utf-8"))

        self.assertTrue(asset_path.startswith("generated/quests-"))
        self.assertEqual(len(index), 5)
        self.assertEqual(filters["count"], 5)
        self.assertEqual(graph["meta"]["questCount"], 5)
        self.assertEqual(graph["meta"]["seriesCount"], 2)
        self.assertEqual(graph["meta"]["linkCount"], 3)
        self.assertEqual(len(graph["nodes"]), 5)
        self.assertEqual(len(graph["groups"]), 3)
        self.assertEqual([row[0] for row in graph["nodes"]], [1, 2, 3, 4, 5])
        self.assertEqual([row[3] for row in graph["sections"]], [2, 0, 2, 0, 0, 0, 0, 1])
        self.assertEqual([row[0] for row in graph["versions"]], [0, 1])
        self.assertLess(graph["nodes"][0][11], graph["nodes"][2][11])
        for node in graph["nodes"]:
            self.assertGreaterEqual(node[11], 0)
            self.assertGreaterEqual(node[12], 0)
            self.assertLessEqual(node[11], graph["meta"]["worldWidth"])
            self.assertLessEqual(node[12], graph["meta"]["worldHeight"])
        self.assertTrue(all(0 <= edge[0] < 5 and 0 <= edge[1] < 5 for edge in graph["edges"]))
        self.assertEqual(graph["lookups"]["expansions"], [[0, "重生之境"], [1, "苍穹之禁城"]])
        self.assertEqual(graph, build_quest_atlas(rows, lookups, [
            ("s1", "主线系列", "main", 2), ("s2", "支线系列", "side", 2),
        ]))

    def test_normalized_links_override_legacy_json(self):
        rows = [
            (1, "一", "side", 1, 1, 1, 0, 0, 1, "s1", 0, "[]", "[3]", "[]"),
            (2, "二", "side", 1, 1, 1, 0, 0, 2, "s1", 1, "[]", "[]", "[]"),
            (3, "三", "side", 1, 1, 1, 0, 0, 3, "s1", 2, "[1]", "[]", "[]"),
        ]
        graph = build_quest_atlas(
            rows, {"expansions": {"0": "重生之境"}}, [("s1", "支线", "side", 3)],
            link_rows=[(2, "prev", 1), (3, "lock", 1)],
        )
        self.assertEqual(graph["edges"], [[0, 1, 0], [0, 2, 2]])
        self.assertEqual(graph["groups"][0][8], 1)

    def test_fork_join_keeps_persistent_tracks_without_synthetic_cross_branch_edge(self):
        # Asymmetric nested fork-join (like Stormblood 67986..67997):
        # 1 -> {2 -> 3, 4 -> {5, 6} -> 7 -> 8} -> 9
        rows = [
            (1, "分叉点", "main", 1, 1, 60, 2, 0, 1, "g6", 0, "[]", "[2,4]", "[]", 1, 3),
            (2, "左支一", "main", 1, 1, 60, 2, 0, 2, "g6", 1, "[1]", "[3]", "[]", 1, 3),
            (3, "左支二", "main", 1, 1, 60, 2, 0, 3, "g6", 2, "[2]", "[9]", "[]", 1, 3),
            (4, "右支分叉", "main", 1, 1, 60, 2, 0, 4, "g6", 3, "[1]", "[5,6]", "[]", 1, 3),
            (5, "右子一", "main", 1, 1, 60, 2, 0, 5, "g6", 4, "[4]", "[7]", "[]", 1, 3),
            (6, "右子二", "main", 1, 1, 60, 2, 0, 6, "g6", 5, "[4]", "[7]", "[]", 1, 3),
            (7, "右支汇合", "main", 1, 1, 60, 2, 0, 7, "g6", 6, "[5,6]", "[8]", "[]", 1, 3),
            (8, "右支尾", "main", 1, 1, 60, 2, 0, 8, "g6", 7, "[7]", "[9]", "[]", 1, 3),
            (9, "总汇合", "main", 1, 1, 60, 2, 0, 9, "g6", 8, "[3,8]", "[]", "[]", 1, 3),
        ]
        graph = build_quest_atlas(rows, {"expansions": {"2": "红莲之狂潮"}}, [("g6", "红莲之狂潮", "main", 9)])
        by_id = {row[0]: row for row in graph["nodes"]}
        idx_to_id = [row[0] for row in graph["nodes"]]
        edge_pairs = {(idx_to_id[e[0]], idx_to_id[e[1]]) for e in graph["edges"]}

        # Must NEVER synthesize a fake edge from end of left branch (3) to start of right branch (4)!
        self.assertNotIn((3, 4), edge_pairs)
        # Left branch stays on a dead-straight vertical track!
        self.assertEqual(by_id[2][11], by_id[3][11])
        # Right branch stays on its own persistent track after its internal sub-merge!
        self.assertEqual(by_id[4][11], by_id[7][11])
        self.assertEqual(by_id[7][11], by_id[8][11])
        self.assertNotEqual(by_id[2][11], by_id[4][11])
        # Long waiting edge (3 -> 9) carries straight vertical dummy waypoints along lane x(3).
        edge_3_9 = next(e for e in graph["edges"] if (idx_to_id[e[0]], idx_to_id[e[1]]) == (3, 9))
        self.assertGreaterEqual(len(edge_3_9), 4)
        self.assertEqual(edge_3_9[3][0], by_id[3][11])

    def test_transitive_reduction_drops_redundant_and_shortcut_but_preserves_or(self):
        rows = [
            (1, "前置", "side", 1, 1, 10, 0, 0, 1, "g10", 0, "[]", "[2,3]", "[]", 1, 1),
            (2, "中段", "side", 1, 1, 10, 0, 0, 2, "g10", 1, "[1]", "[3]", "[]", 1, 1),
            (3, "终点", "side", 1, 1, 10, 0, 0, 3, "g10", 2, "[1,2]", "[]", "[]", 1, 1),
            (4, "分支A", "side", 1, 1, 10, 0, 0, 4, "g10", 3, "[]", "[6]", "[]", 1, 1),
            (5, "分支B", "side", 1, 1, 10, 0, 0, 5, "g10", 4, "[]", "[6]", "[]", 1, 1),
            (6, "任选汇合", "side", 1, 1, 10, 0, 0, 6, "g10", 5, "[4,5]", "[]", "[]", 2, 1),
        ]
        graph = build_quest_atlas(rows, {"expansions": {"0": "重生之境"}}, [("g10", "支线", "side", 6)])
        idx_to_id = [row[0] for row in graph["nodes"]]
        edges = {(idx_to_id[e[0]], idx_to_id[e[1]]): e[2] for e in graph["edges"]}
        self.assertNotIn((1, 3), edges)
        self.assertEqual(edges[(1, 2)], 0)
        self.assertEqual(edges[(2, 3)], 0)
        self.assertEqual(edges[(4, 6)], 1)  # EDGE_OR
        self.assertEqual(edges[(5, 6)], 1)  # EDGE_OR

    def test_2d_matrix_columns_order_sections_horizontally(self):
        rows = [
            (1, "主线", "main", 1, 1, 1, 0, 0, 1, "g1", 0, "[]", "[]", "[]"),
            (2, "编年史", "chronicle", 2, 2, 50, 0, 0, 1, "g2", 0, "[]", "[]", "[]"),
            (3, "职业", "job", 3, 3, 30, 0, 0, 1, "g3", 0, "[]", "[]", "[]"),
            (4, "支线", "side", 4, 4, 20, 0, 0, 1, "g4", 0, "[]", "[]", "[]"),
        ]
        graph = build_quest_atlas(rows, {"expansions": {"0": "重生之境"}}, [])
        by_id = {row[0]: row for row in graph["nodes"]}
        self.assertLess(by_id[1][11], by_id[2][11])
        self.assertLess(by_id[2][11], by_id[3][11])
        self.assertLess(by_id[3][11], by_id[4][11])

    def test_main_series_uses_real_dependency_depth(self):
        rows = [
            (1, "一", "main", 1, 1, 1, 0, 0, 1, "main", 0, "[]", "[3]", "[]"),
            (2, "二", "main", 1, 1, 1, 0, 0, 2, "main", 1, "[]", "[4]", "[]"),
            (3, "三", "main", 1, 1, 1, 0, 0, 3, "main", 2, "[1]", "[5]", "[]"),
            (4, "四", "main", 1, 1, 1, 0, 0, 4, "main", 3, "[2]", "[5]", "[]"),
            (5, "五", "main", 1, 1, 1, 0, 0, 5, "main", 4, "[3,4]", "[]", "[]"),
        ]
        graph = build_quest_atlas(rows, {"expansions": {"0": "重生之境"}}, [])
        by_id = {row[0]: row for row in graph["nodes"]}
        self.assertEqual(by_id[1][12], by_id[2][12])
        self.assertEqual(by_id[3][12], by_id[4][12])
        self.assertLess(by_id[1][12], by_id[3][12])
        self.assertLess(by_id[3][12], by_id[5][12])
        self.assertNotEqual(by_id[1][11], by_id[2][11])

    def test_parallel_main_stage_shared_successors_share_a_row(self):
        rows = [
            (1, "海之都与沙之都", "main", 1, 1, 1, 0, 0, 1, "main", 0, "[]", "[99]", "[]"),
            (2, "森之都与沙之都", "main", 1, 1, 1, 0, 0, 2, "main", 1, "[]", "[99]", "[]"),
            (3, "海之都与森之都", "main", 1, 1, 1, 0, 0, 3, "main", 2, "[]", "[99]", "[]"),
        ]
        graph = build_quest_atlas(rows, {"expansions": {"0": "重生之境"}}, [])
        self.assertEqual(len({row[12] for row in graph["nodes"]}), 1)

    def test_category_order_does_not_create_series_links(self):
        rows = [
            (1, "一", "side", 1, 1, 1, 0, 0, 1, "category", 0, "[]", "[]", "[]"),
            (2, "二", "side", 1, 1, 2, 0, 0, 2, "category", 1, "[]", "[]", "[]"),
            (3, "三", "side", 1, 1, 3, 0, 0, 3, "category", 2, "[]", "[]", "[]"),
        ]
        graph = build_quest_atlas(rows, {"expansions": {"0": "重生之境"}}, [])
        self.assertEqual(graph["edges"], [])
        self.assertEqual(graph["meta"]["chainCount"], 0)
        self.assertEqual(graph["groups"][0][8], 0)

    def test_generic_tribal_genres_prefix_category_name(self):
        rows = [
            (1, "人造硝石的盗贼", "beast", 38, 44, 41, 0, 0, 1, "g44", 0, "[]", "[]", "[]"),
            (2, "地灵日常", "beast", 38, 45, 41, 0, 0, 2, "g45", 0, "[]", "[]", "[]"),
            (3, "鸟人剧情", "beast", 40, 48, 41, 0, 0, 1, "g48", 0, "[]", "[4]", "[]"),
            (4, "鸟人日常", "beast", 40, 49, 41, 0, 0, 2, "g49", 0, "[3]", "[]", "[]"),
        ]
        lookups = {
            "expansions": {"0": "重生之境"},
            "quest_categories": {
                "38": {"name": "地灵族任务", "section": "beast"},
                "40": {"name": "鸟人族任务", "section": "beast"},
            },
            "quest_genres": {
                "44": {"name": "剧情任务", "category": "38"},
                "45": {"name": "日常任务", "category": "38"},
                "48": {"name": "剧情任务", "category": "40"},
                "49": {"name": "日常任务", "category": "40"},
            },
        }
        series = [
            ("g44", "剧情任务", "beast", 1),
            ("g45", "日常任务", "beast", 1),
            ("g48", "剧情任务", "beast", 1),
            ("g49", "日常任务", "beast", 1),
        ]
        graph = build_quest_atlas(rows, lookups, series)
        names = sorted(g[1] for g in graph["groups"])
        self.assertEqual(names, ["地灵族任务 · 剧情", "地灵族任务 · 日常", "鸟人族任务"])

    def test_solo_battle_markers_projected_to_nodes(self):
        rows = [
            (70057, "贤者行军行动", "main", 1, 1, 50, 0, 0, 1, "g1", 0, "[]", "[70058]", "[]"),
            (70058, "晓月之终途", "main", 1, 1, 90, 4, 0, 2, "g1", 1, "[70057]", "[65592]", "[]"),
            (65592, "命运的长枪", "job", 2, 2, 24, 0, 0, 1, "g2", 0, "[]", "[]", "[]"),
            (65593, "普通跑腿任务", "side", 3, 3, 10, 0, 0, 1, "c0", 0, "[]", "[]", "[]"),
        ]
        quest_battles = [
            (70057, "里塔提恩强攻战"),
            (70058, "晓月之终途"),
            (65592, ""),
            (65592, ""),
        ]
        graph = build_quest_atlas(
            rows,
            {"expansions": {"0": "重生之境", "4": "晓月之终途"}},
            [("g1", "主线", "main", 2)],
            quest_battle_rows=quest_battles,
        )
        by_id = {row[0]: row for row in graph["nodes"]}
        self.assertEqual(by_id[70057][17], 1)
        self.assertEqual(by_id[70057][18], "里塔提恩强攻战")
        self.assertEqual(by_id[70058][17], 1)
        self.assertEqual(by_id[70058][18], "")
        self.assertEqual(by_id[65592][17], 2)
        self.assertEqual(by_id[65592][18], "")
        self.assertEqual(by_id[65593][17], 0)
        self.assertEqual(by_id[65593][18], "")
        self.assertEqual(graph["meta"]["soloBattleQuestCount"], 3)
        self.assertEqual(graph["meta"]["soloBattleCount"], 4)
        self.assertEqual(graph["duties"], [])


if __name__ == "__main__":
    unittest.main()
