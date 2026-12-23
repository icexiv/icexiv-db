/**
 * Pure resolvers for FFXIV in-game quest acceptance icons and bundled achievement icons.
 *
 * Quest icons (static/quest-icons/<key>.png, extracted from SqPack EventIconType.exd
 * NpcIconAvailable + 1 / + 2):
 * - msq:            071201_hr1.tex (EventIconType 3, repeatable 0)
 * - feature:        071341_hr1.tex (EventIconType 8/10, repeatable 0)
 * - feature-repeat: 071342_hr1.tex (EventIconType 8/10, repeatable 1)
 * - side:           071221_hr1.tex (EventIconType 1, repeatable 0)
 * - side-repeat:    071222_hr1.tex (EventIconType 1, repeatable 1)
 * - leve:           071241_hr1.tex (EventIconType 5, ANNOUNCE LEVE)
 *
 * Achievement icons (static/achievement-icons/<key>.png, extracted from SqPack _hr1.tex):
 * - '510':          000510_hr1.tex (Achievement #1966 可靠的队长1, Achievement.Icon = 510)
 * - 'default':      000006_hr1.tex (MainCommand #6 成就, official Achievement trophy icon)
 */
export const QUEST_ICON_KEYS = [
  'msq',
  'feature',
  'feature-repeat',
  'side',
  'side-repeat',
  'leve',
] as const;

export type QuestIconKey = (typeof QUEST_ICON_KEYS)[number];

export interface QuestRef {
  id: string;
  name: string;
  questIcon: QuestIconKey;
}

const QUEST_ICON_KEY_SET = new Set<string>(QUEST_ICON_KEYS);
const QUEST_PUA_RE = /[\ue000-\uf8ff]\s*/g;

/**
 * Strip FFXIV Private Use Area (U+E000–U+F8FF) prefixes/glyphs (such as U+E0BE level-sync /
 * U+E0BF) and any immediately following whitespace from quest titles.
 */
export function cleanQuestName(name: string | null | undefined): string {
  return String(name ?? '').replace(QUEST_PUA_RE, '').trim();
}

const QUEST_ICON_LABELS: Record<QuestIconKey, string> = {
  msq: '主线任务',
  feature: '功能解锁任务',
  'feature-repeat': '可重复功能解锁任务',
  side: '支线任务',
  'side-repeat': '可重复支线任务',
  leve: '理符任务',
};

export function isQuestIconKey(value: unknown): value is QuestIconKey {
  return typeof value === 'string' && QUEST_ICON_KEY_SET.has(value);
}

export function normalizeQuestIcon(key: unknown): QuestIconKey {
  return isQuestIconKey(key) ? key : 'side';
}

export function resolveQuestIcon(
  eventIcon: number | null | undefined,
  repeatable: number | boolean | null | undefined,
): QuestIconKey {
  const ev = Number(eventIcon || 0);
  const rep = Boolean(repeatable);
  if (ev === 3) return 'msq';
  if (ev === 5) return 'leve';
  if (ev === 8 || ev === 10) return rep ? 'feature-repeat' : 'feature';
  if (rep) return 'side-repeat';
  return 'side';
}

/**
 * Resolve the in-game FFXIV quest icon for any Levequest row.
 * All leve categories (Battlecraft, Fieldcraft, Tradecraft, Grand Company, and Large-scale)
 * share EventIconType #5 (NpcIconAvailable 71240 + 1 -> 071241_hr1.tex).
 */
export function resolveLeveIcon(
  _assignmentType?: number | null,
  _allowanceCost?: number | null,
): QuestIconKey {
  return 'leve';
}

export function questIconLabel(key: QuestIconKey | string): string {
  return QUEST_ICON_LABELS[normalizeQuestIcon(key)];
}

const BUNDLED_ACHIEVEMENT_ICONS: Record<number, string> = {
  1966: '510',
};

export function resolveAchievementIcon(achievementId: number | null | undefined): string {
  const aid = Number(achievementId || 0);
  return BUNDLED_ACHIEVEMENT_ICONS[aid] ?? 'default';
}
