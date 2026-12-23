/** Read-only SQLite queries and formatting for Leve catalog and detail pages (/leves/). */

import type { MapPinCoord } from './data';
import type { ItemRef } from './item-relations';
import { cleanQuestName, resolveQuestIcon, type QuestIconKey, type QuestRef } from './quest-icons';
import type { SqliteDatabase } from './sqlite';

export type LeveCategory = 'craft' | 'gathering' | 'battle' | 'company';

export interface LeveNpcPin {
  id: number;
  name: string;
  title: string;
  mapId: number;
  place: string;
  x: number | null;
  y: number | null;
  coordText: string;
}

export interface LeveFishingSpotRef {
  id: number;
  name: string;
  kind: string;
  level: number;
  mapId: number;
  place: string;
  x: number | null;
  y: number | null;
  coordText: string;
}

export interface LeveTurnInItemEntry {
  item: ItemRef;
  qty: number;
}

export interface LeveRewardItemEntry {
  item: ItemRef;
  qty: number;
  hq: boolean;
  prob: number;
  probLabel: string;
}

export interface LeveCatalogRow {
  id: string;
  name: string;
  level: number;
  category: LeveCategory;
  categoryLabel: string;
  assignmentType: number;
  typeName: string;
  expansion: number;
  issuedPlaceName: string;
  allowanceCost: number;
  repeats: number;
  expReward: number;
  gilReward: number;
  turnInName: string;
  turnInQty: number;
  canHq: boolean;
}

export interface LeveDetail {
  id: string;
  name: string;
  level: number;
  assignmentType: number;
  typeName: string;
  typeIcon: number;
  category: LeveCategory;
  categoryLabel: string;
  subKind: string;
  expansion: number;
  expansionLabel: string;
  jobLabel: string;
  allowanceCost: number;
  timeLimit: number;
  maxDifficulty: number;
  expFactor: number;
  repeats: number;
  totalDeliveries: number;
  clientName: string;
  description: string;
  townId: number;
  townName: string;
  issuedPlaceId: number;
  issuedPlaceName: string;
  placeId: number;
  placeName: string;
  zonePlaceId: number;
  zonePlaceName: string;
  vfxIcon: number;
  frameIcon: number;
  cityIcon: number;
  issuerIcon: number;
  frameKind: 'normal' | 'large' | 'company' | 'tutorial';
  issuerNpc: LeveNpcPin | null;
  turninNpc: LeveNpcPin | null;
  sameNpc: boolean;
  canAcceptInTown: boolean;
  townIssuerNpc: { id: number; name: string } | null;
  unlockQuest: QuestRef | null;
  startCoord: MapPinCoord | null;
  fishingSpot: LeveFishingSpotRef | null;
  expReward: number;
  gilReward: number;
  canHq: boolean;
  turnIns: LeveTurnInItemEntry[];
  ruleName: string;
  ruleKey: string;
  targets: string[];
  eventItems: { name: string; qty?: number }[];
  objectives: string[];
  helps: string[];
  useSecondaryTool: boolean;
  grandCompanyName: string;
  requiredGcRankName: string;
  rewardItems: LeveRewardItemEntry[];
  rewardProbSum: number;
}

export const LEVE_CATEGORY_LABELS: Record<LeveCategory, string> = {
  craft: '制作',
  gathering: '采集',
  battle: '战斗',
  company: '军队',
};

export const LEVE_EXPANSION_PREFIX: Record<number, string> = {
  0: '2.0',
  1: '3.0',
  2: '4.0',
  3: '5.0',
  4: '6.0',
  5: '7.0',
};

function formatCoordText(place: string, x: number | null, y: number | null): string {
  if (x === null || y === null) return place;
  const xy = `(${x.toFixed(1)}, ${y.toFixed(1)})`;
  return place ? `${place} ${xy}` : xy;
}

