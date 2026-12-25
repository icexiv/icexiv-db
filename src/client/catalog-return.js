// Only carry a catalog inside this deployment (including a Pages subpath).
import {onPageMount} from './page-lifecycle.js';
import {siteRoot} from './site.js';

function mountCatalogReturn(signal) {
  const base = siteRoot();
  function route(href, pattern) {
    if (!href) return null;
    let url;
    try { url = new URL(href, base); } catch { return null; }
    return url.origin === base.origin && url.protocol === base.protocol && url.pathname.startsWith(base.pathname)
      && pattern.test(url.pathname.slice(base.pathname.length)) ? url : null;
  }
  const isNpc = Boolean(document.querySelector('#npc-catalog-page, #npc-detail'));
  const isEmote = Boolean(document.querySelector('#emote-catalog-page, #emote-detail'));
  const catalog = isNpc
    ? href => route(href, /^npcs\/(?:index\.html|page\/\d+\.html)?$/)
    : isEmote
      ? href => route(href, /^emotes\/(?:index\.html)?$/)
      : href => route(href, /^(?:index\.html|items\/(?:index\.html|page\/\d+\.html)?)?$/);
  const item = isNpc
    ? href => route(href, /^npcs\/\d+\.html$/)
    : isEmote
      ? href => route(href, /^emotes\/\d+\.html$/)
      : href => route(href, /^items\/\d+\.html$/);
  const back = document.querySelector('.back-link a');
  const listing = document.querySelector('#catalog-page, #npc-catalog-page, #emote-catalog-page');
  const nav = window.navigation;

  // Stop at the first non-item: an unrelated older catalog is not our origin.
  function previousCatalog() {
    const entries = nav?.entries() || [];
    for (let i = (nav?.currentEntry?.index ?? 0) - 1; i >= 0; i--) {
      if (!item(entries[i].url)) return catalog(entries[i].url) ? entries[i] : null;
    }
    return null;
  }

  const source = back && (catalog(new URL(location.href).searchParams.get('fromCatalog'))
    || catalog(previousCatalog()?.url) || catalog(document.referrer));
  if (source) {
    back.href = source.href;
    back.addEventListener('click', event => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const entry = previousCatalog();
      if (entry?.url !== source.href) return;
      event.preventDefault();
      nav.traverseTo(entry.key).committed.catch(() => location.assign(source.href));
    }, { signal });
  }

  // Resolve at activation, not render time: filters/layout can change in place.
  // Carry only the original catalog URL, never a chain of nested detail URLs.
  if (listing || source) {
    function carry(event) {
      const link = event.target.closest?.('a[href]');
      const target = item(link?.href);
      const from = listing ? catalog(location.href) : source;
      if (!target || !from || link.getAttribute('href').startsWith('#')) return;
      target.searchParams.set('fromCatalog', from.pathname + from.search + from.hash);
      link.href = target.href;
    }
    for (const type of ['click', 'auxclick', 'contextmenu']) {
      document.addEventListener(type, carry, { capture: true, signal });
    }
  }
}

onPageMount(mountCatalogReturn);
