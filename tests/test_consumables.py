import csv
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from scripts import db_data


def write_sheet(path, fields, rows):
    with path.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["key"] + [str(index) for index in range(len(fields))])
        writer.writerow([name for name, _ in fields])
        writer.writerow([kind for _, kind in fields])
        writer.writerows(rows)


def action_fields():
    fields = [("#", "int32"), ("Type", "uint16")]
    for slot in range(9):
        fields.append((f"Data[{slot}]", "uint16"))
    for slot in range(9):
        fields.append((f"Data{{HQ}}[{slot}]", "uint16"))
    return fields


def action_row(key, kind, data, data_hq):
    return [key, kind, *data, *data_hq]


def food_fields():
    fields = [("#", "int32"), ("EXPBonus%", "byte")]
    for slot in range(3):
        fields.extend([
            (f"BaseParam[{slot}]", "BaseParam"),
            (f"IsRelative[{slot}]", "bool"),
            (f"Value[{slot}]", "sbyte"),
            (f"Max[{slot}]", "int16"),
            (f"Value{{HQ}}[{slot}]", "sbyte"),
            (f"Max{{HQ}}[{slot}]", "int16"),
        ])
    return fields


def food_row(key, exp, stats):
    row = [key, exp]
    for slot in range(3):
        row.extend(stats[slot] if slot < len(stats) else [0, "False", 0, 0, 0, 0])
    return row


class ConsumableSnapshotTests(unittest.TestCase):
    def test_food_potions_and_cures_share_one_snapshot(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            write_sheet(root / "Item.csv",
                        [("#", "int32"), ("Name", "str"), ("ItemUICategory", "ItemUICategory"),
                         ("ItemAction", "ItemAction")],
                        [[1, "力量药", 44, 10], [2, "恢复药", 44, 11], [3, "解毒药", 44, 12]])
            write_sheet(root / "ItemAction.csv", action_fields(), [
                action_row(10, 846, [0, 1, 30] + [0] * 6, [0, 1, 30] + [0] * 6),
                action_row(11, 847, [32, 160] + [0] * 7, [40, 200] + [0] * 7),
                action_row(12, 842, [18, 275] + [0] * 7, [18, 275] + [0] * 7),
            ])
            write_sheet(root / "ItemFood.csv", food_fields(), [
                food_row(1, 0, [[1, "True", 8, 280, 10, 351]]),
            ])
            write_sheet(root / "BaseParam.csv", [("#", "int32"), ("Name", "str")],
                        [[1, "力量"]])
            write_sheet(root / "Status.csv", [("#", "int32"), ("Name", "str")],
                        [[18, "中毒"], [275, "中毒"]])
            out_dir = root / "out"
            db_data.build(root, out_dir)
            conn = sqlite3.connect(out_dir / "icexiv.sqlite")
            try:
                items = {
                    iid: json.loads(raw)
                    for iid, raw in conn.execute("SELECT id, consumable_json FROM items WHERE consumable_json IS NOT NULL")
                }
            finally:
                conn.close()
            self.assertEqual(items[1]["stats"], [{
                "name": "力量", "relative": True, "value": 8, "max": 280,
                "hqValue": 10, "hqMax": 351,
            }])
            self.assertEqual(items[1]["duration"], 30)
            self.assertEqual(items[2]["restore"], [{
                "name": "体力", "percent": 32, "max": 160, "hqPercent": 40, "hqMax": 200,
            }])
            self.assertEqual(items[3]["cures"], ["中毒"])


if __name__ == "__main__":
    unittest.main()
