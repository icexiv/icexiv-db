/** Read-only SQLite queries and formatting for NPC catalog pages and detail pages. */

import type { ItemRef } from './item-relations';
import type { MapPinCoord } from './data';
import { cleanQuestName, resolveQuestIcon, type QuestIconKey, type QuestRef } from './quest-icons';
import type { SqliteDatabase } from './sqlite';

export interface NpcShopTradeItem {
  item?: ItemRef;
  currencyLabel?: string;
  qty: number;
  qtyLabel: string;
  hq?: boolean;
  collectability?: string;
}

export interface NpcShopRequirement {
  label: string;
  questId?: string;
  questName?: string;
  questIcon?: QuestIconKey;
}

export interface NpcShopTrade {
  id: number;
  kind: string;
  receives: NpcShopTradeItem[];
  costs: NpcShopTradeItem[];
  requirements: NpcShopRequirement[];
}

export interface NpcShopGroup {
  shopId: number;
  kind: string;
  kindLabel: string;
  name: string;
  tabName: string;
  unlockQuest?: QuestRef;
  trades: NpcShopTrade[];
}

export interface NpcQuestRef {
  id: string;
  name: string;
  level: number;
  sectionShort: string;
  questIcon: QuestIconKey;
  genreName: string;
  category: string;
}

export interface NpcLeveRef {
  id: string;
  name: string;
  level: number;
  category: string;
  categoryLabel: string;
  typeName: string;
  allowanceCost: number;
  repeats: number;
  isIssuer: boolean;
  isTurnin: boolean;
}

export interface NpcPreviewEquip {
  slot: number;
  label: string;
  modelMain: string;
  stainIds: [number, number];
}

export interface NpcPreviewWeapon {
  modelMain: string;
  stainIds: [number, number];
}

export type NpcPreviewSpec =
  | {
      kind: 'npc';
      npcKind: 'humanoid';
      npcId: number;
      name: string;
      customize: number[];
      scale: number;
      bodyType: number;
      equipment: NpcPreviewEquip[];
      mainHand?: NpcPreviewWeapon;
      offHand?: NpcPreviewWeapon;
    }
  | {
      kind: 'npc';
      npcKind: 'chara';
      npcId: number;
      name: string;
      modelChara: number[];
      scale: number;
    };

export interface NpcEquipDye {
  id: number;
  name: string;
  color: string;
}

export interface NpcEquipSlot {
  slot: string;
  label: string;
  modelLabel: string;
  dyes: NpcEquipDye[];
  matchedItems: ItemRef[];
}

export interface NpcTripleTriad {
  id: number;
  fee: number;
  rules: string[];
  usesRegionalRules: boolean;
  timeWindow: string;
  quests: QuestRef[];
  fixedCards: [number, string][];
  variableCards: [number, string][];
  rewards: ItemRef[];
}

export interface NpcSatisfaction {
  id: number;
  level: number;
  deliveriesPerWeek: number;
  quest?: QuestRef;
}

export interface NpcSameNameRef {
  id: string;
  name: string;
  title: string;
  place: string;
  flags: number;
}

export interface NpcDetail {
  id: string;
  name: string;
  title: string;
  raceName: string;
  tribeName: string;
  genderLabel: string;
  scale: number;
  isHumanoid: boolean;
  modelTypeLabel: string;
  modelChara: number[] | null;
  balloon: string;
  flags: number;
  locations: MapPinCoord[];
  shops: NpcShopGroup[];
  issuedQuests: NpcQuestRef[];
  targetQuests: NpcQuestRef[];
  issuedLeves: NpcLeveRef[];
  turninLeves: NpcLeveRef[];
  tripleTriad: NpcTripleTriad | null;
  satisfaction: NpcSatisfaction | null;
  equipment: NpcEquipSlot[];
  visor: boolean;
  glasses: number[];
  preview: NpcPreviewSpec | null;
  sameNameNpcs: NpcSameNameRef[];
  sameNameTotal: number;
}

