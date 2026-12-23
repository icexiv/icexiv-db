/** Read-only SQLite queries and formatting for Emote catalog and detail pages. */

import {
  formatAchievementCategory,
  formatTitleName,
  type ItemRef,
  type RelationGroup,
} from './item-relations';
import {
  cleanQuestName,
  resolveAchievementIcon,
  resolveQuestIcon,
  type QuestIconKey,
  type QuestRef,
} from './quest-icons';
import type { SqliteDatabase } from './sqlite';

export interface EmoteRef {
  id: string;
  name: string;
  category: number;
  categoryName: string;
  icon: string;
  cmdZh: string;
  cmdEn: string;
}

export interface EmoteVariant {
  emote: number;
  name: string;
  timelines: [number, string, number][];
}

export interface EmoteItemSource {
  item: ItemRef;
  untradable: boolean;
  marketable: boolean;
  shopSources: RelationGroup[];
  siblingEmotes: EmoteRef[];
}

export interface EmoteQuestSource {
  id: string;
  name: string;
  level: number;
  sectionShort: string;
  questIcon: QuestIconKey;
  genreName: string;
  via: 'reward' | 'banner_condition';
  prereqQuest?: QuestRef;
  hintText?: string;
}

export interface EmoteAchievementSource {
  id: string;
  name: string;
  description: string;
  icon: string;
  points: number;
  categoryLabel: string;
  titleName?: string;
  prereqQuest?: QuestRef;
  hintText?: string;
}

export interface EmoteHintSource {
  hintType: number;
  label: string;
  dutyId?: number;
  dutyName?: string;
  prereqQuest?: QuestRef;
  hintText?: string;
}

export interface EmotePreviewSpec {
  kind: 'emote';
  category?: number;
  itemId?: number;
  emotes: { emote: number; name: string; timelines: [number, string][] }[];
  variants?: { emote: number; name: string; timelines: [number, string][] }[];
}

export interface EmoteFlagMeta {
  key: string;
  icon: string;
  label: string;
  shortLabel: string;
  accent?: boolean;
  card: boolean;
}

export type EmoteVersionProvenance = 'native' | 'item' | 'quest' | 'fallback';

export interface EmoteCatalogPrimarySource {
  item?: { id: string; name: string; icon: string };
  quest?: { id: string; name: string; icon: QuestIconKey };
  achievement?: { id: string; name: string; description: string; icon: string };
}

export interface EmoteCatalogRow {
  id: string;
  name: string;
  category: number;
  categoryName: string;
  icon: string;
  cmdZh: string;
  cmdZhShort: string;
  cmdEn: string;
  cmdEnShort: string;
  srcMask: number;
  flags: number;
  flagItems: EmoteFlagMeta[];
  patch: number;
  patchLabel: string;
  primarySource?: EmoteCatalogPrimarySource;
}

export interface EmoteDetail {
  id: string;
  name: string;
  category: number;
  categoryName: string;
  sortOrder: number;
  icon: string;
  patch: number;
  patchLabel: string;
  patchProvenance: EmoteVersionProvenance;
  emoteMode: number;
  unlockLink: number;
  flags: number;
  flagLabels: string[];
  flagItems: EmoteFlagMeta[];
  cmdZh: string;
  cmdZhShort: string;
  cmdEn: string;
  cmdEnShort: string;
  cmdDesc: string;
  logTargeted: string;
  logUntargeted: string;
  timelines: [number, string, number][];
  variants: EmoteVariant[];
  sources: {
    isDefault: boolean;
    items: EmoteItemSource[];
    quests: EmoteQuestSource[];
    achievements: EmoteAchievementSource[];
    hints: EmoteHintSource[];
  };
  preview: EmotePreviewSpec | null;
}

const DEFAULT_CATEGORY_LABELS: Record<number, string> = {
  1: '通常',
  2: '特别',
  3: '表情',
};

const SRC_DEFAULT = 1;
const SRC_ITEM = 2;
const SRC_QUEST = 4;
const SRC_ACHIEVEMENT = 8;
const SRC_OTHER = 16;

const SOURCE_KIND_BIT: Record<string, number> = {
  default: SRC_DEFAULT,
  item: SRC_ITEM,
  quest: SRC_QUEST,
  achievement: SRC_ACHIEVEMENT,
};

