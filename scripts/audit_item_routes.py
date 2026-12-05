"""Rebuild the DB documentation's full, measured item routing table."""

import argparse
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

from db_data import routes
from db_data.csv_io import as_int, file_sha256, pack_model, sheet
from db_data.tables import load_tables
from item_route_evidence import RouteEvidence

ROOT = Path(__file__).resolve().parents[1]
SHEETS = (
    "Item", "ItemAction", "Emote", "ActionTimeline", "CharaMakeCustomize",
    "Mount", "Companion", "Ornament", "ModelChara", "BuddyEquip", "Glasses",
    "HousingFurniture", "HousingYardObject", "MirageStoreSetItem", "MountSpeed", "TerritoryType",
    "EmjVoiceNpc", "LogMessage", "PlaceName",
)
# Fallback hashes for audit inputs absent from a production manifest.
EXTRA_SHA256 = {
    "ae29be8b21a32329e3356709422427540bf7e364": {
        "EmjVoiceNpc.csv": "85a660055333d1c3aff05a89843aadd883c743fbd409254c484386d6a3a5530b",
        "LogMessage.csv": "08710e404755d5ac2e3101a387fc9c6ac31f0385f6d576a3fd9dfcb7cbb5c00e",
        "MountSpeed.csv": "b794bc11cbc08e85ab95b0ede29d08b092fa61637d66358d4714511718737012",
        "TerritoryType.csv": "713938bc7116bb17df5134729f383995c9aa6d405a5e00115f5cf8fdf0fdd8b0",
    },
}
REVIEW = {
    "missing": "原表有预览目标，当前导出缺少配方。",
    "wrong-kind": "当前配方选了不同的预览分支。",
    "wrong-target": "当前配方中的目标与核对结果有差异。",
    "missing-targets": "已进入正确分支，当前配方遗漏部分关联目标。",
    "extra-targets": "已进入正确分支，当前配方包含额外或重复的目标。",
    "wrong-unlock": "物品的解锁分类与游戏表所记的用途不符。",
    "conflict": "多项原表证据未能确认同一结果，需要复核。",
}


def checked_sheet_hashes(directory, source):
    commit = source["commit"]
    hashes = {}
    for stem in SHEETS:
        name = stem + ".csv"
        expected = source["files"].get(name) or EXTRA_SHA256.get(commit, {}).get(name)
        if not expected:
            # Accept a checkout of any future manifest revision. Resolve through
            # the exact pinned commit even if the input tree has local edits.
            git = subprocess.run(["git", "-C", str(directory), "show", f"{commit}:{name}"],
                                 capture_output=True)
            if git.returncode:
                raise ValueError(f"Need the datamining-cn git checkout at {commit} to verify {name}")
            expected = hashlib.sha256(git.stdout).hexdigest()
        if file_sha256(directory / name) != expected:
            raise ValueError(f"{name}: SHA-256 differs from pinned commit {commit}")
        hashes[name] = expected
    return hashes


def source_fields(raw, action_id, action, item):
    fields = {}
    for key, column in (("slot", "EquipSlotCategory"), ("additional", "AdditionalData")):
        if value := as_int(raw, column):
            fields[key] = value
    for key, column in (("main", "Model{Main}"), ("sub", "Model{Sub}")):
        if value := pack_model(raw.get(column, "")):
            fields[key] = str(value)  # Packed u64 can exceed JavaScript's safe integer range.
    if action_id:
        fields["actionId"] = action_id
        if action:
            fields.update(actionType=action.kind, data0=action.data[0], data1=action.data[1], data2=action.data[2])
    if item and item.get("unlock"):
        fields["unlock"] = item["unlock"]
    return fields


