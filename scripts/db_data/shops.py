"""Extract all NPC shop & exchange trade data from ffxiv-datamining-cn CSVs."""

from __future__ import annotations

from collections import defaultdict
from pathlib import Path
import re

from .csv_io import as_flag, as_int, find_col, raw_rows, sheet

# Virtual shop IDs for trade sheets that lack an EventHandler row ID.
ANIMA_SAND_SHOP_ID = 0x7F000001
HWD_INSPECT_SHOP_ID = 0x7F000002

# Canonical NPC IDs for script-driven trade sheets (verified in ENpcResident.csv).
ANIMA_SAND_NPC_ID = 1017108  # 乌兰 (田园郡)
HWD_INSPECT_NPC_ID = 1031693  # 弗洛帕桑 (天穹街)

# Active script-opened SpecialShop / GilShop entries that are opened by server Lua scripts or UI
# rather than static ENpcBase.ENpcData chains. Intentionally excludes test (1769474) and retired
# Astronomy tomestone shops (1770437 / 1770438 / 1770446).
# Each entry: (shop_ids, fallback_shop_name, npc_ids, tab_name).
_SCRIPT_OPENED_SHOP_SPECS: tuple[tuple[tuple[int, ...] | range, str, tuple[int, ...], str], ...] = (
    # 魂武流光水晶兑换 (辛冬妮 · 摩杜纳)
    ((1769635,), "交易流光水晶", (1016289,), "交易流光水晶"),
    # 牙狼联动狼印战绩 (黑衣法师 · 狼狱停船场)
    ((1769743, 1769744), "牙狼联动装备", (1018655,), "牙狼联动装备"),
    # 优雷卡兵武升级 15 职业 (盖罗尔特 · 常风/恒冰/涌火/丰水之地)
    (range(1769820, 1769835), "优雷卡武器升级", (1025047, 1025945, 1026494, 1027118), "优雷卡武器升级"),
    # 优雷卡元素防具与地脉安定器 (调查队的工匠 / 调查队的研究员)
    ((1769928,), "元素防具", (1026496,), "元素防具"),
    ((1769934,), "元素防具+1", (1027123,), "元素防具+1"),
    ((1769935,), "元素防具+2", (1027123,), "元素防具+2"),
    ((1769937,), "地脉安定器", (1027124,), "地脉安定器"),
    # 5.0 暗影之逆焰双色宝石商人 (8 张地图广域交易商，5.0 时期尚无 FateShop 表)
    ((1769957,), "双色宝石交易", (1027998,), "双色宝石交易"),  # 水晶都
    ((1769958,), "双色宝石交易", (1027538,), "双色宝石交易"),  # 游末邦
    ((1769959,), "双色宝石交易", (1027385,), "双色宝石交易"),  # 雷克兰德
    ((1769960,), "双色宝石交易", (1027497,), "双色宝石交易"),  # 珂露西亚岛
    ((1769961,), "双色宝石交易", (1027892,), "双色宝石交易"),  # 安穆·艾兰
    ((1769962,), "双色宝石交易", (1027665,), "双色宝石交易"),  # 伊尔美格
    ((1769963,), "双色宝石交易", (1027709,), "双色宝石交易"),  # 拉凯提卡大森林
    ((1769964,), "双色宝石交易", (1027766,), "双色宝石交易"),  # 黑风海
    # 幻巧叶宗长 (宗长 · 田园郡)
    ((1770282,), "幻巧叶兑换", (1033921,), "幻巧叶兑换"),
    # 无人岛系列商店 (贸易小员 · 无名岛)
    (
        (1770601, 1770602, 1770603, 1770604, 1770643, 1770659, 1770660, 1770662, 1770709, 1770723, 1770734),
        "无人岛贸易兑换",
        (1043463,),
        "无人岛贸易兑换",
    ),
    # PvP 表彰水晶兑换改良型地狱犬武器 (表彰水晶交易员 · 狼狱停船场)
    ((1770684,), "表彰水晶兑换", (1043099,), "表彰水晶兑换"),
    # 宇宙探索工具复制品 (研明威 · 憧憬湾/法恩娜/俄匊斯/奥克塞西亚)
    ((1770975,), "宇宙工具复制品", (1052583, 1052629, 1052647, 1056821), "宇宙工具复制品"),
    # 15 个住宅区房产证书 UI 商店
    ((262434, 262435, 262436), "海雾村房产证书", (), ""),
    ((262437, 262438, 262439), "薰衣草苗圃房产证书", (), ""),
    ((262440, 262441, 262442), "高脚孤丘房产证书", (), ""),
    ((262668, 262669, 262670), "白银乡房产证书", (), ""),
    ((263046, 263047, 263048), "穹顶皓天房产证书", (), ""),
    # 永结同心典礼商店 (典礼商人 · 黑衣森林东部林区)
    ((262486,), "永结同心典礼商店", (1009762,), "永结同心典礼商店"),
    # 多玛町人地重建商店 (杂用商人 · 多玛飞地)
    ((262919,), "多玛町人地重建", (1025763,), "多玛町人地重建"),
)

SCRIPT_OPENED_SHOPS: dict[int, tuple[str, tuple[int, ...], str]] = {
    sid: (shop_name, npc_ids, tab_name)
    for shop_ids, shop_name, npc_ids, tab_name in _SCRIPT_OPENED_SHOP_SPECS
    for sid in shop_ids
}

_EXCLUDED_UNLINKED_SHOPS = frozenset((1769474, 1770437, 1770438, 1770446))
_RAW_SHOP_NAME_OVERRIDES = {
    "コメンデーションクリスタルの取引": "表彰水晶兑换",
}

# Standard FFXIV currency item IDs.
GIL_ITEM_ID = 1
GC_SEAL_ITEMS = {
    1: 20,  # 黑涡团军票
    2: 21,  # 双蛇党军票
    3: 22,  # 恒辉队军票
}
SKYBUILDERS_SCRIP_ITEM_ID = 28063  # 天穹街振兴票

# Placeholder retired entry in SpecialShop (Potion x999).
RETIRED_PLACEHOLDER_ITEM_ID = 4551
RETIRED_PLACEHOLDER_COST_COUNT = 999

_TOPIC_SHOP_RE = re.compile(r"^Shop\d+$")
_CUSTOM_ARG_RE = re.compile(r"^Script\d+ScriptArg$")
_INCL_CAT_RE = re.compile(r"^Category\d+$")
_FATE_SS_RE = re.compile(r"^SpecialShop\d+$")
_ENPC_DATA_RE = re.compile(r"^ENpcData\d+$")
_COLL_ITEMS_RE = re.compile(r"^ShopItems\d+$")


