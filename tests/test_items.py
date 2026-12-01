import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import items


def item_fixture(item_id=1, **values):
    return dict(
        id=item_id, name=f"物品 {item_id}", description="说明", icon=12, category=3,
        searchCategory=4, equipLevel=5, rarity=1, stackSize=99,
        unique=False, untradable=False, hq=True,
    ) | values


def fixture(records):
    return json.dumps(records, ensure_ascii=False).encode()


def data_fixture(root, records=None, *, recipes=None, stains=None):
    records = [item_fixture()] if records is None else records
    directory = root / "data"
    items_doc = {
        "categories": items._loader.CATEGORIES,
        "equipSlots": {"15": ["头部", "身体"]},
        "jobCategories": {"1": "所有职业"},
        "jobMembers": {"1": ["冒险者"]},
        "stains": stains or {},
        "items": records,
    }
    recipes_doc = recipes or {"books": {}, "byResult": {}}
    items.write_json(directory / "items.json", items_doc)
    items.write_json(directory / "recipes.json", recipes_doc)
    manifest = {
        "schemaVersion": 1,
        "source": {
            "kind": "datamining-cn",
            "gameVersion": "synthetic",
            "language": "chs",
            "commit": "0123456789abcdef",
            "files": {"Item.csv": "a" * 64},
        },
        "files": {
            "items": {
                "path": "items.json",
                "sha256": items.sha256((directory / "items.json").read_bytes()),
                "count": len(records),
            },
            "recipes": {
                "path": "recipes.json",
                "sha256": items.sha256((directory / "recipes.json").read_bytes()),
                "count": len(recipes_doc["byResult"]),
            },
        },
    }
    items.write_json(directory / "manifest.json", manifest)
    return directory, manifest


