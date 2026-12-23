// Unit tests for /leves/ catalog pure logic (job icon tab groups, reward sorting with 0-sinking, grouping & URL state).
const assert = require('node:assert/strict');
const { test } = require('node:test');

const logicPromise = import('../src/client/leve-catalog-logic.js');

const ASSIGN_TYPES = {
  '1': { name: '佣兵作业', icon: 62501, category: 'battle' },
  '2': { name: '采矿工', icon: 62510, category: 'gathering' },
  '3': { name: '园艺工', icon: 62511, category: 'gathering' },
  '4': { name: '捕鱼人', icon: 62512, category: 'gathering' },
  '5': { name: '刻木匠', icon: 62502, category: 'craft' },
  '6': { name: '锻铁匠', icon: 62503, category: 'craft' },
  '7': { name: '铸甲匠', icon: 62504, category: 'craft' },
  '8': { name: '雕金匠', icon: 62505, category: 'craft' },
  '9': { name: '制革匠', icon: 62506, category: 'craft' },
  '10': { name: '裁衣匠', icon: 62507, category: 'craft' },
  '11': { name: '炼金术士', icon: 62508, category: 'craft' },
  '12': { name: '烹调师', icon: 62509, category: 'craft' },
  '13': { name: '黑涡团', icon: 61461, category: 'company' },
  '14': { name: '双蛇党', icon: 61462, category: 'company' },
  '15': { name: '恒辉队', icon: 61463, category: 'company' },
};

const EXPANSIONS = {
  '0': '重生之境',
  '1': '苍穹之禁城',
  '4': '晓月之终途',
  '5': '金曦之遗辉',
};

const PLACES = {
  '51': '乌尔达哈',
  '2300': '伊修加德基础层',
  '3706': '旧萨雷安',
  '4504': '图莱尤拉',
};

const ISSUED_PLACES = [
  { id: 51, name: '乌尔达哈', expansion: 0 },
  { id: 2300, name: '伊修加德基础层', expansion: 1 },
  { id: 3706, name: '旧萨雷安', expansion: 4 },
  { id: 4504, name: '图莱尤拉', expansion: 5 },
];

// [id, name, level, cat, assignType, exp, issuedPlaceId, allowanceCost, repeats, expReward, gilReward, client, turnInName, turnInQty, canHq]
const SAMPLE_ROWS = [
  [10, '初级炼金委托', 10, 'craft', 11, 0, 51, 1, 0, 5200, 280, '委托人A', '蒸馏水', 3, 1],
  [20, '野外佣兵讨伐', 20, 'battle', 1, 0, 51, 1, 0, 0, 0, '委托人B', '', 0, 0],
  [30, '黑涡团补给', 30, 'company', 13, 0, 51, 1, 0, 0, 0, '黑涡团', '', 0, 0],
  [40, '大规模炼金', 58, 'craft', 11, 1, 2300, 10, 0, 4852950, 6240, '委托人C', '强力药', 1, 1],
  [50, '晓月炼金委托', 86, 'craft', 11, 4, 3706, 1, 0, 1248870, 5000, '复读生 本格尔', '巨匠药酒', 3, 1],
  [60, '图莱尤拉炼金', 98, 'craft', 11, 5, 4504, 1, 2, 4183380, 5180, '委托人D', '黄金药水', 3, 1],
  [70, '采矿调查', 80, 'gathering', 2, 4, 3706, 1, 0, 0, 1200, '委托人E', '', 0, 0],
];

