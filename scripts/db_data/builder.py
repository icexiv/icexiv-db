"""Main orchestrator for db-data: traverse Item.csv, dispatch routes, write data/*.json."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import urllib.request

from .csv_io import as_flag, as_int, file_sha256, sha256_bytes, sheet, write_lined_json
from .quests import build_quests
from .routes import resolve_consumable, resolve_orchestrion, resolve_preview, resolve_unlock
from .tables import PORTRAIT_CSVS, build_portraits, build_recipes, load_tables

ROOT = Path(__file__).resolve().parents[2]
SCHEMA_VERSION = 2
DEFAULT_REPO = "thewakingsands/ffxiv-datamining-cn"

USED_CSVS = (
    "Item.csv", "ItemUICategory.csv", "ClassJob.csv", "ClassJobCategory.csv",
    "EquipSlotCategory.csv", "ItemAction.csv", "Recipe.csv", "ItemFood.csv",
    "BaseParam.csv", "Status.csv", "OrchestrionPath.csv", "Emote.csv",
    "ActionTimeline.csv", "Mount.csv", "Companion.csv", "Ornament.csv",
    "ModelChara.csv", "BuddyEquip.csv", "Glasses.csv", "HousingFurniture.csv",
    "HousingYardObject.csv", "CharaMakeCustomize.csv", "Stain.csv",
    "MirageStoreSetItem.csv", "MountSpeed.csv", "EmjVoiceNpc.csv",
    "Quest.csv", "ExVersion.csv", "JournalGenre.csv", "JournalCategory.csv",
    "PlaceName.csv", "ENpcResident.csv", "BeastTribe.csv", "Festival.csv",
    *PORTRAIT_CSVS,
)


def build(
    csv_dir: Path,
    output_dir: Path,
    *,
    commit: str = "",
    game_version: str | None = None,
) -> dict:
    """Build ``data/{manifest,items,recipes,quests}.json`` from a datamining-cn CSV directory."""
    csv_dir = Path(csv_dir)
    output_dir = Path(output_dir)
    item_csv = csv_dir / "Item.csv"
    if not item_csv.is_file():
        raise SystemExit("missing required CSV: Item.csv")

    # 1. Read Item.csv once into sorted records
    raw_by_id: dict[int, dict[str, str]] = {}
    for row in sheet(item_csv):
        key = row.get("#", "")
        if not key or key == "0" or not row.get("Name", "").strip():
            continue
        iid = int(key)
        if iid in raw_by_id:
            raise ValueError(f"Item.csv contains duplicate id {iid}")
        raw_by_id[iid] = row
    if not raw_by_id:
        raise ValueError("Item.csv contained no named rows")
    sorted_ids = sorted(raw_by_id)

    # 2. Load lookup tables from CSVs
    tables = load_tables(csv_dir, ROOT / "scripts/categories.json")

    # 3. Single pass over items: classify unlocks & enrich each item
    portrait_ids: set[int] = set()
    unlock_by_id: dict[int, str] = {}
    for iid in sorted_ids:
        row = raw_by_id[iid]
        action = tables.actions.get(as_int(row, "ItemAction"))
        unlock = resolve_unlock(iid, row, action, tables)
        if unlock:
            unlock_by_id[iid] = unlock
            if unlock == "肖像教材":
                portrait_ids.add(iid)

    portraits_by_id = build_portraits(csv_dir, raw_by_id, tables.actions, portrait_ids)
    recipes_doc = build_recipes(csv_dir, raw_by_id, tables.actions)
    item_names = {str(iid): raw_by_id[iid]["Name"] for iid in sorted_ids}
    quests_doc = build_quests(csv_dir, item_names, commit=commit)

    items: list[dict] = []
    preview_count = 0
    for iid in sorted_ids:
        row = raw_by_id[iid]
        category = as_int(row, "ItemUICategory")
        slot = as_int(row, "EquipSlotCategory")
        action = tables.actions.get(as_int(row, "ItemAction"))

        rec: dict = {
            "id": iid,
            "name": row["Name"],
            "description": row.get("Description", ""),
            "icon": as_int(row, "Icon"),
            "category": category,
            "searchCategory": as_int(row, "ItemSearchCategory"),
            "equipLevel": as_int(row, "Level{Equip}"),
            "rarity": as_int(row, "Rarity"),
            "stackSize": as_int(row, "StackSize"),
            "unique": as_flag(row, "IsUnique"),
            "untradable": as_flag(row, "IsUntradable"),
            "hq": as_flag(row, "CanBeHq"),
        }

        if dye_count := as_int(row, "DyeCount"):
            rec["dyeCount"] = dye_count
        if tables.has_equipment and slot:
            rec["equip"] = {
                "itemLevel": as_int(row, "Level{Item}"),
                "slot": slot,
                "jobCategory": as_int(row, "ClassJobCategory"),
            }
        if consumable := resolve_consumable(category, action, tables):
            rec["consumable"] = consumable
        if unlock := unlock_by_id.get(iid):
            rec["unlock"] = unlock
        if scd := resolve_orchestrion(iid, as_int(row, "AdditionalData"), action, tables):
            rec["orchestrion"] = scd
        if iid in portraits_by_id:
            rec["portrait"] = portraits_by_id[iid]
        if preview := resolve_preview(iid, row, action, tables):
            rec["preview"] = preview
            preview_count += 1

        items.append(rec)

    items_doc = {
        "categories": tables.categories,
        "equipSlots": tables.equip_slots,
        "jobCategories": tables.job_categories,
        "jobMembers": tables.job_members,
        "stains": tables.stains,
        "items": items,
    }

    output_dir.mkdir(parents=True, exist_ok=True)
    items_raw = write_lined_json(output_dir / "items.json", items_doc, list_keys=("items",))
    recipes_raw = write_lined_json(output_dir / "recipes.json", recipes_doc, map_keys=("books", "byResult"))

    market_profile: dict[str, dict] = {}
    for rec in items:
        entry: dict = {"name": rec["name"], "icon": rec["icon"]}
        if rec["hq"]:
            entry["canBeHq"] = True
        market_profile[str(rec["id"])] = entry
    market_path = output_dir / "profiles" / "market.json"
    market_path.parent.mkdir(parents=True, exist_ok=True)
    market_raw = (json.dumps(market_profile, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
    market_tmp = market_path.with_suffix(".json.tmp")
    market_tmp.write_bytes(market_raw)
    market_tmp.replace(market_path)

    files_meta = {
        "items": {"path": "items.json", "sha256": sha256_bytes(items_raw), "bytes": len(items_raw), "count": len(items)},
        "recipes": {"path": "recipes.json", "sha256": sha256_bytes(recipes_raw), "bytes": len(recipes_raw), "count": len(recipes_doc["byResult"])},
    }
    if quests_doc is not None:
        quests_raw = write_lined_json(output_dir / "quests.json", quests_doc, list_keys=("quests",))
        files_meta["quests"] = {
            "path": "quests.json",
            "sha256": sha256_bytes(quests_raw),
            "bytes": len(quests_raw),
            "count": len(quests_doc["quests"]),
        }
    files_meta["market"] = {
        "path": "profiles/market.json",
        "sha256": sha256_bytes(market_raw),
        "bytes": len(market_raw),
        "count": len(market_profile),
    }

    used_csvs = sorted({csv_dir / name for name in USED_CSVS if (csv_dir / name).is_file()})
    manifest = {
        "schemaVersion": SCHEMA_VERSION,
        "source": {
            "kind": "datamining-cn",
            "commit": commit,
            "gameVersion": game_version or (f"datamining-cn@{commit[:7]}" if commit else "datamining-cn@local"),
            "language": "chs",
            "files": {p.name: file_sha256(p) for p in used_csvs},
        },
        "files": files_meta,
    }
    manifest_path = output_dir / "manifest.json"
    tmp = manifest_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(manifest_path)

    print(
        f"db-data: wrote {len(items)} items ({preview_count} with preview specs), "
        f"{len(recipes_doc['byResult'])} craftable results"
        + (f", {len(quests_doc['quests'])} quests" if quests_doc is not None else "")
        + f" -> {output_dir}"
    )
    return manifest


def _resolve_head_commit(repo: str) -> str:
    out = subprocess.check_output(
        ["git", "ls-remote", f"https://github.com/{repo}", "HEAD"],
        text=True,
        timeout=30,
    ).strip()
    commit = out.split()[0]
    if len(commit) != 40:
        raise ValueError(f"Unexpected HEAD commit from {repo}: {out!r}")
    return commit


def fetch(
    output_dir: Path,
    *,
    repo: str = DEFAULT_REPO,
    commit: str | None = None,
    game_version: str | None = None,
) -> dict:
    commit = (commit or "").strip() or _resolve_head_commit(repo)
    url = f"https://codeload.github.com/{repo}/tar.gz/{commit}"
    print(f"Fetching {url} ...")
    with tempfile.TemporaryDirectory(prefix="datamining-cn-") as tmp_str:
        tmp = Path(tmp_str)
        tar_path = tmp / "repo.tar.gz"
        with urllib.request.urlopen(url, timeout=120) as resp, tar_path.open("wb") as out:
            while chunk := resp.read(1 << 20):
                out.write(chunk)
        extract_dir = tmp / "csv"
        extract_dir.mkdir()
        with tarfile.open(tar_path, "r:gz") as tar:
            for member in tar.getmembers():
                parts = Path(member.name).parts
                if len(parts) < 2:
                    continue
                rel = Path(*parts[1:])
                is_top_csv = len(rel.parts) == 1 and rel.suffix == ".csv"
                is_quest_csv = len(rel.parts) >= 2 and rel.parts[0] == "quest" and rel.suffix == ".csv"
                if not (is_top_csv or is_quest_csv) or not member.isfile():
                    continue
                dest = extract_dir / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                if (src := tar.extractfile(member)) is not None:
                    dest.write_bytes(src.read())
        return build(extract_dir, output_dir, commit=commit, game_version=game_version)
