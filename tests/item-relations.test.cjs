const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Database } = require('bun:sqlite');
const { createRelationRegistry, formatQuestItemMeta } = require('../src/lib/item-relations.ts');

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
