// Read-only content-addressed CoW B+Tree VFS client for icexiv-renderer.
// Traverses immutable index/<xx>/<sha>.json nodes and fetches verified blobs/<xx>/<sha>.

export function normalizeVfsPath(path) {
  return String(path ?? '').trim().replaceAll('\\', '/').toLowerCase();
}

export function upperBound(keys, target) {
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid] <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function sriIntegrity(sha) {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(sha.slice(i * 2, i * 2 + 2), 16);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `sha256-${btoa(bin)}`;
}

function joinUrl(base, rel) {
  const clean = base.replace(/\/+$/, '');
  return `${clean}/${rel}`;
}

function dedupeFetch(cache, inflight, key, loader, signal) {
  signal?.throwIfAborted();
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  let entry = inflight.get(key);
  if (!entry) {
    const controller = new AbortController();
    entry = {controller, users: 0};
    entry.promise = loader(controller.signal)
      .then(val => { cache.set(key, val); return val; })
      .finally(() => { if (inflight.get(key) === entry) inflight.delete(key); });
    inflight.set(key, entry);
  }
  entry.users++;
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = () => {
      if (done) return false;
      done = true;
      signal?.removeEventListener('abort', onAbort);
      entry.users--;
      return true;
    };
    const onAbort = () => {
      if (!finish()) return;
      if (!entry.users && inflight.get(key) === entry) {
        inflight.delete(key);
        entry.controller.abort();
      }
      reject(signal.reason);
    };
    signal?.addEventListener('abort', onAbort, {once: true});
    entry.promise.then(v => { if (finish()) resolve(v); }, e => { if (finish()) reject(e); });
  });
}

const singletons = new Map();

const MAX_BLOB_CACHE_BYTES = 192 * 1024 * 1024;

