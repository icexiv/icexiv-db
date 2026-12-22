/** Read-only SQLite queries and formatting for Emote catalog and detail pages. */

import {
  formatAchievementCategory,
  formatTitleName,
  type ItemRef,
  type RelationGroup,
} from './item-relations';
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
  genreName: string;
  via: 'reward' | 'banner_condition';
  prereqQuest?: { id: string; name: string };
  hintText?: string;
}

export interface EmoteAchievementSource {
  id: string;
  name: string;
  description: string;
  points: number;
  categoryLabel: string;
  titleName?: string;
  prereqQuest?: { id: string; name: string };
  hintText?: string;
}

export interface EmoteHintSource {
  hintType: number;
  label: string;
  dutyId?: number;
  dutyName?: string;
  prereqQuest?: { id: string; name: string };
  hintText?: string;
}

export interface EmotePreviewSpec {
  kind: 'emote';
  category?: number;
  itemId?: number;
  emotes: { emote: number; name: string; timelines: [number, string][] }[];
  variants?: { emote: number; name: string; timelines: [number, string][] }[];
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
  patch: number;
  patchLabel: string;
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
  emoteMode: number;
  unlockLink: number;
  flags: number;
  flagLabels: string[];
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

export function formatEmotePatch(patch: number): string {
  if (!Number.isFinite(patch) || patch <= 1) return '5.5 以前';
  const major = Math.floor(patch / 100);
  const minor = patch % 100;
  return minor % 10 === 0 ? `${major}.${minor / 10}` : `${major}.${String(minor).padStart(2, '0')}`;
}

export function emoteFlagLabels(flags: number): string[] {
  const out: string[] = [];
  if (flags & 64) out.push('循环 / 持续姿态');
  if (flags & 512) out.push('面部表情');
  if (flags & 1) out.push('坐椅可用');
  if (flags & 2) out.push('席地可用');
  if (flags & 4) out.push('骑乘可用');
  if (flags & 128) out.push('水面可用');
  if (flags & 256) out.push('潜水可用');
  if (flags & 8) out.push('坐姿动作');
  if (flags & 16) out.push('亮出武器');
  if (flags & 32) out.push('收回武器');
  return out;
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
          SELECT emote_id, kind FROM emote_sources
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
          'SELECT id, name, level, section, genre, category FROM quests WHERE id = ?',
        ),
        questNameById: db.prepare('SELECT id, name FROM quests WHERE id = ?'),
        achievementById: hasAchievements
          ? db.prepare('SELECT id, name, description, points, category_id, kind_id, title_id FROM achievements WHERE id = ?')
          : null,
      }
    : null;

  function categoryLabel(catId: number): string {
    return lookup<string>('emote_categories', catId) ?? DEFAULT_CATEGORY_LABELS[catId] ?? `分类 #${catId}`;
  }

  function resolveQuestName(qid: number): { id: string; name: string } | undefined {
    if (!stmts || !Number.isSafeInteger(qid) || qid <= 0) return undefined;
    const row = stmts.questNameById.get<{ id: number; name: string }>(qid);
    return row ? { id: String(row.id), name: row.name } : undefined;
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
    for (const s of stmts.allSourceMasks.all<{ emote_id: number; kind: string }>()) {
      const bit = SOURCE_KIND_BIT[s.kind] ?? 0;
      if (bit) {
        const eid = Number(s.emote_id);
        masks.set(eid, (masks.get(eid) ?? 0) | bit);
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
      const srcMask = masks.get(id) || SRC_OTHER;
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
        flags: Number(r.flags || 0),
        patch,
        patchLabel: formatEmotePatch(patch),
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
    let previewItemId = 0;

    for (const s of srcRows) {
      const targetId = Number(s.target_id);
      const meta = s.meta_json ? (JSON.parse(s.meta_json) as Record<string, unknown>) : null;
      const prereqQuestId = typeof meta?.prereqQuest === 'number' ? meta.prereqQuest : 0;
      const prereqQuest = prereqQuestId > 0 ? resolveQuestName(prereqQuestId) : undefined;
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
        const qRow = stmts.questById.get<{
          id: number;
          name: string;
          level: number;
          section: string;
          genre: number;
          category: number;
        }>(targetId);
        if (qRow) {
          const genre = lookup<{ name: string }>('quest_genres', qRow.genre);
          const qCat = lookup<{ name: string }>('quest_categories', qRow.category)?.name ?? '';
          quests.push({
            id: String(qRow.id),
            name: qRow.name,
            level: Number(qRow.level),
            sectionShort: sectionShort[qRow.section] ?? '未',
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

    return {
      id: String(eid),
      name: row.name,
      category,
      categoryName: categoryLabel(category),
      sortOrder: Number(row.sort_order),
      icon: String(row.icon),
      patch,
      patchLabel: formatEmotePatch(patch),
      emoteMode: Number(row.emote_mode || 0),
      unlockLink: Number(row.unlock_link || 0),
      flags,
      flagLabels: emoteFlagLabels(flags),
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
