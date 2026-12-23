"""Validate cdn/data/manifest.json (schema v3) and read canonical icexiv.sqlite metadata."""

import hashlib
import json
from pathlib import Path
import sqlite3

ROOT = Path(__file__).resolve().parent.parent
PAGE_SIZE = 100
PLACEHOLDER = "/icon-placeholder.svg"
CATEGORIES = json.loads(Path(__file__).with_name("categories.json").read_text(encoding="utf-8"))

SNAPSHOT_FILES = (
    "sources/reference.json",
)


def category_name(item, categories=None):
    table = categories or CATEGORIES
    return table.get(str(item["category"]), [f"类型 #{item['category']}"])[0]


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def sha256(raw):
    return hashlib.sha256(raw).hexdigest()


def file_sha256(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def _check_manifest(manifest):
    if manifest.get("schemaVersion") != 3:
        raise ValueError(f"Unsupported data/manifest.json schemaVersion: {manifest.get('schemaVersion')!r}")
    source = manifest.get("source", {})
    if source.get("kind") != "datamining-cn" or not source.get("gameVersion"):
        raise ValueError("data/manifest.json is missing its source identity")
    files = manifest.get("files", {})
    if "database" not in files or not files["database"].get("sha256"):
        raise ValueError("data/manifest.json is missing database digest")


def open_database(directory):
    """Verify ``manifest.json`` + ``icexiv.sqlite`` SHA-256 and return ``(manifest, db_path, digest)``."""
    directory = Path(directory)
    manifest_bytes = (directory / "manifest.json").read_bytes()
    manifest = json.loads(manifest_bytes)
    _check_manifest(manifest)

    db_meta = manifest["files"]["database"]
    db_path = directory / db_meta["path"]
    if not db_path.is_file():
        raise ValueError(f"Missing database file: {db_path}")
    if file_sha256(db_path) != db_meta["sha256"]:
        raise ValueError("data/icexiv.sqlite SHA-256 mismatch")

    return manifest, db_path, sha256(manifest_bytes)


def load_lookups(conn: sqlite3.Connection) -> dict[str, dict]:
    grouped: dict[str, dict] = {}
    for kind, key, value_json in conn.execute("SELECT kind, id, value_json FROM lookups"):
        grouped.setdefault(kind, {})[key] = json.loads(value_json)
    return grouped


def catalog_metadata(manifest, digest, count, *, root=ROOT):
    """Compute item client assetPath from database manifest + reference.json."""
    payload = b"item-facets-relations-v4\0" + digest.encode()
    for rel in SNAPSHOT_FILES:
        path = root / rel
        if path.exists():
            payload += path.read_bytes()
    return {
        "source": manifest["source"],
        "exportSha256": digest,
        "count": count,
        "pageSize": PAGE_SIZE,
        "pageCount": max(1, (count + PAGE_SIZE - 1) // PAGE_SIZE),
        "assetPath": f"generated/{sha256(payload)[:16]}",
    }


def _resolve_data_dir(root: Path, data_dir: Path | None) -> Path:
    return Path(data_dir) if data_dir is not None else (root / "cdn/data")


def prepared_catalog(*, root=ROOT, data_dir=None):
    """Build-time view of prepared item catalog metadata + canonical icexiv.sqlite."""
    receipt_path = root / "content/.data/prepared.json"
    if not receipt_path.is_file():
        raise ValueError("Run scripts/items.py prepare before building the site")
    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
    db_dir = _resolve_data_dir(root, data_dir)
    manifest, db_path, digest = open_database(db_dir)
    if receipt.get("exportSha256") != digest:
        raise ValueError("Stale prepared manifest; re-run scripts/items.py prepare")

    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        item_ids = [row[0] for row in conn.execute("SELECT id FROM items ORDER BY id").fetchall()]
    finally:
        conn.close()

    expected = catalog_metadata(manifest, digest, len(item_ids), root=root)
    if receipt.get("assetPath") != expected["assetPath"]:
        raise ValueError("Stale prepared manifest; re-run scripts/items.py prepare")
    return item_ids, expected


def prepared_quests(*, root=ROOT, data_dir=None):
    receipt_path = root / "content/.data/prepared.json"
    if not receipt_path.is_file():
        return None
    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
    db_dir = _resolve_data_dir(root, data_dir)
    _, db_path, _ = open_database(db_dir)
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        meta = dict(conn.execute("SELECT key, value FROM meta").fetchall())
        quest_ids = [row[0] for row in conn.execute("SELECT id FROM quests ORDER BY id").fetchall()]
        if not quest_ids:
            return None
        series = conn.execute("SELECT slug, name, total FROM quest_series ORDER BY slug").fetchall()
        return {
            "count": len(quest_ids),
            "pageSize": PAGE_SIZE,
            "pageCount": max(1, (len(quest_ids) + PAGE_SIZE - 1) // PAGE_SIZE),
            "assetPath": receipt.get("questAssetPath", ""),
            "source": json.loads(meta.get("quest_source_json", "{}")),
            "items": quest_ids,
            "series": [list(row) for row in series],
        }
    finally:
        conn.close()


def prepared_npcs(*, root=ROOT, data_dir=None):
    receipt_path = root / "content/.data/prepared.json"
    if not receipt_path.is_file():
        return None
    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
    db_dir = _resolve_data_dir(root, data_dir)
    _, db_path, _ = open_database(db_dir)
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        has_npcs = bool(
            conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'npcs'").fetchone()
        )
        if not has_npcs:
            return None
        npc_ids = [row[0] for row in conn.execute("SELECT id FROM npcs ORDER BY id").fetchall()]
        if not npc_ids:
            return None
        return {
            "count": len(npc_ids),
            "pageSize": PAGE_SIZE,
            "pageCount": max(1, (len(npc_ids) + PAGE_SIZE - 1) // PAGE_SIZE),
            "assetPath": receipt.get("npcAssetPath", ""),
            "items": npc_ids,
        }
    finally:
        conn.close()


def prepared_emotes(*, root=ROOT, data_dir=None):
    receipt_path = root / "content/.data/prepared.json"
    if not receipt_path.is_file():
        return None
    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
    db_dir = _resolve_data_dir(root, data_dir)
    _, db_path, _ = open_database(db_dir)
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        has_emotes = bool(
            conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'emotes'").fetchone()
        )
        if not has_emotes:
            return None
        emote_ids = [
            row[0]
            for row in conn.execute("SELECT id FROM emotes ORDER BY category, sort_order, id").fetchall()
        ]
        if not emote_ids:
            return None
        return {
            "count": len(emote_ids),
            "assetPath": receipt.get("emoteAssetPath", ""),
            "items": emote_ids,
        }
    finally:
        conn.close()


def prepared_leves(*, root=ROOT, data_dir=None):
    receipt_path = root / "content/.data/prepared.json"
    if not receipt_path.is_file():
        return None
    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
    db_dir = _resolve_data_dir(root, data_dir)
    _, db_path, _ = open_database(db_dir)
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        has_leves = bool(
            conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'leves'").fetchone()
        )
        if not has_leves:
            return None
        leve_ids = [
            row[0]
            for row in conn.execute("SELECT id FROM leves ORDER BY level, id").fetchall()
        ]
        if not leve_ids:
            return None
        return {
            "count": len(leve_ids),
            "pageSize": 50,
            "pageCount": max(1, (len(leve_ids) + 50 - 1) // 50),
            "assetPath": receipt.get("leveAssetPath", ""),
            "items": leve_ids,
        }
    finally:
        conn.close()