const FALLBACK_VERSION = '5.5 以前';
const EXPANSION_BUCKETS: Record<number, string> = {
  0: '2.x',
  1: '3.x',
  2: '4.x',
  3: '5.x',
  4: '6.x',
  5: '7.x',
};

export function formatEmotePatch(patch: number): string {
  if (!Number.isFinite(patch) || patch <= 1) return FALLBACK_VERSION;
  const major = Math.floor(patch / 100);
  const minor = patch % 100;
  return minor % 10 === 0 ? `${major}.${minor / 10}` : `${major}.${String(minor).padStart(2, '0')}`;
}

export function emoteVersionRank(label: string): number {
  if (!label || label === FALLBACK_VERSION) return 0;
  const num = label.match(/^(\d+)\.(\d+)(.*)$/);
  if (num) {
    const major = Number(num[1]);
    const minor = num[2].length === 1 ? Number(num[2]) * 10 : Number(num[2]);
    const precision = num[3].trim() ? 1 : 2;
    return major * 1000 + minor * 10 + precision;
  }
  const exp = label.match(/^(\d+)\.x$/);
  if (exp) return Number(exp[1]) * 1000;
  return 0;
}

export function resolveEmoteVersion(
  nativePatch: number,
  itemPatches: string[],
  hasQuestSource: boolean,
  nonSeasonalQuestExps: number[],
): { label: string; provenance: EmoteVersionProvenance } {
  if (Number.isFinite(nativePatch) && nativePatch > 1) {
    return { label: formatEmotePatch(nativePatch), provenance: 'native' };
  }
  if (itemPatches.length > 0 && !hasQuestSource) {
    const valid = itemPatches.filter(p => {
      if (!p || p.startsWith('1.x')) return false;
      const rank = emoteVersionRank(p);
      return rank > 0 && rank < 5502;
    });
    if (valid.length > 0) {
      valid.sort((a, b) => emoteVersionRank(a) - emoteVersionRank(b));
      return { label: valid[0], provenance: 'item' };
    }
  }
  if (nonSeasonalQuestExps.length > 0) {
    const exp = Math.min(...nonSeasonalQuestExps);
    const bucket = EXPANSION_BUCKETS[exp];
    if (bucket) return { label: bucket, provenance: 'quest' };
  }
  return { label: FALLBACK_VERSION, provenance: 'fallback' };
}

export function emoteFlagItems(flags: number): EmoteFlagMeta[] {
  const out: EmoteFlagMeta[] = [];
  if (flags & 64) out.push({ key: 'loop', icon: 'loop', label: '循环 / 持续姿态', shortLabel: '循环', accent: true, card: true });
  if (flags & 512) out.push({ key: 'facial', icon: 'facial', label: '面部表情', shortLabel: '表情', card: false });
  if (flags & 1) out.push({ key: 'chair', icon: 'chair', label: '坐椅子上时可用', shortLabel: '坐椅可用', card: true });
  if (flags & 2) out.push({ key: 'ground', icon: 'ground', label: '坐在地面时可用', shortLabel: '席地可用', card: true });
  if (flags & 4) out.push({ key: 'mounted', icon: 'mounted', label: '骑乘时可用', shortLabel: '骑乘可用', card: true });
  if (flags & 128) out.push({ key: 'swimming', icon: 'swimming', label: '在水面时可用', shortLabel: '水面可用', card: true });
  if (flags & 256) out.push({ key: 'diving', icon: 'diving', label: '在水下时可用', shortLabel: '水下可用', card: true });
  if (flags & 8) out.push({ key: 'sit', icon: 'chair', label: '坐姿动作', shortLabel: '坐姿', card: false });
  if (flags & 16) out.push({ key: 'draws_weapon', icon: 'weapon', label: '亮出武器', shortLabel: '亮出武器', card: true });
  if (flags & 32) out.push({ key: 'sheathes_weapon', icon: 'weapon', label: '收回武器', shortLabel: '收回武器', card: true });
  return out;
}

export function emoteFlagLabels(flags: number): string[] {
  return emoteFlagItems(flags).map(item => item.label);
}

