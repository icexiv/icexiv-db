"""Match-based per-item routing: unlock kind, consumable effects, orchestrion, and 3D preview specs."""

from __future__ import annotations

from .csv_io import as_int, pack_model
from .tables import ActionRow, Tables, food_stats

ARMOR_SLOTS = frozenset({3, 4, 5, 7, 8, 9, 10, 11, 12, 15, 16, 18, 19, 20, 21, 22, 23})
WEAPON_SLOTS = frozenset({1, 2, 13, 14})
# Concrete appearances of Minion of Light and the three Grand Company leaders.
COMPANION_FORMS = {67: (68, 69, 70), 71: (72, 73, 74)}
# The four pre-7.0 eyeglass ornaments are paired with the base-color Glasses
# rows of their current facewear styles. See the migration in docs/renderer/routing.
LEGACY_ORNAMENT_GLASSES = {22: 1, 25: 13, 26: 25, 32: 37}


def resolve_unlock(item_id: int, row: dict[str, str], action: ActionRow | None, tables: Tables) -> str | None:
    """Derive the collection label from the action and its linked game tables."""
    if as_int(row, "EquipSlotCategory") or action is None:
        return None
    category = as_int(row, "ItemUICategory")
    match action.kind:
        case 1322:
            return "坐骑"
        case 853:
            return "宠物"
        case 25183:
            return "乐谱"
        case 20086:
            return "面部配饰" if action.data[0] in LEGACY_ORNAMENT_GLASSES else "时尚配饰"
        case 37312:
            return "面部配饰"
        case 2136:
            return "生产秘籍"
        case 4107:
            return "传习录"
        case 29459:
            return "肖像教材"
        case 1013:
            return "鸟甲"
        case 3357:
            return "九宫幻卡"
        case 2633:
            link = action.data[0]
            if link in tables.emotes_by_unlock:
                return "情感动作"
            if item_id in tables.customize:
                return "发型与面妆"
            if link in tables.riding_map_unlocks:
                return "详细地图"
            if link in tables.mahjong_voice_unlocks:
                return "方城声援"
            if row["Name"].startswith("肖像教材"):
                return "肖像教材"
            if category == 81:
                return "宠物"
            if category == 94:
                return "乐谱"
            return "其他解锁"
        case 18083 | 19743 | 43141 | 43142:
            if category == 81:
                return "宠物"
            if category == 94:
                return "乐谱"
            return "其他解锁"
        case _:
            if category == 81:
                return "宠物"
            if category == 94:
                return "乐谱"
            return None


def _restore_entry(name: str, data: tuple[int, ...], data_hq: tuple[int, ...], p_idx: int, m_idx: int) -> dict | None:
    if not (data[p_idx] or data[m_idx]):
        return None
    return {
        "name": name,
        "percent": data[p_idx],
        "max": data[m_idx],
        "hqPercent": data_hq[p_idx],
        "hqMax": data_hq[m_idx],
    }


def resolve_consumable(category: int, action: ActionRow | None, tables: Tables) -> dict | None:
    """Resolve structured food/medicine effects for category 44/46 consumables."""
    if category not in (44, 46) or action is None or not tables.foods:
        return None

    data, data_hq = action.data, action.data_hq
    entry: dict = {"type": action.kind}

    match action.kind:
        case 844 | 845 | 846:
            food = tables.foods.get(data[1])
            if not food:
                return None
            stats = food_stats(food, tables.base_params)
            if not stats and not data[2]:
                return None
            if stats:
                entry["stats"] = stats
            if data[2]:
                entry["duration"] = data[2]
            if action.kind in (844, 845):
                exp = as_int(food, "EXPBonusPercent")
                if exp:
                    entry["exp"] = exp
            return entry
        case 847 | 848:
            name = "体力" if action.kind == 847 else "魔力"
            restore = _restore_entry(name, data, data_hq, 0, 1)
            if not restore:
                return None
            entry["restore"] = [restore]
            return entry
        case 849:
            restore = [
                r for r in (
                    _restore_entry("体力", data, data_hq, 0, 1),
                    _restore_entry("魔力", data, data_hq, 3, 4),
                )
                if r
            ]
            if not restore:
                return None
            entry["restore"] = restore
            return entry
        case 1055:
            if not data[0]:
                return None
            entry["restore"] = [{"name": "采集力", "flat": data[0], "hqFlat": data_hq[0]}]
            return entry
        case 842:
            cures = []
            for value in (data[0], data[1]):
                label = tables.statuses.get(value)
                if label and label not in cures:
                    cures.append(label)
            if not cures:
                return None
            entry["cures"] = cures
            return entry
        case _:
            return None


