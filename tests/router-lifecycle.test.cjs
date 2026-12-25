const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function makeEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn, opts) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const once = typeof opts === 'object' ? Boolean(opts?.once) : false;
      const signal = typeof opts === 'object' ? opts?.signal : undefined;
      if (signal?.aborted) return;
      const entry = {fn, capture, once};
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(entry);
      if (signal) {
        signal.addEventListener('abort', () => this.removeEventListener(type, fn, {capture}), {once: true});
      }
    },
    removeEventListener(type, fn, opts) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const list = listeners.get(type);
      if (!list) return;
      listeners.set(type, list.filter(item => !(item.fn === fn && item.capture === capture)));
    },
    dispatch(type, event = {}) {
      const list = [...(listeners.get(type) || [])];
      let stopped = false;
      const ev = {
        ...event,
        type,
        stopImmediatePropagation() { stopped = true; },
      };
      // Capture phase first, then bubble phase
      for (const phase of [true, false]) {
        for (const item of list) {
          if (item.capture !== phase) continue;
          if (stopped) break;
          if (item.once) this.removeEventListener(type, item.fn, {capture: item.capture});
          item.fn(ev);
        }
        if (stopped) break;
      }
      return {stopped, event: ev};
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
  };
}

test('page-lifecycle mounts once on initial load, aborts on astro:before-swap, and remounts on astro:page-load', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'src/client/page-lifecycle.js')).href);
  mod._resetPageLifecycleForTests();

  const fakeDoc = {
    ...makeEventTarget(),
    readyState: 'complete',
  };
  const prevDoc = globalThis.document;
  globalThis.document = fakeDoc;
  try {
    const events = [];
    const signals = [];
    const unsubscribe = mod.onPageMount(signal => {
      signals.push(signal);
      events.push('mount');
      return () => events.push('cleanup');
    });

    assert.deepEqual(events, ['mount']);
    assert.equal(signals[0].aborted, false);

    // astro:page-load on initial load MUST NOT double-mount for the same generation
    fakeDoc.dispatch('astro:page-load');
    assert.deepEqual(events, ['mount']);

    // Soft navigation sequence: before-swap -> after-swap -> page-load
    fakeDoc.dispatch('astro:before-swap');
    assert.equal(signals[0].aborted, true);
    assert.deepEqual(events, ['mount', 'cleanup']);

    fakeDoc.dispatch('astro:after-swap');
    fakeDoc.dispatch('astro:page-load');
    assert.deepEqual(events, ['mount', 'cleanup', 'mount']);
    assert.equal(signals.length, 2);
    assert.equal(signals[1].aborted, false);

    // Another page-load in same generation is idempotent
    fakeDoc.dispatch('astro:page-load');
    assert.equal(signals.length, 2);

    unsubscribe();
    fakeDoc.dispatch('astro:before-swap');
    fakeDoc.dispatch('astro:after-swap');
    fakeDoc.dispatch('astro:page-load');
    assert.equal(signals.length, 2);
  } finally {
    mod._resetPageLifecycleForTests();
    globalThis.document = prevDoc;
  }
});

test('router-history preserves Astro index/scroll state, adds js class on swap, and intercepts only intra-route popstate', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'src/client/router-history.js')).href);

  // Scope resolution across root & subpath deployments
  assert.equal(mod.resolveStatefulScope('/items/index.html', '/'), 'items-catalog');
  assert.equal(mod.resolveStatefulScope('/items/page/2.html', '/'), 'items-catalog');
  assert.equal(mod.resolveStatefulScope('/items/30690.html', '/'), null);
  assert.equal(mod.resolveStatefulScope('/db/npcs/page/3.html', '/db/'), 'npcs-catalog');
  assert.equal(mod.resolveStatefulScope('/emotes/index.html', '/'), 'emotes-catalog');
  assert.equal(mod.resolveStatefulScope('/leves/index.html', '/'), 'leves-catalog');
  assert.equal(mod.resolveStatefulScope('/quests/index.html', '/'), 'quests-workspace');
  assert.equal(mod.resolveStatefulScope('/quests/page/2.html', '/'), 'quests-catalog');

  // mergeHistoryState preserves Astro's index/scrollX/scrollY while overlaying app keys
  const merged = mod.mergeHistoryState(
    {gearPresets: {last: 'fashion'}},
    {index: 7, scrollX: 12, scrollY: 340, other: 'keep'},
    {scrollX: 0, scrollY: 0},
  );
  assert.deepEqual(merged, {
    index: 7,
    scrollX: 12,
    scrollY: 340,
    other: 'keep',
    gearPresets: {last: 'fashion'},
  });

  // When current history.state is null, mergeHistoryState synthesizes a non-null state with numeric index
  const fallbackMerged = mod.mergeHistoryState({selected: 42}, null, {scrollX: 5, scrollY: 88});
  assert.deepEqual(fallbackMerged, {index: 0, scrollX: 5, scrollY: 88, selected: 42});

  // Capture-phase popstate coordinator
  const fakeWin = {
    ...makeEventTarget(),
    location: {pathname: '/items/index.html', href: 'https://db.test/items/index.html'},
  };
  const fakeDoc = {
    ...makeEventTarget(),
    baseURI: 'https://db.test/',
    documentElement: {dataset: {siteRoot: '/'}},
  };

  const coord = mod.createPopStateCoordinator({win: fakeWin, doc: fakeDoc});
  let astroPopCalls = 0;
  let catalogPopCalls = 0;
  // Astro registers popstate in bubble phase
  fakeWin.addEventListener('popstate', () => { astroPopCalls++; }, false);

  const pageAc = new AbortController();
  coord.registerIntraPopState('items-catalog', () => { catalogPopCalls++; }, {signal: pageAc.signal});

  // 1) Intra-route popstate (/items/index.html -> /items/page/2.html): intercepted before Astro
  fakeWin.location.pathname = '/items/page/2.html';
  const intra = fakeWin.dispatch('popstate', {state: {index: 1}});
  assert.equal(intra.stopped, true);
  assert.equal(catalogPopCalls, 1);
  assert.equal(astroPopCalls, 0);

  // 2) Cross-route popstate (/items/page/2.html -> /items/30690.html): passed through to Astro
  fakeWin.location.pathname = '/items/30690.html';
  const cross = fakeWin.dispatch('popstate', {state: {index: 2}});
  assert.equal(cross.stopped, false);
  assert.equal(catalogPopCalls, 1);
  assert.equal(astroPopCalls, 1);

  // 3) astro:before-swap injects html.js onto newDocument to prevent 1-frame no-js flash
  const addedClasses = [];
  fakeDoc.dispatch('astro:before-swap', {
    newDocument: {documentElement: {classList: {add: cls => addedClasses.push(cls)}}},
  });
  assert.deepEqual(addedClasses, ['js']);

  // 4) astro:after-swap updates mountedScope, and abort clears intraHandler
  pageAc.abort();
  fakeWin.location.pathname = '/quests/index.html';
  fakeDoc.dispatch('astro:after-swap');
  assert.equal(coord.getMountedScope(), 'quests-workspace');

  // Subsequent popstate without registered handler passes through to Astro
  fakeWin.location.pathname = '/quests/index.html';
  const afterAbort = fakeWin.dispatch('popstate', {state: {index: 3}});
  assert.equal(afterAbort.stopped, false);
  assert.equal(astroPopCalls, 2);

  coord.destroy();
  assert.equal(fakeWin.listenerCount('popstate'), 1); // only Astro's listener remains
});
