import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Section } from './urls';

function read<T>(path: string): T {
  return JSON.parse(readFileSync(resolve('content/.data', path + '.json'), 'utf8'));
}

interface Catalog {
  count: number; pageSize: number; pageCount: number; chunkSize: number;
  assetPath: string; items: number[];
}
interface ItemCatalog extends Catalog { source: { gameVersion: string } }
interface QuestCatalog extends Catalog { source: { textCount: number }; series: [string, string, number][] }
export const items = read<ItemCatalog>('catalog');
export const quests = read<QuestCatalog>('quests/catalog');
if (read<{ assetPath: string }>('prepared').assetPath !== items.assetPath) throw Error('Stale site data; run npm run site:prepare.');
const catalog = { items, quests };

export interface Item {
  id: string; name: string; category: string; searchCategory: string; kind: string; icon: string;
  description: string; flavor: string; effects: string[]; duration: string;
  buffRows: [string, string, string][]; buffHasHq: boolean;
  equipLevel: string; ilvl: string; slots: string; jobs: string; version: string; rarity: string;
  stackSize: string; unique: boolean; untradable: boolean; hq: boolean;
  ingredientCount: number; bookCount: number; useCount: number;
  kitStatus: string; kitSections: [string, [string, string, string][]][];
  relations: [number, string][]; hasOrchestrion: boolean; preview: Record<string, unknown> | null;
}
export type QuestLink = [id: string, name: string, level?: string];
export type Reward = [id: string, name: string, count: number, icon: string];
export interface Quest {
  id: string; name: string; level: string; genreName: string; sectionShort: string; categoryName: string;
  expansion: string; placeName: string; issuerName: string; targetName: string; repeatable: boolean;
  series: { slug: string; name: string; index: number; total: number }; seriesWindow: QuestLink[];
  prev: QuestLink[]; prevJoin: string; nextShow: QuestLink[]; nextMore: number; lock: QuestLink[];
  graph: { nodes: { id: number | 'more' }[]; edges: unknown[]; width: number; height: number };
  summary: string; steps: string[]; rewards: { gil: string; exp: string; items: Reward[]; optional: Reward[] };
}
interface Page {
  label: string; items: string[][]; previous: string; next: string; pagination: [string, string][];
}
interface Series { name: string; total: number; rows: string[][] }

export interface Locator { chunk: number; offset: number }
export function detailPaths(section: Section) {
  const { items: ids, chunkSize } = catalog[section];
  return ids.map((id, i) => ({
    params: { id: String(id) }, props: { chunk: Math.floor(i / chunkSize), offset: i % chunkSize },
  }));
}
// Keep the route manifest small. Sequential prerender and random access in dev
// both read at most one parsed chunk per domain, never one full copy per route.
function chunkReader<T extends { id: string }>(dir: string) {
  let previous = -1, rows: T[] = [];
  return (id: string, { chunk, offset }: Locator) => {
    if (chunk !== previous) {
      rows = read<T[]>(`${dir}/${chunk}`);
      previous = chunk;
    }
    const record = rows[offset];
    if (record?.id !== id) throw Error(`Invalid prepared route ${dir}/${id}`);
    return record;
  };
}
export const itemDetail = chunkReader<Item>('items');
export const questDetail = chunkReader<Quest>('quests/chunks');
export const catalogPage = (section: Section, n: number) => read<Page>(`${section === 'quests' ? 'quests/' : ''}catalog/page-${n}`);
export const paginationPaths = (section: Section) => Array.from({ length: catalog[section].pageCount - 1 }, (_, i) => ({ params: { page: String(i + 2) } }));
export const questSeries = (slug: string) => read<Series>(`quests/series/${slug}`);