def resolve_orchestrion(item_id: int, additional: int, action: ActionRow | None, tables: Tables) -> str | None:
    if action is None or action.kind != 25183 or not tables.orchestrion_paths:
        return None
    path = tables.orchestrion_paths.get(additional, "")
    if not path.endswith(".scd"):
        raise ValueError(f"No SCD for orchestrion item {item_id}")
    return path


def _resolve_chara_preview(kind: str, target: int, tables: Tables) -> dict | None:
    mc_ref = tables.chara_links[kind].get(target, 0)
    if kind == "companion" and not mc_ref and target in COMPANION_FORMS:
        forms = []
        for fid in COMPANION_FORMS[target]:
            fref = tables.chara_links[kind].get(fid, 0)
            if fref and fref in tables.model_chara:
                forms.append({"target": fid, "modelChara": tables.model_chara[fref]})
        if forms:
            return {"kind": kind, "target": target, "modelChara": forms[0]["modelChara"], "forms": forms}
    elif mc_ref and mc_ref in tables.model_chara:
        return {"kind": kind, "target": target, "modelChara": tables.model_chara[mc_ref]}
    return None


def resolve_preview(item_id: int, row: dict[str, str], action: ActionRow | None, tables: Tables) -> dict | None:
    """Derive the pure CSV 3D preview start specification for one item."""
    slot = as_int(row, "EquipSlotCategory")
    additional = as_int(row, "AdditionalData")
    main = pack_model(row.get("ModelMain", ""))
    sub = pack_model(row.get("ModelSub", ""))
    action_kind = action.kind if action else 0
    d0 = action.data[0] if action else 0

    # 1. Unlockable emotes & character customization (hairstyle / facepaint)
    if action_kind == 2633 and d0 in tables.emotes_by_unlock:
        return tables.emotes_by_unlock[d0]
    if item_id in tables.customize:
        return tables.customize[item_id]
    if action_kind == 2633 and (d0 in tables.riding_map_unlocks or d0 in tables.mahjong_voice_unlocks):
        return None

    # 2. ItemAction-driven 3D objects (mount / companion / ornament / barding / facewear)
    if action_kind == 37312 or (action_kind == 20086 and d0 in LEGACY_ORNAMENT_GLASSES):
        key = additional if action_kind == 37312 else LEGACY_ORNAMENT_GLASSES[d0]
        if key in tables.glasses:
            model, style = tables.glasses[key]
            return {"kind": "facewear", "glasses": key, "model": str(model), "style": style}
        return None
    match action_kind:
        case 1322:
            if spec := _resolve_chara_preview("mount", d0, tables):
                return spec
        case 853:
            if spec := _resolve_chara_preview("companion", d0, tables):
                return spec
        case 20086:
            if spec := _resolve_chara_preview("ornament", d0, tables):
                return spec
        case 1013:
            parts = tables.bardings.get(d0)
            if parts and any(parts):
                return {"kind": "barding", "target": d0, "parts": parts}

    if as_int(row, "ItemUICategory") == 112:
        members = tables.outfits.get(item_id)
        return {"kind": "outfit", "itemIds": members} if members else None

    # 3. Housing furniture / yard objects (matched by Item ID)
    if item_id in tables.furniture:
        entries = tables.furniture[item_id]
        kind, first_key = entries[0]
        keys = [k for _, k in entries]
        return {"kind": kind, "housingKey": first_key, **({"housingKeys": keys} if len(keys) > 1 else {})}

    # 4. Equipable weapons, armor/accessories, and held props
    if slot in WEAPON_SLOTS and (main or sub):
        spec = {"kind": "weapon", "slot": slot, "modelMain": str(main)}
        if sub:
            spec["modelSub"] = str(sub)
        return spec

    if slot in ARMOR_SLOTS and main:
        spec = {"kind": "equipment", "slot": slot, "modelMain": str(main)}
        if sub:
            spec["modelSub"] = str(sub)
        return spec

    if (main & 0xFFFF) == 9901 and not slot:
        return {"kind": "heldProp", "modelMain": str(main)}

    return None
