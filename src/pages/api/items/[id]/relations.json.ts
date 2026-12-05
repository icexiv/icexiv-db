import type { APIRoute } from 'astro';
import { itemRelationPage, RECIPE_PAGE_SIZE, type RelationDirection } from '../../../../lib/data';

export const GET: APIRoute = ({ params, url }) => {
  const rawId = params.id ?? '';
  if (!/^\d+$/.test(rawId)) {
    return new Response(JSON.stringify({ error: 'Invalid item id' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  const itemId = Number(rawId);
  const direction = url.searchParams.get('direction');
  const kind = url.searchParams.get('kind') ?? '';
  if (direction !== 'source' && direction !== 'use') {
    return new Response(JSON.stringify({ error: 'Invalid direction' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  const offset = Math.max(0, Number.parseInt(url.searchParams.get('offset') ?? '0', 10) || 0);
  const limitRaw = Number.parseInt(url.searchParams.get('limit') ?? String(RECIPE_PAGE_SIZE), 10) || RECIPE_PAGE_SIZE;
  const limit = Math.min(100, Math.max(1, limitRaw));

  const page = itemRelationPage(itemId, direction as RelationDirection, kind, offset, limit);
  if (!page) {
    return new Response(JSON.stringify({ error: 'Unknown relation kind' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  return new Response(JSON.stringify({ direction, kind, offset, ...page }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=86400',
    },
  });
};