def _read_table(path: Path) -> tuple[list[str], list[list[str]]]:
    if not path.is_file():
        return [], []
    return raw_rows(path)


def _row_int(row: list[str], idx: int) -> int:
    if idx < 0 or idx >= len(row):
        return 0
    val = row[idx].strip()
    if not val:
        return 0
    try:
        return int(val)
    except ValueError:
        try:
            return int(float(val))
        except ValueError:
            return 0


def _row_bool(row: list[str], idx: int) -> bool:
    if idx < 0 or idx >= len(row):
        return False
    return row[idx].strip().lower() == "true"


def _load_tomestone_map(csv_dir: Path) -> dict[int, int]:
    """Map SpecialShop Tomestones index (1,2,3,4...) -> Item ID via TomestonesItem.csv."""
    path = csv_dir / "TomestonesItem.csv"
    if not path.is_file():
        return {}
    result: dict[int, int] = {}
    for row in sheet(path):
        tome_id = as_int(row, "Tomestones")
        item_id = as_int(row, "Item")
        if tome_id > 0 and item_id > 0:
            result[tome_id] = item_id
    return result


def _load_scrip_map(raw_items: dict[int, dict[str, str]]) -> dict[int, int]:
    """Resolve current crafter/gatherer scrip currency indices (2, 4, 6, 7) -> Item IDs.

    In modern FFXIV (6.x/7.x+), SpecialShop Item*CostType*==3 and CollectablesShopRewardScrip.Currency
    use slots 2/4 for low-tier crafter/gatherer scrips and 6/7 for high-tier scrips.
    We derive the active pair dynamically from Item.csv (FilterGroup=29, ItemUICategory=100)
    so future expansions (8.0+) stay accurate without hardcoding item IDs.
    """
    crafter_scrips: list[int] = []
    gatherer_scrips: list[int] = []
    for iid in sorted(raw_items):
        row = raw_items[iid]
        if as_int(row, "FilterGroup") != 29 or as_int(row, "ItemUICategory") != 100:
            continue
        name = row.get("Name", "")
        if name.startswith("巧手") and name.endswith("票"):
            crafter_scrips.append(iid)
        elif name.startswith("大地") and name.endswith("票"):
            gatherer_scrips.append(iid)

    mapping: dict[int, int] = {}
    if len(crafter_scrips) >= 2:
        mapping[2] = crafter_scrips[-2]
        mapping[6] = crafter_scrips[-1]
    elif len(crafter_scrips) == 1:
        mapping[2] = crafter_scrips[0]
        mapping[6] = crafter_scrips[0]

    if len(gatherer_scrips) >= 2:
        mapping[4] = gatherer_scrips[-2]
        mapping[7] = gatherer_scrips[-1]
    elif len(gatherer_scrips) == 1:
        mapping[4] = gatherer_scrips[0]
        mapping[7] = gatherer_scrips[0]

    return mapping


def _load_actor_locations(csv_dir: Path) -> dict[int, list[tuple[int, int, float, float]]]:
    """Map Level.Object (ENpcBase / EObj ID) -> deduplicated [(map_id, place_id, map_x, map_y)]."""
    level_path = csv_dir / "Level.csv"
    map_path = csv_dir / "Map.csv"
    if not level_path.is_file() or not map_path.is_file():
        return {}

    map_hdr, map_data = _read_table(map_path)
    if not map_hdr or not map_data:
        return {}
    mh = {name: i for i, name in enumerate(map_hdr) if name}
    sf_idx = find_col(mh, "SizeFactor", default=8)
    ox_idx = find_col(mh, "OffsetX", default=9)
    oy_idx = find_col(mh, "OffsetY", default=10)
    place_idx = find_col(mh, "PlaceName", default=12)
    maps: dict[int, tuple[float, float, float, int]] = {}
    for row in map_data:
        mid = _row_int(row, 0)
        sf = _row_int(row, sf_idx)
        pid = _row_int(row, place_idx)
        if mid > 0 and sf > 0 and pid > 0:
            maps[mid] = (float(sf), float(_row_int(row, ox_idx)), float(_row_int(row, oy_idx)), pid)

    level_hdr, level_data = _read_table(level_path)
    if not level_hdr or not level_data:
        return {}
    lh = {name: i for i, name in enumerate(level_hdr) if name}
    x_idx = find_col(lh, "X", default=1)
    z_idx = find_col(lh, "Z", default=3)
    obj_idx = find_col(lh, "Object", default=7)
    m_idx = find_col(lh, "Map", default=8)

    by_actor: dict[int, list[tuple[int, int, float, float]]] = defaultdict(list)
    seen: dict[int, set[tuple[int, int, float, float]]] = defaultdict(set)
    for row in level_data:
        oid = _row_int(row, obj_idx)
        mid = _row_int(row, m_idx)
        m = maps.get(mid)
        if oid <= 0 or m is None:
            continue
        try:
            lx = float(row[x_idx])
            lz = float(row[z_idx])
        except (ValueError, IndexError):
            continue
        sf, ox, oy, pid = m
        c = sf / 100.0
        mx = round((41.0 / c) * (((lx + ox) * c + 1024.0) / 2048.0) + 1.0, 1)
        my = round((41.0 / c) * (((lz + oy) * c + 1024.0) / 2048.0) + 1.0, 1)
        if 1.0 <= mx <= 45.0 and 1.0 <= my <= 45.0:
            loc = (mid, pid, mx, my)
            if loc not in seen[oid]:
                seen[oid].add(loc)
                by_actor[oid].append(loc)
    return by_actor


