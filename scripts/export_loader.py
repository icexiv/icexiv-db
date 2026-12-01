"""Validate the ``data/`` manifest (produced by ``scripts/db_data.py``) and build shared catalog metadata.

Nothing here reads a game installation, SqPack, CDN, or ``game-assets/manifest.json``.
"""

import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGE_SIZE = 100
ITEM_CHUNK = 1000
QUEST_CHUNK = 500
RECIPE_SHARD = 128
RELATIONS_PER_SHARD = 16
PLACEHOLDER = "/icon-placeholder.svg"
NUMBERS = ["id", "icon", "category", "searchCategory", "equipLevel", "rarity", "stackSize"]
BOOLEANS = ["unique", "untradable", "hq"]
CATEGORIES = json.loads(Path(__file__).with_name("categories.json").read_text(encoding="utf-8"))

# Optional static reference snapshots that affect generated item facets (never 3D asset receipts).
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


def parse_items(records):
    if isinstance(records, (bytes, bytearray, str)):
        parsed = json.loads(records)
        records = parsed["items"] if isinstance(parsed, dict) and "items" in parsed else parsed
    if not isinstance(records, list) or not records:
        raise ValueError("Expected nonempty Item array")
    seen = set()
    for item in records:
        if not isinstance(item, dict):
            raise ValueError("Expected Item object")
        for key in NUMBERS:
            value = item.get(key)
            if type(value) is not int or not 0 <= value <= 0xFFFFFFFF:
                raise ValueError(f"Invalid Item integer: {key}")
        for key in BOOLEANS:
            if type(item.get(key)) is not bool:
                raise ValueError(f"Invalid Item boolean: {key}")
        for key in ["name", "description"]:
            if not isinstance(item.get(key), str):
                raise ValueError(f"Invalid Item text: {key}")
        if item["id"] == 0 or not item["name"].strip():
            raise ValueError("Data must contain named, nonzero Item rows only")
        if item["id"] in seen:
            raise ValueError(f"Duplicate item ID: {item['id']}")
        seen.add(item["id"])
    return sorted(records, key=lambda item: item["id"])


def _check_manifest(manifest):
    if manifest.get("schemaVersion") != 1:
        raise ValueError(f"Unsupported data/manifest.json schemaVersion: {manifest.get('schemaVersion')!r}")
    source = manifest.get("source", {})
    if source.get("kind") != "datamining-cn" or not source.get("gameVersion"):
        raise ValueError("data/manifest.json is missing its source identity")
    files = manifest.get("files", {})
    if "items" not in files or not files["items"].get("sha256"):
        raise ValueError("data/manifest.json is missing items digest")


def load_data(directory, *, root=ROOT):
    """Load and verify ``data/{manifest,items,recipes}.json``.

    Returns ``(manifest, items_doc, recipes_doc, manifest_digest)``.
    """
    directory = Path(directory)
    manifest_bytes = (directory / "manifest.json").read_bytes()
    manifest = json.loads(manifest_bytes)
    _check_manifest(manifest)

    items_meta = manifest["files"]["items"]
    items_bytes = (directory / items_meta["path"]).read_bytes()
    if sha256(items_bytes) != items_meta["sha256"]:
        raise ValueError("data/items.json SHA-256 mismatch")
    items_doc = json.loads(items_bytes)
    records = parse_items(items_doc.get("items"))
    if len(records) != items_meta.get("count"):
        raise ValueError("data/items.json count mismatch")
    items_doc["items"] = records

    recipes_doc = {"books": {}, "byResult": {}}
    recipes_meta = manifest["files"].get("recipes")
    if recipes_meta:
        recipes_bytes = (directory / recipes_meta["path"]).read_bytes()
        if sha256(recipes_bytes) != recipes_meta["sha256"]:
            raise ValueError("data/recipes.json SHA-256 mismatch")
        recipes_doc = json.loads(recipes_bytes)

    return manifest, items_doc, recipes_doc, sha256(manifest_bytes)


def pagination_links(page, total):
    start = max(1, min(page - 2, total - 4))
    visible = sorted({1, total, *range(start, min(start + 5, total + 1))})
    links = []
    for i, n in enumerate(visible):
        if i and n - visible[i - 1] > 2:
            links.append(["…", ""])
        elif i and n - visible[i - 1] == 2:
            links.append([str(n - 1), f"/items/page/{n - 1}.html"])
        path = "/items/index.html" if n == 1 else f"/items/page/{n}.html"
        links.append([str(n), "" if n == page else path])
    return links


def catalog_pages(items, source, categories=None):
    page_count = max(1, (len(items) + PAGE_SIZE - 1) // PAGE_SIZE)
    return [{
        "count": len(items),
        "version": source["gameVersion"],
        "pageSize": PAGE_SIZE,
        "label": f"第 {page} / {page_count} 页",
        "pagination": pagination_links(page, page_count),
        "previous": ("/items/index.html" if page == 2 else
                     f"/items/page/{page - 1}.html" if page > 2 else ""),
        "next": f"/items/page/{page + 1}.html" if page < page_count else "",
        "items": [[str(item["id"]), item["name"], category_name(item, categories), str(item["icon"])]
                  for item in items[(page - 1) * PAGE_SIZE:page * PAGE_SIZE]],
    } for page in range(1, page_count + 1)]


def catalog_metadata(manifest, digest, count, *, root=ROOT):
    """Compute catalog assetPath from data/ + optional reference.json (never game-assets/manifest.json)."""
    payload = b"item-facets-relations-v3\0" + digest.encode()
    for rel in SNAPSHOT_FILES:
        path = root / rel
        if path.exists():
            payload += path.read_bytes()
    return {
        "source": manifest["source"],
        "exportSha256": digest,
        "count": count,
        "pageSize": PAGE_SIZE,
        "chunkSize": ITEM_CHUNK,
        "pageCount": max(1, (count + PAGE_SIZE - 1) // PAGE_SIZE),
        "assetPath": f"generated/{sha256(payload)[:16]}",
    }


def prepared_catalog(*, root=ROOT):
    """Build-time view of ``prepare`` output; reads nothing outside content/.data."""
    private = root / "content/.data"
    catalog_path, receipt_path = private / "catalog.json", private / "prepared.json"
    if not (catalog_path.is_file() and receipt_path.is_file()):
        raise ValueError("Run scripts/items.py prepare before building the site")
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
    if receipt.get("assetPath") != catalog.get("assetPath"):
        raise ValueError("Stale prepared manifest; re-run scripts/items.py prepare")
    item_ids = catalog.pop("items")
    return item_ids, catalog


def prepared_quests(*, root=ROOT):
    path = root / "content/.data/quests/catalog.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else None
