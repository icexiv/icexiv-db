// Coordinates stateful catalog/workspace history mutations with Astro's ClientRouter.
// 1. Preserves Astro's `history.state.index` & scroll fields on pushState/replaceState so
//    cross-page Back/Forward transitions always have non-null state with a valid index.
// 2. Intercepts intra-route `popstate` in the capture phase (strictly before ClientRouter's
//    bubble-phase handler) so in-catalog pagination/filter Back/Forward updates in place
//    without triggering HTTP fetches, DOM swaps, or hard reloads.

const ROUTE_SCOPES = [
  ['items-catalog', /^(?:index\.html|items\/(?:index\.html|page\/\d+\.html)?)?$/],
  ['npcs-catalog', /^npcs\/(?:index\.html|page\/\d+\.html)?$/],
  ['emotes-catalog', /^emotes\/(?:index\.html)?$/],
  ['leves-catalog', /^leves\/(?:index\.html)?$/],
  ['quests-workspace', /^quests\/(?:index\.html)?$/],
  ['quests-catalog', /^quests\/page\/\d+\.html$/],
];

function currentBasePath(doc = typeof document !== 'undefined' ? document : null) {
  const raw = doc?.documentElement?.dataset?.siteRoot;
  if (!raw) return '/';
  try {
    const base = new URL(raw, doc.baseURI || globalThis.location?.href || 'http://localhost/');
    return base.pathname.endsWith('/') ? base.pathname : `${base.pathname}/`;
  } catch {
    return '/';
  }
}

export function resolveStatefulScope(pathname, basePath = currentBasePath()) {
  if (!pathname) return null;
  let rel = pathname;
  if (basePath && basePath !== '/' && rel.startsWith(basePath)) {
    rel = rel.slice(basePath.length);
  } else if (rel.startsWith('/')) {
    rel = rel.slice(1);
  }
  for (const [scope, pattern] of ROUTE_SCOPES) {
    if (pattern.test(rel)) return scope;
  }
  return null;
}

export function mergeHistoryState(patch, currentState = globalThis.history?.state, win = globalThis) {
  const hasBase = currentState && typeof currentState === 'object';
  const base = hasBase
    ? { ...currentState }
    : {
        index: 0,
        scrollX: Number(win?.scrollX || 0),
        scrollY: Number(win?.scrollY || 0),
      };
  if (typeof base.index !== 'number') base.index = 0;
  if (typeof base.scrollX !== 'number') base.scrollX = Number(win?.scrollX || 0);
  if (typeof base.scrollY !== 'number') base.scrollY = Number(win?.scrollY || 0);
  if (patch && typeof patch === 'object') Object.assign(base, patch);
  return base;
}

export function pushAppState(patch, url) {
  const nextState = mergeHistoryState(patch);
  history.pushState(nextState, '', url);
  return nextState;
}

export function replaceAppState(patch, url) {
  const nextState = mergeHistoryState(patch);
  history.replaceState(nextState, '', url);
  return nextState;
}

let activeScope = null;
let activeHandler = null;
let routerGuardInstalled = false;

export function createPopStateCoordinator({ win = globalThis, doc = typeof document !== 'undefined' ? document : null } = {}) {
  let mountedScope = resolveStatefulScope(win?.location?.pathname, currentBasePath(doc));
  let intraScope = null;
  let intraHandler = null;

  const syncMountedScope = () => {
    mountedScope = resolveStatefulScope(win?.location?.pathname, currentBasePath(doc));
  };

  const onCapturePopState = event => {
    const nextScope = resolveStatefulScope(win?.location?.pathname, currentBasePath(doc));
    if (intraHandler && intraScope && mountedScope === intraScope && nextScope === intraScope) {
      event.stopImmediatePropagation?.();
      intraHandler(event);
    }
  };

  const onBeforeSwap = event => {
    event?.newDocument?.documentElement?.classList?.add('js');
  };

  const headGuard = win?.__icexivPopStateGuard;
  if (headGuard && typeof headGuard === 'object') {
    headGuard.handler = onCapturePopState;
  } else {
    win?.addEventListener?.('popstate', onCapturePopState, { capture: true });
  }
  doc?.addEventListener?.('astro:before-swap', onBeforeSwap);
  doc?.addEventListener?.('astro:after-swap', syncMountedScope);

  return {
    registerIntraPopState(scope, handler, { signal } = {}) {
      intraScope = scope;
      intraHandler = handler;
      mountedScope = scope;
      const clear = () => {
        if (intraHandler === handler) {
          intraHandler = null;
          intraScope = null;
        }
      };
      if (signal) {
        if (signal.aborted) clear();
        else signal.addEventListener('abort', clear, { once: true });
      }
      return clear;
    },
    destroy() {
      if (headGuard && typeof headGuard === 'object') {
        if (headGuard.handler === onCapturePopState) headGuard.handler = null;
      } else {
        win?.removeEventListener?.('popstate', onCapturePopState, { capture: true });
      }
      doc?.removeEventListener?.('astro:before-swap', onBeforeSwap);
      doc?.removeEventListener?.('astro:after-swap', syncMountedScope);
      intraScope = null;
      intraHandler = null;
    },
    getMountedScope() {
      return mountedScope;
    },
  };
}

let defaultCoordinator = null;

export function ensureRouterHistory() {
  if (!routerGuardInstalled && typeof window !== 'undefined' && typeof document !== 'undefined') {
    routerGuardInstalled = true;
    defaultCoordinator = createPopStateCoordinator({ win: window, doc: document });
  }
  return defaultCoordinator;
}

export function registerIntraPopState(scope, handler, options) {
  activeScope = scope;
  activeHandler = handler;
  const coord = ensureRouterHistory();
  if (!coord) return () => {};
  return coord.registerIntraPopState(scope, handler, options);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  ensureRouterHistory();
}

export function _getRouterHistoryDebugState() {
  return { activeScope, hasHandler: Boolean(activeHandler), routerGuardInstalled };
}