def load_handler_edges(csv_dir: Path) -> dict[int, list[tuple[int, str, int]]]:
    """Load directed EventHandler edges across TopicSelect, PreHandler, CustomTalk, InclusionShop, ArrayEventHandler."""
    edges: dict[int, list[tuple[int, str, int]]] = defaultdict(list)

    # TopicSelect -> Shop0..9
    h, ts_data = _read_table(csv_dir / "TopicSelect.csv")
    if h:
        name_i = find_col(h, "Name", default=1)
        shop_cols = [i for i, c in enumerate(h) if _TOPIC_SHOP_RE.match(c)]
        for r in ts_data:
            pid = _row_int(r, 0)
            tname = r[name_i].strip() if name_i < len(r) else ""
            for ci in shop_cols:
                cid = _row_int(r, ci)
                if cid > 0:
                    edges[pid].append((cid, tname, 0))

    # PreHandler -> Target (carries UnlockQuest)
    h, ph_data = _read_table(csv_dir / "PreHandler.csv")
    if h:
        target_i = find_col(h, "Target", default=3)
        uq_i = find_col(h, "UnlockQuest", default=4)
        for r in ph_data:
            pid = _row_int(r, 0)
            cid = _row_int(r, target_i)
            uq = _row_int(r, uq_i)
            if cid > 0:
                edges[pid].append((cid, "", uq))

    # CustomTalk -> Script0..29ScriptArg + SpecialLinks
    h, ct_data = _read_table(csv_dir / "CustomTalk.csv")
    if h:
        name_i = find_col(h, "Name", default=3)
        arg_cols = [i for i, c in enumerate(h) if _CUSTOM_ARG_RE.match(c)]
        sl_i = find_col(h, "SpecialLinks", default=-1)
        for r in ct_data:
            pid = _row_int(r, 0)
            cname = r[name_i].strip() if name_i < len(r) else ""
            for ci in arg_cols:
                cid = _row_int(r, ci)
                if cid >= 262144:
                    edges[pid].append((cid, cname, 0))
            if sl_i >= 0:
                cid = _row_int(r, sl_i)
                if cid >= 262144:
                    edges[pid].append((cid, cname, 0))

    # CustomTalkNestHandlers & CustomTalkSimpleNest
    for fname in ("CustomTalkNestHandlers.csv", "CustomTalkSimpleNest.csv"):
        _, rows = _read_table(csv_dir / fname)
        for r in rows:
            if not r or "." not in r[0]:
                continue
            pid = int(r[0].split(".")[0])
            cid = _row_int(r, 1)
            if cid > 0:
                edges[pid].append((cid, "", 0))

    # ArrayEventHandler -> Data0..15
    h, aeh_data = _read_table(csv_dir / "ArrayEventHandler.csv")
    if h:
        for r in aeh_data:
            pid = _row_int(r, 0)
            if pid <= 0:
                continue
            for ci in range(1, len(r)):
                cid = _row_int(r, ci)
                if cid >= 262144:
                    edges[pid].append((cid, "", 0))

    # InclusionShop -> Category -> InclusionShopSeries -> SpecialShop
    series_to_ss: dict[int, list[int]] = defaultdict(list)
    _, iss_data = _read_table(csv_dir / "InclusionShopSeries.csv")
    for r in iss_data:
        if not r or "." not in r[0]:
            continue
        sid = int(r[0].split(".")[0])
        ss = _row_int(r, 1)
        if ss > 0:
            series_to_ss[sid].append(ss)

    cat_info: dict[int, tuple[str, int]] = {}
    h, isc_data = _read_table(csv_dir / "InclusionShopCategory.csv")
    if h:
        name_i = find_col(h, "Name", default=1)
        ser_i = find_col(h, "InclusionShopSeries", default=3)
        for r in isc_data:
            cid = _row_int(r, 0)
            ser = _row_int(r, ser_i)
            cname = r[name_i].strip() if name_i < len(r) else ""
            if cid > 0 and ser > 0:
                cat_info[cid] = (cname, ser)

    h, is_data = _read_table(csv_dir / "InclusionShop.csv")
    if h:
        cat_cols = [i for i, c in enumerate(h) if _INCL_CAT_RE.match(c)]
        for r in is_data:
            pid = _row_int(r, 0)
            for ci in cat_cols:
                cat_id = _row_int(r, ci)
                info = cat_info.get(cat_id)
                if not info:
                    continue
                cname, ser = info
                for ss in series_to_ss.get(ser, ()):
                    edges[pid].append((ss, cname, 0))

    return edges


def _build_actor_shop_links(
    csv_dir: Path,
) -> tuple[dict[int, list[tuple[str, int, str, int]]], dict[int, str], bool]:
    """Traverse ENpcBase / EObj / FateShop / ArrayEventHandler / WKSTreasure -> Shop IDs.

    Returns ``(shop_id -> [(actor_type, actor_id, tab_name, unlock_quest)], fallback_shop_names, has_actor_tables)``.
    """
    has_actor_tables = (csv_dir / "ENpcBase.csv").is_file()
    edges = load_handler_edges(csv_dir)
    fallback_names: dict[int, str] = {}

    # FateShop: key is ENpc ID -> SpecialShop0..2
    fate_npcs: dict[int, list[int]] = defaultdict(list)
    h, fs_data = _read_table(csv_dir / "FateShop.csv")
    if h:
        ss_cols = [i for i, c in enumerate(h) if _FATE_SS_RE.match(c)]
        for r in fs_data:
            nid = _row_int(r, 0)
            if nid <= 0:
                continue
            for ci in ss_cols:
                ss = _row_int(r, ci)
                if ss > 0:
                    fate_npcs[nid].append(ss)

    shop_links: dict[int, list[tuple[str, int, str, int]]] = defaultdict(list)
    shop_seen: dict[int, set[tuple[str, int, str, int]]] = defaultdict(set)

    def traverse(actor_type: str, actor_id: int, root_ids: list[int]) -> None:
        # BFS carrying (handler_id, tab_name, unlock_quest)
        stack: list[tuple[int, str, int]] = [(rid, "", 0) for rid in root_ids]
        visited: set[tuple[int, str, int]] = set()
        while stack:
            cur, tab, uq = stack.pop()
            state = (cur, tab, uq)
            if state in visited:
                continue
            visited.add(state)
            entry = (actor_type, actor_id, tab, uq)
            if entry not in shop_seen[cur]:
                shop_seen[cur].add(entry)
                shop_links[cur].append(entry)
            for nxt, nxt_tab, nxt_uq in edges.get(cur, ()):
                merged_tab = nxt_tab or tab
                merged_uq = nxt_uq or uq
                nstate = (nxt, merged_tab, merged_uq)
                if nstate not in visited:
                    stack.append(nstate)

    h, eb_data = _read_table(csv_dir / "ENpcBase.csv")
    if h:
        data_cols = [i for i, c in enumerate(h) if _ENPC_DATA_RE.match(c)]
        for r in eb_data:
            nid = _row_int(r, 0)
            if nid <= 0:
                continue
            roots = [_row_int(r, ci) for ci in data_cols if _row_int(r, ci) > 0]
            roots.extend(fate_npcs.get(nid, ()))
            if roots:
                traverse("npc", nid, roots)

    h, eobj_data = _read_table(csv_dir / "EObj.csv")
    if h:
        data_i = find_col(h, "Data", default=10)
        for r in eobj_data:
            eid = _row_int(r, 0)
            val = _row_int(r, data_i)
            if eid > 0 and val >= 262144:
                traverse("eobj", eid, [val])

    # ArrayEventHandler direct GilShop targets (e.g. BNpc FATE reward merchants 262404..262407).
    _, aeh_data = _read_table(csv_dir / "ArrayEventHandler.csv")
    for r in aeh_data:
        for ci in range(1, len(r)):
            cid = _row_int(r, ci)
            if 262144 <= cid < 327680 and cid not in _EXCLUDED_UNLINKED_SHOPS:
                shop_links.setdefault(cid, [])
                fallback_names.setdefault(cid, "危命任务临时商人")

    # WKSTreasure -> Cosmic Exploration drone SpecialShop targets (1771006, 1771038).
    h, wks_data = _read_table(csv_dir / "WKSTreasure.csv")
    if h:
        ss_i = find_col(h, "Unknown0", default=3)
        for r in wks_data:
            ss = _row_int(r, ss_i)
            if ss >= 262144 and ss not in _EXCLUDED_UNLINKED_SHOPS:
                shop_links.setdefault(ss, [])
                fallback_names.setdefault(ss, "宇宙探索无人机补给")

    # Declarative active script-opened shops (attached to canonical NPCs when present).
    for sid, (shop_name, npc_ids, tab_name) in SCRIPT_OPENED_SHOPS.items():
        shop_links.setdefault(sid, [])
        if shop_name:
            fallback_names.setdefault(sid, shop_name)
        for npc_id in npc_ids:
            entry = ("npc", npc_id, tab_name, 0)
            if entry not in shop_seen[sid]:
                shop_seen[sid].add(entry)
                shop_links[sid].append(entry)

    return shop_links, fallback_names, has_actor_tables


