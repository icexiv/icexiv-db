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
        finally:
            conn.close()

    def test_source_shape(self):
        self.assertEqual(self.source["language"], "chs")
        self.assertEqual(self.source["tailOffset"], 128)
        self.assertGreaterEqual(self.source["count"], 5300)
        self.assertEqual(len(self.quests), self.source["count"])
        self.assertGreater(self.source["textCount"], 5000)

    def test_chinese_fields_are_read(self):
        quest = self.quests[67140]
        self.assertEqual(quest["name"], "搜寻伊塞勒")
        self.assertEqual(quest["genre"], 3)
        self.assertEqual(quest["place"], 62)
        self.assertEqual(quest["sort"], 25)
        rewards = json.loads(quest["rewards_json"])
        self.assertEqual(rewards["gil"], 753)
        self.assertEqual(rewards["items"], [[10074, 1]])
        self.assertGreater(len(json.loads(quest["steps_json"])), 3)

    def test_rewards_and_series_links(self):
        quest = self.quests[70126]
        self.assertEqual(quest["genre"], 244)
        self.assertEqual(quest["place"], 53)
        self.assertEqual(quest["sort"], 221)
        rewards = json.loads(quest["rewards_json"])
        self.assertEqual(rewards["gil"], 679)
        self.assertEqual(rewards["items"], [[36857, 1]])

    def test_labels_resolve(self):
        for quest in self.quests.values():
            if quest["genre"]:
                self.assertIn(str(quest["genre"]), self.genres)
            if quest["place"]:
                self.assertIn(str(quest["place"]), self.places)
            self.assertGreaterEqual(quest["sort"], 0)


if __name__ == "__main__":
    unittest.main()