test('buildJobTabGroups returns canonical icon groups per top tab and hides battle', async () => {
  const { buildJobTabGroups } = await logicPromise;

  const allGroups = buildJobTabGroups('all', ASSIGN_TYPES);
  assert.deepEqual(allGroups.map(g => g.category), ['craft', 'gathering', 'battle', 'company']);
  assert.deepEqual(allGroups.map(g => g.items.length), [8, 3, 1, 3]);
  assert.deepEqual(allGroups[0].items.map(i => i.icon), [62502, 62503, 62504, 62505, 62506, 62507, 62508, 62509]);
  assert.deepEqual(allGroups[3].items.map(i => i.icon), [61461, 61462, 61463]);

  const craftGroups = buildJobTabGroups('craft', ASSIGN_TYPES);
  assert.equal(craftGroups.length, 1);
  assert.equal(craftGroups[0].items.length, 8);

  const gatherGroups = buildJobTabGroups('gathering', ASSIGN_TYPES);
  assert.equal(gatherGroups.length, 1);
  assert.equal(gatherGroups[0].items.length, 3);

  const companyGroups = buildJobTabGroups('company', ASSIGN_TYPES);
  assert.equal(companyGroups.length, 1);
  assert.equal(companyGroups[0].items.length, 3);

  const battleGroups = buildJobTabGroups('battle', ASSIGN_TYPES);
  assert.deepEqual(battleGroups, []);
});

test('nextSortForField toggles active sort and uses desc default for exp/gil', async () => {
  const { nextSortForField, normalizeSort } = await logicPromise;

  assert.equal(nextSortForField('level-asc', 'level'), 'level-desc');
  assert.equal(nextSortForField('level-desc', 'level'), 'level-asc');
  assert.equal(nextSortForField('level-asc', 'exp'), 'exp-desc');
  assert.equal(nextSortForField('exp-desc', 'exp'), 'exp-asc');
  assert.equal(nextSortForField('exp-asc', 'exp'), 'exp-desc');
  assert.equal(nextSortForField('exp-asc', 'gil'), 'gil-desc');
  assert.equal(nextSortForField('gil-desc', 'gil'), 'gil-asc');
  assert.equal(nextSortForField('gil-asc', 'level'), 'level-asc');

  // Legacy & shorthand sort normalization
  assert.equal(normalizeSort('exp-desc'), 'exp-desc');
  assert.equal(normalizeSort('exp'), 'exp-desc');
  assert.equal(normalizeSort('gil'), 'gil-desc');
  assert.equal(normalizeSort('level'), 'level-asc');
  assert.equal(normalizeSort('unknown'), 'level-asc');
});

test('compareLeves sinks 0 EXP and 0 Gil rows to bottom in both asc and desc', async () => {
  const { compareLeves } = await logicPromise;

  const expDesc = [...SAMPLE_ROWS].sort((a, b) => compareLeves(a, b, 'exp-desc'));
  assert.deepEqual(expDesc.map(r => r[9]), [4852950, 4183380, 1248870, 5200, 0, 0, 0]);

  const expAsc = [...SAMPLE_ROWS].sort((a, b) => compareLeves(a, b, 'exp-asc'));
  assert.deepEqual(expAsc.map(r => r[9]), [5200, 1248870, 4183380, 4852950, 0, 0, 0]);

  const gilDesc = [...SAMPLE_ROWS].sort((a, b) => compareLeves(a, b, 'gil-desc'));
  assert.deepEqual(gilDesc.map(r => r[10]), [6240, 5180, 5000, 1200, 280, 0, 0]);

  const gilAsc = [...SAMPLE_ROWS].sort((a, b) => compareLeves(a, b, 'gil-asc'));
  assert.deepEqual(gilAsc.map(r => r[10]), [280, 1200, 5000, 5180, 6240, 0, 0]);
});

