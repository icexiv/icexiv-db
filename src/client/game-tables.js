// Binary parsers for native FFXIV attachment tables (WTD + ATCH) read straight from VFS.

const decoder = new TextDecoder();

function readCString(bytes, offset) {
  let end = offset;
  while (end < bytes.length && bytes[end] !== 0) end++;
  return decoder.decode(bytes.subarray(offset, end));
}

function readTag4(bytes, offset) {
  const slice = bytes.subarray(offset, offset + 4);
  let end = slice.length;
  while (end > 0 && slice[end - 1] === 0) end--;
  let out = '';
  for (let i = end - 1; i >= 0; i--) out += String.fromCharCode(slice[i]);
  return out;
}

function trsMatrix(s, x, y, z, rx, ry, rz) {
  const a = Math.cos(rx), b = Math.cos(ry), c = Math.cos(rz);
  const u = Math.sin(rx), v = Math.sin(ry), w = Math.sin(rz);
  return [
    c * b * s, w * b * s, -v * s, 0,
    (c * v * u - w * a) * s, (w * v * u + c * a) * s, b * u * s, 0,
    (c * v * a + w * u) * s, (w * v * a - c * u) * s, b * a * s, 0,
    x, y, z, 1,
  ];
}

export function parseWtd(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(0, true);
  const count = view.getUint16(2, true);
  if (version !== 1 || bytes.byteLength < 4 + 8 * count) {
    throw Error('Unsupported attach.wtd layout');
  }
  const ranges = [];
  for (let i = 0; i < count; i++) {
    const start = view.getUint32(4 + 8 * i, true);
    const key = readTag4(bytes, 8 + 8 * i);
    ranges.push([start, key]);
  }
  return ranges;
}

export function parseAtch(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(0, true);
  const states = view.getUint16(2, true);
  const start = 36 + 4 * count;
  const rows = new Map();
  for (let i = 0; i < count; i++) {
    const key = readTag4(bytes, 4 + 4 * i);
    const list = [];
    for (let j = 0; j < states; j++) {
      const pos = start + 32 * (i * states + j);
      const off = view.getUint32(pos, true);
      const s = view.getFloat32(pos + 4, true);
      const x = view.getFloat32(pos + 8, true);
      const y = view.getFloat32(pos + 12, true);
      const z = view.getFloat32(pos + 16, true);
      const rx = view.getFloat32(pos + 20, true);
      const ry = view.getFloat32(pos + 24, true);
      const rz = view.getFloat32(pos + 28, true);
      const bone = off < bytes.byteLength ? readCString(bytes, off) : '';
      const valid = bone && s !== 0 && [s, x, y, z, rx, ry, rz].every(Number.isFinite);
      list.push(valid ? {anchor: bone, offset: trsMatrix(s, x, y, z, rx, ry, rz)} : null);
    }
    rows.set(key, list);
  }
  return rows;
}

const wtdCache = new WeakMap();
const atchCache = new WeakMap();

export async function resolveHeldAttachment(source, clade, modelMain, {signal, state = 0} = {}) {
  let wtdPromise = wtdCache.get(source);
  if (!wtdPromise) {
    wtdPromise = source.read('chara/xls/weapontype/attach.wtd', {signal}).then(parseWtd);
    wtdCache.set(source, wtdPromise);
  }
  let perClade = atchCache.get(source);
  if (!perClade) {
    perClade = new Map();
    atchCache.set(source, perClade);
  }
  let atchPromise = perClade.get(clade);
  if (!atchPromise) {
    atchPromise = source.read(`chara/xls/attachoffset/${clade}.atch`, {signal}).then(parseAtch);
    perClade.set(clade, atchPromise);
  }
  const [ranges, atch] = await Promise.all([wtdPromise, atchPromise]);
  const model = Number(BigInt(modelMain) & 65535n);
  let key = null;
  for (let i = ranges.length - 1; i >= 0; i--) {
    if (ranges[i][0] <= model) {
      key = ranges[i][1];
      break;
    }
  }
  const entry = key ? atch.get(key)?.[state] : null;
  if (!entry) throw Error(`未找到武器挂点 ${clade}:${key ?? model}`);
  return entry;
}
