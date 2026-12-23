"""Emit quest search indexes and the redesigned 2D-matrix fork-join quest atlas from SQLite."""

from __future__ import annotations

from collections import defaultdict, deque
import hashlib
import json
import math
import sqlite3

if __package__:
    from .quest_icons import clean_quest_name, resolve_quest_icon
else:
    from quest_icons import clean_quest_name, resolve_quest_icon

SECTION_ORDER = {
    "main": 0, "chronicle": 1, "side": 2, "job": 3,
    "beast": 4, "season": 5, "other": 6, "unknown": 7,
}
SECTION_LABEL = {
    "main": "主线", "chronicle": "编年史", "side": "支线", "job": "职业",
    "beast": "友好部族", "season": "季节活动", "other": "其他", "unknown": "未分类",
}
SECTION_COLORS = {
    "main": "#9b4038",
    "chronicle": "#a6742c",
    "side": "#3f6d65",
    "job": "#50658c",
    "beast": "#7b5b43",
    "season": "#9b5d78",
    "other": "#6c7058",
    "unknown": "#85857c",
}

# Horizontal matrix columns (left -> right). Main sits on the far left as a
# single continuous vertical spine; non-MSQ sections occupy dedicated columns
# aligned cleanly across every expansion row.
COLUMN_SPECS = [
    ("main", "主线剧情", "#9b4038", ("main",)),
    ("chronicle", "编年史", "#a6742c", ("chronicle",)),
    ("job", "职业与职能", "#50658c", ("job",)),
    ("side", "支线故事", "#3f6d65", ("side",)),
    ("beast", "友好部族", "#7b5b43", ("beast",)),
    ("extra", "活动与其他", "#7d6870", ("season", "other", "unknown")),
]
SECTION_TO_COLUMN = {
    sec: col_key
    for col_key, _label, _color, secs in COLUMN_SPECS
    for sec in secs
}

# Edge kinds in graph.json (schema 3).
EDGE_AND = 0     # Structural AND progression inside a storyline/DAG
EDGE_OR = 1      # Structural OR choice progression (prev_join == 2)
EDGE_LOCK = 2    # Mutual exclusion (QuestLock / XOR sibling)
EDGE_CROSS = 3   # Cross-family / external prerequisite gate
EDGE_RELAY = 4   # Chronological MSQ series-to-series / expansion-to-expansion relay

DUTY_ROLE_CODE = {"unlock_and_clear": 0, "unlock": 1, "require_clear": 2}
ATLAS_DUTY_CONTENT_TYPES = frozenset({2, 4, 5, 21, 26, 28, 30, 37})

# Comfortable world geometry (vertical = expansions, horizontal = quest series columns).
ATLAS_MARGIN_X = 72.0
ATLAS_TOP_HEADER = 96.0
VERSION_HEADER = 64.0
VERSION_FOOTER = 36.0
VERSION_GAP = 44.0
COLUMN_GAP = 32.0
CARD_GAP_X = 22.0
CARD_GAP_Y = 18.0
CARD_PAD_X = 22.0
CARD_HEADER_H = 34.0
CARD_PAD_BOTTOM = 20.0
MAIN_CARD_GAP_X = 28.0

MAIN_STEP_Y = 20.0
MAIN_LANE_X = 52.0
DAG_STEP_Y = 20.0
DAG_LANE_X = 42.0
SOLO_STEP_X = 18.0
SOLO_STEP_Y = 18.0

# Target minimum widths for each horizontal column; columns expand if a wide DAG needs more room.
COLUMN_TARGET_WIDTHS = {
    "main": 760.0,
    "chronicle": 540.0,
    "job": 960.0,
    "side": 1560.0,
    "beast": 640.0,
    "extra": 780.0,
}

# Backwards-compatible default constant (actual worldWidth is computed dynamically).
ATLAS_WIDTH = 5600


def _lookup_name(lookups: dict[str, dict], kind: str, key: str | int) -> str:
    value = lookups.get(kind, {}).get(str(key))
    if isinstance(value, dict):
        return str(value.get("name") or f"未分类 #{key}")
    if isinstance(value, list) and value:
        return str(value[0])
    if value is not None and str(value):
        return str(value)
    return f"未分类 #{key}"


def _break_cycles(ids: set[int], parents: dict[int, list[int]]) -> dict[int, list[int]]:
    """Defensively drop any back-edges so downstream DAG passes never fail."""
    state: dict[int, int] = {}
    clean: dict[int, list[int]] = {u: [] for u in ids}
    children: dict[int, list[int]] = defaultdict(list)
    for v in sorted(ids):
        for p in parents.get(v, ()):
            if p in ids and p != v:
                children[p].append(v)

    back_edges: set[tuple[int, int]] = set()

    def dfs(u: int) -> None:
        state[u] = 1
        for v in children[u]:
            st = state.get(v, 0)
            if st == 1:
                back_edges.add((u, v))
            elif st == 0:
                dfs(v)
        state[u] = 2

    for u in sorted(ids):
        if state.get(u, 0) == 0:
            dfs(u)

    for v in ids:
        seen: set[int] = set()
        for p in parents.get(v, ()):
            if p in ids and p != v and (p, v) not in back_edges and p not in seen:
                clean[v].append(p)
                seen.add(p)
    return clean


def _transitive_reduction(
    ids: set[int],
    parents: dict[int, list[int]],
    prev_join: dict[int, int],
) -> tuple[dict[int, list[int]], set[tuple[int, int]]]:
    """Remove redundant transitive shortcut edges on AND nodes (preserving OR edges)."""
    clean_parents = _break_cycles(ids, parents)
    children: dict[int, list[int]] = defaultdict(list)
    indeg = {u: len(clean_parents[u]) for u in ids}
    for v, ps in clean_parents.items():
        for p in ps:
            children[p].append(v)

    q = deque(sorted(u for u, d in indeg.items() if d == 0))
    topo: list[int] = []
    while q:
        u = q.popleft()
        topo.append(u)
        for v in sorted(children[u]):
            indeg[v] -= 1
            if indeg[v] == 0:
                q.append(v)

    ancestors: dict[int, set[int]] = {}
    for u in topo:
        anc: set[int] = set()
        for p in clean_parents[u]:
            anc.add(p)
            anc.update(ancestors.get(p, ()))
        ancestors[u] = anc

    reduced: dict[int, list[int]] = {}
    dropped: set[tuple[int, int]] = set()
    for v in ids:
        ps = clean_parents[v]
        if len(ps) < 2 or prev_join.get(v, 1) == 2:
            reduced[v] = list(ps)
            continue
        kept: list[int] = []
        for p in ps:
            if any(p in ancestors.get(other, ()) for other in ps if other != p):
                dropped.add((p, v))
            else:
                kept.append(p)
        reduced[v] = kept
    return reduced, dropped


def _weak_components(ids: set[int], parents: dict[int, list[int]]) -> list[list[int]]:
    """Return weakly connected components sorted deterministically."""
    adj: dict[int, list[int]] = defaultdict(list)
    for v in ids:
        for p in parents.get(v, ()):
            if p in ids and p != v:
                adj[v].append(p)
                adj[p].append(v)
    seen: set[int] = set()
    comps: list[list[int]] = []
    for u in sorted(ids):
        if u in seen:
            continue
        comp: list[int] = []
        stack = [u]
        seen.add(u)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for nxt in adj[cur]:
                if nxt not in seen:
                    seen.add(nxt)
                    stack.append(nxt)
        comps.append(comp)
    return comps