test('groupAndPaginateLeves supports expansion, hub, and none grouping with pagination', async () => {
  const { groupAndPaginateLeves } = await logicPromise;

  // Expansion grouping: level-asc -> 2.0..7.0
  const expAsc = groupAndPaginateLeves(SAMPLE_ROWS, {
    sort: 'level-asc',
    group: 'expansion',
    page: 1,
    pageSize: 50,
    expansions: EXPANSIONS,
    places: PLACES,
    issuedPlaces: ISSUED_PLACES,
  });
  assert.equal(expAsc.grouped, true);
  assert.deepEqual(expAsc.pageGroups.map(g => g.title), [
    '2.0 重生之境',
    '3.0 苍穹之禁城',
    '6.0 晓月之终途',
    '7.0 金曦之遗辉',
  ]);
  assert.deepEqual(expAsc.pageGroups.map(g => g.totalCount), [3, 1, 2, 1]);

  // Expansion grouping: gil-desc -> 7.0..2.0, rows within each expansion sorted by gil-desc with 0 sunk
  const expGilDesc = groupAndPaginateLeves(SAMPLE_ROWS, {
    sort: 'gil-desc',
    group: 'expansion',
    page: 1,
    pageSize: 50,
    expansions: EXPANSIONS,
    places: PLACES,
    issuedPlaces: ISSUED_PLACES,
  });
  assert.deepEqual(expGilDesc.pageGroups.map(g => g.key), ['5', '4', '1', '0']);
  assert.deepEqual(expGilDesc.pageGroups[1].rows.map(r => r[10]), [5000, 1200]);
  assert.deepEqual(expGilDesc.pageGroups[3].rows.map(r => r[10]), [280, 0, 0]);

  // Hub grouping: gil-desc orders hubs by highest Gil leve first, with expansion subtitle
  const hubGilDesc = groupAndPaginateLeves(SAMPLE_ROWS, {
    sort: 'gil-desc',
    group: 'hub',
    page: 1,
    pageSize: 50,
    expansions: EXPANSIONS,
    places: PLACES,
    issuedPlaces: ISSUED_PLACES,
  });
  assert.deepEqual(hubGilDesc.pageGroups.map(g => `${g.title} · ${g.subtitle}`), [
    '伊修加德基础层 · 3.0 苍穹之禁城',
    '图莱尤拉 · 7.0 金曦之遗辉',
    '旧萨雷安 · 6.0 晓月之终途',
    '乌尔达哈 · 2.0 重生之境',
  ]);

  // Pagination across groups (pageSize = 2)
  const page2 = groupAndPaginateLeves(SAMPLE_ROWS, {
    sort: 'level-asc',
    group: 'expansion',
    page: 2,
    pageSize: 2,
    expansions: EXPANSIONS,
    places: PLACES,
    issuedPlaces: ISSUED_PLACES,
  });
  assert.equal(page2.totalPages, 4);
  assert.equal(page2.pageGroups.length, 2);
  assert.equal(page2.pageGroups[0].key, '0');
  assert.equal(page2.pageGroups[0].totalCount, 3);
  assert.equal(page2.pageGroups[0].rows.length, 1);
  assert.equal(page2.pageGroups[1].key, '1');
  assert.equal(page2.pageGroups[1].rows.length, 1);

  // None (flat) grouping
  const flat = groupAndPaginateLeves(SAMPLE_ROWS, {
    sort: 'exp-desc',
    group: 'none',
    page: 1,
    pageSize: 3,
    expansions: EXPANSIONS,
    places: PLACES,
    issuedPlaces: ISSUED_PLACES,
  });
  assert.equal(flat.grouped, false);
  assert.deepEqual(flat.slice.map(r => r[0]), [40, 60, 50]);
});

test('readLeveState and writeLeveSearchParams round-trip URL parameters cleanly', async () => {
  const { readLeveState, writeLeveSearchParams } = await logicPromise;

  const def = readLeveState('');
  assert.equal(def.tab, 'all');
  assert.equal(def.sort, 'level-asc');
  assert.equal(def.group, 'expansion');
  assert.equal(writeLeveSearchParams(new URLSearchParams(), def).toString(), '');

  const custom = readLeveState('?tab=craft&type=11&group=hub&sort=gil-desc&exp=4&place=3706&page=2');
  assert.deepEqual(custom, {
    query: '',
    tab: 'craft',
    type: '11',
    exp: '4',
    place: '3706',
    large: false,
    repeat: false,
    sort: 'gil-desc',
    group: 'hub',
    page: 2,
  });
  assert.equal(
    writeLeveSearchParams(new URLSearchParams(), custom).toString(),
    'tab=craft&type=11&exp=4&place=3706&sort=gil-desc&group=hub&page=2',
  );
});
