import type { APIRoute } from 'astro';
import { dbHealth, items, quests } from '../lib/data';

export const GET: APIRoute = () => {
  const ok = dbHealth();
  return new Response(
    JSON.stringify({ ok, items: items.count, quests: quests.count, version: items.source.gameVersion }),
    {
      status: ok ? 200 : 503,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  );
};