def audit(csv_dir, output, data_dir=None):
    data_dir = Path(data_dir) if data_dir is not None else (ROOT / "cdn/data")
    manifest_path = data_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_bytes())
    source = manifest["source"]
    hashes = checked_sheet_hashes(csv_dir, source)
    catalog = manifest["files"]["items"]
    items_path = data_dir / catalog["path"]
    items_hash = file_sha256(items_path)
    if items_hash != catalog["sha256"]:
        raise ValueError("items.json: SHA-256 differs from manifest.json")
    published = {}
    for item in json.loads(items_path.read_bytes())["items"]:
        if item["id"] in published:
            raise ValueError(f"duplicate items.json ID {item['id']}")
        published[item["id"]] = item
    published_count = len(published)

    tables = load_tables(csv_dir, ROOT / "scripts/categories.json")
    equipment_ids = {key for key, item in published.items() if (item.get("preview") or {}).get("kind") == "equipment"}
    evidence = RouteEvidence(csv_dir, equipment_ids)
    rows = {}
    for raw in sheet(csv_dir / "Item.csv"):
        item_id = as_int(raw, "#")
        if not item_id or not raw["Name"].strip():
            continue
        if item_id in rows:
            raise ValueError(f"duplicate Item.csv ID {item_id}")
        item = published.pop(item_id, None)
        preview = item.get("preview") if item else None
        action_id = as_int(raw, "ItemAction")
        action = tables.actions.get(action_id)
        replay = routes.resolve_preview(item_id, raw, action, tables)
        unlock = routes.resolve_unlock(item_id, raw, action, tables)
        fields = source_fields(raw, action_id, action, item)
        row = {"id": item_id, "name": raw["Name"], "input": fields, "preview": preview, "check": "match"}
        if item is None or replay != preview or unlock != fields.get("unlock"):
            row.update(check="mismatch", expected=replay, expectedUnlock=unlock)
            if item is None:
                row["issue"] = "Item.csv 有此物品，items.json 缺少此 ID。"
        semantic = evidence.check(item_id, raw, action, preview)
        if semantic and "unlock" in semantic["target"] and semantic["status"] == "match":
            if fields.get("unlock") != semantic["target"]["unlock"]:
                semantic["status"] = "wrong-unlock"
        if semantic:
            row["semantic"] = semantic
            if semantic["status"] != "match":
                row["review"] = REVIEW[semantic["status"]]
        rows[item_id] = row

    source_count = len(rows)
    extra_count = len(published)
    for item_id, item in published.items():
        rows[item_id] = {"id": item_id, "name": item["name"], "input": {}, "preview": item.get("preview"),
                         "check": "mismatch", "issue": "items.json 有此物品，Item.csv 缺少对应的有名物品。"}
    ordered = [rows[key] for key in sorted(rows)]
    if not ordered:
        raise ValueError("no items to audit")
    snapshot = {
        "source": {
            "gameVersion": source["gameVersion"], "csvCommit": source["commit"],
            "csvSha256": hashes, "itemsSha256": items_hash, "resolverSha256": file_sha256(Path(routes.__file__)),
            "sourceIds": source_count, "commonIds": published_count - extra_count, "extraIds": extra_count,
        },
        "rows": ordered,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    data = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    payload = data
    if output.suffix == ".gz":
        with tempfile.NamedTemporaryFile(dir=output.parent, delete=False) as tmp:
            name = Path(tmp.name)
            try:
                with gzip.GzipFile(filename="", fileobj=tmp, mode="wb", mtime=0) as gz:
                    gz.write(data)
                tmp.flush()
                name.chmod(0o644)
                name.replace(output)
            finally:
                name.unlink(missing_ok=True)
        payload = output.read_bytes()
    else:
        with tempfile.NamedTemporaryFile(dir=output.parent, delete=False) as tmp:
            name = Path(tmp.name)
            try:
                tmp.write(data)
                tmp.flush()
                name.chmod(0o644)
                name.replace(output)
            finally:
                name.unlink(missing_ok=True)

    try:
        rel = output.resolve().relative_to(data_dir.resolve()).as_posix()
    except ValueError:
        rel = None
    if rel is not None:
        manifest["files"]["itemRoutes"] = {
            "path": rel,
            "sha256": hashlib.sha256(payload).hexdigest(),
            "bytes": len(payload),
            "count": len(ordered),
        }
        tmp_manifest = manifest_path.with_suffix(".json.tmp")
        tmp_manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        tmp_manifest.replace(manifest_path)

    mismatches = sum(row["check"] == "mismatch" for row in ordered)
    statuses = Counter(row["semantic"]["status"] for row in ordered if row.get("semantic"))
    print(f"{len(ordered)} items, {sum(row['preview'] is not None for row in ordered)} previews, "
          f"{mismatches} replay mismatches, {sum(statuses.values())} evidence checks: {dict(statuses)}")
    return int(bool(mismatches or sum(statuses.values()) != statuses["match"]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, epilog="Writes a deterministic JSON snapshot. "
                                     "Exit 1 means the replay or an independent target check differs.")
    parser.add_argument("--csv-dir", required=True, type=Path,
                        help="datamining-cn CSV checkout at the commit in cdn/data/manifest.json")
    parser.add_argument("--data-dir", type=Path, default=ROOT / "cdn/data",
                        help="CDN data directory containing manifest.json and items.json")
    parser.add_argument("--output", type=Path, default=None,
                        help="Output path (defaults to <data-dir>/db/item-routes.json)")
    args = parser.parse_args()
    output = args.output if args.output is not None else (args.data_dir / "db/item-routes.json")
    raise SystemExit(audit(args.csv_dir, output, data_dir=args.data_dir))
