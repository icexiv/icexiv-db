import type { APIRoute } from 'astro';
import { itemWardrobe } from '../../../../lib/data';

export const GET: APIRoute = ({ params }) => {
  const rawId = params.id ?? '';
  if (!/^\d+$/.test(rawId)) {
    return new Response(JSON.stringify({ error: 'Invalid item id' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  const itemId = Number(rawId);
  if (!Number.isSafeInteger(itemId) || itemId <= 0) {
    return new Response(JSON.stringify({ error: 'Invalid item id' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  const data = itemWardrobe(itemId);
  if (!data) {
    return new Response(JSON.stringify({ error: 'Wardrobe data not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  return new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=86400',
    },
  });
};
