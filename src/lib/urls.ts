/** Deployment-relative public URLs; game IDs are never host-root URLs. */
export const siteRoot = import.meta.env.BASE_URL.replace(/\/$/, '') + '/';
export const siteUrl = (path: string) => siteRoot + path.replace(/^\/+/, '');
export type Section = 'items' | 'quests' | 'leves' | 'npcs' | 'emotes';
export type SiteSection = Section | 'updates';
export const detailUrl = (section: Section, id: string | number) =>
  section === 'quests' ? siteUrl(`quests/index.html?quest=${id}`) : siteUrl(`${section}/${id}.html`);
export const catalogUrl = (section: Section) => siteUrl(`${section}/index.html`);
export const seriesUrl = (slug: string) => siteUrl(`quests/series/${slug}.html`);
// Preserve public heading fragments from the document renderer, including Chinese names.
export const headingId = (text: string) =>
  text.toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, '-').replace(/^-|-$/g, '') || 'section';
