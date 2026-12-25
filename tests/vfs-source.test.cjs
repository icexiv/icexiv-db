const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

test('createVfsSource traverses B+Tree nodes, verifies paths, and throws NotFoundError on misses', async () => {
  const {createVfsSource} = await import(pathToFileURL(path.join(ROOT, 'src/client/vfs-source.js')).href);
  const blobs = new Map();
  const nodes = new Map();

  const putBlob = str => {
    const buf = Buffer.from(str, 'utf8');
    const h = sha256(buf);
    blobs.set(`${h.slice(0, 2)}/${h}`, buf);
    return h;
  };
  const putNode = obj => {
    const buf = Buffer.from(JSON.stringify(obj), 'utf8');
    const h = sha256(buf);
    nodes.set(`${h.slice(0, 2)}/${h}.json`, buf);
    return h;
  };

  const b1 = putBlob('mdl-1');
  const b2 = putBlob('mdl-2');
  const b3 = putBlob('tex-3');
  const leaf1 = putNode({kind: 'leaf', entries: {'bgcommon/a.mdl': b1, 'chara/e0001/a.mdl': b2}});
  const leaf2 = putNode({kind: 'leaf', entries: {'chara/w0001/a.tex': b3}});
  const root = putNode({kind: 'node', keys: ['chara/w0001/a.tex'], children: [leaf1, leaf2]});

  let fetchCalls = 0;
  const fetcher = async url => {
    fetchCalls++;
    if (url.startsWith('https://cdn.test/index/')) {
      const key = url.slice('https://cdn.test/index/'.length);
      const buf = nodes.get(key);
      if (!buf) return {ok: false, status: 404};
      return {ok: true, status: 200, json: async () => JSON.parse(buf.toString('utf8'))};
    }
    if (url.startsWith('https://cdn.test/blobs/')) {
      const key = url.slice('https://cdn.test/blobs/'.length);
      const buf = blobs.get(key);
      if (!buf) return {ok: false, status: 404};
      return {ok: true, status: 200, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)};
    }
    return {ok: false, status: 404};
  };

  const source = createVfsSource({
    indexBase: 'https://cdn.test/index',
    blobsBase: 'https://cdn.test/blobs',
    vfsRoot: root,
    fetcher,
    useIntegrity: false,
  });

  const got = await source.read('Chara\\E0001\\A.MDL');
  assert.equal(Buffer.from(got).toString('utf8'), 'mdl-2');
  const callsAfterFirst = fetchCalls;
  // Second read of same path hits memory cache -> zero additional fetches
  const got2 = await source.read('chara/e0001/a.mdl');
  assert.equal(Buffer.from(got2).toString('utf8'), 'mdl-2');
  assert.equal(fetchCalls, callsAfterFirst);

  const got3 = await source.read('chara/w0001/a.tex');
  assert.equal(Buffer.from(got3).toString('utf8'), 'tex-3');

  await assert.rejects(
    () => source.read('chara/missing.mdl'),
    err => err && err.name === 'NotFoundError',
  );

  // Verify LRU blobCache eviction respects maxBlobCacheBytes
  let lruFetches = 0;
  const lruSource = createVfsSource({
    indexBase: 'https://cdn.test/index',
    blobsBase: 'https://cdn.test/blobs',
    vfsRoot: root,
    maxBlobCacheBytes: 10, // each blob is 5 bytes -> capacity holds at most 2 blobs
    fetcher: async url => {
      lruFetches++;
      return fetcher(url);
    },
    useIntegrity: false,
  });
  await lruSource.read('bgcommon/a.mdl');    // caches b1 (5B)
  await lruSource.read('chara/e0001/a.mdl'); // caches b2 (10B)
  const beforeTouch = lruFetches;
  await lruSource.read('bgcommon/a.mdl');    // LRU touch b1 (cache hit, 0 fetches)
  assert.equal(lruFetches, beforeTouch);
  await lruSource.read('chara/w0001/a.tex'); // inserts b3 -> evicts LRU b2
  const beforeReReadEvicted = lruFetches;
  await lruSource.read('bgcommon/a.mdl');    // b1 still cached -> 0 fetches
  assert.equal(lruFetches, beforeReReadEvicted);
  await lruSource.read('chara/e0001/a.mdl'); // b2 was evicted -> triggers re-fetch
  assert.equal(lruFetches, beforeReReadEvicted + 1);
});

test('createVfsSource + game-tables work end-to-end against real local cdn/assets/manifest.json + B+Tree', async t => {
  const assetsDir = process.env.GAME_ASSETS_DIR || path.join(ROOT, 'cdn', 'assets');
  const manifestPath = path.join(assetsDir, 'manifest.json');
  if (!fs.existsSync(manifestPath) || !fs.existsSync(path.join(assetsDir, 'index'))) {
    t.skip('local cdn/assets/manifest.json not present');
    return;
  }
  const {createVfsSource} = await import(pathToFileURL(path.join(ROOT, 'src/client/vfs-source.js')).href);
  const {resolveHeldAttachment} = await import(pathToFileURL(path.join(ROOT, 'src/client/game-tables.js')).href);

  const fetcher = async url => {
    const rel = url.replace('http://local/', '');
    const p = path.join(assetsDir, rel);
    if (!fs.existsSync(p)) return {ok: false, status: 404};
    const buf = fs.readFileSync(p);
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(buf.toString('utf8')),
      arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    };
  };

  const source = createVfsSource({
    indexBase: 'http://local/index',
    blobsBase: 'http://local/blobs',
    manifestUrl: 'http://local/manifest.json',
    fetcher,
    useIntegrity: false,
  });

  // Verify item 708 model + IMC exist in the real B+Tree (resolved lazily from manifest.json)
  const manifest = await source.manifest();
  assert.match(manifest.updatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.equal(await source.exists('chara/equipment/e0029/model/c0101e0029_top.mdl'), true);
  assert.ok(/^[0-9a-f]{64}$/.test(source.vfsRoot));
  assert.equal(await source.exists('chara/equipment/e0029/e0029.imc'), true);
  // Verify actors + weapon held attachment resolution directly from raw .wtd + .atch binaries!
  const actors = await source.readJson('_actors.json');
  assert.ok(actors['1-0'] && actors['6-1']);
  const att = await resolveHeldAttachment(source, 'c0101', '17180398476');
  assert.equal(typeof att.anchor, 'string');
  assert.ok(att.anchor.length > 0);
  assert.equal(att.offset.length, 16);
  assert.ok(att.offset.every(Number.isFinite));
});
