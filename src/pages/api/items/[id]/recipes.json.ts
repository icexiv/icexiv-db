import type { APIRoute } from 'astro';
import { itemBookPage, itemUsesPage, RECIPE_PAGE_SIZE } from '../../../../lib/data';

export const GET: APIRoute = ({ params, url }) => {
  const rawId = params.id ?? '';
  if (!/^\d+$/.test(rawId)) {
    return new Response(JSON.stringify({ error: 'Invalid item id' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  const itemId = Number(rawId);
  const mode = url.searchParams.get('mode');
  const offset = Math.max(0, Number.parseInt(url.searchParams.get('offset') ?? '0', 10) || 0);
  const limitRaw = Number.parseInt(url.searchParams.get('limit') ?? String(RECIPE_PAGE_SIZE), 10) || RECIPE_PAGE_SIZE;
  const limit = Math.min(100, Math.max(1, limitRaw));

  let payload: unknown;
  if (mode === 'book') {
    payload = { offset, ...itemBookPage(itemId, offset, limit) };
  } else if (mode === 'uses') {
    payload = { offset, ...itemUsesPage(itemId, offset, limit) };
  } else {
    return new Response(JSON.stringify({ error: 'Invalid mode' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=86400',
    },
  });
};