export function createEmoteRegistry(opts: {
  db: SqliteDatabase;
  hasEmotes: boolean;
  hasAchievements: boolean;
  sectionShort: Record<string, string>;
  lookup: <T>(kind: string, id: string | number) => T | undefined;
  toItemRef: (
    id: number,
    name: string | null,
    icon: number | null,
    category: number | null,
    version?: string | null,
  ) => ItemRef;
  loadItemSources: (itemId: number) => RelationGroup[];
}) {
  const { db, hasEmotes, hasAchievements, sectionShort, lookup, toItemRef, loadItemSources } = opts;

  const stmts = hasEmotes
    ? {
        allEmotes: db.prepare(`
          SELECT id, name, category, sort_order, icon, patch, flags,
                 cmd_zh, cmd_zh_short, cmd_en, cmd_en_short
          FROM emotes
          ORDER BY category, sort_order, id
        `),
        allSourceMasks: db.prepare(`
          SELECT es.emote_id, es.kind, es.target_id, es.meta_json,
                 i.name AS item_name, i.icon AS item_icon, i.patch AS item_patch,
                 q.name AS quest_name, q.expansion AS quest_expansion, q.festival AS quest_festival,
                 q.event_icon AS quest_event_icon, q.repeatable AS quest_repeatable
                 ${hasAchievements ? ', a.name AS ach_name, a.description AS ach_desc' : ''}
          FROM emote_sources es
          LEFT JOIN items i ON es.kind = 'item' AND i.id = es.target_id
          LEFT JOIN quests q ON es.kind = 'quest' AND q.id = es.target_id
          ${hasAchievements ? "LEFT JOIN achievements a ON es.kind = 'achievement' AND a.id = es.target_id" : ''}
          ORDER BY es.emote_id, es.pos, es.target_id
        `),
        emoteById: db.prepare('SELECT * FROM emotes WHERE id = ?'),
        emoteRefById: db.prepare(
          'SELECT id, name, category, icon, cmd_zh, cmd_en FROM emotes WHERE id = ?',
        ),
        sourcesByEmote: db.prepare(`
          SELECT kind, target_id, pos, meta_json
          FROM emote_sources
          WHERE emote_id = ?
          ORDER BY pos, kind, target_id
        `),
        emotesByItem: db.prepare(`
          SELECT e.id, e.name, e.category, e.icon, e.cmd_zh, e.cmd_en
          FROM emote_sources es
          JOIN emotes e ON e.id = es.emote_id
          WHERE es.kind = 'item' AND es.target_id = ?
          ORDER BY e.category, e.sort_order, e.id
        `),
        itemById: db.prepare(
          'SELECT id, name, icon, category, patch, untradable, search_category, preview_json FROM items WHERE id = ?',
        ),
        questById: db.prepare(
          'SELECT id, name, level, section, genre, category, expansion, festival, event_icon, repeatable FROM quests WHERE id = ?',
        ),
        questRefById: db.prepare('SELECT id, name, event_icon, repeatable FROM quests WHERE id = ?'),
        achievementById: hasAchievements
          ? db.prepare('SELECT id, name, description, points, category_id, kind_id, title_id FROM achievements WHERE id = ?')
          : null,
      }
    : null;

  function categoryLabel(catId: number): string {
    return lookup<string>('emote_categories', catId) ?? DEFAULT_CATEGORY_LABELS[catId] ?? `分类 #${catId}`;
  }

  function resolveQuestRef(qid: number): QuestRef | undefined {
    if (!stmts || !Number.isSafeInteger(qid) || qid <= 0) return undefined;
    const row = stmts.questRefById.get<{ id: number; name: string; event_icon: number; repeatable: number }>(qid);
    return row
      ? {
          id: String(row.id),
          name: cleanQuestName(row.name),
          questIcon: resolveQuestIcon(row.event_icon, row.repeatable),
        }
      : undefined;
  }

  function toEmoteRef(row: {
    id: number;
    name: string;
    category: number;
    icon: number;
    cmd_zh: string;
    cmd_en: string;
  }): EmoteRef {
    const cat = Number(row.category);
    return {
      id: String(row.id),
      name: row.name,
      category: cat,
      categoryName: categoryLabel(cat),
      icon: String(row.icon),
      cmdZh: row.cmd_zh || '',
      cmdEn: row.cmd_en || '',
    };
  }

  function emoteRefById(id: number): EmoteRef | null {
    if (!stmts || !Number.isSafeInteger(id) || id <= 0) return null;
    const row = stmts.emoteRefById.get<{
      id: number;
      name: string;
      category: number;
      icon: number;
      cmd_zh: string;
      cmd_en: string;
    }>(id);
    return row ? toEmoteRef(row) : null;
  }

  function emotesByItem(itemId: number): EmoteRef[] {
    if (!stmts || !Number.isSafeInteger(itemId) || itemId <= 0) return [];
    const rows = stmts.emotesByItem.all<{
      id: number;
      name: string;
      category: number;
      icon: number;
      cmd_zh: string;
      cmd_en: string;
    }>(itemId);
    return rows.map(toEmoteRef);
  }

  function emoteCatalogRows(): EmoteCatalogRow[] {
    if (!stmts) return [];
    const masks = new Map<number, number>();
    const itemPatchesByEmote = new Map<number, string[]>();
    const hasQuestByEmote = new Set<number>();
    const nonSeasonQuestExps = new Map<number, number[]>();
    const primarySources = new Map<number, EmoteCatalogPrimarySource>();
    for (const s of stmts.allSourceMasks.all<{
      emote_id: number;
      kind: string;
      target_id: number;
      meta_json: string | null;
      item_name: string | null;
      item_icon: number | null;
      item_patch: string | null;
      quest_name: string | null;
      quest_expansion: number | null;
      quest_festival: number | null;
      quest_event_icon: number | null;
      quest_repeatable: number | null;
      ach_name?: string | null;
      ach_desc?: string | null;
    }>()) {
      const eid = Number(s.emote_id);
      const targetId = Number(s.target_id);
      const bit = SOURCE_KIND_BIT[s.kind] ?? 0;
      if (bit) {
        masks.set(eid, (masks.get(eid) ?? 0) | bit);
      }
      if (s.kind === 'item') {
        if (s.item_patch) {
          const list = itemPatchesByEmote.get(eid) ?? [];
          list.push(s.item_patch);
          itemPatchesByEmote.set(eid, list);
        }
        if (s.item_name) {
          const ps = primarySources.get(eid) ?? {};
          if (!ps.item) {
            ps.item = { id: String(targetId), name: s.item_name, icon: String(Number(s.item_icon || 0)) };
            primarySources.set(eid, ps);
          }
        }
      } else if (s.kind === 'quest') {
        hasQuestByEmote.add(eid);
        if (s.quest_expansion !== null && Number(s.quest_festival || 0) === 0) {
          const list = nonSeasonQuestExps.get(eid) ?? [];
          list.push(Number(s.quest_expansion));
          nonSeasonQuestExps.set(eid, list);
        }
        if (s.quest_name) {
          const cleanName = cleanQuestName(s.quest_name);
          if (cleanName) {
            const ps = primarySources.get(eid) ?? {};
            if (!ps.quest) {
              ps.quest = {
                id: String(targetId),
                name: cleanName,
                icon: resolveQuestIcon(s.quest_event_icon, s.quest_repeatable),
              };
              primarySources.set(eid, ps);
            }
          }
        }
      } else if (s.kind === 'achievement') {
        const ps = primarySources.get(eid) ?? {};
        if (!ps.achievement) {
          const meta = s.meta_json ? (JSON.parse(s.meta_json) as Record<string, unknown>) : null;
          const achName = s.ach_name
            || (typeof meta?.name === 'string' && meta.name ? meta.name : '')
            || (lookup<string>('achievements', targetId) ?? `成就 #${targetId}`);
          const achDesc = s.ach_desc
            || (typeof meta?.description === 'string' ? meta.description : '');
          ps.achievement = {
            id: String(targetId),
            name: achName,
            description: achDesc,
            icon: resolveAchievementIcon(targetId),
          };
          primarySources.set(eid, ps);
        }
      }
    }
    const rows = stmts.allEmotes.all<{
      id: number;
      name: string;
      category: number;
      sort_order: number;
      icon: number;
      patch: number;
      flags: number;
      cmd_zh: string;
      cmd_zh_short: string;
      cmd_en: string;
      cmd_en_short: string;
    }>();
    return rows.map(r => {
      const id = Number(r.id);
      const cat = Number(r.category);
      const patch = Number(r.patch || 1);
      const flags = Number(r.flags || 0);
      const srcMask = masks.get(id) || SRC_OTHER;
      const version = resolveEmoteVersion(
        patch,
        itemPatchesByEmote.get(id) ?? [],
        hasQuestByEmote.has(id),
        nonSeasonQuestExps.get(id) ?? [],
      );
      const primarySource = primarySources.get(id);
      return {
        id: String(id),
        name: r.name,
        category: cat,
        categoryName: categoryLabel(cat),
        icon: String(r.icon),
        cmdZh: r.cmd_zh || '',
        cmdZhShort: r.cmd_zh_short || '',
        cmdEn: r.cmd_en || '',
        cmdEnShort: r.cmd_en_short || '',
        srcMask,
        flags,
        flagItems: emoteFlagItems(flags),
        patch,
        patchLabel: version.label,
        ...(primarySource ? { primarySource } : {}),
      };
    });
  }

  function emoteDetail(id: number): EmoteDetail | null {
    if (!stmts || !Number.isSafeInteger(id) || id <= 0) return null;
    const row = stmts.emoteById.get<{
      id: number;
      name: string;
      category: number;
      sort_order: number;
      icon: number;
      patch: number;
      emote_mode: number;
      unlock_link: number;
      flags: number;
      text_command_id: number;
      cmd_zh: string;
      cmd_zh_short: string;
      cmd_en: string;
      cmd_en_short: string;
      cmd_desc: string;
      log_targeted: string;
      log_untargeted: string;
      timelines_json: string;
      variants_json: string | null;
    }>(id);
    if (!row) return null;

    const eid = Number(row.id);
    const category = Number(row.category);
    const patch = Number(row.patch || 1);
    const flags = Number(row.flags || 0);
    const timelines: [number, string, number][] = row.timelines_json
      ? (JSON.parse(row.timelines_json) as [number, string, number][])
      : [];
    const variants: EmoteVariant[] = row.variants_json
      ? (JSON.parse(row.variants_json) as EmoteVariant[])
      : [];

    const srcRows = stmts.sourcesByEmote.all<{
      kind: string;
      target_id: number;
      pos: number;
      meta_json: string | null;
    }>(eid);

    let isDefault = false;
    const items: EmoteItemSource[] = [];
    const quests: EmoteQuestSource[] = [];
    const achievements: EmoteAchievementSource[] = [];
    const hints: EmoteHintSource[] = [];
    const itemPatches: string[] = [];
    const nonSeasonQuestExps: number[] = [];
    let hasQuestSource = false;
    let previewItemId = 0;

    for (const s of srcRows) {
      const targetId = Number(s.target_id);
      const meta = s.meta_json ? (JSON.parse(s.meta_json) as Record<string, unknown>) : null;
      const prereqQuestId = typeof meta?.prereqQuest === 'number' ? meta.prereqQuest : 0;
      const prereqQuest = prereqQuestId > 0 ? resolveQuestRef(prereqQuestId) : undefined;
      const hintText = typeof meta?.hintText === 'string' && meta.hintText ? meta.hintText : undefined;

      if (s.kind === 'default') {
        isDefault = true;
      } else if (s.kind === 'item') {
        const itemRow = stmts.itemById.get<{
          id: number;
          name: string;
          icon: number;
          category: number;
          patch: string;
          untradable: number;
          search_category: number;
          preview_json: string | null;
        }>(targetId);
        if (itemRow) {
          if (itemRow.patch) itemPatches.push(itemRow.patch);
          const itemRef = toItemRef(itemRow.id, itemRow.name, itemRow.icon, itemRow.category, itemRow.patch);
          const shopSources = loadItemSources(itemRow.id);
          const siblingEmotes = emotesByItem(itemRow.id).filter(e => Number(e.id) !== eid);
          items.push({
            item: itemRef,
            untradable: Boolean(itemRow.untradable),
            marketable: !itemRow.untradable && Number(itemRow.search_category) > 0,
            shopSources,
            siblingEmotes,
          });
          if (!previewItemId && itemRow.preview_json) {
            try {
              const p = JSON.parse(itemRow.preview_json) as { kind?: string };
              if (p.kind === 'emote') {
                previewItemId = Number(itemRow.id);
              }
            } catch {
              // ignore malformed preview_json
            }
          }
        }
      } else if (s.kind === 'quest') {
        hasQuestSource = true;
        const qRow = stmts.questById.get<{
          id: number;
          name: string;
          level: number;
          section: string;
          genre: number;
          category: number;
          expansion: number;
          festival: number;
          event_icon: number;
          repeatable: number;
        }>(targetId);
        if (qRow) {
          if (Number(qRow.festival || 0) === 0) {
            nonSeasonQuestExps.push(Number(qRow.expansion));
          }
          const genre = lookup<{ name: string }>('quest_genres', qRow.genre);
          const qCat = lookup<{ name: string }>('quest_categories', qRow.category)?.name ?? '';
          quests.push({
            id: String(qRow.id),
            name: cleanQuestName(qRow.name),
            level: Number(qRow.level),
            sectionShort: sectionShort[qRow.section] ?? '未',
            questIcon: resolveQuestIcon(qRow.event_icon, qRow.repeatable),
            genreName: genre?.name ?? qCat,
            via: meta?.via === 'banner_condition' ? 'banner_condition' : 'reward',
            ...(prereqQuest ? { prereqQuest } : {}),
            ...(hintText ? { hintText } : {}),
          });
        }
      } else if (s.kind === 'achievement') {
        const achRow = stmts.achievementById?.get<{
          id: number;
          name: string;
          description: string;
          points: number;
          category_id: number;
          kind_id: number;
          title_id: number;
        }>(targetId);
        const achName = achRow?.name
          || (typeof meta?.name === 'string' && meta.name ? meta.name : '')
          || (lookup<string>('achievements', targetId) ?? `成就 #${targetId}`);
        const achDesc = achRow?.description
          || (typeof meta?.description === 'string' ? meta.description : '');
        const points = achRow ? Number(achRow.points || 0) : 0;
        const categoryLabel = achRow
          ? formatAchievementCategory(lookup, Number(achRow.category_id || 0), Number(achRow.kind_id || 0))
          : '';
        const titleName = achRow ? formatTitleName(lookup, Number(achRow.title_id || 0)) : undefined;
        achievements.push({
          id: String(targetId),
          name: achName,
          description: achDesc,
          icon: resolveAchievementIcon(targetId),
          points,
          categoryLabel,
          ...(titleName ? { titleName } : {}),
          ...(prereqQuest ? { prereqQuest } : {}),
          ...(hintText ? { hintText } : {}),
        });
      } else if (s.kind === 'banner_hint') {
        const label = typeof meta?.label === 'string' ? meta.label : '';
        if (label) {
          hints.push({
            hintType: targetId,
            label,
            ...(typeof meta?.dutyId === 'number' && meta.dutyId > 0 ? { dutyId: meta.dutyId } : {}),
            ...(typeof meta?.dutyName === 'string' && meta.dutyName ? { dutyName: meta.dutyName } : {}),
            ...(prereqQuest ? { prereqQuest } : {}),
            ...(hintText ? { hintText } : {}),
          });
        }
      }
    }

    let preview: EmotePreviewSpec | null = null;
    if (timelines.length > 0) {
      const mainTimelines = timelines.map(([tid, key]) => [tid, key] as [number, string]);
      const variantSpecs = variants
        .filter(v => Array.isArray(v.timelines) && v.timelines.length > 0)
        .map(v => ({
          emote: Number(v.emote),
          name: v.name || row.name,
          timelines: v.timelines.map(([tid, key]) => [tid, key] as [number, string]),
        }));
      preview = {
        kind: 'emote',
        category,
        ...(previewItemId > 0 ? { itemId: previewItemId } : {}),
        emotes: [{ emote: eid, name: row.name, timelines: mainTimelines }],
        ...(variantSpecs.length > 0 ? { variants: variantSpecs } : {}),
      };
    }

    const version = resolveEmoteVersion(patch, itemPatches, hasQuestSource, nonSeasonQuestExps);
    const flagItems = emoteFlagItems(flags);

    return {
      id: String(eid),
      name: row.name,
      category,
      categoryName: categoryLabel(category),
      sortOrder: Number(row.sort_order),
      icon: String(row.icon),
      patch,
      patchLabel: version.label,
      patchProvenance: version.provenance,
      emoteMode: Number(row.emote_mode || 0),
      unlockLink: Number(row.unlock_link || 0),
      flags,
      flagLabels: flagItems.map(item => item.label),
      flagItems,
      cmdZh: row.cmd_zh || '',
      cmdZhShort: row.cmd_zh_short || '',
      cmdEn: row.cmd_en || '',
      cmdEnShort: row.cmd_en_short || '',
      cmdDesc: row.cmd_desc || '',
      logTargeted: row.log_targeted || '',
      logUntargeted: row.log_untargeted || '',
      timelines,
      variants,
      sources: {
        isDefault,
        items,
        quests,
        achievements,
        hints,
      },
      preview,
    };
  }

  return { emoteDetail, emotesByItem, emoteCatalogRows, emoteRefById };
}
