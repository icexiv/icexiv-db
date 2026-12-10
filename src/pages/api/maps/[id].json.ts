import type { APIRoute } from 'astro';
import { mapDetail } from '../../../lib/data';

export const GET: APIRoute = ({ params }) => {
  const rawId = params.id ?? '';
  if (!/^\d+$/.test(rawId)) {
    return new Response(JSON.stringify({ error: 'Invalid map id' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  const detail = mapDetail(Number(rawId));
  if (!detail) {
    return new Response(JSON.stringify({ error: 'Map not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  return new Response(JSON.stringify(detail), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=86400',
    },
  });
};