def build_shops(
    csv_dir: Path,
    raw_items: dict[int, dict[str, str]],
) -> dict | None:
    """Build normalized NPC shop / exchange tables and item_relations payload."""
    csv_dir = Path(csv_dir)
    shop_csvs = (
        "GilShopItem.csv", "SpecialShop.csv", "GCScripShopItem.csv",
        "FccShop.csv", "DisposalShopItem.csv", "CollectablesShopItem.csv",
        "AnimaWeapon5TradeItem.csv", "HWDGathererInspection.csv",
        "LotteryExchangeShop.csv",
    )
    if not any((csv_dir / name).is_file() for name in shop_csvs):
        return None

    valid_items = set(raw_items)
    price_mid = {iid: as_int(row, "PriceMid") for iid, row in raw_items.items()}
    tomestone_map = _load_tomestone_map(csv_dir)
    scrip_map = _load_scrip_map(raw_items)
    actor_locs = _load_actor_locations(csv_dir)
    shop_links, fallback_shop_names, has_actor_tables = _build_actor_shop_links(csv_dir)

    # Load name lookups for NPCs, EObjs, Places, Achievements (filtered to referenced IDs at end).
    npc_names: dict[int, str] = {}
    for row in sheet(csv_dir / "ENpcResident.csv") if (csv_dir / "ENpcResident.csv").is_file() else ():
        nid = as_int(row, "#")
        nm = row.get("Singular", "").strip()
        if nid > 0 and nm:
            npc_names[nid] = nm

    eobj_names: dict[int, str] = {}
    for row in sheet(csv_dir / "EObjName.csv") if (csv_dir / "EObjName.csv").is_file() else ():
        eid = as_int(row, "#")
        nm = row.get("Singular", "").strip()
        if eid > 0 and nm:
            eobj_names[eid] = nm

    place_names: dict[int, str] = {}
    for row in sheet(csv_dir / "PlaceName.csv") if (csv_dir / "PlaceName.csv").is_file() else ():
        pid = as_int(row, "#")
        nm = row.get("Name", "").strip()
        if pid > 0 and nm:
            place_names[pid] = nm

    ach_names: dict[int, str] = {}
    for row in sheet(csv_dir / "Achievement.csv") if (csv_dir / "Achievement.csv").is_file() else ():
        aid = as_int(row, "#")
        nm = row.get("Name", "").strip()
        if aid > 0 and nm:
            ach_names[aid] = nm

    shops_by_id: dict[int, dict] = {}
    # shop_id -> list of trades before final ID assignment
    trades_by_shop: dict[int, list[dict]] = defaultdict(list)

    def ensure_shop(shop_id: int, kind: str, name: str, unlock_quest: int = 0, meta: dict | None = None) -> None:
        if shop_id not in shops_by_id:
            clean_name = _RAW_SHOP_NAME_OVERRIDES.get(name, name) or fallback_shop_names.get(shop_id, "")
            shops_by_id[shop_id] = {
                "id": shop_id,
                "kind": kind,
                "name": clean_name,
                "unlockQuest": unlock_quest,
                "meta": meta,
            }

    # 1. GilShop + GilShopItem
    gil_meta: dict[int, tuple[str, int]] = {}
    if (csv_dir / "GilShop.csv").is_file():
        for row in sheet(csv_dir / "GilShop.csv"):
            sid = as_int(row, "#")
            if sid > 0:
                gil_meta[sid] = (row.get("Name", "").strip(), as_int(row, "Quest"))

    h, gsi_data = _read_table(csv_dir / "GilShopItem.csv")
    if h:
        item_i = find_col(h, "Item", default=1)
        q0_i = find_col(h, "QuestRequired0")
        q1_i = find_col(h, "QuestRequired1")
        ach_i = find_col(h, "AchievementRequired")
        for r in gsi_data:
            if not r or "." not in r[0]:
                continue
            sid = int(r[0].split(".")[0])
            if has_actor_tables and sid not in shop_links:
                continue
            iid = _row_int(r, item_i)
            price = price_mid.get(iid, 0)
            if iid not in valid_items or price <= 0:
                continue
            sname, uq = gil_meta.get(sid, ("", 0))
            ensure_shop(sid, "gil", sname, uq)
            req: dict = {}
            quests = [q for q in (_row_int(r, q0_i), _row_int(r, q1_i)) if q > 0]
            if quests:
                req["quests"] = quests
            ach = _row_int(r, ach_i)
            if ach > 0:
                req["achievement"] = ach
            trades_by_shop[sid].append({
                "kind": "gil",
                "receives": [{"itemId": iid, "qty": 1}],
                "costs": [{"itemId": GIL_ITEM_ID, "qty": price}],
                "req": req or None,
            })

    # 2. SpecialShop
    h, ss_data = _read_table(csv_dir / "SpecialShop.csv")
    if h:
        col = {name: i for i, name in enumerate(h) if name}
        name_i = find_col(col, "Name", default=1)
        uct_i = find_col(col, "UseCurrencyType")
        uq_i = find_col(col, "Quest")

        # Precompute per-entry column indices for speed across 1,500 shops x 60 slots.
        slot_cols = []
        for i in range(60):
            if f"Item{i}Item0" not in col:
                break
            recvs = [
                (
                    find_col(col, f"Item{i}Item{j}"),
                    find_col(col, f"Item{i}ReceiveCount{j}"),
                    find_col(col, f"Item{i}ReceiveHq{j}"),
                )
                for j in range(2)
            ]
            costs = [
                (
                    find_col(col, f"Item{i}ItemCost{j}"),
                    find_col(col, f"Item{i}CurrencyCost{j}"),
                    find_col(col, f"Item{i}CostType{j}"),
                    find_col(col, f"Item{i}CollectabilityCost{j}"),
                )
                for j in range(3)
            ]
            slot_cols.append((
                recvs,
                costs,
                find_col(col, f"Item{i}Quest"),
                find_col(col, f"Item{i}AchievementUnlock"),
            ))

        for r in ss_data:
            sid = _row_int(r, 0)
            if sid <= 0:
                continue
            if has_actor_tables and sid not in shop_links:
                continue
            sname = r[name_i].strip() if name_i < len(r) else ""
            uct = _row_int(r, uct_i)
            shop_uq = _row_int(r, uq_i)
            for recvs_spec, costs_spec, q_i, ach_i in slot_cols:
                r0_id = _row_int(r, recvs_spec[0][0])
                if r0_id not in valid_items:
                    continue
                c0_cnt = _row_int(r, costs_spec[0][1])
                if r0_id == RETIRED_PLACEHOLDER_ITEM_ID and c0_cnt == RETIRED_PLACEHOLDER_COST_COUNT:
                    continue

                receives: list[dict] = []
                for ri, rci, rhqi in recvs_spec:
                    rid = _row_int(r, ri)
                    if rid not in valid_items:
                        continue
                    rcnt = _row_int(r, rci) or 1
                    rec_obj: dict = {"itemId": rid, "qty": rcnt}
                    if _row_bool(r, rhqi):
                        rec_obj["hq"] = True
                    receives.append(rec_obj)
                if not receives:
                    continue

                costs: list[dict] = []
                invalid_cost = False
                for ci, cci, chqi, ccolli in costs_spec:
                    raw_cid = _row_int(r, ci)
                    ccnt = _row_int(r, cci)
                    if raw_cid <= 0:
                        continue
                    # Free claim (UseCurrencyType == 8 with Count{Cost} == 0)
                    if ccnt <= 0:
                        if uct == 8:
                            continue
                        continue
                    mode = _row_int(r, chqi)
                    cost_hq = False
                    if mode == 0:
                        resolved_id = raw_cid
                    elif mode == 1:
                        resolved_id = raw_cid
                        cost_hq = True
                    elif mode == 2:
                        resolved_id = tomestone_map.get(raw_cid, 0)
                    elif mode == 3:
                        resolved_id = scrip_map.get(raw_cid, 0)
                    else:
                        resolved_id = raw_cid
                    if resolved_id not in valid_items:
                        invalid_cost = True
                        break
                    c_obj: dict = {"itemId": resolved_id, "qty": ccnt}
                    if cost_hq:
                        c_obj["hq"] = True
                    coll = _row_int(r, ccolli)
                    if coll > 0:
                        c_obj["collectability"] = coll
                    costs.append(c_obj)
                if invalid_cost:
                    continue

                ensure_shop(sid, "special", sname, shop_uq)
                req = {}
                qi_val = _row_int(r, q_i)
                if qi_val > 0:
                    req["quests"] = [qi_val]
                ach_val = _row_int(r, ach_i)
                if ach_val > 0:
                    req["achievement"] = ach_val
                trades_by_shop[sid].append({
                    "kind": "special",
                    "receives": receives,
                    "costs": costs,
                    "req": req or None,
                })

    # 3. GCShop + GCScripShopCategory + GCScripShopItem
    gc_shop_by_gc: dict[int, int] = {}
    if (csv_dir / "GCShop.csv").is_file():
        for row in sheet(csv_dir / "GCShop.csv"):
            sid = as_int(row, "#")
            gc = as_int(row, "GrandCompany")
            if sid > 0 and gc in GC_SEAL_ITEMS:
                gc_shop_by_gc[gc] = sid

    gc_cat_to_gc: dict[int, int] = {}
    if (csv_dir / "GCScripShopCategory.csv").is_file():
        for row in sheet(csv_dir / "GCScripShopCategory.csv"):
            cid = as_int(row, "#")
            gc = as_int(row, "GrandCompany")
            if cid > 0 and gc in GC_SEAL_ITEMS:
                gc_cat_to_gc[cid] = gc

    gc_names = {1: "黑涡团军票兑换", 2: "双蛇党军票兑换", 3: "恒辉队军票兑换"}
    h, gcsi_data = _read_table(csv_dir / "GCScripShopItem.csv")
    if h:
        item_i = find_col(h, "Item", default=1)
        rank_i = find_col(h, "RequiredGrandCompanyRank", default=2)
        cost_i = find_col(h, "CostGCSeals", default=3)
        for r in gcsi_data:
            if not r or "." not in r[0]:
                continue
            cat_id = int(r[0].split(".")[0])
            gc = gc_cat_to_gc.get(cat_id, 0)
            sid = gc_shop_by_gc.get(gc, 0)
            seal_item = GC_SEAL_ITEMS.get(gc, 0)
            iid = _row_int(r, item_i)
            seals = _row_int(r, cost_i)
            if sid <= 0 or iid not in valid_items or seals <= 0 or seal_item not in valid_items:
                continue
            ensure_shop(sid, "gc_scrip", gc_names[gc], 0, {"gc": gc})
            req = {"gc": gc}
            rank = _row_int(r, rank_i)
            if rank > 0:
                req["gcRank"] = rank
            trades_by_shop[sid].append({
                "kind": "gc_scrip",
                "receives": [{"itemId": iid, "qty": 1}],
                "costs": [{"itemId": seal_item, "qty": seals}],
                "req": req,
            })

    # 4. FccShop (Free Company Credits)
    h, fcc_data = _read_table(csv_dir / "FccShop.csv")
    if h:
        col = {name: i for i, name in enumerate(h) if name}
        name_i = find_col(col, "Name", default=1)
        for r in fcc_data:
            sid = _row_int(r, 0)
            if sid <= 0:
                continue
            if has_actor_tables and sid not in shop_links:
                continue
            sname = (r[name_i].strip() if name_i < len(r) else "") or "部队战绩交易"
            for i in range(10):
                item_i = find_col(col, f"ItemData{i}Item")
                if item_i < 0:
                    break
                cost_i = find_col(col, f"ItemData{i}Cost")
                rank_i = find_col(col, f"ItemData{i}FCRankRequired")
                iid = _row_int(r, item_i)
                cost = _row_int(r, cost_i)
                if iid not in valid_items or cost <= 0:
                    continue
                ensure_shop(sid, "fcc", sname)
                req = {}
                fcrank = _row_int(r, rank_i) if rank_i >= 0 else 0
                if fcrank > 0:
                    req["fcRank"] = fcrank
                trades_by_shop[sid].append({
                    "kind": "fcc",
                    "receives": [{"itemId": iid, "qty": 1}],
                    "costs": [{"currency": "fc_credits", "qty": cost}],
                    "req": req or None,
                })

    # 5. DisposalShop + DisposalShopItem
    disp_names: dict[int, str] = {}
    if (csv_dir / "DisposalShop.csv").is_file():
        for row in sheet(csv_dir / "DisposalShop.csv"):
            sid = as_int(row, "#")
            if sid > 0:
                disp_names[sid] = row.get("ShopName", "").strip()

    h, dsi_data = _read_table(csv_dir / "DisposalShopItem.csv")
    if h:
        disp_i = find_col(h, "ItemDisposed", default=1)
        recv_i = find_col(h, "ItemReceived", default=3)
        qty_i = find_col(h, "QuantityReceived", default=5)
        for r in dsi_data:
            if not r or "." not in r[0]:
                continue
            sid = int(r[0].split(".")[0])
            if has_actor_tables and sid not in shop_links:
                continue
            disp_id = _row_int(r, disp_i)
            recv_id = _row_int(r, recv_i)
            qty = _row_int(r, qty_i) or 1
            if disp_id not in valid_items or recv_id not in valid_items:
                continue
            ensure_shop(sid, "disposal", disp_names.get(sid, ""))
            cost_obj: dict = {"itemId": disp_id, "qty": 1}
            if _row_bool(r, disp_i + 1):
                cost_obj["hq"] = True
            recv_obj: dict = {"itemId": recv_id, "qty": qty}
            if _row_bool(r, recv_i + 1):
                recv_obj["hq"] = True
            trades_by_shop[sid].append({
                "kind": "disposal",
                "receives": [recv_obj],
                "costs": [cost_obj],
                "req": None,
            })

    # 6. CollectablesShop + CollectablesShopItem + Refine + RewardScrip / RewardItem
    if (csv_dir / "CollectablesShop.csv").is_file() and (csv_dir / "CollectablesShopItem.csv").is_file():
        refine_map: dict[int, list[int]] = {}
        for row in sheet(csv_dir / "CollectablesShopRefine.csv") if (csv_dir / "CollectablesShopRefine.csv").is_file() else ():
            rid = as_int(row, "#")
            if rid > 0:
                refine_map[rid] = [
                    as_int(row, "LowCollectability"),
                    as_int(row, "MidCollectability"),
                    as_int(row, "HighCollectability"),
                ]

        group_names: dict[int, str] = {}
        for row in sheet(csv_dir / "CollectablesShopItemGroup.csv") if (csv_dir / "CollectablesShopItemGroup.csv").is_file() else ():
            gid = as_int(row, "#")
            nm = row.get("Name", "").strip()
            if gid > 0 and nm:
                group_names[gid] = nm

        reward_scrip_map: dict[int, tuple[int, list[int]]] = {}
        for row in sheet(csv_dir / "CollectablesShopRewardScrip.csv") if (csv_dir / "CollectablesShopRewardScrip.csv").is_file() else ():
            rid = as_int(row, "#")
            cur = as_int(row, "Currency")
            tiers = [as_int(row, "LowReward"), as_int(row, "MidReward"), as_int(row, "HighReward")]
            if rid > 0 and cur > 0 and any(t > 0 for t in tiers):
                reward_scrip_map[rid] = (cur, tiers)

        reward_item_map: dict[int, tuple[int, list[int]]] = {}
        for row in sheet(csv_dir / "CollectablesShopRewardItem.csv") if (csv_dir / "CollectablesShopRewardItem.csv").is_file() else ():
            rid = as_int(row, "#")
            iid = as_int(row, "Item")
            tiers = [as_int(row, "RewardLow"), as_int(row, "RewardMid"), as_int(row, "RewardHigh")]
            if rid > 0 and iid > 0 and any(t > 0 for t in tiers):
                reward_item_map[rid] = (iid, tiers)

        # Group CollectablesShopItem rows by parent key (X in "X.Y")
        csi_by_list: dict[int, list[dict]] = defaultdict(list)
        h, csi_data = _read_table(csv_dir / "CollectablesShopItem.csv")
        if h:
            item_i = find_col(h, "Item", default=1)
            grp_i = find_col(h, "CollectablesShopItemGroup", default=2)
            lvmin_i = find_col(h, "LevelMin", default=3)
            lvmax_i = find_col(h, "LevelMax", default=5)
            ref_i = find_col(h, "CollectablesShopRefine", default=8)
            rew_i = find_col(h, "CollectablesShopRewardScrip", default=9)
            for r in csi_data:
                if not r or "." not in r[0]:
                    continue
                list_id = int(r[0].split(".")[0])
                iid = _row_int(r, item_i)
                if iid not in valid_items:
                    continue
                csi_by_list[list_id].append({
                    "itemId": iid,
                    "group": group_names.get(_row_int(r, grp_i), ""),
                    "levelMin": _row_int(r, lvmin_i),
                    "levelMax": _row_int(r, lvmax_i),
                    "refine": refine_map.get(_row_int(r, ref_i)),
                    "rewardId": _row_int(r, rew_i),
                })

        h, cs_data = _read_table(csv_dir / "CollectablesShop.csv")
        if h:
            name_i = find_col(h, "Name", default=1)
            q_i = find_col(h, "Quest", default=2)
            rt_i = find_col(h, "RewardType", default=3)
            list_cols = [i for i, c in enumerate(h) if _COLL_ITEMS_RE.match(c)]
            for r in cs_data:
                sid = _row_int(r, 0)
                if sid <= 0:
                    continue
                if has_actor_tables and sid not in shop_links:
                    continue
                sname = r[name_i].strip() if name_i < len(r) else ""
                uq = _row_int(r, q_i)
                rtype = _row_int(r, rt_i)
                for lc in list_cols:
                    list_id = _row_int(r, lc)
                    if list_id <= 0:
                        continue
                    for entry in csi_by_list.get(list_id, ()):
                        rew_id = entry["rewardId"]
                        if rtype == 1:
                            rew_data = reward_scrip_map.get(rew_id)
                            if not rew_data:
                                continue
                            cur_slot, tiers = rew_data
                            recv_item = scrip_map.get(cur_slot, 0)
                        elif rtype == 2:
                            rew_data = reward_item_map.get(rew_id)
                            if not rew_data:
                                continue
                            recv_item, tiers = rew_data
                        else:
                            continue
                        if recv_item not in valid_items:
                            continue
                        pos_tiers = [t for t in tiers if t > 0]
                        if not pos_tiers:
                            continue
                        ensure_shop(sid, "collectables", sname, uq)
                        cost_obj: dict = {"itemId": entry["itemId"], "qty": 1}
                        if entry["refine"] and any(v > 0 for v in entry["refine"]):
                            cost_obj["collectabilityTiers"] = entry["refine"]
                        recv_obj: dict = {
                            "itemId": recv_item,
                            "qty": min(pos_tiers),
                            "tiers": tiers,
                        }
                        req: dict = {}
                        if entry["group"]:
                            req["group"] = entry["group"]
                        if entry["levelMin"] > 0:
                            req["levelMin"] = entry["levelMin"]
                        if entry["levelMax"] > 0 and entry["levelMax"] != entry["levelMin"]:
                            req["levelMax"] = entry["levelMax"]
                        trades_by_shop[sid].append({
                            "kind": "collectables",
                            "receives": [recv_obj],
                            "costs": [cost_obj],
                            "req": req or None,
                        })

    # 7. AnimaWeapon5TradeItem (Crystal Sand trade with Ulan)
    h, aw_data = _read_table(csv_dir / "AnimaWeapon5TradeItem.csv")
    if h:
        col = {name: i for i, name in enumerate(h) if name}
        cs_i = find_col(col, "CrystalSand", default=2)
        qty_i = find_col(col, "ReceiveQuantity", default=3)
        for r in aw_data:
            recv_id = _row_int(r, cs_i)
            recv_qty = _row_int(r, qty_i) or 1
            if recv_id not in valid_items:
                continue
            costs = []
            for i in range(8):
                ci = find_col(col, f"Item{i}")
                if ci < 0:
                    break
                qi = find_col(col, f"Quantity{i}")
                hi = find_col(col, f"IsHQ{i}")
                cid = _row_int(r, ci)
                cqty = _row_int(r, qi)
                if cid in valid_items and cqty > 0:
                    cobj: dict = {"itemId": cid, "qty": cqty}
                    if hi >= 0 and _row_bool(r, hi):
                        cobj["hq"] = True
                    costs.append(cobj)
            if not costs:
                continue
            ensure_shop(ANIMA_SAND_SHOP_ID, "anima_sand", "水晶砂交换")
            trades_by_shop[ANIMA_SAND_SHOP_ID].append({
                "kind": "anima_sand",
                "receives": [{"itemId": recv_id, "qty": recv_qty}],
                "costs": costs,
                "req": None,
            })

    # 8. HWDGathererInspection (Diadem resource inspection with Flotpassant)
    h, hwd_data = _read_table(csv_dir / "HWDGathererInspection.csv")
    if h:
        gi_to_item: dict[int, int] = {}
        for row in sheet(csv_dir / "GatheringItem.csv") if (csv_dir / "GatheringItem.csv").is_file() else ():
            gid = as_int(row, "#")
            iid = as_int(row, "Item")
            if gid > 0 and iid > 0:
                gi_to_item[gid] = iid

        fp_to_item: dict[int, int] = {}
        for row in sheet(csv_dir / "FishParameter.csv") if (csv_dir / "FishParameter.csv").is_file() else ():
            fid = as_int(row, "#")
            iid = as_int(row, "Item")
            if fid > 0 and iid > 0:
                fp_to_item[fid] = iid

        hwd_scrips: dict[int, int] = {}
        for row in sheet(csv_dir / "HWDGathererInspectionReward.csv") if (csv_dir / "HWDGathererInspectionReward.csv").is_file() else ():
            rid = as_int(row, "#")
            scrips = as_int(row, "Scrips")
            if rid > 0 and scrips > 0:
                hwd_scrips[rid] = scrips

        col = {name: i for i, name in enumerate(h) if name}
        for r in hwd_data:
            for i in range(120):
                req_i = find_col(col, f"HWDGathererInspectionData{i}RequiredItem")
                if req_i < 0:
                    break
                gi_id = _row_int(r, req_i)
                fp_id = _row_int(r, find_col(col, f"HWDGathererInspectionData{i}FishParameter"))
                req_item = gi_to_item.get(gi_id, 0) if gi_id > 0 else fp_to_item.get(fp_id, 0)
                recv_item = _row_int(r, find_col(col, f"HWDGathererInspectionData{i}ItemReceived"))
                amt = _row_int(r, find_col(col, f"HWDGathererInspectionData{i}AmountRequired")) or 1
                if req_item not in valid_items or recv_item not in valid_items:
                    continue
                receives = [{"itemId": recv_item, "qty": amt}]
                rw_id = _row_int(r, find_col(col, f"HWDGathererInspectionData{i}Reward0"))
                scrips = hwd_scrips.get(rw_id, 0)
                if scrips > 0 and SKYBUILDERS_SCRIP_ITEM_ID in valid_items:
                    receives.append({"itemId": SKYBUILDERS_SCRIP_ITEM_ID, "qty": scrips})
                ensure_shop(HWD_INSPECT_SHOP_ID, "hwd_inspect", "云冠群岛资源检验")
                trades_by_shop[HWD_INSPECT_SHOP_ID].append({
                    "kind": "hwd_inspect",
                    "receives": receives,
                    "costs": [{"itemId": req_item, "qty": amt}],
                    "req": None,
                })

    # 9. LotteryExchangeShop (Lockboxes / Accursed Hoard / Logos / Lost Fragments appraisal — use only)
    h, lot_data = _read_table(csv_dir / "LotteryExchangeShop.csv")
    if h:
        col = {name: i for i, name in enumerate(h) if name}
        for r in lot_data:
            sid = _row_int(r, 0)
            if sid <= 0:
                continue
            sname = (r[1].strip() if len(r) > 1 else "") or "鉴定/交换"
            for i in range(32):
                ic = find_col(col, f"LotteryExchangeParams{i}ItemAccepted")
                if ic < 0:
                    break
                ac = find_col(col, f"LotteryExchangeParams{i}AmountAccepted")
                iid = _row_int(r, ic)
                amt = _row_int(r, ac) or 1
                if iid not in valid_items:
                    continue
                ensure_shop(sid, "lottery", sname)
                trades_by_shop[sid].append({
                    "kind": "lottery",
                    "receives": [],
                    "costs": [{"itemId": iid, "qty": amt}],
                    "req": None,
                })

    # Attach canonical NPCs for virtual-ID shops.
    if ANIMA_SAND_SHOP_ID in shops_by_id and ANIMA_SAND_NPC_ID in npc_names:
        shop_links[ANIMA_SAND_SHOP_ID].append(("npc", ANIMA_SAND_NPC_ID, "", 0))
    if HWD_INSPECT_SHOP_ID in shops_by_id and HWD_INSPECT_NPC_ID in npc_names:
        shop_links[HWD_INSPECT_SHOP_ID].append(("npc", HWD_INSPECT_NPC_ID, "", 0))

    # Materialize shops, shop_npcs, shop_trades, and item_relations in deterministic order.
    shops_out: list[dict] = []
    shop_npcs_out: list[tuple[int, str, int, int, int, float | None, float | None, str, int, int]] = []
    trades_out: list[dict] = []
    relations_out: list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]] = []

    used_npcs: dict[str, str] = {}
    used_eobjs: dict[str, str] = {}
    used_places: dict[str, str] = {}
    used_achievements: dict[str, str] = {}
    used_map_ids: set[int] = set()

    trade_id = 0
    for sid in sorted(shops_by_id):
        shop_trades = trades_by_shop.get(sid)
        if not shop_trades:
            continue
        shop = shops_by_id[sid]
        shops_out.append(shop)

        # Deduplicate & expand NPCs with Level.csv map locations.
        raw_actors = shop_links.get(sid, [])
        actor_rows_dedup: list[tuple[str, int, int, int, float | None, float | None, str, int]] = []
        seen_actor_loc: set[tuple[str, int, int, int, float | None, float | None]] = set()
        # Sort stably: prefer non-empty tab_name and unlock_quest before empty entries.
        for actor_type, actor_id, tab_name, uq in sorted(
            raw_actors,
            key=lambda x: (x[0], x[1], x[2] == "", x[2], x[3] == 0, x[3]),
        ):
            if actor_type == "npc":
                if actor_id not in npc_names:
                    continue
                used_npcs[str(actor_id)] = npc_names[actor_id]
            else:
                if actor_id not in eobj_names:
                    continue
                used_eobjs[str(actor_id)] = eobj_names[actor_id]

            locs = actor_locs.get(actor_id, [])
            if locs:
                for mid, pid, mx, my in sorted(locs):
                    key = (actor_type, actor_id, mid, pid, mx, my)
                    if key in seen_actor_loc:
                        continue
                    seen_actor_loc.add(key)
                    if mid > 0:
                        used_map_ids.add(mid)
                    if pid in place_names:
                        used_places[str(pid)] = place_names[pid]
                    actor_rows_dedup.append((actor_type, actor_id, mid, pid, mx, my, tab_name, uq))
            else:
                key = (actor_type, actor_id, 0, 0, None, None)
                if key not in seen_actor_loc:
                    seen_actor_loc.add(key)
                    actor_rows_dedup.append((actor_type, actor_id, 0, 0, None, None, tab_name, uq))

        for pos, (atype, aid, mid, pid, mx, my, tname, uq) in enumerate(actor_rows_dedup):
            shop_npcs_out.append((sid, atype, aid, mid, pid, mx, my, tname, uq, pos))

        for tpos, tr in enumerate(shop_trades):
            trade_id += 1
            tkind = tr["kind"]
            req = tr.get("req")
            if req and isinstance(req.get("achievement"), int):
                aid = req["achievement"]
                if aid in ach_names:
                    used_achievements[str(aid)] = ach_names[aid]

            trades_out.append({
                "id": trade_id,
                "shopId": sid,
                "kind": tkind,
                "pos": tpos,
                "receives": tr["receives"],
                "costs": tr["costs"],
                "req": req,
            })

            rel_kind = "shop_gil" if tkind == "gil" else "shop_exchange"
            primary_recv_id = tr["receives"][0]["itemId"] if tr["receives"] else -trade_id

            # Source edges (items received from this trade)
            for rpos, rec in enumerate(tr["receives"]):
                relations_out.append((
                    int(rec["itemId"]),
                    "source",
                    rel_kind,
                    trade_id,
                    "buy" if tkind == "gil" else tkind,
                    int(rec.get("qty") or 1),
                    int(bool(rec.get("hq"))),
                    None,
                    rpos,
                    None,
                ))

            # Use edges (items spent in this trade)
            for cpos, cost in enumerate(tr["costs"]):
                cid = cost.get("itemId")
                if not cid:
                    continue
                relations_out.append((
                    int(cid),
                    "use",
                    rel_kind,
                    trade_id,
                    "currency" if tkind == "gil" else tkind,
                    int(cost.get("qty") or 1),
                    int(bool(cost.get("hq"))),
                    int(primary_recv_id),
                    cpos,
                    None,
                ))

    return {
        "shops": shops_out,
        "shopNpcs": shop_npcs_out,
        "trades": trades_out,
        "relations": relations_out,
        "mapIds": used_map_ids,
        "lookups": {
            "npcs": used_npcs,
            "eobjs": used_eobjs,
            "places": used_places,
            "achievements": used_achievements,
        },
    }