function formatProb(prob: number): string {
  if (prob <= 0) return '';
  const rounded = Math.round(prob * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

function resolveFrameKind(frameIcon: number): 'normal' | 'large' | 'company' | 'tutorial' {
  if (frameIcon === 80002) return 'large';
  if (frameIcon === 80003) return 'company';
  if (frameIcon === 80004) return 'tutorial';
  return 'normal';
}

function asCategory(raw: string | null | undefined): LeveCategory {
  if (raw === 'craft' || raw === 'gathering' || raw === 'battle' || raw === 'company') {
    return raw;
  }
  return 'craft';
}

export function createLeveRegistry(opts: {
  db: SqliteDatabase;
  hasLeves: boolean;
  hasNpcs: boolean;
  hasMaps: boolean;
  hasFishing: boolean;
  lookup: <T>(kind: string, id: string | number) => T | undefined;
  toItemRef: (id: number, name: string | null, icon: number | null, category: number | null, version?: string | null) => ItemRef;
}) {
  const { db, hasLeves, hasNpcs, hasMaps, hasFishing, lookup, toItemRef } = opts;

  const leveCols = hasLeves
    ? new Set(db.prepare('PRAGMA table_info(leves)').all<{ name: string }>().map(col => col.name))
    : new Set<string>();
  const hasV9Leves = hasLeves && leveCols.has('category') && leveCols.has('detail_json');

  const questCols = new Set(
    db.prepare('PRAGMA table_info(quests)').all<{ name: string }>().map(col => col.name),
  );
  const questEventExpr = questCols.has('event_icon') ? 'event_icon' : '0 AS event_icon';
  const questRepExpr = questCols.has('repeatable') ? 'repeatable' : '0 AS repeatable';

  const stmts = hasV9Leves
    ? {
        leveById: db.prepare('SELECT * FROM leves WHERE id = ?'),
        leveCatalogPage: db.prepare(`
          SELECT id, name, level, category, assignment_type, type_name, expansion,
                 issued_place_id, place_id, allowance_cost, repeats,
                 exp_reward, gil_reward, detail_json
          FROM leves
          ORDER BY level, id
          LIMIT ? OFFSET ?
        `),
        itemById: db.prepare('SELECT id, name, icon, category, patch FROM items WHERE id = ?'),
        rewardsByLeve: db.prepare(`
          SELECT ir.item_id, ir.qty, ir.hq, ir.meta_json, i.name, i.icon, i.category, i.patch
          FROM item_relations ir
          JOIN items i ON i.id = ir.item_id
          WHERE ir.kind = 'leve' AND ir.target_id = ? AND ir.direction = 'source'
          ORDER BY ir.hq DESC, ir.item_id
        `),
        questRefById: db.prepare(`SELECT id, name, ${questEventExpr}, ${questRepExpr} FROM quests WHERE id = ?`),
        npcById: hasNpcs
          ? db.prepare('SELECT id, name, title FROM npcs WHERE id = ?')
          : null,
        mapPlaceById: hasMaps
          ? db.prepare('SELECT place_id FROM maps WHERE id = ?')
          : null,
        fishingSpotById: hasFishing
          ? db.prepare('SELECT id, kind, name, level, map_id, place_id, map_x, map_y FROM fishing_spots WHERE id = ?')
          : null,
      }
    : null;

  function resolveMapPlace(mapId: number): string {
    if (!mapId || !stmts?.mapPlaceById) return '';
    const row = stmts.mapPlaceById.get<{ place_id: number }>(mapId);
    if (!row || !row.place_id) return '';
    return lookup<string>('places', row.place_id) ?? '';
  }

  function resolveNpcPin(
    npcId: number,
    mapId: number,
    x: number | null,
    y: number | null,
  ): LeveNpcPin | null {
    if (!npcId || !stmts) return null;
    let name = lookup<string>('npcs', npcId) ?? '';
    let title = '';
    if (stmts.npcById) {
      const row = stmts.npcById.get<{ id: number; name: string; title: string }>(npcId);
      if (row) {
        name = row.name;
        title = row.title || '';
      }
    }
    if (!name) return null;
    const place = resolveMapPlace(mapId);
    const nx = x !== null && x !== undefined ? Number(x) : null;
    const ny = y !== null && y !== undefined ? Number(y) : null;
    return {
      id: npcId,
      name,
      title,
      mapId,
      place,
      x: nx,
      y: ny,
      coordText: formatCoordText(place, nx, ny),
    };
  }

  function leveCatalogRows(limit = 50, offset = 0): LeveCatalogRow[] {
    if (!stmts) return [];
    const rows = stmts.leveCatalogPage.all<{
      id: number;
      name: string;
      level: number;
      category: string;
      assignment_type: number;
      type_name: string;
      expansion: number;
      issued_place_id: number;
      place_id: number;
      allowance_cost: number;
      repeats: number;
      exp_reward: number;
      gil_reward: number;
      detail_json: string | null;
    }>(limit, offset);

    return rows.map(r => {
      const cat = asCategory(r.category);
      const issuedPid = Number(r.issued_place_id || r.place_id || 0);
      let turnInName = '';
      let turnInQty = 0;
      let canHq = false;
      if (r.detail_json) {
        try {
          const detail = JSON.parse(r.detail_json) as {
            turnIns?: { itemId?: number; qty?: number }[];
            canHq?: boolean;
          };
          const first = detail.turnIns?.[0];
          if (first?.itemId) {
            const item = stmts.itemById.get<{ name: string }>(Number(first.itemId));
            turnInName = item?.name ?? '';
            turnInQty = Number(first.qty ?? 0);
          }
          canHq = Boolean(detail.canHq);
        } catch {
          // Ignore malformed detail JSON.
        }
      }
      return {
        id: String(r.id),
        name: r.name,
        level: Number(r.level),
        category: cat,
        categoryLabel: LEVE_CATEGORY_LABELS[cat],
        assignmentType: Number(r.assignment_type),
        typeName: r.type_name || '',
        expansion: Number(r.expansion),
        issuedPlaceName: issuedPid ? (lookup<string>('places', issuedPid) ?? '') : '',
        allowanceCost: Number(r.allowance_cost || 1),
        repeats: Number(r.repeats || 0),
        expReward: Number(r.exp_reward || 0),
        gilReward: Number(r.gil_reward || 0),
        turnInName,
        turnInQty,
        canHq,
      };
    });
  }

  function leveDetail(id: number): LeveDetail | null {
    if (!stmts || !Number.isSafeInteger(id) || id <= 0) return null;
    const row = stmts.leveById.get<Record<string, unknown>>(id);
    if (!row) return null;

    const category = asCategory(String(row.category ?? ''));
    const subKind = String(row.sub_kind ?? category);
    const assignmentType = Number(row.assignment_type ?? 0);
    const assignMeta = lookup<{ name?: string; icon?: number; category?: string }>('leve_assignment_types', assignmentType);
    const typeName = String(row.type_name ?? '') || assignMeta?.name || '';
    const typeIcon = Number(assignMeta?.icon ?? 0);

    const expansion = Number(row.expansion ?? 0);
    const expName = lookup<string>('expansions', expansion) ?? '';
    const expPrefix = LEVE_EXPANSION_PREFIX[expansion];
    const expansionLabel = expName ? (expPrefix ? `${expPrefix} ${expName}` : expName) : (expPrefix ?? '');

    const jobCat = Number(row.job_cat ?? 0);
    const jobEntry = lookup<{ label?: string }>('job_categories', jobCat);
    const jobLabel = jobEntry?.label ?? '';

    const townId = Number(row.town_id ?? 0);
    const townEntry = lookup<{ name?: string; icon?: number }>('towns', townId);
    const townName = townEntry?.name ?? '';

    const issuedPlaceId = Number(row.issued_place_id ?? 0);
    const issuedPlaceName = issuedPlaceId ? (lookup<string>('places', issuedPlaceId) ?? '') : '';
    const placeId = Number(row.place_id ?? 0);
    const placeName = placeId ? (lookup<string>('places', placeId) ?? '') : '';
    const zonePlaceId = Number(row.zone_place_id ?? 0);
    const zonePlaceName = zonePlaceId ? (lookup<string>('places', zonePlaceId) ?? '') : '';

    const issuerNpc = resolveNpcPin(
      Number(row.issuer_npc_id ?? 0),
      Number(row.issuer_map_id ?? 0),
      row.issuer_x as number | null,
      row.issuer_y as number | null,
    );
    const turninNpc = resolveNpcPin(
      Number(row.turnin_npc_id ?? 0),
      Number(row.turnin_map_id ?? 0),
      row.turnin_x as number | null,
      row.turnin_y as number | null,
    );
    const sameNpc = Boolean(issuerNpc && turninNpc && issuerNpc.id === turninNpc.id);

    // Unlock quest
    let unlockQuest: QuestRef | null = null;
    const unlockQuestId = Number(row.unlock_quest_id ?? 0);
    if (unlockQuestId > 0) {
      const q = stmts.questRefById.get<{ id: number; name: string; event_icon: number; repeatable: number }>(unlockQuestId);
      if (q) {
        unlockQuest = {
          id: String(q.id),
          name: cleanQuestName(q.name),
          questIcon: resolveQuestIcon(q.event_icon, q.repeatable) as QuestIconKey,
        };
      }
    }

    // Fishing spot
    let fishingSpot: LeveFishingSpotRef | null = null;
    const fishingSpotId = Number(row.fishing_spot_id ?? 0);
    if (fishingSpotId > 0 && stmts.fishingSpotById) {
      const sp = stmts.fishingSpotById.get<{
        id: number; kind: string; name: string; level: number;
        map_id: number; place_id: number; map_x: number | null; map_y: number | null;
      }>(fishingSpotId);
      if (sp) {
        const spPlace = resolveMapPlace(Number(sp.map_id)) || (sp.place_id ? (lookup<string>('places', sp.place_id) ?? '') : '');
        const sx = sp.map_x !== null && sp.map_x !== undefined ? Number(sp.map_x) : null;
        const sy = sp.map_y !== null && sp.map_y !== undefined ? Number(sp.map_y) : null;
        fishingSpot = {
          id: Number(sp.id),
          name: sp.name,
          kind: sp.kind,
          level: Number(sp.level),
          mapId: Number(sp.map_id),
          place: spPlace,
          x: sx,
          y: sy,
          coordText: formatCoordText(spPlace, sx, sy),
        };
      }
    }

    // Start coordinate (field objective or fishing spot)
    let startCoord: MapPinCoord | null = null;
    const startMapId = Number(row.start_map_id ?? 0);
    const sx = row.start_x !== null && row.start_x !== undefined ? Number(row.start_x) : null;
    const sy = row.start_y !== null && row.start_y !== undefined ? Number(row.start_y) : null;
    if (startMapId > 0 && sx !== null && sy !== null) {
      const sPlace = resolveMapPlace(startMapId) || zonePlaceName || placeName;
      startCoord = {
        mapId: startMapId,
        place: sPlace,
        x: sx,
        y: sy,
        text: formatCoordText(sPlace, sx, sy),
      };
    }

    // Parse detail_json
    let detail: Record<string, unknown> = {};
    if (typeof row.detail_json === 'string' && row.detail_json) {
      try {
        detail = JSON.parse(row.detail_json) as Record<string, unknown>;
      } catch {
        detail = {};
      }
    }

    const turnIns: LeveTurnInItemEntry[] = [];
    if (Array.isArray(detail.turnIns)) {
      for (const entry of detail.turnIns as { itemId?: number; qty?: number }[]) {
        const iid = Number(entry?.itemId ?? 0);
        const qty = Number(entry?.qty ?? 0);
        if (iid > 0 && qty > 0) {
          const itemRow = stmts.itemById.get<{ id: number; name: string; icon: number; category: number; patch: string }>(iid);
          if (itemRow) {
            turnIns.push({
              item: toItemRef(itemRow.id, itemRow.name, itemRow.icon, itemRow.category, itemRow.patch),
              qty,
            });
          }
        }
      }
    }

    const canHq = category === 'craft' && Boolean(detail.canHq);
    const canAcceptInTown = Boolean(detail.canAcceptInTown);
    let townIssuerNpc: { id: number; name: string } | null = null;
    const townIssuerId = Number(detail.townIssuerNpcId ?? 0);
    if (townIssuerId > 0) {
      const tn = lookup<string>('npcs', townIssuerId) ?? '';
      if (tn) townIssuerNpc = { id: townIssuerId, name: tn };
    }

    const ruleName = typeof detail.ruleName === 'string' ? detail.ruleName : '';
    const ruleKey = typeof detail.ruleKey === 'string' ? detail.ruleKey : '';
    const targets = Array.isArray(detail.targets) ? (detail.targets as string[]).filter(Boolean) : [];
    const rawEventItems = Array.isArray(detail.requiredItems)
      ? (detail.requiredItems as { name?: string; qty?: number }[])
      : Array.isArray(detail.eventItems)
        ? (detail.eventItems as { name?: string; qty?: number }[])
        : [];
    const eventItems = rawEventItems
      .filter(e => e && typeof e.name === 'string' && e.name)
      .map(e => ({ name: e.name!, ...(e.qty && e.qty > 0 ? { qty: Number(e.qty) } : {}) }));
    const objectives = Array.isArray(detail.objectives) ? (detail.objectives as string[]).filter(Boolean) : [];
    const helps = Array.isArray(detail.helps) ? (detail.helps as string[]).filter(Boolean) : [];
    const useSecondaryTool = Boolean(detail.useSecondaryTool);

    const grandCompanyId = Number(detail.grandCompany ?? 0);
    const grandCompanyName = typeof detail.grandCompanyName === 'string'
      ? detail.grandCompanyName
      : (grandCompanyId > 0 ? (lookup<string>('grand_companies', grandCompanyId) ?? '') : '');
    const requiredGcRank = Number(detail.requiredGcRank ?? 0);
    const requiredGcRankName = (grandCompanyId > 0 && requiredGcRank > 0)
      ? (lookup<string>('gc_ranks', `${grandCompanyId}:${requiredGcRank}`) ?? `军衔 ${requiredGcRank}`)
      : '';

    // Reward item pool from item_relations (source:leve)
    const rawRewards = stmts.rewardsByLeve.all<{
      item_id: number; qty: number; hq: number; meta_json: string | null;
      name: string; icon: number; category: number; patch: string;
    }>(id);
    const rewardItems: LeveRewardItemEntry[] = [];
    let probSum = 0;
    for (const r of rawRewards) {
      let prob = 0;
      if (r.meta_json) {
        try {
          const m = JSON.parse(r.meta_json) as { prob?: number };
          prob = Number(m.prob ?? 0);
        } catch {
          prob = 0;
        }
      }
      probSum += prob;
      rewardItems.push({
        item: toItemRef(r.item_id, r.name, r.icon, r.category, r.patch),
        qty: Number(r.qty),
        hq: Boolean(r.hq),
        prob,
        probLabel: formatProb(prob),
      });
    }
    rewardItems.sort((a, b) => b.prob - a.prob || (b.hq ? 1 : 0) - (a.hq ? 1 : 0) || Number(a.item.id) - Number(b.item.id));
    const rawSum = Math.round(probSum * 10) / 10;
    const rewardProbSum = rawSum >= 99.5 ? 100 : Math.min(100, rawSum);

    const repeats = Number(row.repeats ?? 0);
    const frameIcon = Number(row.frame_icon ?? 0);

    return {
      id: String(row.id),
      name: String(row.name ?? ''),
      level: Number(row.level ?? 0),
      assignmentType,
      typeName,
      typeIcon,
      category,
      categoryLabel: LEVE_CATEGORY_LABELS[category],
      subKind,
      expansion,
      expansionLabel,
      jobLabel,
      allowanceCost: Number(row.allowance_cost ?? 1),
      timeLimit: Number(row.time_limit ?? 0),
      maxDifficulty: Number(row.max_difficulty ?? 0),
      expFactor: Number(row.exp_factor ?? 1),
      repeats,
      totalDeliveries: repeats + 1,
      clientName: String(row.client_name ?? ''),
      description: String(row.description ?? ''),
      townId,
      townName,
      issuedPlaceId,
      issuedPlaceName,
      placeId,
      placeName,
      zonePlaceId,
      zonePlaceName,
      vfxIcon: Number(row.vfx_icon ?? 0),
      frameIcon,
      cityIcon: Number(row.city_icon ?? 0),
      issuerIcon: Number(row.issuer_icon ?? 0),
      frameKind: resolveFrameKind(frameIcon),
      issuerNpc,
      turninNpc,
      sameNpc,
      canAcceptInTown,
      townIssuerNpc,
      unlockQuest,
      startCoord,
      fishingSpot,
      expReward: Number(row.exp_reward ?? 0),
      gilReward: Number(row.gil_reward ?? 0),
      canHq,
      turnIns,
      ruleName,
      ruleKey,
      targets,
      eventItems,
      objectives,
      helps,
      useSecondaryTool,
      grandCompanyName,
      requiredGcRankName,
      rewardItems,
      rewardProbSum,
    };
  }

  return { leveCatalogRows, leveDetail };
}