export function createVfsSource({indexBase, blobsBase, manifestUrl, vfsRoot, fetcher = globalThis.fetch, useIntegrity = true, maxBlobCacheBytes = MAX_BLOB_CACHE_BYTES}) {
  if (!indexBase || !blobsBase || (!manifestUrl && !vfsRoot)) {
    throw Error('VFS requires indexBase, blobsBase, and manifestUrl or vfsRoot');
  }
  const nodeCache = new Map();
  const nodeInflight = new Map();
  const blobCache = new Map();
  const blobInflight = new Map();
  let cachedBlobBytes = 0;

  function touchBlobCache(sha, bytes) {
    if (blobCache.has(sha)) {
      const existing = blobCache.get(sha);
      blobCache.delete(sha);
      blobCache.set(sha, existing);
      return existing;
    }
    blobCache.set(sha, bytes);
    cachedBlobBytes += bytes.byteLength;
    while (cachedBlobBytes > maxBlobCacheBytes && blobCache.size > 1) {
      const oldestKey = blobCache.keys().next().value;
      const oldestVal = blobCache.get(oldestKey);
      blobCache.delete(oldestKey);
      cachedBlobBytes -= oldestVal?.byteLength ?? 0;
    }
    return bytes;
  }
  const decoder = new TextDecoder();
  const manifestCache = new Map();
  const manifestInflight = new Map();
  let resolvedRoot = vfsRoot ?? null;
  let resolvedManifest = null;

  const loadManifest = async signal => {
    if (resolvedManifest) return resolvedManifest;
    if (!manifestUrl) {
      resolvedManifest = {vfsRoot: resolvedRoot};
      return resolvedManifest;
    }
    return dedupeFetch(manifestCache, manifestInflight, manifestUrl, async sig => {
      const resp = await fetcher(manifestUrl, {signal: sig});
      if (!resp.ok) throw Error(`VFS manifest: HTTP ${resp.status}`);
      const doc = await resp.json();
      if (!doc?.vfsRoot || !/^[0-9a-f]{64}$/.test(doc.vfsRoot)) {
        throw Error('Invalid vfsRoot in game-assets manifest');
      }
      resolvedManifest = doc;
      if (!resolvedRoot) resolvedRoot = doc.vfsRoot;
      return doc;
    }, signal);
  };

  const resolveRoot = async signal => {
    if (resolvedRoot) return resolvedRoot;
    return (await loadManifest(signal)).vfsRoot;
  };

  const fetchNode = (sha, signal) => dedupeFetch(nodeCache, nodeInflight, sha, async sig => {
    const url = joinUrl(indexBase, `${sha.slice(0, 2)}/${sha}.json`);
    const opts = useIntegrity ? {signal: sig, integrity: sriIntegrity(sha)} : {signal: sig};
    const resp = await fetcher(url, opts);
    if (!resp.ok) throw Error(`VFS index ${sha.slice(0, 12)}: HTTP ${resp.status}`);
    return resp.json();
  }, signal);

  const fetchBlob = (path, sha, signal) => {
    if (blobCache.has(sha)) return Promise.resolve(touchBlobCache(sha, blobCache.get(sha)));
    return dedupeFetch(blobCache, blobInflight, sha, async sig => {
      const url = joinUrl(blobsBase, `${sha.slice(0, 2)}/${sha}`);
      const opts = useIntegrity ? {signal: sig, integrity: sriIntegrity(sha)} : {signal: sig};
      const resp = await fetcher(url, opts);
      if (!resp.ok) throw Error(`${path}: HTTP ${resp.status}`);
      const bytes = new Uint8Array(await resp.arrayBuffer());
      touchBlobCache(sha, bytes);
      return bytes;
    }, signal);
  };

  async function lookup(rawPath, {signal} = {}) {
    const target = normalizeVfsPath(rawPath);
    let sha = await resolveRoot(signal);
    while (true) {
      const node = await fetchNode(sha, signal);
      if (node.kind === 'leaf') {
        return Object.hasOwn(node.entries, target) ? node.entries[target] : null;
      }
      if (node.kind !== 'node') throw Error(`Unknown VFS B+Tree node kind: ${node.kind}`);
      const idx = upperBound(node.keys, target);
      sha = node.children[idx];
    }
  }

  async function read(rawPath, {signal} = {}) {
    const sha = await lookup(rawPath, {signal});
    if (!sha) throw new DOMException(`VFS 缺少 ${rawPath}`, 'NotFoundError');
    return fetchBlob(rawPath, sha, signal);
  }

  async function exists(rawPath, {signal} = {}) {
    return (await lookup(rawPath, {signal})) !== null;
  }

  async function readJson(rawPath, {signal} = {}) {
    const bytes = await read(rawPath, {signal});
    return JSON.parse(decoder.decode(bytes));
  }

  return {
    get vfsRoot() { return resolvedRoot; },
    get manifestMeta() { return resolvedManifest ?? (resolvedRoot ? {vfsRoot: resolvedRoot} : null); },
    manifest: ({signal} = {}) => loadManifest(signal),
    identityFor: () => resolvedRoot ?? manifestUrl,
    hasBlob: sha => blobCache.has(sha),
    blobUrl: sha => (sha ? joinUrl(blobsBase, `${sha.slice(0, 2)}/${sha}`) : null),
    stats: () => ({
      indexBase,
      blobsBase,
      manifestUrl: manifestUrl ?? null,
      vfsRoot: resolvedRoot,
      manifestMeta: resolvedManifest ?? (resolvedRoot ? {vfsRoot: resolvedRoot} : null),
      cachedNodes: nodeCache.size,
      cachedBlobs: blobCache.size,
      cachedBlobBytes,
    }),
    lookup,
    exists,
    read,
    readJson,
  };
}

export function sharedVfsSource(assets) {
  const key = `${assets.index}|${assets.blobs}|${assets.manifest ?? ''}|${assets.vfsRoot ?? ''}`;
  if (!singletons.has(key)) {
    singletons.set(key, createVfsSource({
      indexBase: assets.index,
      blobsBase: assets.blobs,
      manifestUrl: assets.manifest,
      vfsRoot: assets.vfsRoot,
    }));
  }
  return singletons.get(key);
}
