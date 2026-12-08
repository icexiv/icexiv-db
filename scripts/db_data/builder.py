"""Main orchestrator for db-data: traverse datamining-cn CSVs and build icexiv.sqlite + market profile."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import urllib.request

from .csv_io import as_flag, as_int, file_sha256, sha256_bytes, sheet
from .quests import build_quests
from .routes import resolve_consumable, resolve_orchestrion, resolve_preview, resolve_unlock
from .schema import IcexivDbWriter, compact_json
from .tables import PORTRAIT_CSVS, build_portraits, build_recipes, load_tables

ROOT = Path(__file__).resolve().parents[2]
SCHEMA_VERSION = 3
DEFAULT_REPO = "thewakingsands/ffxiv-datamining-cn"

USED_CSVS = (
    "Item.csv", "ItemUICategory.csv", "ClassJob.csv", "ClassJobCategory.csv",
    "EquipSlotCategory.csv", "ItemAction.csv", "Recipe.csv", "ItemFood.csv",
    "BaseParam.csv", "Status.csv", "OrchestrionPath.csv", "Emote.csv",
    "ActionTimeline.csv", "Mount.csv", "Companion.csv", "Ornament.csv",
    "ModelChara.csv", "BuddyEquip.csv", "Glasses.csv", "HousingFurniture.csv",
    "HousingYardObject.csv", "CharaMakeCustomize.csv", "Stain.csv",
    "MirageStoreSetItem.csv", "MountSpeed.csv", "EmjVoiceNpc.csv",
    "Quest.csv", "QuestClassJobReward.csv", "QuestClassJobSupply.csv", "BeastRankBonus.csv",
    "QuestAcceptAdditionCondition.csv", "ScenarioTree.csv", "QuestChapter.csv", "QuestRedoChapterUI.csv",
    "ExVersion.csv", "JournalGenre.csv", "JournalCategory.csv",
    "PlaceName.csv", "ENpcResident.csv", "BeastTribe.csv", "BeastReputationRank.csv",
    "GrandCompany.csv", "QuestRewardOther.csv", "Action.csv", "GeneralAction.csv",
    "ContentFinderCondition.csv", "ContentType.csv", "InstanceContent.csv", "TomestonesItem.csv", "Level.csv", "Map.csv", "Festival.csv",
    "ParamGrow.csv", "GilShop.csv", "SatisfactionNpc.csv", "DeliveryQuest.csv",
    "GCRankLimsaMaleText.csv", "GCRankGridaniaMaleText.csv", "GCRankUldahMaleText.csv",
    "EventItem.csv", "EObjName.csv", "BNpcName.csv",
    "TerritoryType.csv", "LogMessage.csv",
    *PORTRAIT_CSVS,
)


def _same_model_peers(records: list[dict]) -> dict[int, list[int]]:
    """Group equipment/weapon/facewear items that share identical CSV model identity."""
    groups: dict[tuple, list[int]] = {}
    for item in records:
        p = item.get("preview")
        if not p:
            continue
        kind = p.get("kind")
        if kind in ("equipment", "weapon"):
            key = (kind, p.get("slot", 0), p.get("modelMain", ""), p.get("modelSub", ""))
        elif kind == "facewear":
            key = (kind, p.get("model", ""))
        else:
            continue
        groups.setdefault(key, []).append(item["id"])
    return {iid: ids for ids in groups.values() if len(ids) > 1 for iid in ids}


def _build_gear_groups(
    records: list[dict],
    families: list[list],
) -> tuple[dict[int, list[int]], list[tuple[int, str, str, tuple[int, ...]]]]:
    by_id = {item["id"] for item in records}
    peers = _same_model_peers(records)
    family_members: dict[int, list[tuple[str, list[int]]]] = {}
    for name, ids in families:
        for i in ids:
            family_members.setdefault(i, []).append((name, ids))

    group_keys: dict[tuple[str, str, tuple[int, ...]], int] = {}
    groups: list[tuple[int, str, str, tuple[int, ...]]] = []

    def get_group(kind: str, title: str, ids: list[int], current: int) -> int | None:
        members = tuple(j for j in ids if j in by_id)
        if not any(j != current for j in members):
            return None
        identity = (kind, title, members)
        if identity not in group_keys:
            gid = len(groups)
            group_keys[identity] = gid
            groups.append((gid, kind, title, members))
        return group_keys[identity]

    by_item: dict[int, list[int]] = {}
    for item in records:
        i = item["id"]
        found: list[int] = []
        for name, ids in family_members.get(i, []):
            gid = get_group("set", "同套装装备 · " + name, ids, i)
            if gid is not None:
                found.append(gid)
        preview = item.get("preview") or {}
        if preview.get("kind") == "outfit":
            gid = get_group("outfit", "套装成员", preview["itemIds"], i)
            if gid is not None:
                found.append(gid)
        if i in peers:
            gid = get_group("same_model", "同模型装备", peers[i], i)
            if gid is not None:
                found.append(gid)
        if found:
            by_item[i] = found
    return by_item, groups


def build(
    csv_dir: Path,
    output_dir: Path,
    *,
    commit: str = "",
    game_version: str | None = None,
    reference_path: Path | None = None,
) -> dict:
    """Build ``icexiv.sqlite``, ``profiles/market.json`` and ``manifest.json``."""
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

    # 2. Load lookup tables and optional editorial reference snapshot (patch ranges & gear sets)
    tables = load_tables(csv_dir, ROOT / "scripts/categories.json")
    ref_file = reference_path if reference_path is not None else (ROOT / "sources/reference.json")
    reference = json.loads(ref_file.read_bytes()) if ref_file.is_file() else {}
    releases = reference.get("releases", {})
    versions = {
        i: releases["labels"][label]
        for first, last, label in releases.get("ranges", [])
        for i in range(first, last + 1)
    }
    families = reference.get("sets", {}).get("groups", [])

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

    gear_by_item, gear_groups = _build_gear_groups(items, families)
    used_csvs = sorted({csv_dir / name for name in USED_CSVS if (csv_dir / name).is_file()})
    source_files = {p.name: file_sha256(p) for p in used_csvs}
    resolved_version = game_version or (f"datamining-cn@{commit[:7]}" if commit else "datamining-cn@local")

    output_dir.mkdir(parents=True, exist_ok=True)
    db_path = output_dir / "icexiv.sqlite"
    job_category_lookup = {
        k: {"label": label, "members": tables.job_members.get(k, [])}
        for k, label in tables.job_categories.items()
    }
    with IcexivDbWriter(db_path) as db:
        db.set_meta("source_kind", "datamining-cn")
        db.set_meta("source_commit", commit)
        db.set_meta("game_version", resolved_version)
        db.set_meta("language", "chs")
        db.set_meta("source_files_json", compact_json(source_files))
        db.write_lookup("categories", tables.categories)
        db.write_lookup("equip_slots", tables.equip_slots)
        db.write_lookup("job_categories", job_category_lookup)
        db.write_lookup("stains", tables.stains)
        db.write_items(items, versions)
        db.write_recipes(recipes_doc)
        db.write_gear_groups(gear_groups, gear_by_item)
        if quests_doc is not None:
            db.write_quests(quests_doc)

    # Derive the thin browser profile for market.icexiv.top directly from the built dataset.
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

    # Remove legacy multi-JSON outputs if rebuilding in-place.
    for legacy in ("items.json", "recipes.json", "quests.json", "db/item-routes.json"):
        (output_dir / legacy).unlink(missing_ok=True)

    files_meta = {
        "database": {
            "path": "icexiv.sqlite",
            "sha256": file_sha256(db_path),
            "bytes": db_path.stat().st_size,
            "items": len(items),
            "recipes": len(recipes_doc["byResult"]),
            "quests": len(quests_doc["quests"]) if quests_doc is not None else 0,
        },
        "market": {
            "path": "profiles/market.json",
            "sha256": sha256_bytes(market_raw),
            "bytes": len(market_raw),
            "count": len(market_profile),
        },
    }

    manifest = {
        "schemaVersion": SCHEMA_VERSION,
        "source": {
            "kind": "datamining-cn",
            "commit": commit,
            "gameVersion": resolved_version,
            "language": "chs",
            "files": source_files,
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
        + f" -> {db_path}"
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
        manifest = build(extract_dir, output_dir, commit=commit, game_version=game_version)
        import sys
        scripts_dir = str(ROOT / "scripts")
        if scripts_dir not in sys.path:
            sys.path.insert(0, scripts_dir)
        import audit_item_routes
        audit_item_routes.audit(extract_dir, data_dir=output_dir)
        return json.loads((output_dir / "manifest.json").read_text(encoding="utf-8"))
