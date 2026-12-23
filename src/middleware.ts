import { defineMiddleware } from 'astro:middleware';
import { latestChangelog } from './lib/changelog';
import { documents } from './lib/documents';

export const onRequest = defineMiddleware(async (context, next) => {
  if (context.isPrerendered) return next();

  const method = context.request.method;
  const pathname = context.url.pathname;
  const search = context.url.search;
  const locals = context.locals as { rewritten?: boolean };

  if ((method === 'GET' || method === 'HEAD') && !locals.rewritten) {
    // Serve canonical .html index routes via internal rewrite so URL stays clean and returns 200.
    if (pathname === '/index.html') {
      locals.rewritten = true;
      return context.rewrite('/' + search);
    }
    if (pathname === '/items/index.html') {
      locals.rewritten = true;
      return context.rewrite('/items' + search);
    }
    if (pathname === '/quests/index.html') {
      locals.rewritten = true;
      return context.rewrite('/quests' + search);
    }
    if (pathname === '/npcs/index.html') {
      locals.rewritten = true;
      return context.rewrite('/npcs' + search);
    }
    if (pathname === '/emotes/index.html') {
      locals.rewritten = true;
      return context.rewrite('/emotes' + search);
    }
    if (pathname === '/leves/index.html') {
      locals.rewritten = true;
      return context.rewrite('/leves' + search);
    }
    if (pathname === '/labs/quest-atlas.html') {
      locals.rewritten = true;
      return context.rewrite('/labs/quest-atlas' + search);
    }

    // Redirect clean / suffixless paths to their canonical .html URLs (preserving query string).
    if (pathname === '/items' || pathname === '/items/' || pathname === '/items/page/1' || pathname === '/items/page/1.html') {
      return context.redirect('/items/index.html' + search, 301);
    }
    if (pathname === '/quests' || pathname === '/quests/' || pathname === '/quests/page/1' || pathname === '/quests/page/1.html') {
      return context.redirect('/quests/index.html' + search, 301);
    }
    if (pathname === '/npcs' || pathname === '/npcs/' || pathname === '/npcs/page/1' || pathname === '/npcs/page/1.html') {
      return context.redirect('/npcs/index.html' + search, 301);
    }
    if (pathname === '/emotes' || pathname === '/emotes/') {
      return context.redirect('/emotes/index.html' + search, 301);
    }
    if (pathname === '/leves' || pathname === '/leves/') {
      return context.redirect('/leves/index.html' + search, 301);
    }
    if ((pathname === '/updates' || pathname === '/updates/') && latestChangelog) {
      return context.redirect(latestChangelog.url + search, 301);
    }
    if (pathname === '/labs/quest-atlas' || pathname === '/labs/quest-atlas/') {
      return context.redirect('/labs/quest-atlas.html' + search, 301);
    }

    let match: RegExpMatchArray | null;
    if ((match = pathname.match(/^\/quests\/(\d+)(?:\.html|\/)?$/))) {
      const params = new URLSearchParams(search);
      params.set('quest', match[1]);
      return context.redirect(`/quests/index.html?${params.toString()}`, 301);
    }
    if ((match = pathname.match(/^\/(items|npcs|emotes|leves)\/(\d+)\/?$/))) {
      return context.redirect(`/${match[1]}/${match[2]}.html${search}`, 301);
    }
    if ((match = pathname.match(/^\/(items|quests|npcs)\/page\/(\d+)\/?$/))) {
      return context.redirect(`/${match[1]}/page/${match[2]}.html${search}`, 301);
    }
    if ((match = pathname.match(/^\/quests\/series\/([A-Za-z0-9_-]+)\/?$/))) {
      return context.redirect(`/quests/series/${match[1]}.html${search}`, 301);
    }
    if ((match = pathname.match(/^\/updates\/(\d{4}-\d{2}-\d{2})\/?$/))) {
      return context.redirect(`/updates/${match[1]}.html${search}`, 301);
    }
    if ((match = pathname.match(/^\/docs\/(.+?)\/?$/)) && !pathname.endsWith('.html')) {
      const slug = match[1];
      if (!slug.startsWith('changelog/') && Object.hasOwn(documents, slug)) {
        return context.redirect(`/docs/${slug}.html${search}`, 301);
      }
    }
  }

  const response = await next();
  const contentType = response.headers.get('Content-Type') ?? '';
  if (contentType.includes('text/html') && !response.headers.has('Cache-Control')) {
    if (response.status === 200) {
      response.headers.set('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
    } else if (response.status === 404) {
      response.headers.set('Cache-Control', 'public, max-age=60, s-maxage=60');
    }
  }
  if (!response.headers.has('X-Content-Type-Options')) {
    response.headers.set('X-Content-Type-Options', 'nosniff');
  }
  return response;
});
