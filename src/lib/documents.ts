import { readFileSync } from 'node:fs';

/** Notist templates emit article fragments or complete book pages with relative asset URLs. */
export interface DocumentFragment {
  title: string; description: string; html: string; components: string | null; highlight: string | null;
  attrs?: Record<string, unknown>;
}
interface BookPage {
  layout: 'book'; title: string; meta: string; html: string;
}

export const documents: Record<string, DocumentFragment | BookPage> = JSON.parse(readFileSync('content/.data/documents.json', 'utf8'));