const SHOP_KIND_LABELS: Record<string, string> = {
  gil: '金币商店',
  special: '特殊兑换',
  gc_scrip: '军票兑换',
  fcc: '部队战绩兑换',
  disposal: '回收置换',
  collectables: '收藏品交易',
  anima_sand: '水晶砂交换',
  hwd_inspect: '云冠资源检验',
  lottery: '鉴定/抽奖',
};

const EQUIP_SLOT_META: [key: string, label: string, slots: number[]][] = [
  ['mainHand', '主手', [1, 13]],
  ['offHand', '副手', [2, 14]],
  ['head', '头部', [3]],
  ['body', '身体', [4, 15, 16, 18, 19, 20, 21, 22, 23]],
  ['hands', '手部', [5]],
  ['legs', '腿部', [7, 16, 18]],
  ['feet', '脚部', [8]],
  ['ears', '耳饰', [9]],
  ['neck', '项链', [10]],
  ['wrists', '手镯', [11]],
  ['leftRing', '左戒', [12]],
  ['rightRing', '右戒', [12]],
];

const MODEL_TYPE_LABELS: Record<number, string> = {
  1: '人形',
  2: '亚人',
  3: '怪物 / 特殊模型',
};

function formatEorzeaHour(raw: number): string {
  const h = Math.floor(raw / 100);
  const m = raw % 100;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function packWeaponQuad(raw: string): string {
  const parts = raw.split(',').map(s => Number(s.trim()) || 0);
  while (parts.length < 4) parts.push(0);
  const packed =
    BigInt(parts[0] & 0xffff) |
    (BigInt(parts[1] & 0xffff) << 16n) |
    (BigInt(parts[2] & 0xffff) << 32n) |
    (BigInt(parts[3] & 0xffff) << 48n);
  return packed.toString();
}

function packArmorModel(modelId: number, variant: number): string {
  return (BigInt(modelId & 0xffff) | (BigInt(variant & 0xffff) << 16n)).toString();
}

const PREVIEW_SLOT_CATEGORY: Record<string, number> = {
  head: 3,
  body: 4,
  hands: 5,
  legs: 7,
  feet: 8,
  ears: 9,
  neck: 10,
  wrists: 11,
  rightRing: 12,
  leftRing: 12,
};

export function createNpcRegistry(opts: {
  db: SqliteDatabase;
  hasNpcs: boolean;
  hasShops: boolean;
  hasLeves?: boolean;
  sectionShort: Record<string, string>;
  lookup: <T>(kind: string, id: string | number) => T | undefined;
  toItemRef: (id: number, name: string | null, icon: number | null, category: number | null, version?: string | null) => ItemRef;
}) {
  const { db, hasNpcs, hasShops, hasLeves = false, sectionShort, lookup, toItemRef } = opts;

  const leveCols = hasLeves
    ? new Set(db.prepare('PRAGMA table_info(leves)').all<{ name: string }>().map(col => col.name))
    : new Set<string>();
  const hasV9Leves = hasLeves && leveCols.has('issuer_npc_id') && leveCols.has('turnin_npc_id');

  const questCols = new Set(
    db.prepare('PRAGMA table_info(quests)').all<{ name: string }>().map(col => col.name),
  );
  const questEventExpr = questCols.has('event_icon') ? 'event_icon' : '0 AS event_icon';
  const questRepExpr = questCols.has('repeatable') ? 'repeatable' : '0 AS repeatable';

  const stmts = hasNpcs
    ? {
        npcById: db.prepare('SELECT * FROM npcs WHERE id = ?'),
        npcLocations: db.prepare(`
          SELECT map_id, place_id, map_x, map_y
          FROM npc_locations
          WHERE npc_id = ?
          ORDER BY pos, map_id, place_id
        `),
        npcPage: db.prepare(`
          SELECT n.id, n.name, n.title, n.flags,
                 (SELECT place_id FROM npc_locations l WHERE l.npc_id = n.id ORDER BY l.pos, l.map_id LIMIT 1) AS place_id
          FROM npcs n
          ORDER BY n.id
          LIMIT ? OFFSET ?
        `),
        sameNameCount: db.prepare('SELECT COUNT(*) AS cnt FROM npcs WHERE name = ? AND id != ?'),
        sameNameList: db.prepare(`
          SELECT n.id, n.name, n.title, n.flags,
                 (SELECT place_id FROM npc_locations l WHERE l.npc_id = n.id ORDER BY l.pos, l.map_id LIMIT 1) AS place_id
          FROM npcs n
          WHERE n.name = ? AND n.id != ?
          ORDER BY (n.flags & 31) > 0 DESC, n.id
          LIMIT 60
        `),
        issuedQuests: db.prepare(`
          SELECT id, name, level, section, genre, category, ${questEventExpr}, ${questRepExpr}
          FROM quests
          WHERE issuer = ?
          ORDER BY level, sort, id
        `),
        targetQuests: db.prepare(`
          SELECT id, name, level, section, genre, category, ${questEventExpr}, ${questRepExpr}
          FROM quests
          WHERE target = ? AND issuer != ?
          ORDER BY level, sort, id
        `),
        questRefById: db.prepare(`SELECT id, name, ${questEventExpr}, ${questRepExpr} FROM quests WHERE id = ?`),
        itemRefById: db.prepare('SELECT id, name, icon, category, patch FROM items WHERE id = ?'),
        ...(hasV9Leves
          ? {
              issuedLeves: db.prepare(`
                SELECT id, name, level, category, type_name, allowance_cost, repeats, issuer_npc_id, turnin_npc_id
                FROM leves
                WHERE issuer_npc_id = ?
                ORDER BY level, id
              `),
              turninLeves: db.prepare(`
                SELECT id, name, level, category, type_name, allowance_cost, repeats, issuer_npc_id, turnin_npc_id
                FROM leves
                WHERE turnin_npc_id = ? AND issuer_npc_id != ?
                ORDER BY level, id
              `),
            }
          : {}),
        ...(hasShops
          ? {
              shopsByNpc: db.prepare(`
                SELECT DISTINCT sn.shop_id, sn.tab_name, sn.unlock_quest, s.kind, s.name, s.unlock_quest AS shop_unlock_quest
                FROM shop_npcs sn
                JOIN shops s ON s.id = sn.shop_id
                WHERE sn.actor_type = 'npc' AND sn.actor_id = ?
                ORDER BY sn.shop_id
              `),
              tradesByShop: db.prepare(`
                SELECT id, kind, receives_json, costs_json, req_json
                FROM shop_trades
                WHERE shop_id = ?
                ORDER BY pos, id
              `),
            }
          : {}),
      }
    : null;

  // Lazy index: (slot:modelId:variant) -> ItemRef[] and weapon packed modelMain -> ItemRef[]
  let armorIndex: Map<string, ItemRef[]> | null = null;
  let weaponIndex: Map<string, ItemRef[]> | null = null;

  function ensureGearMatchIndex(): void {
    if (armorIndex && weaponIndex) return;
    armorIndex = new Map();
    weaponIndex = new Map();
    const rows = db
      .prepare('SELECT id, name, icon, category, patch, preview_json FROM items WHERE preview_json IS NOT NULL')
      .all<{ id: number; name: string; icon: number; category: number; patch: string; preview_json: string }>();
    for (const r of rows) {
      let p: { kind?: string; slot?: number; modelMain?: string; modelSub?: string };
      try {
        p = JSON.parse(r.preview_json);
      } catch {
        continue;
      }
      if (p.kind === 'equipment' && p.slot && p.modelMain) {
        const v = BigInt(p.modelMain);
        const modelId = Number(v & 0xffffn);
        const variant = Number((v >> 16n) & 0xffffn);
        const key = `${p.slot}:${modelId}:${variant}`;
        let list = armorIndex.get(key);
        if (!list) {
          list = [];
          armorIndex.set(key, list);
        }
        if (list.length < 3) {
          list.push(toItemRef(r.id, r.name, r.icon, r.category, r.patch));
        }
      } else if (p.kind === 'weapon' && p.modelMain) {
        let list = weaponIndex.get(p.modelMain);
        if (!list) {
          list = [];
          weaponIndex.set(p.modelMain, list);
        }
        if (list.length < 3) {
          list.push(toItemRef(r.id, r.name, r.icon, r.category, r.patch));
        }
      }
    }
  }

  function resolveItemRef(itemId: number, cache: Map<number, ItemRef | null>): ItemRef | undefined {
    if (!stmts) return undefined;
    if (cache.has(itemId)) return cache.get(itemId) ?? undefined;
    const row = stmts.itemRefById.get<{ id: number; name: string; icon: number; category: number; patch: string }>(itemId);
    const ref = row ? toItemRef(row.id, row.name, row.icon, row.category, row.patch) : null;
    cache.set(itemId, ref);
    return ref ?? undefined;
  }

  function resolveQuestRef(qid: number): QuestRef | undefined {
    if (!stmts || qid <= 0) return undefined;
    const row = stmts.questRefById.get<{ id: number; name: string; event_icon: number; repeatable: number }>(qid);
    return row
      ? {
          id: String(row.id),
          name: cleanQuestName(row.name),
          questIcon: resolveQuestIcon(row.event_icon, row.repeatable),
        }
      : undefined;
  }

  function npcPageRows(limit: number, offset: number): string[][] {
    if (!stmts) return [];
    const rows = stmts.npcPage.all<{
      id: number; name: string; title: string; flags: number; place_id: number | null;
    }>(limit, offset);
    return rows.map(r => {
      const tags: string[] = [];
      if (r.flags & 2) tags.push('商店');
      if (r.flags & 4) tags.push('任务');
      if (r.flags & 8) tags.push('幻卡');
      if (r.flags & 16) tags.push('老主顾');
      if (r.flags & 64) tags.push('理符');
      const place = r.place_id ? (lookup<string>('places', r.place_id) ?? '') : '';
      return [
        String(r.id),
        r.name,
        r.title || '',
        tags.join(' / '),
        place,
      ];
    });
  }

  function npcDetail(id: number): NpcDetail | null {
    if (!stmts || !Number.isSafeInteger(id) || id <= 0) return null;
    const row = stmts.npcById.get<{
      id: number;
      name: string;
      title: string;
      race: number;
      tribe: number;
      gender: number;
      body_type: number;
      scale: number;
      model_chara_json: string | null;
      customize_json: string | null;
      equip_json: string | null;
      balloon: string;
      triple_triad_json: string | null;
      satisfaction_json: string | null;
      flags: number;
    }>(id);
    if (!row) return null;

    const itemCache = new Map<number, ItemRef | null>();
    const modelChara = row.model_chara_json ? (JSON.parse(row.model_chara_json) as number[]) : null;
    const isHumanoid = Boolean(row.flags & 32);
    const genderKey = row.gender === 1 ? 'f' : 'm';
    const raceEntry = row.race > 0 ? lookup<{ m: string; f: string }>('races', row.race) : undefined;
    const tribeEntry = row.tribe > 0 ? lookup<{ m: string; f: string }>('tribes', row.tribe) : undefined;
    const raceName = raceEntry ? raceEntry[genderKey] : '';
    const tribeName = tribeEntry ? tribeEntry[genderKey] : '';
    const genderLabel = isHumanoid && row.race > 0 ? (row.gender === 1 ? '女' : '男') : '';
    const modelTypeLabel = modelChara ? (MODEL_TYPE_LABELS[modelChara[0]] ?? `类型 #${modelChara[0]}`) : (isHumanoid ? '人形' : '');

    // Locations
    const locRows = stmts.npcLocations.all<{ map_id: number; place_id: number; map_x: number; map_y: number }>(id);
    const locations: MapPinCoord[] = locRows.map(l => {
      const place = l.place_id > 0 ? (lookup<string>('places', l.place_id) ?? `区域 #${l.place_id}`) : `地图 #${l.map_id}`;
      const coord = `(${l.map_x.toFixed(1)}, ${l.map_y.toFixed(1)})`;
      return {
        mapId: Number(l.map_id),
        place,
        x: Number(l.map_x),
        y: Number(l.map_y),
        text: `${place} ${coord}`,
      };
    });

    // Shops
    const shops: NpcShopGroup[] = [];
    if (stmts.shopsByNpc && stmts.tradesByShop) {
      const shopRows = stmts.shopsByNpc.all<{
        shop_id: number;
        tab_name: string;
        unlock_quest: number;
        kind: string;
        name: string;
        shop_unlock_quest: number;
      }>(id);
      const seenShops = new Set<number>();
      for (const sr of shopRows) {
        if (seenShops.has(sr.shop_id)) continue;
        seenShops.add(sr.shop_id);
        const rawTrades = stmts.tradesByShop.all<{
          id: number;
          kind: string;
          receives_json: string;
          costs_json: string;
          req_json: string | null;
        }>(sr.shop_id);
        const trades: NpcShopTrade[] = rawTrades.map(tr => {
          const recRaw = JSON.parse(tr.receives_json) as { itemId?: number; qty?: number; hq?: boolean; tiers?: number[] }[];
          const costRaw = JSON.parse(tr.costs_json) as {
            itemId?: number; currency?: string; qty?: number; hq?: boolean; collectability?: number; collectabilityTiers?: number[];
          }[];
          const reqRaw = tr.req_json ? (JSON.parse(tr.req_json) as {
            quests?: number[]; achievement?: number; gc?: number; gcRank?: number; fcRank?: number;
            group?: string; levelMin?: number; levelMax?: number;
          }) : null;

          const receives: NpcShopTradeItem[] = recRaw.map(r => {
            const qty = Number(r.qty ?? 1);
            const qtyLabel = r.tiers && r.tiers.length
              ? r.tiers.join(' / ')
              : qty.toLocaleString('zh-CN');
            return {
              item: r.itemId ? resolveItemRef(r.itemId, itemCache) : undefined,
              qty,
              qtyLabel,
              hq: Boolean(r.hq),
            };
          });
          const costs: NpcShopTradeItem[] = costRaw.map(c => {
            const qty = Number(c.qty ?? 1);
            const collectability = c.collectabilityTiers?.length
              ? `收藏价值 ${c.collectabilityTiers.join(' / ')}`
              : c.collectability
                ? `收藏价值 ${c.collectability}+`
                : undefined;
            return {
              item: c.itemId ? resolveItemRef(c.itemId, itemCache) : undefined,
              currencyLabel: c.currency === 'fc_credits' ? '部队战绩' : undefined,
              qty,
              qtyLabel: qty.toLocaleString('zh-CN'),
              hq: Boolean(c.hq),
              collectability,
            };
          });
          const requirements: NpcShopRequirement[] = [];
          if (reqRaw?.group) requirements.push({ label: reqRaw.group });
          if (reqRaw?.levelMin) {
            requirements.push({
              label: reqRaw.levelMax && reqRaw.levelMax !== reqRaw.levelMin
                ? `Lv.${reqRaw.levelMin}–${reqRaw.levelMax}`
                : `Lv.${reqRaw.levelMin}+`,
            });
          }
          if (reqRaw?.gc && reqRaw.gcRank) {
            const gcName = lookup<string>('grand_companies', reqRaw.gc) ?? '';
            const rankName = lookup<string>('gc_ranks', `${reqRaw.gc}:${reqRaw.gcRank}`) ?? `军衔 ${reqRaw.gcRank}`;
            requirements.push({ label: `${gcName}${rankName}`.trim() });
          }
          if (reqRaw?.fcRank) requirements.push({ label: `部队等级 ${reqRaw.fcRank}` });
          if (reqRaw?.achievement) {
            const ach = lookup<string>('achievements', reqRaw.achievement);
            requirements.push({ label: ach ? `成就「${ach}」` : `成就 #${reqRaw.achievement}` });
          }
          for (const qid of reqRaw?.quests ?? []) {
            const q = resolveQuestRef(qid);
            if (q) requirements.push({ label: `前置：${q.name}`, questId: q.id, questName: q.name, questIcon: q.questIcon });
          }
          return { id: tr.id, kind: tr.kind, receives, costs, requirements };
        });

        const uqId = sr.unlock_quest || sr.shop_unlock_quest;
        shops.push({
          shopId: sr.shop_id,
          kind: sr.kind,
          kindLabel: SHOP_KIND_LABELS[sr.kind] ?? sr.kind,
          name: sr.name || sr.tab_name || (SHOP_KIND_LABELS[sr.kind] ?? `商店 #${sr.shop_id}`),
          tabName: sr.tab_name && sr.tab_name !== sr.name ? sr.tab_name : '',
          unlockQuest: resolveQuestRef(uqId),
          trades,
        });
      }
    }

    // Quests
    const mapQuest = (q: {
      id: number; name: string; level: number; section: string; genre: number; category: number;
      event_icon: number; repeatable: number;
    }): NpcQuestRef => {
      const genre = lookup<{ name: string }>('quest_genres', q.genre);
      const category = lookup<{ name: string }>('quest_categories', q.category)?.name ?? '';
      return {
        id: String(q.id),
        name: cleanQuestName(q.name),
        level: Number(q.level),
        sectionShort: sectionShort[q.section] ?? '未',
        questIcon: resolveQuestIcon(q.event_icon, q.repeatable),
        genreName: genre?.name ?? category,
        category,
      };
    };
    const issuedQuests = stmts.issuedQuests
      .all<{ id: number; name: string; level: number; section: string; genre: number; category: number; event_icon: number; repeatable: number }>(id)
      .map(mapQuest);
    const targetQuests = stmts.targetQuests
      .all<{ id: number; name: string; level: number; section: string; genre: number; category: number; event_icon: number; repeatable: number }>(id, id)
      .map(mapQuest);

    // Leves (v9 issuer / turn-in links)
    const leveCatLabel: Record<string, string> = {
      craft: '制作',
      gathering: '采集',
      battle: '战斗',
      company: '军队',
    };
    const mapLeve = (r: {
      id: number; name: string; level: number; category: string; type_name: string;
      allowance_cost: number; repeats: number; issuer_npc_id: number; turnin_npc_id: number;
    }): NpcLeveRef => ({
      id: String(r.id),
      name: r.name,
      level: Number(r.level),
      category: r.category || '',
      categoryLabel: leveCatLabel[r.category] ?? '理符',
      typeName: r.type_name || '',
      allowanceCost: Number(r.allowance_cost || 1),
      repeats: Number(r.repeats || 0),
      isIssuer: Number(r.issuer_npc_id) === id,
      isTurnin: Number(r.turnin_npc_id) === id,
    });
    const issuedLeves: NpcLeveRef[] = stmts.issuedLeves
      ? stmts.issuedLeves
          .all<{
            id: number; name: string; level: number; category: string; type_name: string;
            allowance_cost: number; repeats: number; issuer_npc_id: number; turnin_npc_id: number;
          }>(id)
          .map(mapLeve)
      : [];
    const turninLeves: NpcLeveRef[] = stmts.turninLeves
      ? stmts.turninLeves
          .all<{
            id: number; name: string; level: number; category: string; type_name: string;
            allowance_cost: number; repeats: number; issuer_npc_id: number; turnin_npc_id: number;
          }>(id, id)
          .map(mapLeve)
      : [];

    // Triple Triad
    let tripleTriad: NpcTripleTriad | null = null;
    if (row.triple_triad_json) {
      const raw = JSON.parse(row.triple_triad_json) as {
        id: number;
        fee: number;
        rules: string[];
        usesRegionalRules: boolean;
        startTime?: number;
        endTime?: number;
        quests?: number[];
        fixedCards: [number, string][];
        variableCards: [number, string][];
        rewards: number[];
      };
      const timeWindow = raw.startTime || raw.endTime
        ? `ET ${formatEorzeaHour(raw.startTime ?? 0)}–${formatEorzeaHour(raw.endTime ?? 0)}`
        : '全天';
      tripleTriad = {
        id: raw.id,
        fee: raw.fee,
        rules: raw.rules ?? [],
        usesRegionalRules: Boolean(raw.usesRegionalRules),
        timeWindow,
        quests: (raw.quests ?? []).map(resolveQuestRef).filter((x): x is QuestRef => Boolean(x)),
        fixedCards: raw.fixedCards ?? [],
        variableCards: raw.variableCards ?? [],
        rewards: (raw.rewards ?? []).map(iid => resolveItemRef(iid, itemCache)).filter((x): x is ItemRef => Boolean(x)),
      };
    }

    // Satisfaction
    let satisfaction: NpcSatisfaction | null = null;
    if (row.satisfaction_json) {
      const raw = JSON.parse(row.satisfaction_json) as {
        id: number;
        level: number;
        deliveriesPerWeek: number;
        questRequired: number;
      };
      satisfaction = {
        id: raw.id,
        level: raw.level,
        deliveriesPerWeek: raw.deliveriesPerWeek,
        quest: resolveQuestRef(raw.questRequired),
      };
    }

    // Equipment + player-obtainable item lookup + 3D preview pieces
    const equipment: NpcEquipSlot[] = [];
    const previewEquip: NpcPreviewEquip[] = [];
    const seenPreviewSlots = new Set<number>();
    let previewMainHand: NpcPreviewWeapon | undefined;
    let previewOffHand: NpcPreviewWeapon | undefined;
    let visor = false;
    let glasses: number[] = [];
    if (row.equip_json) {
      ensureGearMatchIndex();
      const rawEq = JSON.parse(row.equip_json) as Record<string, unknown>;
      visor = Boolean(rawEq.visor);
      if (Array.isArray(rawEq.glasses)) {
        glasses = rawEq.glasses.map(Number).filter(n => n > 0);
      }
      const resolveDyes = (obj: { dye?: number; dye2?: number }): NpcEquipDye[] => {
        const list: NpcEquipDye[] = [];
        for (const did of [obj.dye, obj.dye2]) {
          if (!did) continue;
          const stain = lookup<{ name: string; color: string }>('stains', did);
          if (stain) list.push({ id: did, name: stain.name, color: stain.color });
        }
        return list;
      };
      for (const [key, label, slots] of EQUIP_SLOT_META) {
        const entry = rawEq[key] as { model?: string; modelId?: number; variant?: number; dye?: number; dye2?: number } | undefined;
        if (!entry) continue;
        let modelLabel = '';
        const matched: ItemRef[] = [];
        const seenMatch = new Set<string>();
        const stainIds: [number, number] = [Number(entry.dye ?? 0), Number(entry.dye2 ?? 0)];
        if (entry.model) {
          modelLabel = entry.model;
          const packed = packWeaponQuad(entry.model);
          if (key === 'mainHand') previewMainHand = { modelMain: packed, stainIds };
          else if (key === 'offHand') previewOffHand = { modelMain: packed, stainIds };
          for (const m of weaponIndex?.get(packed) ?? []) {
            if (!seenMatch.has(m.id)) {
              seenMatch.add(m.id);
              matched.push(m);
            }
          }
        } else if (entry.modelId && entry.modelId !== 65535) {
          const mid = entry.modelId;
          const v = entry.variant ?? 0;
          const isDemihuman = !isHumanoid && modelChara?.[0] === 2 && modelChara[1] > 0;
          modelLabel = isDemihuman
            ? `d${String(modelChara![1]).padStart(4, '0')} · e${String(mid).padStart(4, '0')} · v${v}`
            : `e${String(mid).padStart(4, '0')} · v${v}`;
          if (isHumanoid) {
            const previewSlot = PREVIEW_SLOT_CATEGORY[key];
            if (previewSlot && !seenPreviewSlots.has(previewSlot)) {
              seenPreviewSlots.add(previewSlot);
              previewEquip.push({
                slot: previewSlot,
                label,
                modelMain: packArmorModel(mid, v),
                stainIds,
              });
            }
            for (const sl of slots) {
              for (const m of armorIndex?.get(`${sl}:${mid}:${v}`) ?? []) {
                if (!seenMatch.has(m.id) && matched.length < 3) {
                  seenMatch.add(m.id);
                  matched.push(m);
                }
              }
            }
          }
        }
        if (modelLabel) {
          equipment.push({
            slot: key,
            label,
            modelLabel,
            dyes: resolveDyes(entry),
            matchedItems: matched,
          });
        }
      }
    }

    // Build 3D preview spec for humanoid NPCs (customize + equipment/weapons) or non-humanoid ModelChara (demihuman/monster).
    const rawCustomize = row.customize_json ? (JSON.parse(row.customize_json) as number[]) : null;
    let preview: NpcPreviewSpec | null = null;
    if (
      isHumanoid &&
      Array.isArray(rawCustomize) &&
      rawCustomize.length === 26 &&
      rawCustomize[0] >= 1 &&
      rawCustomize[0] <= 8 &&
      rawCustomize[1] >= 0 &&
      rawCustomize[1] <= 1 &&
      rawCustomize[4] >= 1 &&
      rawCustomize[4] <= 16
    ) {
      preview = {
        kind: 'npc',
        npcKind: 'humanoid',
        npcId: Number(row.id),
        name: row.name,
        customize: rawCustomize,
        scale: Number(row.scale ?? 1),
        bodyType: Number(row.body_type ?? 1),
        equipment: previewEquip,
        ...(previewMainHand ? { mainHand: previewMainHand } : {}),
        ...(previewOffHand ? { offHand: previewOffHand } : {}),
      };
    } else if (!isHumanoid && modelChara && (modelChara[0] === 2 || modelChara[0] === 3) && modelChara[1] > 0) {
      preview = {
        kind: 'npc',
        npcKind: 'chara',
        npcId: Number(row.id),
        name: row.name,
        modelChara,
        scale: Number(row.scale ?? 1),
      };
    }

    // Same-name NPCs (purely transparent name equality, zero heuristics)
    const sameNameTotal = Number(stmts.sameNameCount.get<{ cnt: number }>(row.name, id)?.cnt ?? 0);
    const sameNameNpcs: NpcSameNameRef[] = sameNameTotal > 0
      ? stmts.sameNameList
          .all<{ id: number; name: string; title: string; flags: number; place_id: number | null }>(row.name, id)
          .map(s => ({
            id: String(s.id),
            name: s.name,
            title: s.title || '',
            place: s.place_id ? (lookup<string>('places', s.place_id) ?? '') : '',
            flags: Number(s.flags),
          }))
      : [];

    return {
      id: String(row.id),
      name: row.name,
      title: row.title || '',
      raceName,
      tribeName,
      genderLabel,
      scale: Number(row.scale ?? 1),
      isHumanoid,
      modelTypeLabel,
      modelChara,
      balloon: row.balloon || '',
      flags: Number(row.flags),
      locations,
      shops,
      issuedQuests,
      targetQuests,
      issuedLeves,
      turninLeves,
      tripleTriad,
      satisfaction,
      equipment,
      visor,
      glasses,
      preview,
      sameNameNpcs,
      sameNameTotal,
    };
  }

  return { npcPageRows, npcDetail };
}
