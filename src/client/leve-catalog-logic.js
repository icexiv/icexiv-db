// Pure state, filtering, sorting, grouping & pagination logic for /leves/ catalog.
// Shared between src/client/leve-catalog.js (browser) and tests/leve-catalog.test.cjs (Node).

export const LEVE_TABS = [
  ['all', '全部'],
  ['craft', '制作'],
  ['gathering', '采集'],
  ['battle', '战斗'],
  ['company', '军队'],
];

export const CATEGORY_LABELS = {
  craft: '制作',
  gathering: '采集',
  battle: '战斗',
  company: '军队',
};

export const EXP_PREFIX = {
  '0': '2.0',
  '1': '3.0',
  '2': '4.0',
  '3': '5.0',
  '4': '6.0',
  '5': '7.0',
};

export const LEVE_SORT_FIELDS = [
  { key: 'level', label: '等级', defaultDir: 'asc' },
  { key: 'exp', label: '经验', defaultDir: 'desc' },
  { key: 'gil', label: '金币', defaultDir: 'desc' },
];

export const LEVE_SORTS = new Set([
  'level-asc',
  'level-desc',
  'exp-desc',
  'exp-asc',
  'gil-desc',
  'gil-asc',
]);

export const LEVE_GROUP_MODES = [
  ['expansion', '按资料片'],
  ['hub', '按发行据点'],
  ['none', '不分组'],
];

export const JOB_GROUP_ORDER = ['craft', 'gathering', 'battle', 'company'];

export function normalizeSort(raw) {
  if (raw && LEVE_SORTS.has(raw)) return raw;
  if (raw === 'level') return 'level-asc';
  if (raw === 'exp') return 'exp-desc';
  if (raw === 'gil') return 'gil-desc';
  return 'level-asc';
}

export function normalizeGroup(raw) {
  if (raw === 'expansion' || raw === 'hub' || raw === 'none') return raw;
  return 'expansion';
}

export function parseSort(sort) {
  const normalized = normalizeSort(sort);
  const dash = normalized.indexOf('-');
  return {
    field: normalized.slice(0, dash),
    dir: normalized.slice(dash + 1),
  };
}

export function nextSortForField(currentSort, field) {
  const spec = LEVE_SORT_FIELDS.find(s => s.key === field);
  if (!spec) return 'level-asc';
  const cur = parseSort(currentSort);
  if (cur.field === field) {
    return `${field}-${cur.dir === 'asc' ? 'desc' : 'asc'}`;
  }
  return `${field}-${spec.defaultDir}`;
}

export function readLeveState(search) {
  const params = new URLSearchParams(search);
  const rawTab = params.get('tab');
  return {
    query: (params.get('q') || '').trim(),
    tab: LEVE_TABS.some(([k]) => k === rawTab) ? rawTab : 'all',
    type: params.get('type') || '',
    exp: params.get('exp') || '',
    place: params.get('place') || '',
    large: params.get('large') === '1' || params.get('large') === 'true',
    repeat: params.get('repeat') === '1' || params.get('repeat') === 'true',
    sort: normalizeSort(params.get('sort')),
    group: normalizeGroup(params.get('group')),
    page: Math.max(1, Number(params.get('page')) || 1),
  };
}

export function writeLeveSearchParams(searchParams, state) {
  for (const key of ['q', 'tab', 'type', 'exp', 'place', 'large', 'repeat', 'sort', 'group', 'page']) {
    searchParams.delete(key);
  }
  if (state.query) searchParams.set('q', state.query);
  if (state.tab !== 'all') searchParams.set('tab', state.tab);
  if (state.type) searchParams.set('type', state.type);
  if (state.exp !== '') searchParams.set('exp', state.exp);
  if (state.place) searchParams.set('place', state.place);
  if (state.large) searchParams.set('large', '1');
  if (state.repeat) searchParams.set('repeat', '1');
  if (state.sort !== 'level-asc') searchParams.set('sort', state.sort);
  if (state.group !== 'expansion') searchParams.set('group', state.group);
  if (state.page > 1) searchParams.set('page', String(state.page));
  return searchParams;
}

export function formatExpLabel(expKey, expansions) {
  const key = String(expKey);
  const prefix = EXP_PREFIX[key] || '';
  const name = expansions?.[key] || '';
  return prefix && name ? `${prefix} ${name}` : (name || prefix || key);
}

/**
 * Returns grouped job/GC tab descriptors for the active top category tab.
 * - 'battle' returns [] (only 1 battle assignment type -> hide bar)
 * - 'craft' / 'gathering' / 'company' returns a single group of matching types
 * - 'all' returns up to 4 groups in canonical order: craft(8) | gathering(3) | battle(1) | company(3)
 */
export function buildJobTabGroups(tab, assignTypes) {
  if (tab === 'battle') return [];
  const byCategory = new Map(JOB_GROUP_ORDER.map(cat => [cat, []]));
  for (const [id, meta] of Object.entries(assignTypes || {})) {
    if (!meta || !byCategory.has(meta.category)) continue;
    byCategory.get(meta.category).push({
      id: String(id),
      name: meta.name || '',
      icon: Number(meta.icon || 0),
      category: meta.category,
    });
  }
  for (const list of byCategory.values()) {
    list.sort((a, b) => Number(a.id) - Number(b.id));
  }
  if (tab === 'all') {
    return JOB_GROUP_ORDER
      .map(cat => ({ category: cat, items: byCategory.get(cat) || [] }))
      .filter(g => g.items.length > 0);
  }
  const items = byCategory.get(tab) || [];
  return items.length > 1 ? [{ category: tab, items }] : [];
}

