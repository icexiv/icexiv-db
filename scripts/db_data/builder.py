"""Main orchestrator for db-data: traverse datamining-cn CSVs and build icexiv.sqlite + market profile."""

from __future__ import annotations

import json
from pathlib import Path
import sqlite3
import subprocess
import tarfile
import tempfile
import urllib.request

from .csv_io import as_flag, as_int, file_sha256, sha256_bytes, sheet
from .emotes import build_emotes
from .maps import build_maps
from .npcs import build_npcs, build_triple_triad_relations
from .quests import build_quests
from .routes import resolve_consumable, resolve_orchestrion, resolve_preview, resolve_unlock
from .schema import IcexivDbWriter, compact_json
from .shops import build_shops
from .sources import (
    build_company_crafts,
    build_fishing,
    build_gathering,
    build_leves,
    build_retainer_tasks,
)
from .tables import (
    CRAFT_TYPES,
    PORTRAIT_CSVS,
    build_achievements,
    build_mirage_outfit_relations,
    build_portraits,
    build_recipes,
    load_tables,
)

ROOT = Path(__file__).resolve().parents[2]
SCHEMA_VERSION = 3
DEFAULT_REPO = "thewakingsands/ffxiv-datamining-cn"
DEFAULT_BRANCH = "exd-schema"

USED_CSVS = (
    "Item.csv", "ItemUICategory.csv", "ClassJob.csv", "ClassJobCategory.csv",
    "EquipSlotCategory.csv", "ItemAction.csv", "Recipe.csv", "RecipeLevelTable.csv", "ItemFood.csv",
    "BaseParam.csv", "Status.csv", "OrchestrionPath.csv", "Emote.csv",
    "EmoteCategory.csv", "EmoteMode.csv", "TextCommand.csv", "BannerObtainHintType.csv",
    "ActionTimeline.csv", "Mount.csv", "Companion.csv", "Ornament.csv",
    "ModelChara.csv", "BuddyEquip.csv", "Glasses.csv", "HousingFurniture.csv",
    "HousingYardObject.csv", "CharaMakeCustomize.csv", "Stain.csv",
    "MirageStoreSetItem.csv", "MountSpeed.csv", "EmjVoiceNpc.csv",
    "Quest.csv", "QuestBattle.csv", "QuestClassJobReward.csv", "QuestClassJobSupply.csv", "BeastRankBonus.csv",
    "QuestAcceptAdditionCondition.csv", "ScenarioTree.csv", "QuestChapter.csv", "QuestRedoChapterUI.csv",
    "ExVersion.csv", "JournalGenre.csv", "JournalCategory.csv",
    "PlaceName.csv", "ENpcResident.csv", "ENpcBase.csv", "NpcEquip.csv",
    "Race.csv", "Tribe.csv", "Balloon.csv",
    "TripleTriad.csv", "TripleTriadCard.csv", "TripleTriadCardResident.csv", "TripleTriadCompetition.csv", "TripleTriadRule.csv",
    "Fate.csv",
    "BeastTribe.csv", "BeastReputationRank.csv",
    "GrandCompany.csv", "QuestRewardOther.csv", "Action.csv", "GeneralAction.csv",
    "ContentFinderCondition.csv", "ContentType.csv", "InstanceContent.csv", "TomestonesItem.csv", "Level.csv", "Map.csv", "MapMarker.csv", "Aetheryte.csv", "Festival.csv",
    "ParamGrow.csv", "GilShop.csv", "GilShopItem.csv", "SpecialShop.csv",
    "GCShop.csv", "GCScripShopCategory.csv", "GCScripShopItem.csv", "FccShop.csv",
    "DisposalShop.csv", "DisposalShopItem.csv",
    "CollectablesShop.csv", "CollectablesShopItem.csv", "CollectablesShopItemGroup.csv",
    "CollectablesShopRefine.csv", "CollectablesShopRewardScrip.csv", "CollectablesShopRewardItem.csv",
    "AnimaWeapon5TradeItem.csv", "HWDGathererInspection.csv", "HWDGathererInspectionReward.csv",
    "GatheringItem.csv", "GatheringItemLevelConvertTable.csv",
    "GatheringPointBase.csv", "GatheringPoint.csv", "GatheringPointTransient.csv",
    "GatheringRarePopTimeTable.csv", "ExportedGatheringPoint.csv", "GatheringSubCategory.csv",
    "FishParameter.csv", "FishingSpot.csv", "SpearfishingItem.csv", "SpearfishingNotebook.csv",
    "IKDFishParam.csv", "FishingNoteInfo.csv",
    "RetainerTask.csv", "RetainerTaskNormal.csv", "RetainerTaskParameter.csv",
    "CompanyCraftSequence.csv", "CompanyCraftPart.csv", "CompanyCraftProcess.csv",
    "CompanyCraftSupplyItem.csv", "CompanyCraftDraft.csv", "CompanyCraftDraftCategory.csv",
    "CompanyCraftType.csv",
    "Leve.csv", "LeveRewardItem.csv", "LeveRewardItemGroup.csv", "CraftLeve.csv",
    "LeveAssignmentType.csv", "LeveClient.csv", "LeveVfx.csv", "LeveString.csv",
    "GuildleveAssignment.csv", "Town.csv",
    "GatheringLeve.csv", "GatheringLeveRule.csv", "GatheringLeveRoute.csv",
    "BattleLeve.csv", "BattleLeveRule.csv",
    "CompanyLeve.csv", "CompanyLeveRule.csv",
    "LotteryExchangeShop.csv",
    "InclusionShop.csv", "InclusionShopCategory.csv", "InclusionShopSeries.csv", "FateShop.csv",
    "ArrayEventHandler.csv", "WKSTreasure.csv",
    "TopicSelect.csv", "PreHandler.csv", "CustomTalk.csv", "CustomTalkNestHandlers.csv", "CustomTalkSimpleNest.csv",
    "Achievement.csv", "AchievementCategory.csv", "AchievementKind.csv", "Title.csv",
    "SatisfactionNpc.csv", "DeliveryQuest.csv",
    "GCRankLimsaMaleText.csv", "GCRankGridaniaMaleText.csv", "GCRankUldahMaleText.csv",
    "EventItem.csv", "EObj.csv", "EObjName.csv", "BNpcName.csv",
    "TerritoryType.csv", "LogMessage.csv",
    *PORTRAIT_CSVS,
)


