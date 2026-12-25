// Unified page-scoped lifecycle coordinator for Astro ClientRouter soft navigations.
// Calls `mount(signal)` once for the current document without delaying on window.load,
// aborts the active AbortController on `astro:before-swap`, and re-mounts on `astro:page-load`.

const entries = new Set();
let activeController = null;
let generation = 0;
let initialized = false;

function ensureController() {
  if (!activeController || activeController.signal.aborted) {
    activeController = new AbortController();
  }
  return activeController;
}

function teardownCurrentPage() {
  if (activeController && !activeController.signal.aborted) {
    activeController.abort();
  }
  activeController = null;
}

function runEntry(entry) {
  if (entry.mountedGen === generation) return;
  const ctrl = ensureController();
  entry.mountedGen = generation;
  const cleanup = entry.fn(ctrl.signal);
  if (typeof cleanup === 'function') {
    ctrl.signal.addEventListener('abort', () => {
      try { cleanup(); } catch {}
    }, { once: true });
  }
}

export function initPageLifecycle(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc || initialized) return;
  initialized = true;
  doc.addEventListener('astro:before-swap', () => {
    teardownCurrentPage();
  });
  doc.addEventListener('astro:after-swap', () => {
    generation++;
    activeController = new AbortController();
  });
  doc.addEventListener('astro:page-load', () => {
    ensureController();
    for (const entry of entries) runEntry(entry);
  });
}

export function onPageMount(fn) {
  const entry = { fn, mountedGen: -1 };
  entries.add(entry);
  if (typeof document !== 'undefined') {
    initPageLifecycle(document);
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => runEntry(entry), { once: true });
    } else {
      runEntry(entry);
    }
  }
  return () => {
    entries.delete(entry);
  };
}

export function currentPageSignal() {
  return ensureController().signal;
}

export function _resetPageLifecycleForTests() {
  teardownCurrentPage();
  entries.clear();
  generation = 0;
  initialized = false;
}