export function filterLeves(rows, state) {
  const q = (state.query || '').toLowerCase();
  const typeFilter = state.type ? Number(state.type) : 0;
  const expFilter = state.exp !== '' ? Number(state.exp) : -1;
  const placeFilter = state.place ? Number(state.place) : 0;

  const filtered = [];
  for (const row of rows) {
    const [
      id, name, , cat, assignType, exp, issuedPlaceId,
      allowanceCost, repeats, , , clientName, turnInName,
    ] = row;
    if (state.tab !== 'all' && cat !== state.tab) continue;
    if (typeFilter && assignType !== typeFilter) continue;
    if (expFilter >= 0 && exp !== expFilter) continue;
    if (placeFilter && issuedPlaceId !== placeFilter) continue;
    if (state.large && allowanceCost <= 1) continue;
    if (state.repeat && repeats <= 0) continue;
    if (q) {
      const hit =
        String(id).includes(q) ||
        (name && name.toLowerCase().includes(q)) ||
        (clientName && clientName.toLowerCase().includes(q)) ||
        (turnInName && turnInName.toLowerCase().includes(q));
      if (!hit) continue;
    }
    filtered.push(row);
  }
  return filtered;
}

/**
 * Comparator for leve index rows:
 * - level-asc / level-desc: by level then id
 * - exp-desc / exp-asc: non-zero exp_reward ALWAYS ranks before 0 (0 sinks to bottom)
 * - gil-desc / gil-asc: non-zero gil_reward ALWAYS ranks before 0 (0 sinks to bottom)
 */
export function compareLeves(a, b, sort) {
  const { field, dir } = parseSort(sort);
  const mult = dir === 'desc' ? -1 : 1;

  if (field === 'exp' || field === 'gil') {
    const idx = field === 'exp' ? 9 : 10;
    const av = a[idx] || 0;
    const bv = b[idx] || 0;
    const aHas = av > 0;
    const bHas = bv > 0;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (av !== bv) return mult * (av - bv);
    return mult * (a[2] - b[2]) || a[0] - b[0];
  }

  return mult * (a[2] - b[2]) || a[0] - b[0];
}

export function groupAndPaginateLeves(filtered, {
  sort = 'level-asc',
  group = 'expansion',
  page = 1,
  pageSize = 50,
  expansions = {},
  places = {},
  issuedPlaces = [],
} = {}) {
  const sorted = [...filtered].sort((a, b) => compareLeves(a, b, sort));
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.max(1, Math.min(page, totalPages));
  const start = (safePage - 1) * pageSize;

  const mode = normalizeGroup(group);
  if (mode === 'none') {
    return {
      grouped: false,
      mode,
      total,
      totalPages,
      page: safePage,
      slice: sorted.slice(start, start + pageSize),
      pageGroups: [],
    };
  }

  let allGroups = [];
  if (mode === 'expansion') {
    const byExp = new Map();
    for (const row of sorted) {
      const ek = Number(row[5] ?? 0);
      let list = byExp.get(ek);
      if (!list) {
        list = [];
        byExp.set(ek, list);
      }
      list.push(row);
    }
    const expDir = normalizeSort(sort) === 'level-asc' ? 1 : -1;
    const orderedKeys = [...byExp.keys()].sort((a, b) => expDir * (a - b));
    allGroups = orderedKeys.map(ek => {
      const list = byExp.get(ek);
      return {
        key: String(ek),
        title: formatExpLabel(String(ek), expansions),
        subtitle: '',
        totalCount: list.length,
        rows: list,
      };
    });
  } else {
    // 'hub': group by issuedPlaceId, ordered by each hub's top matching row under the active sort.
    const expByPlace = new Map();
    for (const item of issuedPlaces) {
      expByPlace.set(Number(item.id), Number(item.expansion));
    }
    const byHub = new Map();
    for (const row of sorted) {
      const pid = Number(row[6] ?? 0);
      let list = byHub.get(pid);
      if (!list) {
        list = [];
        byHub.set(pid, list);
      }
      list.push(row);
    }
    allGroups = [...byHub.entries()].map(([pid, list]) => {
      const placeName = pid ? (places[String(pid)] || `地点 #${pid}`) : '其他据点';
      const expId = expByPlace.has(pid) ? expByPlace.get(pid) : Number(list[0]?.[5] ?? 0);
      return {
        key: String(pid),
        title: placeName,
        subtitle: formatExpLabel(String(expId), expansions),
        totalCount: list.length,
        rows: list,
      };
    });
  }

  let offset = start;
  let remaining = pageSize;
  const pageGroups = [];
  for (const grp of allGroups) {
    if (offset >= grp.rows.length) {
      offset -= grp.rows.length;
      continue;
    }
    const slice = grp.rows.slice(offset, offset + remaining);
    pageGroups.push({
      key: grp.key,
      title: grp.title,
      subtitle: grp.subtitle,
      totalCount: grp.totalCount,
      rows: slice,
    });
    offset = 0;
    remaining -= slice.length;
    if (remaining <= 0) break;
  }

  return {
    grouped: true,
    mode,
    total,
    totalPages,
    page: safePage,
    slice: [],
    pageGroups,
  };
}