_CRAFT_JOB_INDEX = {name: idx for idx, name in enumerate(CRAFT_TYPES)}
_GC_SEAL_IDS = frozenset((20, 21, 22))
_CORE_CURRENCY_IDS = frozenset((25, 27, 28, 29, 26533, 26807))


def build_market_profile(db_path: Path) -> dict[str, dict]:
    """Project the browser profile for market.icexiv.top directly from canonical icexiv.sqlite.

    Backward compatible with the base `{ name, icon, canBeHq? }` shape while optionally attaching:
      - `c`: `ItemSearchCategory` ID for marketable items
      - `il`: `item_level` for marketable items when > 0 (weapons & armor)
      - `el`: `equip_level` (1..100) for marketable wearable items (`job_category > 0`)
      - `jc`: `ClassJobCategory` ID for marketable wearable items (`job_category > 0`)
      - `ra`: `rarity` for marketable items when > 1 (2=精良/绿, 3=稀有/蓝; 1=普通/白 omitted)
      - `r`: marketable crafting recipes `[id, job(0..7), level, yield, [[matId, qty], ...], stars?]`
      - `s`: source summaries `{ g?, e?, q?, ga?, fi?, rt?, cc?, lv? }` projected from `item_relations`
    """
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        profile: dict[str, dict] = {}
        item_meta: dict[int, tuple[int, int, int, int]] = {}
        marketable_ids: set[int] = set()

        for (
            iid,
            name,
            icon,
            hq,
            untradable,
            search_cat,
            category,
            price_mid,
            item_level,
            equip_level,
            job_category,
            rarity,
        ) in conn.execute(
            """
            SELECT id, name, icon, hq, untradable, search_category, category, price_mid,
                   item_level, equip_level, job_category, rarity
            FROM items
            ORDER BY id
            """
        ):
            entry: dict = {"name": name, "icon": icon}
            if hq:
                entry["canBeHq"] = True
            is_marketable = not untradable and search_cat > 0
            if is_marketable:
                entry["c"] = search_cat
                if item_level and item_level > 0:
                    entry["il"] = item_level
                if job_category and job_category > 0:
                    if equip_level and equip_level > 0:
                        entry["el"] = int(equip_level)
                    entry["jc"] = int(job_category)
                if rarity and rarity > 1:
                    entry["ra"] = rarity
                marketable_ids.add(iid)
            profile[str(iid)] = entry
            item_meta[iid] = (untradable, search_cat, category, price_mid)

        # 1. Recipes for marketable results, with ingredients ordered by `pos`.
        ings_by_recipe: dict[int, list[list[int]]] = {}
        for rid, mat_id, qty in conn.execute(
            """
            SELECT target_id, item_id, qty
            FROM item_relations
            WHERE direction = 'use' AND kind = 'recipe'
            ORDER BY target_id, pos, id
            """
        ):
            ings_by_recipe.setdefault(rid, []).append([mat_id, qty])

        recipe_ingredient_ids: set[int] = set()
        recipes_by_result: dict[int, list[list]] = {}
        for rid, result_id, craft, yield_count, level, stars in conn.execute(
            "SELECT id, result_item_id, craft, yield_count, level, stars FROM recipes ORDER BY id"
        ):
            if result_id not in marketable_ids:
                continue
            job = _CRAFT_JOB_INDEX.get(craft)
            if job is None:
                continue
            ings = ings_by_recipe.get(rid, [])
            for mat_id, _ in ings:
                recipe_ingredient_ids.add(mat_id)
            rec = [rid, job, level, yield_count, ings]
            if stars > 0:
                rec.append(stars)
            recipes_by_result.setdefault(result_id, []).append(rec)

        for iid, recs in recipes_by_result.items():
            profile[str(iid)]["r"] = recs

        # 2. Source summaries for marketable items and ingredients of marketable recipes.
        source_scope = marketable_ids | recipe_ingredient_ids

        # 2a. NPC Gil shops (shop_gil)
        gil_best: dict[int, tuple[int, bool]] = {}
        for iid, shop_unlock, req_json, costs_json in conn.execute(
            """
            SELECT r.item_id, s.unlock_quest, t.req_json, t.costs_json
            FROM item_relations r
            JOIN shop_trades t ON t.id = r.target_id
            JOIN shops s ON s.id = t.shop_id
            WHERE r.direction = 'source' AND r.kind = 'shop_gil'
            """
        ):
            if iid not in source_scope:
                continue
            price = 0
            try:
                costs = json.loads(costs_json)
                if costs and isinstance(costs[0], dict):
                    price = int(costs[0].get("qty") or 0)
            except (ValueError, TypeError):
                price = 0
            if price <= 0:
                price = item_meta.get(iid, (0, 0, 0, 0))[3]
            if price <= 0:
                continue
            restricted = bool(shop_unlock) or bool(req_json and req_json != "{}")
            prev = gil_best.get(iid)
            if prev is None:
                gil_best[iid] = (price, restricted)
            else:
                # Prefer unrestricted access; within same restriction tier prefer lowest price.
                prev_price, prev_restricted = prev
                if prev_restricted and not restricted:
                    gil_best[iid] = (price, False)
                elif prev_restricted == restricted and price < prev_price:
                    gil_best[iid] = (price, restricted)

        # 2b. Single-cost NPC exchanges (shop_exchange)
        raw_exchanges: dict[int, set[tuple[int | str, int, int]]] = {}
        for iid, receives_json, costs_json in conn.execute(
            """
            SELECT r.item_id, t.receives_json, t.costs_json
            FROM item_relations r
            JOIN shop_trades t ON t.id = r.target_id
            WHERE r.direction = 'source' AND r.kind = 'shop_exchange'
            """
        ):
            if iid not in source_scope:
                continue
            try:
                costs = json.loads(costs_json)
                receives = json.loads(receives_json)
            except (ValueError, TypeError):
                continue
            if len(costs) != 1 or not isinstance(costs[0], dict):
                continue
            c = costs[0]
            cqty = int(c.get("qty") or 0)
            if cqty <= 0:
                continue
            cid: int | str = int(c["itemId"]) if c.get("itemId") else str(c.get("currency") or "")
            if not cid:
                continue
            rqty = 1
            for rec in receives:
                if isinstance(rec, dict) and int(rec.get("itemId") or 0) == iid:
                    rqty = max(1, int(rec.get("qty") or 1))
                    break
            raw_exchanges.setdefault(iid, set()).add((cid, cqty, rqty))

        def _exchange_sort_key(entry: tuple[int | str, int, int]) -> tuple[int, str, int, int]:
            cid, cqty, rqty = entry
            if cid == "gc_seal" or cid in _GC_SEAL_IDS:
                prio = 0
            elif cid in _CORE_CURRENCY_IDS:
                prio = 1
            elif cid == "fc_credits":
                prio = 2
            elif isinstance(cid, int):
                untradable, _, category, _ = item_meta.get(cid, (0, 0, 0, 0))
                if category == 100:
                    prio = 2
                elif untradable and category in (61, 63):
                    prio = 3
                else:
                    prio = 4
            else:
                prio = 3
            return (prio, f"{cid:010d}" if isinstance(cid, int) else f"z:{cid}", cqty, rqty)

        exchanges_by_item: dict[int, list[list]] = {}
        for iid, entries in raw_exchanges.items():
            # Collapse identical all-3-faction Grand Company seal trades (20/21/22) into "gc_seal".
            by_pair: dict[tuple[int, int], set[int]] = {}
            for cid, cqty, rqty in entries:
                if isinstance(cid, int) and cid in _GC_SEAL_IDS:
                    by_pair.setdefault((cqty, rqty), set()).add(cid)
            collapsed_pairs = {pair for pair, fids in by_pair.items() if fids == _GC_SEAL_IDS}

            normalized: set[tuple[int | str, int, int]] = set()
            for cid, cqty, rqty in entries:
                if isinstance(cid, int) and cid in _GC_SEAL_IDS and (cqty, rqty) in collapsed_pairs:
                    normalized.add(("gc_seal", cqty, rqty))
                else:
                    normalized.add((cid, cqty, rqty))

            ordered = sorted(normalized, key=_exchange_sort_key)
            exchanges_by_item[iid] = [
                [cid, cqty] if rqty == 1 else [cid, cqty, rqty]
                for cid, cqty, rqty in ordered
            ]

        # 2c. Quest rewards count (quest) & lightweight Phase 2 source presence flags
        quest_counts: dict[int, int] = {}
        for iid, cnt in conn.execute(
            """
            SELECT item_id, COUNT(DISTINCT target_id)
            FROM item_relations
            WHERE direction = 'source' AND kind = 'quest'
            GROUP BY item_id
            """
        ):
            if iid in source_scope and cnt > 0:
                quest_counts[iid] = int(cnt)

        extra_flags: dict[int, set[str]] = {}
        _EXTRA_KIND_CODES = {
            "gathering": "ga",
            "fishing": "fi",
            "retainer": "rt",
            "company_craft": "cc",
            "leve": "lv",
        }
        for iid, kind in conn.execute(
            """
            SELECT DISTINCT item_id, kind
            FROM item_relations
            WHERE direction = 'source'
              AND kind IN ('gathering', 'fishing', 'retainer', 'company_craft', 'leve')
            """
        ):
            if iid in source_scope:
                code = _EXTRA_KIND_CODES.get(kind)
                if code:
                    extra_flags.setdefault(iid, set()).add(code)

        all_source_ids = (
            gil_best.keys() | exchanges_by_item.keys() | quest_counts.keys() | extra_flags.keys()
        )
        for iid in sorted(all_source_ids):
            src: dict = {}
            if iid in gil_best:
                price, restricted = gil_best[iid]
                src["g"] = [price, 1] if restricted else price
            if iid in exchanges_by_item:
                src["e"] = exchanges_by_item[iid]
            if iid in quest_counts:
                src["q"] = quest_counts[iid]
            flags = extra_flags.get(iid)
            if flags:
                for code in ("ga", "fi", "rt", "cc", "lv"):
                    if code in flags:
                        src[code] = 1
            if src:
                profile[str(iid)]["s"] = src

        return profile
    finally:
        conn.close()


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

    valid_item_ids = set(raw_by_id)
    portraits_by_id = build_portraits(csv_dir, raw_by_id, tables.actions, portrait_ids)
    recipes_doc = build_recipes(csv_dir, raw_by_id, tables.actions)
    achievements_doc = build_achievements(csv_dir, valid_item_ids)
    mirage_outfit_relations = build_mirage_outfit_relations(tables.outfits, valid_item_ids)
    item_names = {str(iid): raw_by_id[iid]["Name"] for iid in sorted_ids}
    quests_doc = build_quests(csv_dir, item_names, commit=commit)
    shops_doc = build_shops(csv_dir, raw_by_id)
    shop_npc_ids: set[int] = set()
    shop_source_items: set[int] = set()
    if shops_doc is not None:
        for row in shops_doc.get("shopNpcs", ()):
            if row[1] == "npc":
                shop_npc_ids.add(int(row[2]))
        for rel in shops_doc.get("relations", ()):
            if rel[1] == "source":
                shop_source_items.add(int(rel[0]))
    quest_npc_ids: set[int] = set()
    duty_ids: set[int] = set()
    valid_quest_ids: set[int] = set()
    if quests_doc is not None:
        for q in quests_doc.get("quests", []):
            valid_quest_ids.add(int(q["id"]))
            if q.get("issuer"):
                quest_npc_ids.add(int(q["issuer"]))
            if q.get("target"):
                quest_npc_ids.add(int(q["target"]))
            for t in q.get("turnIns", []):
                meta = t.get("meta")
                if isinstance(meta, dict) and meta.get("npc"):
                    quest_npc_ids.add(int(meta["npc"]))
        for d in quests_doc.get("duties", ()):
            duty_ids.add(int(d["id"]))
    hq_item_ids = {iid for iid, row in raw_by_id.items() if as_flag(row, "CanBeHq")}
    gathering_doc = build_gathering(csv_dir, valid_item_ids, valid_quests=valid_quest_ids or None)
    fishing_doc = build_fishing(csv_dir, valid_item_ids)
    retainer_doc = build_retainer_tasks(csv_dir, valid_item_ids)
    company_crafts_doc = build_company_crafts(csv_dir, valid_item_ids)
    leves_doc = build_leves(
        csv_dir,
        valid_item_ids,
        hq_items=hq_item_ids,
        fishing_spots=fishing_doc["spots"] if fishing_doc is not None else None,
        valid_quests=valid_quest_ids or None,
    )
    leve_npc_ids: set[int] = set()
    if leves_doc is not None:
        for lv in leves_doc.get("leves", ()):
            if lv.get("issuerNpcId"):
                leve_npc_ids.add(int(lv["issuerNpcId"]))
            if lv.get("turninNpcId"):
                leve_npc_ids.add(int(lv["turninNpcId"]))
    npcs_doc = build_npcs(
        csv_dir,
        valid_item_ids,
        shop_npc_ids=shop_npc_ids,
        quest_npc_ids=quest_npc_ids,
        leve_npc_ids=leve_npc_ids,
    )
    ach_source_pairs: set[tuple[int, int]] = set()
    if achievements_doc is not None:
        for rel in achievements_doc.get("relations", ()):
            if rel[1] == "source" and rel[2] == "achievement":
                ach_source_pairs.add((int(rel[0]), int(rel[3])))
    tt_relations_doc = build_triple_triad_relations(
        csv_dir,
        raw_by_id,
        tables.actions,
        npcs_doc,
        duty_ids=duty_ids,
        shop_source_items=shop_source_items,
        ach_source_pairs=ach_source_pairs,
    )
    referenced_map_ids: set[int] = set()
    if shops_doc is not None:
        referenced_map_ids.update(shops_doc.get("mapIds", ()))
    if npcs_doc is not None:
        referenced_map_ids.update(npcs_doc.get("mapIds", ()))
    if gathering_doc is not None:
        referenced_map_ids.update(gathering_doc.get("mapIds", ()))
    if fishing_doc is not None:
        referenced_map_ids.update(fishing_doc.get("mapIds", ()))
    if leves_doc is not None:
        referenced_map_ids.update(leves_doc.get("mapIds", ()))
    if quests_doc is not None:
        for q in quests_doc.get("quests", []):
            ic = q.get("requirements", {}).get("issuerCoord")
            if isinstance(ic, list) and len(ic) >= 4 and int(ic[3]) > 0:
                referenced_map_ids.add(int(ic[3]))
            for td in q.get("todos", []):
                loc = td.get("loc")
                if isinstance(loc, list) and len(loc) >= 4 and int(loc[3]) > 0:
                    referenced_map_ids.add(int(loc[3]))
    maps_doc = build_maps(csv_dir, referenced_map_ids)
    emotes_doc = build_emotes(csv_dir, raw_by_id, tables.actions)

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
            "equipLevel": as_int(row, "LevelEquip"),
            "rarity": as_int(row, "Rarity"),
            "stackSize": as_int(row, "StackSize"),
            "unique": as_flag(row, "IsUnique"),
            "untradable": as_flag(row, "IsUntradable"),
            "hq": as_flag(row, "CanBeHq"),
            "priceMid": as_int(row, "PriceMid"),
            "priceLow": as_int(row, "PriceLow"),
        }

        if dye_count := as_int(row, "DyeCount"):
            rec["dyeCount"] = dye_count
        if tables.has_equipment and slot:
            rec["equip"] = {
                "itemLevel": as_int(row, "LevelItem"),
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
        if mirage_outfit_relations:
            db.write_item_relations(mirage_outfit_relations)
        if achievements_doc is not None:
            db.write_achievements(achievements_doc)
        if quests_doc is not None:
            db.write_quests(quests_doc)
        if shops_doc is not None:
            db.write_shops(shops_doc)
        if npcs_doc is not None:
            db.write_npcs(npcs_doc)
        if tt_relations_doc.get("places"):
            db.write_lookup("places", tt_relations_doc["places"])
        if tt_relations_doc.get("relations"):
            db.write_item_relations(tt_relations_doc["relations"])
        if maps_doc is not None:
            db.write_maps(maps_doc)
        if emotes_doc is not None:
            db.write_emotes(emotes_doc)
        if gathering_doc is not None:
            db.write_gathering(gathering_doc)
        if fishing_doc is not None:
            db.write_fishing(fishing_doc)
        if retainer_doc is not None:
            db.write_retainer_tasks(retainer_doc)
        if company_crafts_doc is not None:
            db.write_company_crafts(company_crafts_doc)
        if leves_doc is not None:
            db.write_leves(leves_doc)

    # Derive the browser profile for market.icexiv.top directly from canonical icexiv.sqlite.
    market_profile = build_market_profile(db_path)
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
            "shops": len(shops_doc["shops"]) if shops_doc is not None else 0,
            "shopTrades": len(shops_doc["trades"]) if shops_doc is not None else 0,
            "npcs": len(npcs_doc["npcs"]) if npcs_doc is not None else 0,
            "achievements": len(achievements_doc["achievements"]) if achievements_doc is not None else 0,
            "emotes": len(emotes_doc["emotes"]) if emotes_doc is not None else 0,
            "gatheringPoints": len(gathering_doc["points"]) if gathering_doc is not None else 0,
            "fishingSpots": len(fishing_doc["spots"]) if fishing_doc is not None else 0,
            "retainerTasks": len(retainer_doc["tasks"]) if retainer_doc is not None else 0,
            "companyCrafts": len(company_crafts_doc["crafts"]) if company_crafts_doc is not None else 0,
            "leves": len(leves_doc["leves"]) if leves_doc is not None else 0,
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
        + (f", {len(shops_doc['shops'])} shops ({len(shops_doc['trades'])} trades)" if shops_doc is not None else "")
        + (f", {len(npcs_doc['npcs'])} npcs" if npcs_doc is not None else "")
        + (f", {len(emotes_doc['emotes'])} emotes" if emotes_doc is not None else "")
        + f" -> {db_path}"
    )
    return manifest


def _resolve_head_commit(repo: str, branch: str = DEFAULT_BRANCH) -> str:
    ref = f"refs/heads/{branch}" if branch else "HEAD"
    out = subprocess.check_output(
        ["git", "ls-remote", f"https://github.com/{repo}", ref],
        text=True,
        timeout=30,
    ).strip()
    commit = out.split()[0]
    if len(commit) != 40:
        raise ValueError(f"Unexpected commit for {repo} {ref}: {out!r}")
    return commit


def fetch(
    output_dir: Path,
    *,
    repo: str = DEFAULT_REPO,
    branch: str = DEFAULT_BRANCH,
    commit: str | None = None,
    game_version: str | None = None,
) -> dict:
    commit = (commit or "").strip() or _resolve_head_commit(repo, branch)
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
