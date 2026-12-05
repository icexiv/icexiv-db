const CONSUMABLE_KINDS = new Set(['食品', '药品']);
const EFFECT_PREFIXES = [
  '持续时间', '取得', '打倒敌人', '（', '(', '效果', '使用后', '使用之后',
  '可以在', '无法在', '对', '发动', '提高', '降低', '增加', '减少', '恢复',
  '消耗', '解除', '附加', '令', '一定时间', '获得', '提升', '使',
];
const DURATION_RE = /持续时间\s*[:：]?\s*(\d+)\s*(秒|分|分钟)/;
const PURE_DURATION_RE = /^持续时间\s*[:：]?\s*\d+\s*(?:秒|分|分钟)。?$/;

export interface ConsumableBuff {
  duration?: number;
  exp?: number;
  stats?: { name: string; relative: boolean; value: number; max: number; hqValue: number; hqMax: number }[];
  restore?: { name: string; flat?: number; hqFlat?: number; percent?: number; max?: number; hqPercent?: number; hqMax?: number }[];
  cures?: string[];
}

function formatDuration(seconds: number): string {
  return seconds % 60 === 0 ? `${seconds / 60}分` : `${seconds}秒`;
}

function formatStat(value: number, cap: number, relative: boolean): string {
  const base = relative ? `+${value}%` : `+${value}`;
  return cap ? `${base}（上限 ${cap}）` : base;
}

function formatRestore(
  effect: NonNullable<ConsumableBuff['restore']>[number],
  hq = false,
): string {
  if (effect.flat !== undefined) {
    const value = (hq ? effect.hqFlat : effect.flat) ?? 0;
    return value ? `+${value}` : '';
  }
  const percent = (hq ? effect.hqPercent : effect.percent) ?? 0;
  const cap = (hq ? effect.hqMax : effect.max) ?? 0;
  let text = percent ? `${percent}%` : '';
  if (cap) text += text ? `（上限 ${cap}）` : `上限 ${cap}`;
  return text;
}

function splitConsumable(description: string): { flavor: string; effects: string[]; duration: string } {
  const lines = description.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!lines.length) return { flavor: description, effects: [], duration: '' };
  const flavor = [lines[0]];
  const effects: string[] = [];
  for (const line of lines.slice(1)) {
    const mechanical =
      EFFECT_PREFIXES.some(prefix => line.startsWith(prefix)) ||
      line.includes('打倒敌人') || line.includes('取得经验值') || line.includes('效果：') ||
      line.endsWith('专用') || line.endsWith('专用道具') || line.startsWith('[');
    (mechanical ? effects : flavor).push(line);
  }
  let duration = '';
  for (const line of lines) {
    const match = line.match(DURATION_RE);
    if (match) {
      duration = match[1] + (match[2] === '分' || match[2] === '分钟' ? '分' : '秒');
      break;
    }
  }
  return {
    flavor: flavor.join('\n'),
    effects: effects.filter(line => !PURE_DURATION_RE.test(line)),
    duration,
  };
}

export function formatConsumableDetail(
  kind: string,
  description: string,
  hq: boolean,
  buff: ConsumableBuff | null,
): {
  flavor: string;
  effects: string[];
  duration: string;
  buffRows: [string, string, string][];
  buffHasHq: boolean;
} {
  let { flavor, effects, duration } = CONSUMABLE_KINDS.has(kind)
    ? splitConsumable(description)
    : { flavor: description, effects: [], duration: '' };
  const buffRows: [string, string, string][] = [];
  let buffHasHq = false;
  if (buff) {
    for (const stat of buff.stats ?? []) {
      buffRows.push([
        stat.name,
        formatStat(stat.value, stat.max, stat.relative),
        formatStat(stat.hqValue, stat.hqMax, stat.relative),
      ]);
    }
    for (const effect of buff.restore ?? []) {
      buffRows.push([effect.name, formatRestore(effect, false), formatRestore(effect, true)]);
    }
    if (buff.exp) {
      buffRows.push(['经验值加成', `+${buff.exp}%`, `+${buff.exp}%`]);
    }
    if (buff.cures?.length) {
      buffRows.push(['解除状态', buff.cures.join('、'), '']);
    }
    buffHasHq = hq && buffRows.some(([, normal, hqVal]) => Boolean(hqVal) && hqVal !== normal);
    if (buffRows.length) {
      if (buff.duration) duration = formatDuration(buff.duration);
      effects = [];
    }
  }
  return { flavor, effects, duration, buffRows, buffHasHq };
}