class ItemTests(unittest.TestCase):
    def test_json_preserves_text_and_sorts_ids(self):
        records = items.parse_items(fixture([item_fixture(2), item_fixture(1, name='<测试>,"物品"', description="一\n二")]))
        self.assertEqual([r["id"] for r in records], [1, 2])
        self.assertEqual(records[0]["description"], "一\n二")
        self.assertEqual(records[0]["name"], '<测试>,"物品"')

    def test_invalid_fields_duplicates_and_filtered_rows_rejected(self):
        for key, value in [("icon", -1), ("icon", 2**32), ("id", True), ("id", 0),
                           ("name", " "), ("hq", 1), ("unique", "false"), ("description", None)]:
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                items.parse_items(fixture([item_fixture(**{key: value})]))
        with self.assertRaisesRegex(ValueError, "Duplicate item ID"):
            items.parse_items(fixture([item_fixture(), item_fixture()]))
        with self.assertRaisesRegex(ValueError, "nonempty"):
            items.parse_items(b"[]")

    def test_manifest_identity_count_and_item_hash_are_checked(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(items, "ROOT", Path(directory)):
            path, manifest = data_fixture(Path(directory))
            self.assertEqual(len(items.load_data(path)[1]["items"]), 1)
            variants = []
            for key, value in [("gameVersion", ""), ("kind", "other")]:
                invalid = copy.deepcopy(manifest)
                invalid["source"][key] = value
                variants.append(invalid)
            bad_count = copy.deepcopy(manifest)
            bad_count["files"]["items"]["count"] = 2
            bad_sha = copy.deepcopy(manifest)
            bad_sha["files"]["items"]["sha256"] = "bad"
            variants.extend([bad_count, bad_sha, manifest | {"schemaVersion": 9}])
            for invalid in variants:
                items.write_json(path / "manifest.json", invalid)
                with self.assertRaises(ValueError):
                    items.load_data(path)

    def test_prepared_rows_and_route_locators_match_across_chunk_and_page_boundaries(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(items, "ROOT", Path(directory)):
            root = Path(directory)
            path, _ = data_fixture(root, [item_fixture(i, icon=12 if i % 2 else 0) for i in range(1, 1003)])
            items.prepare(path)
            ids, catalog = items.prepared_catalog()
            assets = root / "static" / catalog["assetPath"]
            index = json.loads((assets / "index.json").read_text())
            self.assertEqual(index[0][3], 12)
            self.assertEqual(index[1][3], 0)
            records = json.loads((root / "content/.data/items/0.json").read_text())
            pages = json.loads((root / "content/.data/catalog/page-1.json").read_text())
            self.assertEqual(records[0]["icon"], "12")
            self.assertNotIn("iconUrl", records[0])
            self.assertEqual(pages["items"][0][3], "12")
            self.assertEqual(records[0]["kind"], "大斧")
            for pos in [0, 999, 1000, 1001]:
                shard, offset = divmod(pos, catalog["chunkSize"])
                chunks = root / f"content/.data/items/{shard}.json"
                self.assertEqual(json.loads(chunks.read_bytes())[offset]["id"], str(ids[pos]))
            last = root / f"content/.data/catalog/page-{catalog['pageCount']}.json"
            self.assertEqual([row[0] for row in json.loads(last.read_bytes())["items"]], ["1001", "1002"])
            items.write_json(root / "content/.data/prepared.json", {"assetPath": "bad"})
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

    def test_item_record_shape_and_pagination(self):
        record = item_fixture(7)
        self.assertEqual(items.category_name(record), "大斧")
        pages = items.catalog_pages([item_fixture(i) for i in range(1, 102)], {"gameVersion": "test"})
        self.assertEqual(pages[0]["previous"], "")
        self.assertEqual(pages[0]["next"], "/items/page/2.html")
        self.assertEqual(pages[1]["previous"], "/items/index.html")
        self.assertEqual(pages[1]["next"], "")
        self.assertEqual(len(pages[1]["items"]), 1)

    def test_prepare_splits_consumable_descriptions(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(items, "ROOT", Path(directory)):
            root = Path(directory)
            description = (
                "香喷喷的烤鸭肉。\n"
                "打倒敌人时、制作时以及采集时获得的经验增加\n"
                "取得经验值 +3%\n"
                "持续时间 30分\n"
                "（持续时间最多可叠加延长2倍）"
            )
            path, _ = data_fixture(root, [item_fixture(1, category=46, description=description)])
            items.prepare(path)
            record = json.loads((root / "content/.data/items/0.json").read_text())[0]
            self.assertEqual(record["kind"], "食品")
            self.assertEqual(record["flavor"], "香喷喷的烤鸭肉。")
            self.assertEqual(record["duration"], "30分")
            _, catalog = items.prepared_catalog()
            filters = json.loads((root / "static" / catalog["assetPath"] / "filters.json").read_text())
            self.assertEqual(filters["consumables"]["1"], "取得经验值 +3% · 30分")

    def test_prepare_uses_structured_consumable_buffs(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(items, "ROOT", Path(directory)):
            root = Path(directory)
            buff = {
                "type": 846, "duration": 30,
                "stats": [{
                    "name": "力量", "relative": True, "value": 8, "max": 280,
                    "hqValue": 10, "hqMax": 351,
                }],
            }
            path, _ = data_fixture(root, [item_fixture(1, category=46, description="说明", consumable=buff)])
            items.prepare(path)
            record = json.loads((root / "content/.data/items/0.json").read_text())[0]
            self.assertTrue(record["buffsStructured"])
            self.assertTrue(record["buffHasHq"])
            self.assertEqual(record["duration"], "30秒")
            self.assertEqual(record["buffRows"], [["力量", "+8%（上限 280）", "+10%（上限 351）"]])
            self.assertEqual(record["buffSummary"], "力量 +8% · 30秒")
            _, catalog = items.prepared_catalog()
            filters = json.loads((root / "static" / catalog["assetPath"] / "filters.json").read_text())
            self.assertEqual(filters["consumables"]["1"], "力量 +8% · 30秒")
            self.assertEqual(filters["consumablesHq"]["1"], "力量 +10% · 30秒")

if __name__ == "__main__":
    unittest.main()
