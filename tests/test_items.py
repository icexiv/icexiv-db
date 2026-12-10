import copy
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from scripts import items
from scripts.db_data.schema import IcexivDbWriter


def item_fixture(item_id=1, **values):
    return dict(
        id=item_id, name=f"物品 {item_id}", description="说明", icon=12, category=3,
        searchCategory=4, equipLevel=5, rarity=1, stackSize=99,
        unique=False, untradable=False, hq=True,
    ) | values


def data_fixture(root, records=None, *, recipes=None, stains=None):
    records = [item_fixture()] if records is None else records
    directory = root / "cdn/data"
    directory.mkdir(parents=True, exist_ok=True)
    db_path = directory / "icexiv.sqlite"
    recipes_doc = recipes or {"books": {}, "byResult": {}}
    with IcexivDbWriter(db_path) as db:
        db.set_meta("source_kind", "datamining-cn")
        db.set_meta("source_commit", "0123456789abcdef")
        db.set_meta("game_version", "synthetic")
        db.set_meta("language", "chs")
        db.write_lookup("categories", items._loader.CATEGORIES)
        db.write_lookup("equip_slots", {"15": ["头部", "身体"]})
        db.write_lookup("job_categories", {"1": {"label": "所有职业", "members": ["冒险者"]}})
        db.write_lookup("stains", stains or {})
        db.write_items(records, {})
        db.write_recipes(recipes_doc)
    manifest = {
        "schemaVersion": 3,
        "source": {
            "kind": "datamining-cn",
            "gameVersion": "synthetic",
            "language": "chs",
            "commit": "0123456789abcdef",
            "files": {"Item.csv": "a" * 64},
        },
        "files": {
            "database": {
                "path": "icexiv.sqlite",
                "sha256": items._loader.file_sha256(db_path),
                "bytes": db_path.stat().st_size,
                "items": len(records),
                "recipes": len(recipes_doc["byResult"]),
                "quests": 0,
            },
        },
    }
    items.write_json(directory / "manifest.json", manifest)
    return directory, manifest


class ItemTests(unittest.TestCase):
    def test_manifest_identity_and_database_hash_are_checked(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(items, "ROOT", Path(directory)):
            path, manifest = data_fixture(Path(directory))
            _, db_path, _ = items.open_database(path)
            self.assertTrue(db_path.is_file())
            variants = []
            for key, value in [("gameVersion", ""), ("kind", "other")]:
                invalid = copy.deepcopy(manifest)
                invalid["source"][key] = value
                variants.append(invalid)
            bad_sha = copy.deepcopy(manifest)
            bad_sha["files"]["database"]["sha256"] = "bad"
            variants.extend([bad_sha, manifest | {"schemaVersion": 9}])
            for invalid in variants:
                items.write_json(path / "manifest.json", invalid)
                with self.assertRaises(ValueError):
                    items.open_database(path)

    def test_prepared_search_index_and_canonical_sqlite_match(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(items, "ROOT", Path(directory)):
            root = Path(directory)
            recipes = {
                "books": {"1": [[100, 2, 1]]},
                "byResult": {"2": [[100, "刻木匠", 1, [[3, 2], [4, 1]]]]},
            }
            path, _ = data_fixture(root, [item_fixture(i, icon=12 if i % 2 else 0) for i in range(1, 1003)], recipes=recipes)
            items.prepare(path)
            ids, catalog = items.prepared_catalog()
            assets = root / "static" / catalog["assetPath"]
            index = json.loads((assets / "index.json").read_text())
            self.assertEqual(index[0][3], 12)
            self.assertEqual(index[1][3], 0)
            self.assertEqual(index[1][10], 1)  # item 2 is craftable
            self.assertEqual(index[0][10], 0)
            self.assertEqual(index[0][11], 1)  # rarity
            self.assertEqual(len(ids), 1002)
            self.assertEqual(catalog["pageCount"], 11)
            self.assertFalse((root / "content/.data/icexiv.sqlite").exists())

            conn = sqlite3.connect(path / "icexiv.sqlite")
            try:
                conn.row_factory = sqlite3.Row
                recipe = conn.execute("SELECT * FROM recipes WHERE id = 100").fetchone()
                self.assertEqual((recipe["result_item_id"], recipe["craft"], recipe["yield_count"]), (2, "刻木匠", 1))
                ings = conn.execute(
                    """
                    SELECT item_id, qty, group_id
                    FROM item_relations
                    WHERE kind = 'recipe' AND target_id = 100 AND direction = 'use'
                    ORDER BY pos
                    """
                ).fetchall()
                self.assertEqual([(r["item_id"], r["qty"], r["group_id"]) for r in ings], [(3, 2, 2), (4, 1, 2)])
                book = conn.execute(
                    """
                    SELECT target_id, group_id, qty
                    FROM item_relations
                    WHERE item_id = 1 AND direction = 'use' AND kind = 'recipe_book'
                    """
                ).fetchone()
                self.assertEqual((book["target_id"], book["group_id"], book["qty"]), (100, 2, 1))
            finally:
                conn.close()
            items.write_json(root / "content/.data/prepared.json", {"assetPath": "bad", "exportSha256": "bad"})
            with self.assertRaisesRegex(ValueError, "Stale prepared manifest"):
                items.prepared_catalog()

    def test_preparation_receipt_is_required_and_written_last(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(items, "ROOT", Path(directory)):
            root = Path(directory)
            path, _ = data_fixture(root)
            with self.assertRaisesRegex(ValueError, "prepare before"):
                items.prepared_catalog()
            items.prepare(path)
            with patch.object(items, "write_json", side_effect=OSError("disk full")):
                with self.assertRaisesRegex(OSError, "disk full"):
                    items.prepare(path)
            self.assertFalse((root / "content/.data/prepared.json").exists())
            with self.assertRaisesRegex(ValueError, "prepare before"):
                items.prepared_catalog()

    def test_prepare_consumable_summaries_and_structured_buffs(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(items, "ROOT", Path(directory)):
            root = Path(directory)
            description = (
                "香喷喷的烤鸭肉。\n"
                "打倒敌人时、制作时以及采集时获得的经验增加\n"
                "取得经验值 +3%\n"
                "持续时间 30分\n"
                "（持续时间最多可叠加延长2倍）"
            )
            buff = {
                "type": 846, "duration": 30,
                "stats": [{
                    "name": "力量", "relative": True, "value": 8, "max": 280,
                    "hqValue": 10, "hqMax": 351,
                }],
            }
            path, _ = data_fixture(root, [
                item_fixture(1, category=46, description=description),
                item_fixture(2, category=46, description="说明", consumable=buff),
            ])
            items.prepare(path)
            _, catalog = items.prepared_catalog()
            filters = json.loads((root / "static" / catalog["assetPath"] / "filters.json").read_text())
            self.assertEqual(filters["consumables"]["1"], "取得经验值 +3% · 30分")
            self.assertEqual(filters["consumables"]["2"], "力量 +8% · 30秒")
            self.assertEqual(filters["consumablesHq"]["2"], "力量 +10% · 30秒")


if __name__ == "__main__":
    unittest.main()
