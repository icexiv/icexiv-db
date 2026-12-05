import json
from pathlib import Path
import sqlite3
import unittest

ROOT = Path(__file__).resolve().parents[1]


class QuestSnapshotTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        conn = sqlite3.connect(f"file:{ROOT / 'cdn/data/icexiv.sqlite'}?mode=ro", uri=True)
        conn.row_factory = sqlite3.Row
        try:
            meta = dict(conn.execute("SELECT key, value FROM meta").fetchall())
            cls.source = json.loads(meta["quest_source_json"])
            cls.quests = {row["id"]: dict(row) for row in conn.execute("SELECT * FROM quests")}
            cls.genres = {
                k: json.loads(v)
                for k, v in conn.execute("SELECT id, value_json FROM lookups WHERE kind = 'quest_genres'")
            }
            cls.places = {
                k: json.loads(v)
                for k, v in conn.execute("SELECT id, value_json FROM lookups WHERE kind = 'places'")
            }
            tables = {
                row[0]
                for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
            }
            cls.has_v2 = "item_relations" in tables and "quest_links" in tables
            cls.quest_relations: dict[int, list[dict]] = {}
            cls.link_count = 0
            if cls.has_v2:
                for row in conn.execute(
                    """
                    SELECT target_id, direction, role, item_id, qty, hq, meta_json
                    FROM item_relations
                    WHERE kind = 'quest'
                    ORDER BY target_id, direction, pos
                    """
                ):
                    cls.quest_relations.setdefault(row["target_id"], []).append(dict(row))
                cls.link_count = conn.execute("SELECT COUNT(*) FROM quest_links").fetchone()[0]
        finally:
            conn.close()

    def test_source_shape(self):
        self.assertEqual(self.source["language"], "chs")
        self.assertEqual(self.source["tailOffset"], 128)
        self.assertGreaterEqual(self.source["count"], 5300)
        self.assertEqual(len(self.quests), self.source["count"])
        self.assertGreater(self.source["textCount"], 5000)
        if self.has_v2:
            self.assertEqual(self.source["rewardFormat"], "typed-v2")
            self.assertGreater(self.link_count, 5000)

    def test_chinese_fields_are_read(self):
        quest = self.quests[67140]
        self.assertEqual(quest["name"], "搜寻伊塞勒")
        self.assertEqual(quest["genre"], 3)
        self.assertEqual(quest["place"], 62)
        self.assertEqual(quest["sort"], 25)
        rewards = json.loads(quest["rewards_json"])
        self.assertEqual(rewards["gil"], 753)
        if self.has_v2:
            fixed = [r for r in self.quest_relations.get(67140, []) if r["direction"] == "source" and r["role"] == "fixed"]
            self.assertEqual([(r["item_id"], r["qty"]) for r in fixed], [(10074, 1)])
        else:
            self.assertEqual(rewards["items"], [[10074, 1]])
        self.assertGreater(len(json.loads(quest["steps_json"])), 3)

    def test_rewards_and_series_links(self):
        quest = self.quests[70126]
        self.assertEqual(quest["genre"], 244)
        self.assertEqual(quest["place"], 53)
        self.assertEqual(quest["sort"], 221)
        rewards = json.loads(quest["rewards_json"])
        self.assertEqual(rewards["gil"], 679)
        if self.has_v2:
            fixed = [r for r in self.quest_relations.get(70126, []) if r["direction"] == "source" and r["role"] == "fixed"]
            self.assertEqual([(r["item_id"], r["qty"]) for r in fixed], [(36857, 1)])
        else:
            self.assertEqual(rewards["items"], [[36857, 1]])

    def test_polymorphic_rewards_and_turnins(self):
        if not self.has_v2:
            return
        # 67749 uses QuestClassJobReward row 4 (must NOT be misclassified as Wind Shard item #4).
        q67749 = self.quest_relations.get(67749, [])
        self.assertFalse(any(r["item_id"] == 4 and r["direction"] == "source" for r in q67749))
        self.assertTrue(any(r["role"] == "class_job" and r["direction"] == "source" for r in q67749))
        self.assertTrue(any(r["role"] == "class_job_required" and r["direction"] == "use" for r in q67749))

        # 67826 uses BeastRankBonus row 2 -> item 21080 with 8 tiered quantities (must NOT be Fire Shard #2).
        q67826 = self.quest_relations.get(67826, [])
        self.assertFalse(any(r["item_id"] == 2 and r["direction"] == "source" for r in q67826))
        beast = [r for r in q67826 if r["role"] == "beast_rank" and r["direction"] == "source"]
        self.assertEqual(len(beast), 1)
        self.assertEqual(beast[0]["item_id"], 21080)
        self.assertEqual(json.loads(beast[0]["meta_json"])["quantities"], [1, 1, 1, 2, 2, 2, 3, 3])

        # QuestClassJobSupply turn-ins exist across the snapshot.
        turn_in_count = sum(
            1 for rels in self.quest_relations.values() for r in rels if r["direction"] == "use" and r["role"] == "turn_in"
        )
        self.assertGreater(turn_in_count, 300)

    def test_labels_resolve(self):
        for quest in self.quests.values():
            if quest["genre"]:
                self.assertIn(str(quest["genre"]), self.genres)
            if quest["place"]:
                self.assertIn(str(quest["place"]), self.places)
            self.assertGreaterEqual(quest["sort"], 0)


if __name__ == "__main__":
    unittest.main()
