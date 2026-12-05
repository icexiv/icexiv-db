import { documents, type DocumentFragment } from './documents';
import { siteUrl } from './urls';

export interface ChangelogEntry {
  slug: string;
  title: string;
  description: string;
  date: string;
  html: string;
  components: string | null;
  highlight: string | null;
  url: string;
}

const ENTRY_PATTERN = /^changelog\/(\d{4}-\d{2}-\d{2})$/;

function toEntry(documentSlug: string, doc: DocumentFragment): ChangelogEntry {
  const match = documentSlug.match(ENTRY_PATTERN);
  if (!match) throw new Error(`Changelog entries must be named YYYY-MM-DD.md: ${documentSlug}`);
  const date = match[1];
  return {
    slug: date,
    title: doc.title || `${date} 更新`,
    description: doc.description,
    date,
    html: doc.html,
    components: doc.components,
    highlight: doc.highlight,
    url: siteUrl(`updates/${date}.html`),
  };
}

export const changelog: ChangelogEntry[] = Object.entries(documents)
  .filter(([slug]) => slug.startsWith('changelog/'))
  .map(([slug, doc]) => {
    if ('layout' in doc) throw new Error(`Changelog entry cannot use the book layout: ${slug}`);
    return toEntry(slug, doc);
  })
  .sort((a, b) => b.date.localeCompare(a.date));

export const latestChangelog = changelog[0];

export function formatChangelogDate(date: string, compact = false): string {
  const [year, month, day] = date.split('-');
  return compact ? `${month}-${day}` : `${year} 年 ${Number(month)} 月 ${Number(day)} 日`;
}

/** Notist emits asset URLs relative to /docs/<entry>.html; updates live at /updates/. */
export function changelogAssetUrl(path: string | null): string | null {
  return path ? siteUrl(`docs/${path.replace(/^(?:\.\.\/)+/, '')}`) : null;
}
