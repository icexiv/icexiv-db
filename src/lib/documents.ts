import { readFileSync } from 'node:fs';

/** Editorial content boundary. A future .md/.not importer should return the
 * same build-time fragment + resource entries, not register DOM elements in
 * Node or turn database IDs into documents. Paths are relative to each page. */
export interface DocumentFragment {
  title: string; description: string; html: string; components: string | null; highlight: string | null;
}
export const documents: Record<string, DocumentFragment> = JSON.parse(readFileSync('content/.data/documents.json', 'utf8'));
