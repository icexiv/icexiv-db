const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const { Database } = require('bun:sqlite');
const { createRelationRegistry, formatQuestItemMeta } = require('../src/lib/item-relations.ts');
const { QUEST_ICON_KEYS, cleanQuestName, resolveLeveIcon, resolveQuestIcon } = require('../src/lib/quest-icons.ts');

test('formatQuestItemMeta formats currency and tomestone roles', () => {
  const noopLookup = () => undefined;
  assert.equal(formatQuestItemMeta('currency', 300, false, null, noopLookup).roleLabel, '任务货币');
  assert.equal(formatQuestItemMeta('tomestone', 15, false, null, noopLookup).roleLabel, '神典石奖励');
});

test('createRelationRegistry loads achievement, triple_triad, mirage_outfit and fallback shopName', () => {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT, icon INTEGER, category INTEGER);
    CREATE TABLE recipes (id INTEGER PRIMARY KEY, result_item_id INTEGER, craft TEXT, yield_count INTEGER);
    CREATE TABLE item_relations (
      id INTEGER PRIMARY KEY, item_id INTEGER, direction TEXT, kind TEXT, target_id INTEGER,
      role TEXT, qty INTEGER, hq INTEGER, group_id INTEGER, pos INTEGER, meta_json TEXT
    );
    CREATE TABLE achievements (
      id INTEGER PRIMARY KEY, name TEXT, description TEXT, points INTEGER,
      category_id INTEGER, kind_id INTEGER, title_id INTEGER
    );
    CREATE TABLE duties (id INTEGER PRIMARY KEY, name TEXT, type_name TEXT, level_req INTEGER);
    CREATE TABLE quests (id INTEGER PRIMARY KEY, name TEXT, level INTEGER, section TEXT, genre INTEGER, repeatable INTEGER);
    CREATE TABLE quest_duties (quest_id INTEGER, duty_id INTEGER, role TEXT, pos INTEGER);
    CREATE TABLE npcs (id INTEGER PRIMARY KEY, name TEXT, triple_triad_json TEXT);
    CREATE TABLE npc_locations (npc_id INTEGER, map_id INTEGER, place_id INTEGER, map_x REAL, map_y REAL, pos INTEGER);
    CREATE TABLE shops (id INTEGER PRIMARY KEY, kind TEXT, name TEXT, unlock_quest INTEGER, meta_json TEXT);
    CREATE TABLE shop_npcs (shop_id INTEGER, actor_type TEXT, actor_id INTEGER, map_id INTEGER, place_id INTEGER, map_x REAL, map_y REAL, tab_name TEXT, unlock_quest INTEGER, pos INTEGER);
    CREATE TABLE shop_trades (id INTEGER PRIMARY KEY, shop_id INTEGER, kind TEXT, pos INTEGER, receives_json TEXT, costs_json TEXT, req_json TEXT);
  `);

  db.exec(`
    INSERT INTO items VALUES
      (1, '金币', 65002, 61),
      (2642, '梦幻帽', 40001, 34),
      (2965, '梦幻装', 40002, 35),
      (6320, '木制海滨小屋房产证书', 20001, 61),
      (7848, '战狮角笛', 26001, 63),
      (9836, '九宫幻卡：梅尔维布', 27001, 86),
      (10128, '铜幻卡包', 25001, 61),
      (45094, '梦幻套装', 50001, 112);

    INSERT INTO achievements VALUES (921, '顽强骑士', '完成200次高难度任务。', 20, 2, 1, 10);
    INSERT INTO duties VALUES (5, '地下灵殿塔姆·塔拉墓园', '迷宫挑战', 16);
    INSERT INTO quests VALUES (65781, '挑战地下灵殿', 16, 'main', 1, 0);
    INSERT INTO quest_duties VALUES (65781, 5, 'unlock', 0);
    INSERT INTO npcs VALUES (1005249, '对战 NPC', '{"fee":30}');
    INSERT INTO npc_locations VALUES (1005249, 2, 52, 11.2, 13.4, 0);

    INSERT INTO shops VALUES (262434, 'gil', '海雾村房产证书', 0, NULL);
    INSERT INTO shop_trades VALUES (1, 262434, 'gil', 0, '[{"itemId":6320,"qty":1}]', '[{"itemId":1,"qty":450000}]', NULL);

    INSERT INTO item_relations (item_id, direction, kind, target_id, role, qty, hq, group_id, pos, meta_json) VALUES
      (6320, 'source', 'shop_gil', 1, 'buy', 1, 0, NULL, 0, NULL),
      (7848, 'source', 'achievement', 921, 'reward', 1, 0, NULL, 0, NULL),
      (9836, 'source', 'triple_triad', 5, 'duty', 1, 0, NULL, 0, NULL),
      (9836, 'source', 'triple_triad', 1005249, 'npc_duel', 1, 0, NULL, 1, NULL),
      (9836, 'source', 'triple_triad', 10128, 'card_pack', 1, 0, NULL, 2, NULL),
      (9836, 'source', 'triple_triad', 838, 'fate', 1, 0, NULL, 3, '{"fateName":"坚甲铁龙","placeId":2000}'),
      (45094, 'source', 'mirage_outfit', 2642, 'pack', 1, 0, 45094, 0, NULL),
      (45094, 'source', 'mirage_outfit', 2965, 'pack', 1, 0, 45094, 1, NULL),
      (2642, 'use', 'mirage_outfit', 45094, 'pack_material', 1, 0, 45094, 0, NULL);
  `);

  const lookupMap = new Map([
    ['achievement_kinds:1', '战斗'],
    ['achievement_categories:2', { name: '迷宫探险', kind: 1 }],
    ['titles:10', { m: '顽强骑士', f: '顽强骑士' }],
    ['places:52', '格里达尼亚新街'],
    ['places:2000', '龙堡参天高地'],
  ]);
  const registry = createRelationRegistry({
    db,
    hasItemRelations: true,
    hasShops: true,
    hasShopMapIds: true,
    hasAchievements: true,
    hasDuties: true,
    hasNpcs: true,
    sectionShort: { main: '主' },
    lookup: (kind, id) => lookupMap.get(`${kind}:${id}`),
    toItemRef: (id, name, icon, category) => ({ id: String(id), name: name ?? '', icon: String(icon ?? 0), kind: String(category ?? '') }),
  });

  // Shop without NPCs exposes fallback shopName
  const permit = registry.loadItemRelations(6320);
  assert.equal(permit.sources.length, 1);
  assert.equal(permit.sources[0].entries[0].shopName, '海雾村房产证书');

  // Achievement reward
  const lion = registry.loadItemRelations(7848);
  assert.equal(lion.sources[0].kind, 'achievement');
  assert.deepEqual(lion.sources[0].entries[0], {
    achievementId: 921,
    name: '顽强骑士',
    description: '完成200次高难度任务。',
    points: 20,
    categoryLabel: '战斗 · 迷宫探险',
    titleName: '顽强骑士',
  });

  // TripleTriad multi-source
  const card = registry.loadItemRelations(9836);
  assert.equal(card.sources[0].kind, 'triple_triad');
  assert.equal(card.sources[0].entries.length, 4);
  assert.equal(card.sources[0].entries[0].title, '地下灵殿塔姆·塔拉墓园');
  assert.deepEqual(card.sources[0].entries[0].unlockQuest, { id: '65781', name: '挑战地下灵殿', questIcon: 'side' });
  assert.equal(card.sources[0].entries[1].npc.name, '对战 NPC');
  assert.equal(card.sources[0].entries[1].npc.place, '格里达尼亚新街');
  assert.deepEqual(card.sources[0].entries[1].tags, ['对战费 30 金碟币']);
  assert.equal(card.sources[0].entries[2].item.name, '铜幻卡包');
  assert.deepEqual(card.sources[0].entries[3].tags, ['龙堡参天高地']);

  // Mirage outfit source & use
  const outfit = registry.loadItemRelations(45094);
  assert.equal(outfit.sources[0].kind, 'mirage_outfit');
  assert.equal(outfit.sources[0].total, 2);
  assert.deepEqual(outfit.sources[0].entries.map(e => e.item.name), ['梦幻帽', '梦幻装']);

  const hat = registry.loadItemRelations(2642);
  assert.equal(hat.uses[0].kind, 'mirage_outfit');
  assert.equal(hat.uses[0].entries[0].outfit.name, '梦幻套装');
  assert.equal(hat.uses[0].entries[0].partCount, 2);

  db.close();
});

test('createRelationRegistry loads Phase 2 gathering, fishing, retainer, company_craft and leve providers', () => {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT, icon INTEGER, category INTEGER);
    CREATE TABLE recipes (id INTEGER PRIMARY KEY, result_item_id INTEGER, craft TEXT, yield_count INTEGER);
    CREATE TABLE item_relations (
      id INTEGER PRIMARY KEY, item_id INTEGER, direction TEXT, kind TEXT, target_id INTEGER,
      role TEXT, qty INTEGER, hq INTEGER, group_id INTEGER, pos INTEGER, meta_json TEXT
    );
    CREATE TABLE quests (id INTEGER PRIMARY KEY, name TEXT, level INTEGER, section TEXT, genre INTEGER, repeatable INTEGER, event_icon INTEGER);
    CREATE TABLE gathering_points (
      id INTEGER PRIMARY KEY, gathering_type INTEGER, level INTEGER, map_id INTEGER,
      territory_id INTEGER, place_id INTEGER, zone_place_id INTEGER,
      map_x REAL, map_y REAL, radius INTEGER, folklore_item_id INTEGER, node_type INTEGER, timed_json TEXT
    );
    CREATE TABLE fishing_spots (
      id INTEGER PRIMARY KEY, kind TEXT, name TEXT, level INTEGER, category INTEGER,
      map_id INTEGER, territory_id INTEGER, place_id INTEGER, zone_place_id INTEGER,
      map_x REAL, map_y REAL, radius INTEGER, is_shadow INTEGER
    );
    CREATE TABLE retainer_tasks (
      id INTEGER PRIMARY KEY, item_id INTEGER, level INTEGER, job_cat INTEGER,
      venture_cost INTEGER, duration_min INTEGER, experience INTEGER,
      req_ilvl INTEGER, req_gathering INTEGER, qtys_json TEXT, thresholds_json TEXT
    );
    CREATE TABLE company_crafts (
      id INTEGER PRIMARY KEY, result_item_id INTEGER, craft_type TEXT, draft_category TEXT,
      draft_id INTEGER, draft_name TEXT, draft_items_json TEXT, parts_json TEXT
    );
    CREATE TABLE leves (
      id INTEGER PRIMARY KEY, name TEXT, level INTEGER, assignment_type INTEGER, type_name TEXT,
      job_cat INTEGER, place_id INTEGER, zone_place_id INTEGER,
      allowance_cost INTEGER, gil_reward INTEGER, exp_reward INTEGER, repeats INTEGER
    );
  `);

  db.exec(`
    INSERT INTO items VALUES
      (12238, '矿物传承录·库尔札斯篇', 26001, 61),
      (16724, '钨华', 21201, 48),
      (13728, '库尔札斯海若螺', 29001, 47),
      (20003, '瞪羚的粗皮', 22001, 52),
      (5066, '绿金锭', 20801, 49),
      (12923, '斑铜矿', 21202, 48),
      (10372, '无敌级船体', 26002, 90),
      (6141, '强心剂', 20601, 44);
    INSERT INTO quests VALUES
      (69384, '\ue0be 大地之证', 80, 'side', 1, 0, 8),
      (68639, '\ue0be 祭礼的传统服装', 60, 'beast', 1, 1, 1),
      (68641, '\ue0be 净身仪式', 60, 'beast', 1, 1, 1),
      (68642, '\ue0be 大鲶大祭不眠不休', 60, 'beast', 1, 1, 1),
      (68643, '\ue0bf 呜噗噗的礼品', 60, 'beast', 1, 1, 1);

    INSERT INTO gathering_points VALUES
      (300, 0, 60, 211, 397, 2110, 2110, 10.3, 9.5, 40, 12238, 2, '{"kind":"rare","windows":[["02:00","04:00"],["14:00","16:00"]]}'),
      (301, 0, 60, 211, 397, 2112, 2110, 12.1, 11.4, 40, 12238, 2, '{"kind":"rare","windows":[["02:00","04:00"],["14:00","16:00"]]}');
    INSERT INTO fishing_spots VALUES
      (101, 'spot', '库尔札斯不冻池', 52, 2, 211, 397, 2111, 2110, 28.4, 17.9, 100, 0);
    INSERT INTO retainer_tasks VALUES
      (201, 20003, 70, 34, 1, 60, 50000, 270, 0, '[5,7,10,12,15]', '{"stat":"ilvl","values":[285,300,305,310]}');
    INSERT INTO company_crafts VALUES
      (501, 10372, '船体', '飞空艇', 0, '飞空艇设计图2', '[[12923,6]]', '[{"type":"船体","processes":[[{"item":5066,"setQty":3,"sets":4,"total":12}]]}]');
    INSERT INTO leves VALUES
      (1, '理符一', 10, 1, '佣兵作业', 34, 39, 39, 1, 200, 1000, 0),
      (2, '理符二', 15, 5, '刻木匠', 9, 39, 39, 1, 250, 1200, 2),
      (3, '理符三', 20, 5, '刻木匠', 9, 39, 39, 1, 300, 1400, 0),
      (4, '理符四', 25, 2, '采矿工', 17, 39, 39, 1, 350, 1600, 0),
      (5, '理符五', 30, 5, '刻木匠', 9, 39, 39, 1, 400, 1800, 0),
      (6, '理符六', 35, 5, '刻木匠', 9, 39, 39, 1, 450, 2000, 0),
      (7, '理符七', 40, 5, '刻木匠', 9, 39, 39, 1, 500, 2200, 0);

    INSERT INTO item_relations (item_id, direction, kind, target_id, role, qty, hq, group_id, pos, meta_json) VALUES
      (16724, 'source', 'gathering', 300, 'mining', 1, 0, 211, 0, '{"itemLevel":60,"stars":2,"hidden":1,"quest":69384}'),
      (16724, 'source', 'gathering', 301, 'mining', 1, 0, 211, 1, '{"itemLevel":60,"stars":2,"hidden":1,"quest":69384}'),
      (13728, 'source', 'fishing', 101, 'spot', 1, 0, 211, 0, '{"itemLevel":60,"stars":1,"folklore":12238,"timeRestr":1,"weatherRestr":1}'),
      (20003, 'source', 'retainer', 201, 'venture', 15, 0, NULL, 0, NULL),
      (10372, 'source', 'company_craft', 501, 'product', 1, 0, NULL, 0, NULL),
      (5066, 'use', 'company_craft', 501, 'material', 12, 0, 10372, 0, NULL),
      (12923, 'use', 'company_craft', 501, 'draft', 6, 0, 10372, 0, NULL),
      (6141, 'source', 'leve', 1, 'reward', 2, 1, NULL, 0, '{"prob":25.0}'),
      (6141, 'source', 'leve', 2, 'reward', 2, 0, NULL, 1, '{"prob":10.0}'),
      (6141, 'source', 'leve', 3, 'reward', 2, 0, NULL, 2, '{"prob":10.0}'),
      (6141, 'source', 'leve', 4, 'reward', 2, 0, NULL, 3, '{"prob":10.0}'),
      (6141, 'source', 'leve', 5, 'reward', 2, 0, NULL, 4, '{"prob":10.0}'),
      (6141, 'source', 'leve', 6, 'reward', 2, 0, NULL, 5, '{"prob":10.0}'),
      (6141, 'source', 'leve', 7, 'reward', 2, 0, NULL, 6, '{"prob":10.0}'),
      (6141, 'source', 'quest', 68639, 'fixed', 1, 0, NULL, 0, NULL),
      (6141, 'source', 'quest', 68641, 'fixed', 1, 0, NULL, 1, NULL),
      (6141, 'source', 'quest', 68642, 'fixed', 1, 0, NULL, 2, NULL),
      (6141, 'source', 'quest', 68643, 'fixed', 1, 0, NULL, 3, NULL),
      (6141, 'use', 'leve', 2, 'turn_in', 3, 0, NULL, 0, '{"repeats":2}');
  `);

  const lookupMap = new Map([
    ['places:2110', '库尔札斯西部高地'],
    ['places:2112', '双池塘'],
    ['places:39', '格里达尼亚'],
    ['job_categories:34', { label: '战斗精英 魔法导师' }],
  ]);
  const registry = createRelationRegistry({
    db,
    hasItemRelations: true,
    hasGathering: true,
    hasFishing: true,
    hasRetainerTasks: true,
    hasCompanyCrafts: true,
    hasLeves: true,
    sectionShort: { side: '支' },
    lookup: (kind, id) => lookupMap.get(`${kind}:${id}`),
    toItemRef: (id, name, icon, category) => ({ id: String(id), name: name ?? '', icon: String(icon ?? 0), kind: String(category ?? '') }),
  });

  // 1. Gathering aggregates two nodes on the same map into one zone entry with 2 pins + timed + folklore + quest
  const gather = registry.loadItemRelations(16724);
  assert.equal(gather.sources[0].kind, 'gathering');
  assert.equal(gather.sources[0].total, 1);
  const gEntry = gather.sources[0].entries[0];
  assert.equal(gEntry.zoneName, '库尔札斯西部高地');
  assert.equal(gEntry.typeLabel, '采矿');
  assert.equal(gEntry.nodes.length, 2);
  assert.equal(gEntry.timedLabel, '限时 ET 02:00–04:00 / 14:00–16:00');
  assert.equal(gEntry.folklore.name, '矿物传承录·库尔札斯篇');
  assert.equal(gEntry.reqQuest.name, '大地之证');
  assert.equal(gEntry.reqQuest.questIcon, 'feature');

  // 2. Fishing
  const fish = registry.loadItemRelations(13728);
  assert.equal(fish.sources[0].kind, 'fishing');
  assert.equal(fish.sources[0].entries[0].spotName, '库尔札斯不冻池');
  assert.equal(fish.sources[0].entries[0].timeRestr, true);
  assert.equal(fish.sources[0].entries[0].weatherRestr, 1);
  assert.equal(fish.sources[0].entries[0].folklore.name, '矿物传承录·库尔札斯篇');

  // 3. Retainer
  const ret = registry.loadItemRelations(20003);
  assert.equal(ret.sources[0].kind, 'retainer');
  assert.equal(ret.sources[0].entries[0].reqLabel, '需装等 270+');
  assert.equal(ret.sources[0].entries[0].tiers.length, 5);
  assert.deepEqual(ret.sources[0].entries[0].tiers.map(t => t.qty), [5, 7, 10, 12, 15]);

  // 4. Company craft product + material & draft uses
  const ccProd = registry.loadItemRelations(10372);
  assert.equal(ccProd.sources[0].kind, 'company_craft');
  assert.equal(ccProd.sources[0].entries[0].draftName, '飞空艇设计图2');
  assert.equal(ccProd.sources[0].entries[0].draftItems[0].item.name, '斑铜矿');
  assert.equal(ccProd.sources[0].entries[0].parts[0].processes[0][0].total, 12);

  const ccMat = registry.loadItemRelations(5066);
  assert.equal(ccMat.uses[0].kind, 'company_craft');
  assert.equal(ccMat.uses[0].entries[0].product.name, '无敌级船体');
  assert.equal(ccMat.uses[0].entries[0].qty, 12);

  // 5. Leve pagination (initialLimit = 6) + turn-in use (unified QuestRow fields & leve icon)
  const leveItem = registry.loadItemRelations(6141);
  const leveGroup = leveItem.sources.find(g => g.kind === 'leve');
  assert.ok(leveGroup);
  assert.equal(leveGroup.total, 7);
  assert.equal(leveGroup.entries.length, 6);
  assert.equal(leveGroup.entries[0].questIcon, 'leve');
  assert.equal(leveGroup.entries[0].roleLabel, '战斗理符 · 佣兵作业');
  assert.equal(leveGroup.entries[0].qtyLabel, '×2');
  assert.deepEqual(leveGroup.entries[0].tags, ['HQ', '概率 25%']);
  assert.equal(leveGroup.entries[0].probLabel, '25%');
  const page2 = registry.fetchPage(6141, 'source', 'leve', 6, 6);
  assert.equal(page2.entries.length, 1);
  assert.equal(page2.entries[0].name, '理符七');
  assert.equal(page2.entries[0].questIcon, 'leve');
  assert.equal(leveItem.uses[0].kind, 'leve');
  assert.equal(leveItem.uses[0].entries[0].questIcon, 'leve');
  assert.equal(leveItem.uses[0].entries[0].repeats, 2);
  assert.deepEqual(leveItem.uses[0].entries[0].tags, ['可连交 3 次']);

  // 6. Quest PUA prefix stripping on #68639/#68641/#68642/#68643
  const questGroup = leveItem.sources.find(g => g.kind === 'quest');
  assert.ok(questGroup);
  assert.deepEqual(
    questGroup.entries.map(e => [e.questId, e.questName]),
    [
      ['68639', '祭礼的传统服装'],
      ['68641', '净身仪式'],
      ['68642', '大鲶大祭不眠不休'],
      ['68643', '呜噗噗的礼品'],
    ],
  );

  db.close();
});

