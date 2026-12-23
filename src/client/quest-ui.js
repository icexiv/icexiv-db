// Single client-side source of truth for rendering FFXIV quests:
// QuestIcon, QuestRow, QuestChip, and QuestSectionBadge.
// Mirrors src/lib/quest-icons.ts and src/components/{QuestIcon,QuestRow,QuestChip}.astro 1:1.

export const QUEST_ICON_KEYS = ['msq', 'feature', 'feature-repeat', 'side', 'side-repeat', 'leve'];

export const QUEST_ICON_LABELS = {
  msq: '主线任务',
  feature: '功能解锁任务',
  'feature-repeat': '可重复功能解锁任务',
  side: '支线任务',
  'side-repeat': '可重复支线任务',
  leve: '理符任务',
};

const QUEST_ICON_KEY_SET = new Set(QUEST_ICON_KEYS);
const QUEST_PUA_RE = /[\ue000-\uf8ff]\s*/g;

export function cleanQuestName(name) {
  return String(name ?? '').replace(QUEST_PUA_RE, '').trim();
}

function defaultRoot() {
  const rootAttr = typeof document !== 'undefined' ? document.documentElement?.dataset?.siteRoot : '';
  if (rootAttr) return new URL(rootAttr, document.baseURI);
  return new URL('./', globalThis.location?.href || 'http://localhost/');
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function normalizeQuestIcon(key) {
  return typeof key === 'string' && QUEST_ICON_KEY_SET.has(key) ? key : 'side';
}

export function resolveQuestIcon(eventIcon, repeatable = 0) {
  const ev = Number(eventIcon || 0);
  const rep = Boolean(repeatable);
  if (ev === 3) return 'msq';
  if (ev === 5) return 'leve';
  if (ev === 8 || ev === 10) return rep ? 'feature-repeat' : 'feature';
  if (rep) return 'side-repeat';
  return 'side';
}

export function resolveLeveIcon() {
  return 'leve';
}

export function questIconLabel(key) {
  return QUEST_ICON_LABELS[normalizeQuestIcon(key)];
}

export function questIconHref(key, assetRoot) {
  const safe = normalizeQuestIcon(key);
  return new URL(`quest-icons/${safe}.png`, assetRoot || defaultRoot()).href;
}

export function questDetailHref(questId, assetRoot) {
  return new URL(`quests/index.html?quest=${encodeURIComponent(String(questId))}`, assetRoot || defaultRoot()).href;
}

/**
 * Create the canonical FFXIV quest icon wrapper (<span class="quest-icon"><img/></span>).
 * Matches QuestIcon.astro 1:1.
 */
export function createQuestIcon(questIcon, {
  size = 22,
  className = '',
  imgClass = '',
  showTitle = true,
  omitDataAttr = false,
  assetRoot,
} = {}) {
  const key = normalizeQuestIcon(questIcon);
  const span = el('span', null, className ? `quest-icon ${className}` : 'quest-icon');
  if (!omitDataAttr) span.dataset.questIcon = key;
  if (showTitle) span.title = questIconLabel(key);
  if (size !== 22) span.style.setProperty('--quest-icon-size', `${size}px`);

  const img = document.createElement('img');
  if (imgClass) img.className = imgClass;
  img.src = questIconHref(key, assetRoot);
  img.width = size;
  img.height = size;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.alt = '';
  span.append(img);
  return span;
}

/**
 * Create the canonical quest/leve list item (<li class="relation-row ... quest-row-item">).
 * Supports optional href: linkable when href or questId is provided; non-linkable when href is null/omitted without questId.
 * Matches QuestRow.astro 1:1.
 */
export function createQuestRow(entry, { assetRoot } = {}) {
  const questId = entry.questId ?? entry.id;
  const questName = cleanQuestName(entry.questName ?? entry.name ?? '');
  const level = entry.level ?? '';
  const iconKey = entry.questIcon
    ? normalizeQuestIcon(entry.questIcon)
    : resolveQuestIcon(entry.eventIcon, entry.repeatable);
  const resolvedHref = entry.href === null
    ? ''
    : (entry.href || (questId != null && questId !== '' ? questDetailHref(questId, assetRoot) : ''));

  const li = el(
    'li',
    null,
    resolvedHref
      ? 'relation-row relation-row-linkable quest-row-item'
      : 'relation-row quest-row-item',
  );
  if (entry.stepNumber !== undefined) {
    li.append(el('span', String(entry.stepNumber), 'quest-row-step'));
  }
  li.append(
    createQuestIcon(iconKey, { size: 22, className: 'relation-quest-icon', assetRoot }),
    el('span', `Lv.${level}`, 'relation-level'),
  );

  const main = el('div', null, 'relation-main');
  if (resolvedHref) {
    const link = el('a', questName, 'relation-row-link');
    link.href = resolvedHref;
    if (entry.anchorId) link.id = entry.anchorId;
    main.append(link);
  } else {
    const title = el('span', questName, 'quest-row-title');
    if (entry.anchorId) title.id = entry.anchorId;
    main.append(title);
  }
  if (entry.genreName) main.append(el('span', entry.genreName, 'relation-sub'));
  li.append(main);

  const tags = entry.tags ?? [];
  if (entry.roleLabel || entry.qtyLabel || tags.length > 0) {
    const meta = el('div', null, 'relation-meta');
    if (entry.roleLabel) meta.append(el('span', entry.roleLabel, 'relation-badge'));
    if (entry.qtyLabel) meta.append(el('span', entry.qtyLabel, 'relation-qty'));
    for (const tag of tags) meta.append(el('span', tag, 'relation-tag'));
    li.append(meta);
  }
  return li;
}

/**
 * Create the canonical compact inline clickable quest chip/pill (<a> or <button>).
 * Matches QuestChip.astro 1:1.
 */
export function createQuestChip({
  questId,
  questName = '',
  questIcon,
  eventIcon,
  repeatable,
  label,
  lead,
  prefix,
  suffix,
  tag,
  tagClass = 'quest-chip-meta',
  variant = 'tag',
  size = 16,
  href,
  asButton = false,
  disabled = false,
  title,
  className = '',
  onClick,
  assetRoot,
}) {
  const key = questIcon ? normalizeQuestIcon(questIcon) : resolveQuestIcon(eventIcon, repeatable);
  const safeName = cleanQuestName(questName);
  const displayLabel = label != null ? cleanQuestName(label) : safeName;
  const classes = ['quest-chip', `quest-chip-${variant}`, className].filter(Boolean).join(' ');
  const node = el(asButton ? 'button' : 'a', null, classes);
  if (!disabled || questIcon) node.dataset.questIcon = key;
  if (asButton) {
    node.type = 'button';
    node.disabled = Boolean(disabled);
  } else {
    node.href = href || questDetailHref(questId, assetRoot);
  }
  node.title = title != null ? cleanQuestName(title) : (prefix ? `${prefix}${safeName}` : `前往任务：${safeName}`);

  if (lead) {
    const leadEl = el('span', lead, 'quest-chip-lead');
    leadEl.setAttribute('aria-hidden', 'true');
    node.append(leadEl);
  }
  if (!disabled || questIcon) {
    node.append(createQuestIcon(key, { size, showTitle: false, assetRoot }));
  }
  if (prefix) node.append(el('span', prefix, 'quest-chip-prefix'));
  node.append(el('span', displayLabel, 'quest-chip-name'));
  if (tag) node.append(el('span', tag, tagClass));
  if (suffix) {
    const suf = el('span', suffix, 'quest-chip-suffix');
    suf.setAttribute('aria-hidden', 'true');
    node.append(suf);
  }
  if (typeof onClick === 'function') {
    node.addEventListener('click', onClick);
  }
  return node;
}

/**
 * Render an authentic FFXIV quest icon + category text inside an inspector section badge.
 */
export function setQuestSectionBadge(container, { questIcon, label, color, assetRoot }) {
  if (!container) return;
  const key = normalizeQuestIcon(questIcon);
  container.classList.remove('is-duty');
  container.classList.add('is-quest');
  container.dataset.questIcon = key;
  if (color) container.style.setProperty('--inspector-color', color);
  container.replaceChildren(
    createQuestIcon(key, { size: 18, showTitle: true, assetRoot }),
    el('span', label || '', 'quest-section-label'),
  );
}