def _layout_layered_dag(
    node_ids: list[int],
    parents_map: dict[int, list[int]],
    node_order_key,
    *,
    step_x: float,
    step_y: float,
    align_roots_to_merge: bool = True,
) -> tuple[dict[int, tuple[float, float]], dict[tuple[int, int], list[tuple[float, float]]], float, float]:
    """Lay out a DAG using proper layering, dummy rails, crossing minimization,
    and 4-bias Brandes-Köpf persistent-track horizontal alignment.

    Returns:
      coords:    {node_id: (local_x, local_y)} with origin at (0, 0)
      waypoints: {(u, v): [(x, y), ...]} simplified intermediate rail corners for multi-rank edges
      width:     bounding width of nodes
      height:    bounding height of nodes
    """
    ids = set(node_ids)
    if not ids:
        return {}, {}, 0.0, 0.0
    if len(ids) == 1:
        only = next(iter(ids))
        return {only: (0.0, 0.0)}, {}, 0.0, 0.0

    parents = _break_cycles(ids, parents_map)
    children: dict[int, list[int]] = {u: [] for u in ids}
    for v, ps in parents.items():
        for p in ps:
            children[p].append(v)

    # 1. Longest-path rank assignment (guarantees all edges flow strictly downward).
    indeg = {u: len(parents[u]) for u in ids}
    queue = deque(sorted((u for u, d in indeg.items() if d == 0), key=node_order_key))
    topo: list[int] = []
    rank: dict[int, int] = {}
    while queue:
        u = queue.popleft()
        topo.append(u)
        rank[u] = max((rank[p] + 1 for p in parents[u]), default=0)
        for v in sorted(children[u], key=node_order_key):
            indeg[v] -= 1
            if indeg[v] == 0:
                queue.append(v)

    # Pull pure root-prefix chains down toward their merge point (e.g. 3 starting cities
    # converging at Sastasha) without pulling mid-story forks away from their split node.
    if align_roots_to_merge:
        # Identify nodes that have NO ancestor with out-degree >= 2 AND lie strictly on
        # a single-root prefix before a merge.
        has_split_ancestor: dict[int, bool] = {}
        for u in topo:
            if not parents[u]:
                has_split_ancestor[u] = False
            else:
                has_split_ancestor[u] = any(
                    has_split_ancestor[p] or len(children[p]) >= 2 for p in parents[u]
                )
        for u in reversed(topo):
            if children[u] and not has_split_ancestor[u] and len(parents[u]) <= 1:
                # Only pull if all children are strictly deeper than rank[u] + 1
                target = min(rank[c] for c in children[u]) - 1
                if target > rank[u]:
                    rank[u] = target
        min_r = min(rank.values())
        if min_r != 0:
            for u in ids:
                rank[u] -= min_r

    max_rank = max(rank.values(), default=0)

    # 2. Insert virtual dummy nodes on every edge spanning > 1 rank.
    # Dummy nodes reserve the horizontal track of a shorter waiting branch so the
    # parallel longer branch never jumps sideways into the empty center.
    next_dummy = -1
    dummy_set: set[int] = set()
    edge_dummies: dict[tuple[int, int], list[int]] = {}
    p_parents: dict[int, list[int]] = {u: [] for u in ids}
    p_children: dict[int, list[int]] = {u: [] for u in ids}
    p_rank: dict[int, int] = dict(rank)
    p_order_hint: dict[int, tuple] = {u: node_order_key(u) for u in ids}

    for u in topo:
        for v in sorted(children[u], key=node_order_key):
            ru, rv = rank[u], rank[v]
            if rv - ru <= 1:
                p_children[u].append(v)
                p_parents[v].append(u)
            else:
                dummies: list[int] = []
                prev_v = u
                for r in range(ru + 1, rv):
                    d = next_dummy
                    next_dummy -= 1
                    dummy_set.add(d)
                    dummies.append(d)
                    p_rank[d] = r
                    p_parents[d] = [prev_v]
                    p_children[d] = []
                    p_children[prev_v].append(d)
                    p_order_hint[d] = p_order_hint[u]
                    prev_v = d
                p_children[prev_v].append(v)
                p_parents[v].append(prev_v)
                edge_dummies[(u, v)] = dummies

    layers: list[list[int]] = [[] for _ in range(max_rank + 1)]
    for u, r in p_rank.items():
        layers[r].append(u)

    # 3. Crossing minimization: deterministic init + 4 bidirectional barycenter/median passes.
    layers[0].sort(key=lambda u: p_order_hint[u])
    pos: dict[int, int] = {u: i for i, u in enumerate(layers[0])}
    for r in range(1, max_rank + 1):
        def init_key(u: int):
            ps = p_parents[u]
            avg = sum(pos[p] for p in ps) / len(ps) if ps else 1e9
            return (avg, p_order_hint[u])
        layers[r].sort(key=init_key)
        for i, u in enumerate(layers[r]):
            pos[u] = i

    for _ in range(4):
        # Bottom-up sweep
        for r in range(max_rank - 1, -1, -1):
            def bu_key(u: int):
                cs = p_children[u]
                if not cs:
                    return (float(pos[u]), p_order_hint[u])
                cpos = sorted(pos[c] for c in cs)
                mid = len(cpos) // 2
                med = cpos[mid] if len(cpos) % 2 else 0.5 * (cpos[mid - 1] + cpos[mid])
                return (med, p_order_hint[u])
            layers[r].sort(key=bu_key)
            for i, u in enumerate(layers[r]):
                pos[u] = i
        # Top-down sweep
        for r in range(1, max_rank + 1):
            def td_key(u: int):
                ps = p_parents[u]
                if not ps:
                    return (float(pos[u]), p_order_hint[u])
                ppos = sorted(pos[p] for p in ps)
                mid = len(ppos) // 2
                med = ppos[mid] if len(ppos) % 2 else 0.5 * (ppos[mid - 1] + ppos[mid])
                return (med, p_order_hint[u])
            layers[r].sort(key=td_key)
            for i, u in enumerate(layers[r]):
                pos[u] = i

    # 4. Brandes-Köpf 2001 horizontal coordinate assignment (4 directional biases + balanced median).
    # First mark type-1 conflicts (non-inner segment crossing an inner dummy->dummy segment).
    marked: set[tuple[int, int]] = set()
    for r in range(1, max_rank - 1):
        k0 = 0
        l_idx = 0
        upper = layers[r]
        lower = layers[r + 1]
        for l1, v in enumerate(lower):
            is_inner = (
                v in dummy_set
                and len(p_parents[v]) == 1
                and p_parents[v][0] in dummy_set
            )
            if l1 == len(lower) - 1 or is_inner:
                k1 = len(upper) - 1
                if is_inner:
                    k1 = pos[p_parents[v][0]]
                while l_idx <= l1:
                    w = lower[l_idx]
                    for u in p_parents[w]:
                        k = pos[u]
                        if k < k0 or k > k1:
                            marked.add((u, w))
                    l_idx += 1
                k0 = k1

    all_nodes = [u for layer in layers for u in layer]

    def bk_pass(upward: bool, leftward: bool) -> dict[int, float]:
        # Working copy of layers (possibly flipped vertically & horizontally).
        w_layers = list(layers) if upward else list(reversed(layers))
        if not leftward:
            w_layers = [list(reversed(layer)) for layer in w_layers]
        w_pos: dict[int, int] = {}
        w_pred_in_layer: dict[int, int | None] = {}
        for layer in w_layers:
            for i, u in enumerate(layer):
                w_pos[u] = i
                w_pred_in_layer[u] = layer[i - 1] if i > 0 else None

        def neighbors(v: int) -> list[int]:
            nb = p_parents[v] if upward else p_children[v]
            return sorted(nb, key=lambda u: w_pos[u])

        def is_marked(u: int, v: int) -> bool:
            return ((u, v) in marked) if upward else ((v, u) in marked)

        # Vertical alignment
        root = {u: u for u in all_nodes}
        align = {u: u for u in all_nodes}
        for r in range(1, len(w_layers)):
            r_bound = -1
            for v in w_layers[r]:
                nb = neighbors(v)
                d = len(nb)
                if d == 0:
                    continue
                medians = [nb[(d - 1) // 2]] if d % 2 == 1 else [nb[d // 2 - 1], nb[d // 2]]
                for m in medians:
                    if align[v] == v and not is_marked(m, v) and r_bound < w_pos[m]:
                        align[m] = v
                        root[v] = root[m]
                        align[v] = root[v]
                        r_bound = w_pos[m]

        # Horizontal compaction on the block precedence DAG:
        # Every adjacent pair (pred, w) in the same layer requires x[root[w]] >= x[root[pred]] + 1.
        # Because w_layers are ordered cleanly without crossing blocks, this guarantees
        # strict >= 1.0 separation across every layer in all 4 passes (and thus in their median).
        blocks = sorted({root[u] for u in all_nodes})
        block_preds: dict[int, set[int]] = {b: set() for b in blocks}
        block_succs: dict[int, set[int]] = {b: set() for b in blocks}
        for layer in w_layers:
            for i in range(1, len(layer)):
                bu = root[layer[i - 1]]
                bv = root[layer[i]]
                if bu != bv and bu not in block_preds[bv]:
                    block_preds[bv].add(bu)
                    block_succs[bu].add(bv)

        b_indeg = {b: len(block_preds[b]) for b in blocks}
        bq = deque(b for b in blocks if b_indeg[b] == 0)
        bx: dict[int, float] = {}
        while bq:
            b = bq.popleft()
            bx[b] = max((bx[p] + 1.0 for p in block_preds[b]), default=0.0)
            for nxt in block_succs[b]:
                b_indeg[nxt] -= 1
                if b_indeg[nxt] == 0:
                    bq.append(nxt)
        # Defensive fallback if a rare block cycle occurs (non-planar crossing)
        if len(bx) < len(blocks):
            for layer in w_layers:
                for i, u in enumerate(layer):
                    bu = root[u]
                    if bu not in bx:
                        bx[bu] = float(i)
                    if i > 0:
                        bp = root[layer[i - 1]]
                        if bx[bu] < bx[bp] + 1.0:
                            bx[bu] = bx[bp] + 1.0

        x = {u: bx[root[u]] for u in all_nodes}
        if not leftward:
            return {u: -val for u, val in x.items()}
        return x

    layouts = [
        bk_pass(True, True),
        bk_pass(True, False),
        bk_pass(False, True),
        bk_pass(False, False),
    ]

    # Align the 4 directional layouts to the narrowest layout and take the average of the two medians.
    spans = [(min(l.values()), max(l.values())) for l in layouts]
    ref_idx = min(range(4), key=lambda i: spans[i][1] - spans[i][0])
    ref_min, ref_max = spans[ref_idx]
    aligned: list[dict[int, float]] = []
    for i, lay in enumerate(layouts):
        lmin, lmax = spans[i]
        delta = (ref_min - lmin) if (i % 2 == 0) else (ref_max - lmax)
        aligned.append({u: val + delta for u, val in lay.items()})

    unit_x: dict[int, float] = {}
    for u in all_nodes:
        vals = sorted(lay[u] for lay in aligned)
        unit_x[u] = 0.5 * (vals[1] + vals[2])

    # Normalize origin to (0, 0) and scale to world spacing.
    min_ux = min(unit_x.values())
    max_ux = max(unit_x.values())
    coords: dict[int, tuple[float, float]] = {}
    for u in ids:
        coords[u] = ((unit_x[u] - min_ux) * step_x, rank[u] * step_y)

    # 5. Extract simplified waypoints for multi-rank edges (dummy rails).
    waypoints: dict[tuple[int, int], list[tuple[float, float]]] = {}
    for (u, v), dummies in edge_dummies.items():
        pts = [((unit_x[d] - min_ux) * step_x, p_rank[d] * step_y) for d in dummies]
        # Simplify collinear vertical runs: keep first, last, and any x-change corners.
        simplified: list[tuple[float, float]] = [pts[0]]
        for idx in range(1, len(pts) - 1):
            px, _ = simplified[-1]
            cx, _ = pts[idx]
            nx, _ = pts[idx + 1]
            if abs(cx - px) > 0.5 or abs(nx - cx) > 0.5:
                simplified.append(pts[idx])
        if len(pts) > 1:
            simplified.append(pts[-1])
        waypoints[(u, v)] = simplified

    width = (max_ux - min_ux) * step_x
    height = max_rank * step_y
    return coords, waypoints, width, height


def _layout_solo_grid(
    nodes: list[dict],
    max_width: float,
) -> tuple[dict[int, tuple[float, float]], float, float]:
    """Pack standalone (0-internal-edge) quests into a neat compact grid."""
    count = len(nodes)
    if count == 0:
        return {}, 0.0, 0.0
    if count == 1:
        return {nodes[0]["id"]: (0.0, 0.0)}, 0.0, 0.0
    max_cols = max(1, int(max_width // SOLO_STEP_X) + 1)
    cols = min(count, max(2, min(max_cols, math.ceil(math.sqrt(count * 1.8)))))
    rows = math.ceil(count / cols)
    coords: dict[int, tuple[float, float]] = {}
    for idx, node in enumerate(nodes):
        r, c = divmod(idx, cols)
        coords[node["id"]] = (c * SOLO_STEP_X, r * SOLO_STEP_Y)
    return coords, (cols - 1) * SOLO_STEP_X, (rows - 1) * SOLO_STEP_Y


def _layout_series_card(
    card_nodes: list[dict],
    struct_parents: dict[int, list[int]],
    max_content_w: float,
) -> tuple[dict[int, tuple[float, float]], dict[tuple[int, int], list[tuple[float, float]]], float, float, bool]:
    """Lay out a single non-MSQ story family / series card.

    Multi-quest DAG components are laid out with the full Brandes-Köpf fork-join
    engine and arranged cleanly in shelves; standalone singletons go into a compact
    grid strip underneath.
    """
    card_ids = {n["id"] for n in card_nodes}
    by_id = {n["id"]: n for n in card_nodes}
    local_parents = {
        nid: [p for p in struct_parents.get(nid, ()) if p in card_ids]
        for nid in card_ids
    }
    comps = _weak_components(card_ids, local_parents)
    dag_comps = [c for c in comps if len(c) >= 2]
    solo_ids = [c[0] for c in comps if len(c) == 1]

    # Sort DAG components by (min level, min sort, -size, min id)
    dag_comps.sort(key=lambda c: (
        min(by_id[u]["level"] for u in c),
        min(by_id[u]["sort"] or 10**9 for u in c),
        -len(c),
        min(c),
    ))
    solo_nodes = sorted(
        (by_id[u] for u in solo_ids),
        key=lambda n: (n["level"], n["sort"] or 10**9, n["id"]),
    )

    coords: dict[int, tuple[float, float]] = {}
    waypoints: dict[tuple[int, int], list[tuple[float, float]]] = {}
    comp_gap_x = 34.0
    comp_gap_y = 28.0

    cursor_x = 0.0
    cursor_y = 0.0
    row_h = 0.0
    used_w = 0.0

    for comp in dag_comps:
        c_coords, c_wps, cw, ch = _layout_layered_dag(
            comp,
            local_parents,
            lambda u: (by_id[u]["genre"], by_id[u]["level"], by_id[u]["sort"] or 10**9, u),
            step_x=DAG_LANE_X,
            step_y=DAG_STEP_Y,
            align_roots_to_merge=True,
        )
        if cursor_x > 0.0 and cursor_x + cw > max_content_w:
            cursor_x = 0.0
            cursor_y += row_h + comp_gap_y
            row_h = 0.0
        for nid, (lx, ly) in c_coords.items():
            coords[nid] = (cursor_x + lx, cursor_y + ly)
        for edge, pts in c_wps.items():
            waypoints[edge] = [(cursor_x + px, cursor_y + py) for px, py in pts]
        used_w = max(used_w, cursor_x + cw)
        row_h = max(row_h, ch)
        cursor_x += cw + comp_gap_x

    content_h = (cursor_y + row_h) if dag_comps else 0.0

    if solo_nodes:
        if dag_comps:
            content_h += 24.0
        solo_w_limit = max(used_w, min(max_content_w, 260.0))
        s_coords, sw, sh = _layout_solo_grid(solo_nodes, solo_w_limit)
        for nid, (lx, ly) in s_coords.items():
            coords[nid] = (lx, content_h + ly)
        used_w = max(used_w, sw)
        content_h += sh

    return coords, waypoints, used_w, content_h, bool(dag_comps)


def _pack_cards_in_column(
    cards: list[dict],
    col_x: float,
    col_y: float,
    col_w: float,
) -> float:
    """Pack series cards inside a (Expansion, Column) cell in clean shelf rows.

    Returns the total height consumed inside the cell.
    """
    if not cards:
        return 0.0

    # Sort cards: DAG-bearing families first (largest/earliest), then standalone clusters.
    ordered = sorted(
        cards,
        key=lambda c: (
            0 if c["has_dag"] else 1,
            SECTION_ORDER.get(c["section"], 9),
            c["min_level"],
            -len(c["nodes"]),
            c["name"],
            c["key"],
        ),
    )

    inner_x = col_x + 14.0
    avail_w = max(120.0, col_w - 28.0)

    # Shelf/row packing preserves reading order cleanly while letting wide fork-join
    # cards (like 5-branch Role Quests) span nicely across the column.
    cur_x = inner_x
    cur_y = col_y + 12.0
    row_h = 0.0

    for card in ordered:
        cw = card["card_w"]
        ch = card["card_h"]
        if cur_x > inner_x and (cur_x - inner_x) + cw > avail_w + 1.0:
            cur_x = inner_x
            cur_y += row_h + CARD_GAP_Y
            row_h = 0.0
        card["rect"] = (cur_x, cur_y, cw, ch)
        # Shift node & waypoint coordinates into world space.
        origin_x = cur_x + CARD_PAD_X + (cw - 2 * CARD_PAD_X - card["content_w"]) / 2.0
        origin_y = cur_y + CARD_HEADER_H
        for node in card["nodes"]:
            lx, ly = card["local_coords"][node["id"]]
            node["x"] = origin_x + lx
            node["y"] = origin_y + ly
        card["world_waypoints"] = {
            edge: [(origin_x + px, origin_y + py) for px, py in pts]
            for edge, pts in card["local_waypoints"].items()
        }
        cur_x += cw + CARD_GAP_X
        row_h = max(row_h, ch)

    return (cur_y + row_h - col_y) + 12.0


def _common_zh_prefix(names: list[str]) -> str:
    if len(names) < 2:
        return ""
    prefix = names[0]
    for name in names[1:]:
        limit = min(len(prefix), len(name))
        i = 0
        while i < limit and prefix[i] == name[i]:
            i += 1
        prefix = prefix[:i]
        if not prefix:
            return ""
    return prefix.rstrip(" ·・—-：:地下第")


def build_quest_atlas(
    rows: list[tuple],
    lookups: dict[str, dict],
    series_rows: list[tuple],
    link_rows: list[tuple] | None = None,
    duty_rows: list[tuple] | None = None,
    quest_duty_rows: list[tuple] | None = None,
    quest_battle_rows: list[tuple] | None = None,
) -> dict:
    """Build the complete, deterministic 2D-matrix fork-join quest atlas payload."""
    series_names = {str(slug): str(name) for slug, name, _section, _total in series_rows}
    series_totals = {str(slug): int(total) for slug, _name, _section, total in series_rows}
    scenario_tree_lookup = lookups.get("quest_scenario_tree", {})

    all_nodes: list[dict] = []
    for row in rows:
        # Support 14-column legacy tuple, 16-column tuple (+ prev_join, event_icon),
        # and 17-column tuple (+ repeatable).
        (
            quest_id, name, section, category, genre, level, expansion, place, sort,
            series_slug, series_index, prev_json, next_json, lock_json,
        ) = row[:14]
        prev_join = int(row[14]) if len(row) > 14 and row[14] is not None else 1
        event_icon = int(row[15]) if len(row) > 15 and row[15] is not None else 0
        repeatable = int(row[16]) if len(row) > 16 and row[16] is not None else 0
        section = section if section in SECTION_ORDER else "unknown"
        is_series = bool(series_slug and series_slug != "c0")
        raw_prev = [int(v) for v in json.loads(prev_json) if int(v) != int(quest_id)]
        raw_next = [int(v) for v in json.loads(next_json) if int(v) != int(quest_id)]
        raw_lock = [int(v) for v in json.loads(lock_json) if int(v) != int(quest_id)]
        st_meta = scenario_tree_lookup.get(str(quest_id))
        node = {
            "id": int(quest_id),
            "name": str(name),
            "section": section,
            "orig_section": section,
            "category": int(category),
            "genre": int(genre),
            "level": int(level),
            "expansion": int(expansion),
            "place": int(place),
            "sort": int(sort),
            "event_icon": event_icon,
            "repeatable": repeatable,
            "quest_icon": resolve_quest_icon(event_icon, repeatable),
            "prev_join": prev_join if prev_join in (1, 2) else 1,
            "series_slug": str(series_slug),
            "series_index": int(series_index) if is_series else 0,
            "series_total": series_totals.get(str(series_slug), 1) if is_series else 1,
            "prev": raw_prev,
            "add_prev": [],
            "next": raw_next,
            "lock": raw_lock,
            "scenario_type": int(st_meta.get("type", 0)) if isinstance(st_meta, dict) else 0,
            "scenario_order": int(st_meta.get("order", 0)) if isinstance(st_meta, dict) else 0,
            "in_scenario_tree": isinstance(st_meta, dict),
            "x": 0.0,
            "y": 0.0,
            "struct_in": 0,
            "struct_out": 0,
        }
        all_nodes.append(node)

    nodes_by_id = {n["id"]: n for n in all_nodes}

    if link_rows is not None:
        for n in all_nodes:
            n["prev"] = []
            n["add_prev"] = []
            n["next"] = []
            n["lock"] = []
        for quest_id_raw, kind, target_raw in link_rows:
            qid, target = int(quest_id_raw), int(target_raw)
            if qid not in nodes_by_id or target not in nodes_by_id or qid == target:
                continue
            if kind == "prev":
                if target not in nodes_by_id[qid]["prev"]:
                    nodes_by_id[qid]["prev"].append(target)
                if qid not in nodes_by_id[target]["next"]:
                    nodes_by_id[target]["next"].append(qid)
            elif kind == "add_prev":
                if target not in nodes_by_id[qid]["add_prev"]:
                    nodes_by_id[qid]["add_prev"].append(target)
                if qid not in nodes_by_id[target]["next"]:
                    nodes_by_id[target]["next"].append(qid)
            elif kind == "lock":
                if target not in nodes_by_id[qid]["lock"]:
                    nodes_by_id[qid]["lock"].append(target)

    # Normalize prerequisite graph from both prev + add_prev + reverse next (only valid quest IDs).
    all_ids = set(nodes_by_id.keys())
    raw_parents: dict[int, list[int]] = {nid: [] for nid in all_ids}
    for n in all_nodes:
        nid = n["id"]
        for p in (*n["prev"], *n["add_prev"]):
            if p in nodes_by_id and p != nid and p not in raw_parents[nid]:
                raw_parents[nid].append(p)
        for nxt in n["next"]:
            if nxt in nodes_by_id and nxt != nid and nid not in raw_parents[nxt]:
                raw_parents[nxt].append(nid)

    # Promote canonical starter-city MSQ root quests (in ScenarioTree.csv, or structurally:
    # Lv.1 root quests in expansion 0 whose children include Lv.1 main quests) into the main spine.
    raw_children: dict[int, list[int]] = defaultdict(list)
    for v, ps in raw_parents.items():
        for p in ps:
            raw_children[p].append(v)

    for n in all_nodes:
        if n["section"] == "main":
            continue
        is_starter_root = (
            n["in_scenario_tree"]
            or (
                n["expansion"] == 0
                and n["level"] == 1
                and not raw_parents[n["id"]]
                and any(
                    nodes_by_id[c]["section"] == "main" and nodes_by_id[c]["level"] == 1
                    for c in raw_children[n["id"]]
                )
            )
        )
        if is_starter_root:
            n["section"] = "main"
            # Preserve Limsa / Gridania / Ul'dah lane distinction when ScenarioTree lookup is absent
            if not n["scenario_type"]:
                n["scenario_type"] = 1 if "海洋" in n["name"] else 2 if "森林" in n["name"] else 3 if "沙漠" in n["name"] else 0

    # Global transitive reduction (removes 246 redundant MSQ->sidequest chain shortcut edges
    # while keeping every OR edge intact).
    prev_join_map = {n["id"]: n["prev_join"] for n in all_nodes}
    reduced_parents, _dropped_trans = _transitive_reduction(all_ids, raw_parents, prev_join_map)

    # Identify structural vs relay vs cross-family edges:
    # 1. Within MSQ:
    #    - Same expansion & same MSQ series (JournalGenre, with promoted starter roots attached
    #      to the earliest genre of exp 0): structural DAG edge inside that MSQ series lane.
    #    - Different MSQ series (e.g. 2.0 -> 2.x, 3.0 -> 3.x -> 3.5, or 2.x -> 3.0): MSQ relay edge!
    # 2. Within non-MSQ: edges between two quests in the SAME (expansion, section) whose
    #    genres match OR share the same JournalCategory (unifies Role Quests 1->5->1, Studium,
    #    Crystalline Mean, Wachumeqimeqi, etc.) are structural; cross-category hubs stay cross-edges.
    exp_earliest_main_genre: dict[int, int] = {}
    for n in all_nodes:
        if n["orig_section"] == "main" and n["genre"]:
            cur = exp_earliest_main_genre.get(n["expansion"])
            if cur is None or n["genre"] < cur:
                exp_earliest_main_genre[n["expansion"]] = n["genre"]

    def main_series_key(node: dict) -> int:
        if node["orig_section"] == "main":
            return node["genre"]
        return exp_earliest_main_genre.get(node["expansion"], node["genre"])

    struct_parents: dict[int, list[int]] = {nid: [] for nid in all_ids}
    cross_edges: list[tuple[int, int]] = []
    msq_relay_edges: list[tuple[int, int]] = []

    for v in sorted(all_ids):
        vn = nodes_by_id[v]
        for p in reduced_parents[v]:
            pn = nodes_by_id[p]
            if vn["section"] == "main" and pn["section"] == "main":
                if vn["expansion"] == pn["expansion"] and main_series_key(vn) == main_series_key(pn):
                    struct_parents[v].append(p)
                else:
                    msq_relay_edges.append((p, v))
            elif (
                vn["section"] != "main"
                and pn["section"] == vn["section"]
                and pn["expansion"] == vn["expansion"]
                and (
                    (vn["genre"] != 0 and vn["genre"] == pn["genre"])
                    or (vn["category"] != 0 and vn["category"] == pn["category"])
                )
            ):
                struct_parents[v].append(p)
            else:
                cross_edges.append((p, v))

    # Count structural degrees (used by frontend to highlight Fork & Merge junctions).
    for v, ps in struct_parents.items():
        nodes_by_id[v]["struct_in"] += len(ps)
        for p in ps:
            nodes_by_id[p]["struct_out"] += 1
    for p, v in msq_relay_edges:
        nodes_by_id[p]["struct_out"] += 1
        nodes_by_id[v]["struct_in"] += 1

    # Group nodes by expansion -> horizontal column.
    expansions = sorted({n["expansion"] for n in all_nodes})
    by_exp: dict[int, list[dict]] = defaultdict(list)
    for n in all_nodes:
        by_exp[n["expansion"]].append(n)

    # Phase 1: Build local DAG layouts for EVERY expansion's MSQ series lanes & non-MSQ story cards,
    # so we know the exact required column widths before final 2D matrix placement.
    main_series_cards: dict[int, list[dict]] = {}
    cell_cards: dict[tuple[int, str], list[dict]] = defaultdict(list)
    col_required_width = dict(COLUMN_TARGET_WIDTHS)

    for exp in expansions:
        exp_nodes = by_exp[exp]
        main_nodes = [n for n in exp_nodes if n["section"] == "main"]
        if main_nodes:
            # Split MSQ by JournalGenre into chronological horizontal parallel vertical lanes!
            by_msq_genre: dict[int, list[dict]] = defaultdict(list)
            for n in main_nodes:
                by_msq_genre[main_series_key(n)].append(n)

            # Topological chronological ordering of MSQ series within this expansion.
            g_keys = sorted(by_msq_genre.keys())
            g_succ: dict[int, set[int]] = {g: set() for g in g_keys}
            g_indeg: dict[int, int] = {g: 0 for g in g_keys}
            for p, v in msq_relay_edges:
                pn, vn = nodes_by_id[p], nodes_by_id[v]
                if pn["expansion"] == exp and vn["expansion"] == exp:
                    gp, gv = main_series_key(pn), main_series_key(vn)
                    if gp != gv and gv not in g_succ[gp]:
                        g_succ[gp].add(gv)
                        g_indeg[gv] += 1
            gq = deque(sorted((g for g, d in g_indeg.items() if d == 0), key=lambda g: (
                min(n["level"] for n in by_msq_genre[g]), g,
            )))
            ordered_g: list[int] = []
            while gq:
                g = gq.popleft()
                ordered_g.append(g)
                for nxt in sorted(g_succ[g]):
                    g_indeg[nxt] -= 1
                    if g_indeg[nxt] == 0:
                        gq.append(nxt)
            for g in g_keys:
                if g not in ordered_g:
                    ordered_g.append(g)

            cards_for_exp: list[dict] = []
            for gid in ordered_g:
                gnodes = by_msq_genre[gid]
                gids = [n["id"] for n in gnodes]
                m_coords, m_wps, mw, mh = _layout_layered_dag(
                    gids,
                    struct_parents,
                    lambda u: (
                        nodes_by_id[u]["scenario_type"],
                        nodes_by_id[u]["scenario_order"] or 10**9,
                        nodes_by_id[u]["sort"] or 10**9,
                        u,
                    ),
                    step_x=MAIN_LANE_X,
                    step_y=MAIN_STEP_Y,
                    align_roots_to_merge=True,
                )
                slug = f"g{gid}" if gid else "c0"
                arc_name = series_names.get(slug) or _lookup_name(lookups, "quest_genres", gid)
                min_lane_w = max(148.0, len(arc_name) * 12.0 + 48.0)
                card_w = max(min_lane_w, mw + 2 * CARD_PAD_X + 24.0)
                card_h = max(84.0, mh + CARD_HEADER_H + CARD_PAD_BOTTOM + 12.0)
                cards_for_exp.append({
                    "key": f"series:{slug}:{exp}",
                    "name": arc_name,
                    "kind": "series" if gid else "main",
                    "slug": slug if gid else "",
                    "section": "main",
                    "expansion": exp,
                    "genre_key": gid,
                    "nodes": gnodes,
                    "local_coords": m_coords,
                    "local_waypoints": m_wps,
                    "content_w": mw,
                    "content_h": mh,
                    "card_w": card_w,
                    "card_h": card_h,
                    "has_dag": True,
                })
            main_series_cards[exp] = cards_for_exp
            needed_main_w = (
                sum(c["card_w"] for c in cards_for_exp)
                + MAIN_CARD_GAP_X * max(0, len(cards_for_exp) - 1)
                + 32.0
            )
            col_required_width["main"] = max(col_required_width["main"], needed_main_w)

        # Build story-family cards for each non-MSQ column in this expansion.
        other_nodes = [n for n in exp_nodes if n["section"] != "main"]
        by_col_sec: dict[tuple[str, str], list[dict]] = defaultdict(list)
        for n in other_nodes:
            col_key = SECTION_TO_COLUMN[n["section"]]
            by_col_sec[(col_key, n["section"])].append(n)

        for (col_key, sec), sec_nodes in sorted(by_col_sec.items()):
            # Start with per-genre buckets; then merge buckets that share real structural
            # edges inside this (exp, section) (e.g. Role Quest intro + 5 role branches -> 1 card!).
            bucket_of: dict[int, str] = {}
            for n in sec_nodes:
                if n["series_slug"] and n["series_slug"] != "c0":
                    bucket_of[n["id"]] = f"s:{n['series_slug']}"
                else:
                    bucket_of[n["id"]] = f"u:{sec}"

            uf_parent = {b: b for b in set(bucket_of.values())}

            def uf_find(b: str) -> str:
                while uf_parent[b] != b:
                    uf_parent[b] = uf_parent[uf_parent[b]]
                    b = uf_parent[b]
                return b

            sec_id_set = {n["id"] for n in sec_nodes}
            for n in sec_nodes:
                nid = n["id"]
                for p in struct_parents[nid]:
                    if p in sec_id_set:
                        ra, rb = uf_find(bucket_of[nid]), uf_find(bucket_of[p])
                        if ra != rb:
                            if ra < rb:
                                uf_parent[rb] = ra
                            else:
                                uf_parent[ra] = rb

            merged_buckets: dict[str, list[dict]] = defaultdict(list)
            for n in sec_nodes:
                merged_buckets[uf_find(bucket_of[n["id"]])].append(n)

            max_card_inner_w = col_required_width[col_key] - 28.0 - 2 * CARD_PAD_X

            for bkey, bnodes in sorted(merged_buckets.items()):
                genres_present = sorted({n["genre"] for n in bnodes if n["genre"]})
                cats_present = sorted({n["category"] for n in bnodes if n["category"]})
                slugs_present = sorted({n["series_slug"] for n in bnodes if n["series_slug"] and n["series_slug"] != "c0"})

                if len(genres_present) == 1:
                    slug = slugs_present[0] if slugs_present else ""
                    genre_name = series_names.get(slug) or _lookup_name(lookups, "quest_genres", genres_present[0])
                    cat_name = _lookup_name(lookups, "quest_categories", cats_present[0]) if cats_present else ""
                    if genre_name in ("剧情任务", "日常任务") and cat_name:
                        short_sub = "剧情" if genre_name == "剧情任务" else "日常"
                        label = f"{cat_name} · {short_sub}"
                    else:
                        label = genre_name
                    kind = "series" if slug else "unknown"
                    card_key = f"series:{slug}:{exp}" if slug else f"unknown:{sec}:{exp}"
                elif len(genres_present) > 1:
                    # Unified multi-genre narrative family (e.g. Role Quests / Studium / Ixal)
                    cat_name = _lookup_name(lookups, "quest_categories", cats_present[0]) if cats_present else SECTION_LABEL[sec]
                    label = cat_name
                    slug = slugs_present[0] if slugs_present else ""
                    kind = "family"
                    card_key = f"family:{cats_present[0] if cats_present else 0}:{sec}:{exp}:{bkey}"
                else:
                    label = SECTION_LABEL[sec]
                    slug = ""
                    kind = "unknown"
                    card_key = f"unknown:{sec}:{exp}"

                c_coords, c_wps, content_w, content_h, has_dag = _layout_series_card(
                    bnodes, struct_parents, max_card_inner_w,
                )
                min_header_w = min(220.0, max(124.0, len(label) * 11.0 + 46.0))
                card_w = max(min_header_w, content_w + 2 * CARD_PAD_X)
                card_h = max(64.0, content_h + CARD_HEADER_H + CARD_PAD_BOTTOM)
                col_required_width[col_key] = max(col_required_width[col_key], card_w + 28.0)

                cell_cards[(exp, col_key)].append({
                    "key": card_key,
                    "name": label,
                    "kind": kind,
                    "slug": slug,
                    "section": sec,
                    "expansion": exp,
                    "nodes": bnodes,
                    "local_coords": c_coords,
                    "local_waypoints": c_wps,
                    "content_w": content_w,
                    "content_h": content_h,
                    "card_w": card_w,
                    "card_h": card_h,
                    "has_dag": has_dag,
                    "min_level": min(n["level"] for n in bnodes),
                })

    # Phase 2: Compute fixed X positions for the 6 horizontal columns.
    col_layout: dict[str, tuple[float, float]] = {}
    cur_col_x = ATLAS_MARGIN_X
    for col_key, _label, _color, _secs in COLUMN_SPECS:
        w = round(col_required_width[col_key], 1)
        col_layout[col_key] = (cur_col_x, w)
        cur_col_x += w + COLUMN_GAP

    total_content_width = cur_col_x - COLUMN_GAP - ATLAS_MARGIN_X
    world_width = round(cur_col_x - COLUMN_GAP + ATLAS_MARGIN_X, 1)

    # Phase 3: Place each Expansion row vertically top-to-bottom.
    versions: list[list] = []
    all_groups: list[dict] = []
    all_waypoints: dict[tuple[int, int], list[tuple[float, float]]] = {}

    cur_y = ATLAS_TOP_HEADER
    for exp in expansions:
        row_inner_y = cur_y + VERSION_HEADER
        # Place non-MSQ cards in their respective horizontal columns first to measure heights.
        max_col_h = 0.0
        for col_key, _label, _color, _secs in COLUMN_SPECS:
            if col_key == "main":
                continue
            cx, cw = col_layout[col_key]
            cards = cell_cards.get((exp, col_key), [])
            ch = _pack_cards_in_column(cards, cx, row_inner_y, cw)
            max_col_h = max(max_col_h, ch)
            for card in cards:
                all_groups.append(card)
                all_waypoints.update(card["world_waypoints"])

        # Measure & place the horizontal chronological MSQ series lane cards in Column 0.
        main_cx, main_cw = col_layout["main"]
        m_cards = main_series_cards.get(exp, [])
        main_h = max((c["card_h"] for c in m_cards), default=0.0) + 24.0 if m_cards else 0.0
        inner_h = max(360.0, main_h, max_col_h)
        version_h = inner_h + VERSION_HEADER + VERSION_FOOTER

        if m_cards:
            total_m_w = sum(c["card_w"] for c in m_cards) + MAIN_CARD_GAP_X * max(0, len(m_cards) - 1)
            cur_mx = main_cx + max(16.0, (main_cw - total_m_w) / 2.0)
            card_top = row_inner_y + 12.0
            card_by_genre: dict[int, dict] = {}
            for card in m_cards:
                cw = card["card_w"]
                ch = card["card_h"]
                card["rect"] = (cur_mx, card_top, cw, ch)
                origin_x = cur_mx + (cw - card["content_w"]) / 2.0
                origin_y = card_top + CARD_HEADER_H + 6.0
                for node in card["nodes"]:
                    lx, ly = card["local_coords"][node["id"]]
                    node["x"] = origin_x + lx
                    node["y"] = origin_y + ly
                for edge, pts in card["local_waypoints"].items():
                    all_waypoints[edge] = [(origin_x + px, origin_y + py) for px, py in pts]
                card_by_genre[card["genre_key"]] = card
                all_groups.append(card)
                cur_mx += cw + MAIN_CARD_GAP_X

            # Route clean vertical-gutter relay waypoints between adjacent MSQ series lanes.
            for p, v in msq_relay_edges:
                pn, vn = nodes_by_id[p], nodes_by_id[v]
                if pn["expansion"] == exp and vn["expansion"] == exp:
                    cp = card_by_genre.get(main_series_key(pn))
                    cv = card_by_genre.get(main_series_key(vn))
                    if cp and cv and cp is not cv:
                        gutter_x = (cp["rect"][0] + cp["rect"][2] + cv["rect"][0]) / 2.0
                        all_waypoints[(p, v)] = [
                            (gutter_x, pn["y"] + 16.0),
                            (gutter_x, vn["y"] - 16.0),
                        ]

        main_count = sum(len(c["nodes"]) for c in m_cards)
        versions.append([
            exp,
            _lookup_name(lookups, "expansions", exp),
            len(by_exp[exp]),
            main_count,
            round(ATLAS_MARGIN_X, 1),
            round(cur_y, 1),
            round(total_content_width, 1),
            round(version_h, 1),
        ])
        cur_y += version_h + VERSION_GAP

    world_height = round(cur_y - VERSION_GAP + 80.0, 1)

    # Assign stable group indices and attach every node to its group.
    version_order = {row[0]: idx for idx, row in enumerate(versions)}
    ordered_groups = sorted(
        all_groups,
        key=lambda g: (
            version_order[g["expansion"]],
            SECTION_ORDER.get(g["section"], 9),
            g["rect"][1],
            g["rect"][0],
            g["key"],
        ),
    )
    for g_idx, g in enumerate(ordered_groups):
        g["index"] = g_idx
        for node in g["nodes"]:
            node["group"] = g

    ordered_nodes = sorted(all_nodes, key=lambda n: n["id"])
    node_index = {n["id"]: idx for idx, n in enumerate(ordered_nodes)}

    # Build final compact edge list: 100% real game edges (ZERO synthetic edges!).
    edge_map: dict[tuple[int, int], int] = {}
    for v in sorted(all_ids):
        vn = nodes_by_id[v]
        kind = EDGE_OR if vn["prev_join"] == 2 and len(struct_parents[v]) >= 2 else EDGE_AND
        for p in struct_parents[v]:
            edge_map[(p, v)] = kind
    for p, v in msq_relay_edges:
        edge_map.setdefault((p, v), EDGE_RELAY)
    for p, v in cross_edges:
        edge_map.setdefault((p, v), EDGE_CROSS)
    # Mutual exclusion (QuestLock): deduplicate symmetric pairs (a, b) & (b, a) to one marker edge.
    seen_locks: set[tuple[int, int]] = set()
    for n in ordered_nodes:
        nid = n["id"]
        for lid in n["lock"]:
            if lid not in nodes_by_id or lid == nid:
                continue
            pair = (min(nid, lid), max(nid, lid))
            if pair not in seen_locks and pair not in edge_map and (pair[1], pair[0]) not in edge_map:
                seen_locks.add(pair)
                edge_map[pair] = EDGE_LOCK

    edges_payload: list[list] = []
    struct_edge_count = 0
    for (src, dst), kind in sorted(edge_map.items()):
        if kind in (EDGE_AND, EDGE_OR):
            struct_edge_count += 1
        entry: list = [node_index[src], node_index[dst], kind]
        wps = all_waypoints.get((src, dst))
        if wps:
            flat: list[float] = []
            for px, py in wps:
                flat.append(round(px, 1))
                flat.append(round(py, 1))
            entry.append(flat)
        edges_payload.append(entry)

    solo_by_quest: dict[int, list[dict]] = defaultdict(list)
    if quest_battle_rows:
        for row in quest_battle_rows:
            if len(row) >= 9:
                qid_raw, pos_raw, kind_raw, bid_raw, bname_raw, lv_req, lv_sync, t_lim, scene_raw = row[:9]
                solo_by_quest[int(qid_raw)].append({
                    "pos": int(pos_raw or 0),
                    "kind": str(kind_raw or "legacy"),
                    "battleId": int(bid_raw or 0),
                    "name": str(bname_raw or "").strip(),
                    "levelReq": int(lv_req or 0),
                    "levelSync": int(lv_sync or 0),
                    "timeLimit": int(t_lim or 0),
                    "scene": int(scene_raw or 0),
                })
            else:
                qid_raw, bname_raw = row[:2]
                solo_by_quest[int(qid_raw)].append({
                    "pos": len(solo_by_quest[int(qid_raw)]),
                    "kind": "instance" if str(bname_raw or "").strip() else "legacy",
                    "battleId": 0,
                    "name": str(bname_raw or "").strip(),
                    "levelReq": 0,
                    "levelSync": 0,
                    "timeLimit": 0,
                    "scene": 0,
                })

    def _solo_label_for(node: dict) -> str:
        entries = solo_by_quest.get(node["id"], [])
        if not entries:
            return ""
        qname = node["name"]
        distinct: list[str] = []
        for entry in entries:
            bname = entry["name"]
            if bname and bname != qname and not qname.endswith(bname) and bname not in distinct:
                distinct.append(bname)
        return " / ".join(distinct)

    node_payload = [
        [
            n["id"],
            n["name"],
            SECTION_ORDER[n["section"]],
            n["category"],
            n["genre"],
            n["level"],
            n["expansion"],
            n["place"],
            n["series_index"],
            n["series_total"],
            n["group"]["index"],
            round(n["x"], 1),
            round(n["y"], 1),
            n["prev_join"],
            n["event_icon"],
            n["struct_in"],
            n["struct_out"],
            len(solo_by_quest.get(n["id"], ())),
            _solo_label_for(n),
            n["quest_icon"],
        ]
        for n in ordered_nodes
    ]

    group_payload = [
        [
            g["key"],
            g["name"],
            SECTION_ORDER[g["section"]],
            len(g["nodes"]),
            round(g["rect"][0], 1),
            round(g["rect"][1], 1),
            round(g["rect"][2], 1),
            round(g["rect"][3], 1),
            1 if g["has_dag"] else 0,
            g["expansion"],
            g["kind"],
            g["slug"],
        ]
        for g in ordered_groups
    ]

    section_counts = {k: 0 for k in SECTION_ORDER}
    for n in ordered_nodes:
        section_counts[n["section"]] += 1

    sections_payload = []
    for key in SECTION_ORDER:
        col_key = SECTION_TO_COLUMN[key]
        cx, cw = col_layout[col_key]
        sections_payload.append([
            key, SECTION_LABEL[key], SECTION_COLORS[key], section_counts[key],
            round(cx, 1), round(ATLAS_TOP_HEADER, 1), round(cw, 1), round(world_height - ATLAS_TOP_HEADER - 80.0, 1),
        ])

    columns_payload = []
    for col_key, label, color, secs in COLUMN_SPECS:
        cx, cw = col_layout[col_key]
        cnt = sum(section_counts[s] for s in secs)
        columns_payload.append([
            col_key, label, color, list(secs), round(cx, 1), round(cw, 1), cnt,
        ])

    def lookup_payload(kind: str) -> list[list]:
        output = []
        for key, value in lookups.get(kind, {}).items():
            if isinstance(value, dict):
                val_name = value.get("name") or ""
            elif isinstance(value, list) and value:
                val_name = value[0]
            else:
                val_name = value
            output.append([int(key), str(val_name or "")])
        return sorted(output, key=lambda item: item[0])

    series_slugs_present = {
        n["series_slug"] for n in ordered_nodes if n["series_slug"] and n["series_slug"] != "c0"
    }
    dag_group_count = sum(1 for g in ordered_groups if g["has_dag"])
    split_count = sum(1 for n in ordered_nodes if n["struct_out"] >= 2)
    merge_count = sum(1 for n in ordered_nodes if n["struct_in"] >= 2)
    main_cx, main_cw = col_layout["main"]
    other_x = col_layout["chronicle"][0]

    # Build first-class Atlas duty nodes & quest <-> duty edges (optional toggleable layer).
    duties_payload: list[list] = []
    duty_edges_payload: list[list] = []
    if duty_rows and quest_duty_rows:
        duty_meta = {
            int(r[0]): {
                "id": int(r[0]),
                "name": clean_quest_name(r[1]),
                "contentType": int(r[2]),
                "typeName": str(r[3]),
                "expansion": int(r[4]),
                "levelReq": int(r[5]),
                "ilvlReq": int(r[6]),
                "image": int(r[7]),
            }
            for r in duty_rows
            if int(r[2]) in ATLAS_DUTY_CONTENT_TYPES
        }
        # Collect links involving valid quests & PvE duties.
        links_by_duty: dict[int, list[tuple[int, str]]] = defaultdict(list)
        links_by_quest_type: dict[tuple[int, int, str], list[int]] = defaultdict(list)
        for qid_raw, did_raw, role in quest_duty_rows:
            qid, did = int(qid_raw), int(did_raw)
            if qid not in node_index or did not in duty_meta or role not in DUTY_ROLE_CODE:
                continue
            links_by_duty[did].append((qid, role))
            links_by_quest_type[(qid, duty_meta[did]["contentType"], role)].append(did)

        # Collapse multi-floor / multi-variant unlocks from a single quest (e.g. 死者宫殿 5 layers).
        collapsed_into: dict[int, int] = {}
        collapsed_members: dict[int, list[int]] = {}
        collapsed_titles: dict[int, str] = {}
        for (qid, ctype, role), dids in links_by_quest_type.items():
            uniq = sorted(set(dids))
            if len(uniq) < 3:
                continue
            # Only collapse duties that are exclusively linked to this single quest.
            solo = [d for d in uniq if all(q == qid for q, _ in links_by_duty[d])]
            if len(solo) < 3:
                continue
            names = [duty_meta[d]["name"] for d in solo]
            prefix = _common_zh_prefix(names)
            if len(prefix) < 2:
                continue
            rep = solo[0]
            collapsed_members[rep] = solo
            collapsed_titles[rep] = f"{prefix}（{len(solo)} 阶段）"
            for d in solo[1:]:
                collapsed_into[d] = rep

        # Deduplicate canonical Atlas duty nodes & choose primary anchor quest.
        struct_children: dict[int, list[int]] = defaultdict(list)
        for v, ps in struct_parents.items():
            for p in ps:
                struct_children[p].append(v)

        section_anchor_rank = {
            "main": 0,
            "chronicle": 1,
            "side": 2,
            "tribe": 3,
            "job": 4,
            "other": 5,
            "seasonal": 6,
            "unknown": 7,
        }
        canonical_links: dict[int, list[tuple[int, str]]] = defaultdict(list)
        for did, qlinks in links_by_duty.items():
            rep = collapsed_into.get(did, did)
            for qid, role in qlinks:
                if (qid, role) not in canonical_links[rep]:
                    canonical_links[rep].append((qid, role))

        anchored_by_quest: dict[int, list[int]] = defaultdict(list)
        anchor_for_duty: dict[int, int] = {}
        for rep in sorted(canonical_links):
            qlinks = canonical_links[rep]
            d_exp = duty_meta[rep]["expansion"]
            best_qid = min(
                qlinks,
                key=lambda qr: (
                    1 if qr[1] == "require_clear" else 0,
                    0 if nodes_by_id[qr[0]]["expansion"] == d_exp else 1,
                    section_anchor_rank.get(nodes_by_id[qr[0]]["section"], 9),
                    0 if qr[1] == "unlock" else 1,
                    qr[0],
                ),
            )[0]
            anchor_for_duty[rep] = best_qid
            anchored_by_quest[best_qid].append(rep)

        duty_idx_map: dict[int, int] = {}
        for rep in sorted(canonical_links):
            d = duty_meta[rep]
            aqid = anchor_for_duty[rep]
            aq = nodes_by_id[aqid]
            ag = aq["group"]
            peers = anchored_by_quest[aqid]
            slot = peers.index(rep)
            count = len(peers)

            # Place inline on the vertical track midpoint when a same-group structural child is directly below.
            same_col_children = [
                nodes_by_id[c]
                for c in struct_children.get(aqid, [])
                if nodes_by_id[c]["group"] is ag
                and nodes_by_id[c]["y"] > aq["y"] + 8.0
                and abs(nodes_by_id[c]["x"] - aq["x"]) <= 14.0
            ]
            if same_col_children:
                nxt = min(same_col_children, key=lambda c: c["y"])
                base_x = aq["x"]
                base_y = (aq["y"] + nxt["y"]) / 2.0
                if count > 1:
                    # Stagger along the vertical segment so diamonds stay inside the track column.
                    span = min(14.0, max(6.0, (nxt["y"] - aq["y"]) * 0.45))
                    frac = (slot / (count - 1)) - 0.5
                    base_y += frac * span
                    base_x += (-1 if slot % 2 == 0 else 1) * 7.0
            else:
                base_x = aq["x"]
                base_y = aq["y"] + 18.0
                # Avoid colliding with another node in dense solo grids.
                if any(
                    other["id"] != aqid
                    and abs(other["x"] - base_x) < 14.0
                    and abs(other["y"] - base_y) < 14.0
                    for other in ag["nodes"]
                ):
                    base_x = aq["x"] + 14.0
                    base_y = aq["y"] - 11.0
                if count > 1:
                    # Stack cleanly in a compact 2-wide vertical stagger without spilling across columns.
                    row_i = slot // 2
                    col_i = slot % 2
                    base_x += (col_i - 0.5) * 14.0 if count > 1 else 0.0
                    base_y += row_i * 14.0

            member_ids = collapsed_members.get(rep, [])
            member_names = [duty_meta[mid]["name"] for mid in member_ids]
            duty_idx_map[rep] = len(duties_payload)
            duties_payload.append([
                d["id"],
                collapsed_titles.get(rep, d["name"]),
                d["typeName"],
                d["contentType"],
                d["levelReq"],
                d["ilvlReq"],
                d["expansion"],
                ag["index"],
                round(base_x, 1),
                round(base_y, 1),
                d["image"],
                member_names,
            ])

        for rep in sorted(canonical_links):
            didx = duty_idx_map[rep]
            for qid, role in sorted(canonical_links[rep], key=lambda qr: (DUTY_ROLE_CODE[qr[1]], qr[0])):
                duty_edges_payload.append([node_index[qid], didx, DUTY_ROLE_CODE[role]])

    return {
        "schema": 3,
        "meta": {
            "questCount": len(ordered_nodes),
            "dutyCount": len(duties_payload),
            "dutyLinkCount": len(duty_edges_payload),
            "soloBattleQuestCount": sum(1 for row in node_payload if row[17] > 0),
            "soloBattleCount": sum(int(row[17]) for row in node_payload),
            "linkCount": len(edges_payload),
            "structLinkCount": struct_edge_count,
            "explicitLinkCount": len(edges_payload),
            "seriesCount": len(series_slugs_present),
            "chainCount": dag_group_count,
            "splitCount": split_count,
            "mergeCount": merge_count,
            "worldWidth": world_width,
            "worldHeight": world_height,
            "mainX": round(main_cx, 1),
            "mainWidth": round(main_cw, 1),
            "otherX": round(other_x, 1),
            "topHeader": ATLAS_TOP_HEADER,
        },
        "columns": columns_payload,
        "sections": sections_payload,
        "versions": versions,
        "groups": group_payload,
        "nodes": node_payload,
        "edges": edges_payload,
        "duties": duties_payload,
        "dutyEdges": duty_edges_payload,
        "lookups": {
            "expansions": lookup_payload("expansions"),
            "categories": lookup_payload("quest_categories"),
            "genres": lookup_payload("quest_genres"),
            "places": lookup_payload("places"),
        },
    }


def prepare_quests(*, root, conn: sqlite3.Connection, lookups: dict[str, dict], emit_json, digest: str) -> str:
    quest_cols = {row[1] for row in conn.execute("PRAGMA table_info(quests)").fetchall()}
    repeatable_expr = "repeatable" if "repeatable" in quest_cols else "0"
    event_icon_expr = "event_icon" if "event_icon" in quest_cols else "0"
    rows = conn.execute(
        f"""
        SELECT id, name, section, category, genre, level, expansion, place, sort,
               {event_icon_expr}, {repeatable_expr}, rewards_json
        FROM quests
        ORDER BY id
        """
    ).fetchall()
    if not rows:
        return ""

    genres = lookups.get("quest_genres", {})
    categories = lookups.get("quest_categories", {})
    places = lookups.get("places", {})
    expansions = lookups.get("expansions", {})

    index_rows = []
    categories_out: dict[str, list] = {}
    genres_out: dict[str, list] = {}
    used_places: set[str] = set()
    section_counts: dict[str, int] = {k: 0 for k in SECTION_ORDER}
    min_level = 10**9
    max_level = 0

    has_item_relations = bool(
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'item_relations'"
        ).fetchone()
    )
    reward_counts: dict[int, int] = {}
    if has_item_relations:
        reward_counts = {
            int(qid): int(cnt)
            for qid, cnt in conn.execute(
                """
                SELECT target_id, COUNT(*)
                FROM item_relations
                WHERE kind = 'quest' AND direction = 'source'
                GROUP BY target_id
                """
            )
        }

    for qid, name, section, category, genre, level, expansion, place, sort, event_icon, repeatable, rewards_json in rows:
        name = clean_quest_name(name)
        rewards = json.loads(rewards_json)
        item_reward_count = reward_counts.get(qid, 0) if has_item_relations else len(rewards.get("items", []))
        quest_icon = resolve_quest_icon(event_icon, repeatable)
        index_rows.append([
            qid, name, section, category, genre, level, expansion,
            place, sort, event_icon,
            rewards.get("gil") or 0,
            rewards.get("exp") or 0,
            item_reward_count,
            quest_icon,
        ])
        section_counts[section] = section_counts.get(section, 0) + 1
        cat_key = str(category)
        if cat_key not in categories_out:
            cat = categories.get(cat_key)
            categories_out[cat_key] = [cat["name"] if cat else "未分类", section, 0]
        categories_out[cat_key][2] += 1

        genre_key = str(genre)
        if genre_key not in genres_out:
            g = genres.get(genre_key)
            genres_out[genre_key] = [g["name"] if g else "未分类", category]
        used_places.add(str(place))
        if level < min_level:
            min_level = level
        if level > max_level:
            max_level = level

    filters = {
        "sections": [
            [key, SECTION_LABEL[key], section_counts.get(key, 0)]
            for key in sorted(SECTION_ORDER, key=SECTION_ORDER.get)
        ],
        "categories": categories_out,
        "genres": genres_out,
        "places": {key: places[key] for key in places if key in used_places},
        "expansions": expansions,
        "levels": [min_level, max_level],
        "count": len(rows),
    }

    payload = (b"quest-facets-graph-v15\0" + digest.encode() + json.dumps(filters, ensure_ascii=False, sort_keys=True).encode())
    asset_path = "generated/quests-" + hashlib.sha256(payload).hexdigest()[:16]
    assets = root / "static" / asset_path
    emit_json(assets / "index.json", index_rows)
    emit_json(assets / "filters.json", filters)

    has_series = bool(
        conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'quest_series'").fetchone()
    )
    series_rows = conn.execute("SELECT slug, name, section, total FROM quest_series").fetchall() if has_series else []
    has_links = bool(
        conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'quest_links'").fetchone()
    )
    link_rows = conn.execute(
        "SELECT quest_id, kind, target_quest_id FROM quest_links ORDER BY quest_id, kind, pos"
    ).fetchall() if has_links else None
    has_duties = bool(
        conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'duties'").fetchone()
        and conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'quest_duties'").fetchone()
    )
    duty_rows = conn.execute(
        "SELECT id, name, content_type, type_name, expansion, level_req, ilvl_req, image FROM duties ORDER BY id"
    ).fetchall() if has_duties else None
    quest_duty_rows = conn.execute(
        "SELECT quest_id, duty_id, role FROM quest_duties ORDER BY quest_id, pos, duty_id"
    ).fetchall() if has_duties else None
    has_quest_battles = bool(
        conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'quest_battles'").fetchone()
    )
    quest_battle_rows = conn.execute(
        """
        SELECT quest_id, pos, kind, battle_id, name, level_req, level_sync, time_limit, scene
        FROM quest_battles
        ORDER BY quest_id, pos
        """
    ).fetchall() if has_quest_battles else None

    prev_join_expr = "prev_join" if "prev_join" in quest_cols else "1"
    prev_json_expr = "prev_json" if "prev_json" in quest_cols else "'[]'"
    next_json_expr = "next_json" if "next_json" in quest_cols else "'[]'"
    lock_json_expr = "lock_json" if "lock_json" in quest_cols else "'[]'"
    graph_rows = conn.execute(
        f"""
        SELECT id, name, section, category, genre, level, expansion, place, sort,
               series_slug, series_index, {prev_json_expr}, {next_json_expr}, {lock_json_expr},
               {prev_join_expr}, {event_icon_expr}, {repeatable_expr}
        FROM quests
        ORDER BY id
        """
    ).fetchall()
    atlas = build_quest_atlas(
        graph_rows, lookups, series_rows, link_rows, duty_rows, quest_duty_rows, quest_battle_rows,
    )
    emit_json(assets / "graph.json", atlas)
    print(f"Prepared {len(rows)} quest search records and {atlas['meta']['questCount']} atlas nodes -> static/{asset_path}")
    return asset_path