test('quest-icons.ts and client quest-ui.js stay in sync for leve icon, PUA cleanup, and optional-href QuestRow', () => {
  assert.equal(cleanQuestName('\ue0be 大鲶大祭不眠不休'), '大鲶大祭不眠不休');
  assert.equal(cleanQuestName('\ue0bf  祭礼的传统服装 '), '祭礼的传统服装');
  assert.equal(resolveQuestIcon(5, 0), 'leve');
  assert.equal(resolveLeveIcon(1, 1), 'leve');
  assert.equal(resolveLeveIcon(13, 1), 'leve');
  assert.equal(resolveLeveIcon(5, 10), 'leve');

  class El {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.dataset = {};
      this.style = { setProperty() {} };
      this.className = '';
      this.textContent = '';
    }
    append(...nodes) { this.children.push(...nodes); }
    setAttribute() {}
  }
  const ctx = {
    URL,
    document: { createElement: tag => new El(tag), documentElement: { dataset: {} }, baseURI: 'https://example.test/' },
  };
  vm.createContext(ctx);
  const code = readFileSync(`${__dirname}/../src/client/quest-ui.js`, 'utf8').replace(/^export\s+/gm, '');
  vm.runInContext(`${code}; this.__exports = { QUEST_ICON_KEYS, cleanQuestName, resolveQuestIcon, resolveLeveIcon, createQuestRow, createQuestChip };`, ctx);

  assert.deepEqual([...ctx.__exports.QUEST_ICON_KEYS], [...QUEST_ICON_KEYS]);
  assert.equal(ctx.__exports.cleanQuestName('\ue0be 大鲶大祭不眠不休'), '大鲶大祭不眠不休');
  assert.equal(ctx.__exports.cleanQuestName('\ue0bf 呜噗噗的礼品'), '呜噗噗的礼品');
  assert.equal(ctx.__exports.resolveQuestIcon(5, 0), 'leve');
  assert.equal(ctx.__exports.resolveLeveIcon(), 'leve');

  const leveRow = ctx.__exports.createQuestRow({
    href: null,
    questName: '批发委托：测试理符',
    level: 50,
    questIcon: 'leve',
    genreName: '伊修加德',
    roleLabel: '制作理符 · 炼金术士',
    qtyLabel: '×1',
    tags: ['可连交 3 次'],
  }, { assetRoot: 'https://example.test/' });
  assert.equal(leveRow.className, 'relation-row quest-row-item');
  const iconWrap = leveRow.children.find(c => c.className.includes('relation-quest-icon'));
  assert.equal(iconWrap.dataset.questIcon, 'leve');
  assert.equal(iconWrap.children[0].src, 'https://example.test/quest-icons/leve.png');
  const main = leveRow.children.find(c => c.className === 'relation-main');
  assert.equal(main.children[0].tag, 'span');
  assert.equal(main.children[0].className, 'quest-row-title');

  const questRow = ctx.__exports.createQuestRow({
    questId: '68642',
    questName: '\ue0be 大鲶大祭不眠不休',
    level: 60,
    questIcon: 'side-repeat',
  }, { assetRoot: 'https://example.test/' });
  assert.equal(questRow.className, 'relation-row relation-row-linkable quest-row-item');
  const qMain = questRow.children.find(c => c.className === 'relation-main');
  assert.equal(qMain.children[0].tag, 'a');
  assert.equal(qMain.children[0].className, 'relation-row-link');
  assert.equal(qMain.children[0].textContent, '大鲶大祭不眠不休');

  const chip = ctx.__exports.createQuestChip({
    questId: '68639',
    questName: '\ue0be 祭礼的传统服装',
    questIcon: 'side-repeat',
  }, { assetRoot: 'https://example.test/' });
  assert.equal(chip.title, '前往任务：祭礼的传统服装');
  const chipName = chip.children.find(c => c.className === 'quest-chip-name');
  assert.equal(chipName.textContent, '祭礼的传统服装');
});
