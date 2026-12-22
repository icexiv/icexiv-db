// Binary parsers for native FFXIV attachment, weapon-motion, PAP load, and PAP header tables read from VFS.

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

function pad4(n) {
  return String(n).padStart(4, '0');
}

function popcnt32(x) {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function trsMatrix(s, x, y, z, rx, ry, rz) {
  const a = Math.cos(rx), b = Math.cos(ry), c = Math.cos(rz);
  const u = Math.sin(rx), v = Math.sin(ry), w = Math.sin(rz);
  return [
    c * b * s, w * b * s, -v * s, 0,
    (c * v * u - w * a) * s, (w * v * u + c * a) * s, b * u * s, 0,
    (c * v * a + w * u) * s, (w * v * a - c * u) * s, b * a * s, 0,
    x, y, z, 1,
  ];
}

export function mirrorBoneName(bone) {
  if (!bone) return bone;
  if (bone.endsWith('_r')) return `${bone.slice(0, -2)}_l`;
  if (bone.endsWith('_l')) return `${bone.slice(0, -2)}_r`;
  return bone;
}

export function parseWtd(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 4) throw Error('Unsupported WTD layout');
  const version = view.getUint16(0, true);
  const count = view.getUint16(2, true);
  if (version !== 1 || bytes.byteLength < 4 + 8 * count) {
    throw Error('Unsupported WTD layout');
  }
  const ranges = [];
  for (let i = 0; i < count; i++) {
    const start = view.getUint32(4 + 8 * i, true);
    const key = readTag4(bytes, 8 + 8 * i);
    ranges.push([start, key]);
  }
  return ranges;
}

export function parseMotionWtd(bytes) {
  return parseWtd(bytes);
}

export function lookupWtdTag(ranges, modelRaw) {
  if (!ranges?.length || modelRaw == null) return null;
  const model = Number(BigInt(modelRaw) & 65535n);
  if (model === 0) return null;
  for (let i = ranges.length - 1; i >= 0; i--) {
    if (ranges[i][0] <= model) return ranges[i][1];
  }
  return null;
}

export function parseAtch(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 4) throw Error('Unsupported ATCH layout');
  const count = view.getUint16(0, true);
  const states = view.getUint16(2, true);
  const mirrorMaskOffset = 4 + 4 * count;
  const start = 36 + 4 * count;
  if (bytes.byteLength < start + 32 * count * states) {
    throw Error('Unsupported ATCH layout');
  }
  const rows = new Map();
  for (let i = 0; i < count; i++) {
    const key = readTag4(bytes, 4 + 4 * i);
    const mirrorBit = i < 256
      ? (((view.getUint32(mirrorMaskOffset + ((i >> 5) << 2), true) >>> (i & 31)) & 1) === 1)
      : false;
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
      const finite = [s, x, y, z, rx, ry, rz].every(Number.isFinite);
      if (!bone || !finite) {
        list.push(null);
      } else if (Math.abs(s) <= 1e-6) {
        list.push({hidden: true, anchor: bone, scale: 0, pos: [x, y, z], rot: [rx, ry, rz]});
      } else {
        list.push({hidden: false, anchor: bone, scale: s, pos: [x, y, z], rot: [rx, ry, rz]});
      }
    }
    rows.set(key, {mirrorBit, states: list});
  }
  return rows;
}

export function parsePapLoadTable(bytes) {
  if (bytes.byteLength < 16) throw Error('Unsupported paploadtable.plt layout');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entryCount = view.getUint16(0, true);
  const skelCount = view.getUint16(2, true);
  const styleStringsOffset = view.getUint32(8, true);
  const papStringsOffset = view.getUint32(12, true);
  const skelStart = 16 + entryCount * 12;
  const redirStart = skelStart + skelCount * 0xa8;
  if (bytes.byteLength < redirStart || styleStringsOffset > bytes.byteLength || papStringsOffset > bytes.byteLength) {
    throw Error('Unsupported paploadtable.plt layout');
  }

  const entryIndex = new Map();
  for (let i = 0; i < entryCount; i++) {
    const off = 16 + i * 12;
    const soff = view.getUint32(off + 4, true);
    const poff = view.getUint32(off + 8, true);
    const style = readCString(bytes, styleStringsOffset + soff);
    const pap = readCString(bytes, papStringsOffset + poff);
    entryIndex.set(`${style}\0${pap}`, i);
  }

  const skels = new Map();
  for (let idx = 0; idx < skelCount; idx++) {
    const off = skelStart + idx * 0xa8;
    const key = view.getUint32(off, true);
    const aid = view.getUint16(off + 4, true);
    const baseBlk = view.getUint16(off + 6, true);
    const bitmap = new Uint32Array(40);
    for (let w = 0; w < 40; w++) {
      bitmap[w] = view.getUint32(off + 8 + w * 4, true);
    }
    skels.set(`${key}:${aid}`, {baseBlk, bitmap});
  }

  function resolve(clade, style, animRelPath, aid = 1, kind = 0) {
    const skelId = typeof clade === 'number'
      ? clade
      : Number(String(clade ?? '').replace(/^c/i, ''));
    if (!Number.isFinite(skelId) || skelId <= 0) return null;
    const rel = String(animRelPath ?? '').replace(/\.pap$/i, '');
    let idx = entryIndex.get(`${style}\0${rel}`);
    if (idx === undefined) {
      const slash = rel.indexOf('/');
      if (slash > 0) {
        idx = entryIndex.get(`${style}\0${rel.slice(0, slash)}/*`);
      }
    }
    if (idx === undefined) return null;

    const skelKey = `${((kind << 16) | (skelId & 0xffff)) >>> 0}:${aid}`;
    const rec = skels.get(skelKey);
    if (!rec) return {clade: `c${pad4(skelId)}`, style, redirected: false};

    const blk = idx >>> 2;
    const sub = idx & 3;
    const w32 = blk >>> 5;
    const bit32 = blk & 31;
    if (w32 >= rec.bitmap.length || ((rec.bitmap[w32] >>> bit32) & 1) === 0) {
      return {clade: `c${pad4(skelId)}`, style, redirected: false};
    }

    let rank = 0;
    for (let w = 0; w < w32; w++) rank += popcnt32(rec.bitmap[w]);
    if (bit32 > 0) {
      rank += popcnt32(rec.bitmap[w32] & (0xffffffff >>> (32 - bit32)));
    }
    const slot = ((rec.baseBlk + rank) << 2) + sub;
    const roff = redirStart + slot * 8;
    if (roff + 8 > bytes.byteLength) return null;
    const tkey = view.getUint32(roff, true);
    const tsoff = view.getUint16(roff + 6, true);
    const tsid = tkey & 0xffff;
    const tstyle = readCString(bytes, styleStringsOffset + tsoff);
    return {clade: `c${pad4(tsid)}`, style: tstyle || style, redirected: true};
  }

  function resolveChara(mcKind, modelId, style, animRelPath, aid = 1) {
    const skelId = Number(modelId);
    if (!Number.isFinite(skelId) || skelId <= 0) return null;
    const rel = String(animRelPath ?? '').replace(/\.pap$/i, '');
    let idx = entryIndex.get(`${style}\0${rel}`);
    if (idx === undefined) {
      const slash = rel.indexOf('/');
      if (slash > 0) idx = entryIndex.get(`${style}\0${rel.slice(0, slash)}/*`);
    }
    if (idx === undefined) return null;

    const pltKind = mcKind === 2 ? 2 : 1;
    const skelKey = `${((pltKind << 16) | (skelId & 0xffff)) >>> 0}:${aid}`;
    const rec = skels.get(skelKey);
    if (!rec) return null;

    const blk = idx >>> 2;
    const sub = idx & 3;
    const w32 = blk >>> 5;
    const bit32 = blk & 31;
    if (w32 >= rec.bitmap.length || ((rec.bitmap[w32] >>> bit32) & 1) === 0) return null;

    let rank = 0;
    for (let w = 0; w < w32; w++) rank += popcnt32(rec.bitmap[w]);
    if (bit32 > 0) rank += popcnt32(rec.bitmap[w32] & (0xffffffff >>> (32 - bit32)));
    const slot = ((rec.baseBlk + rank) << 2) + sub;
    const roff = redirStart + slot * 8;
    if (roff + 8 > bytes.byteLength) return null;
    const tkey = view.getUint32(roff, true);
    const taid = view.getUint16(roff + 4, true) || aid;
    const tsoff = view.getUint16(roff + 6, true);
    const tkind = tkey >>> 16;
    const tsid = tkey & 0xffff;
    const targetKind = tkind === 2 ? 2 : tkind === 1 ? 3 : 0;
    if (!targetKind || !tsid) return null;
    const tstyle = readCString(bytes, styleStringsOffset + tsoff);
    return {kind: targetKind, id: tsid, aid: taid || 1, style: tstyle || style};
  }

  return {entryCount, skelCount, resolve, resolveChara};
}

export function parseSklbParentSkeletons(bytes) {
  if (!bytes || bytes.byteLength < 8) return [];
  if (bytes[0] !== 0x62 || bytes[1] !== 0x6c || bytes[2] !== 0x6b || bytes[3] !== 0x73) {
    return [];
  }
  const ver = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
  let parentsOffset = -1;
  if (ver === '0031' && bytes.byteLength >= 40) parentsOffset = 24;
  else if (ver === '0021' && bytes.byteLength >= 32) parentsOffset = 16;
  else return [];

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parents = [];
  const seen = new Set();
  for (let i = 0; i < 4; i++) {
    const off = parentsOffset + i * 4;
    const id = view.getUint16(off, true);
    const skelType = view.getUint16(off + 2, true);
    if (id === 0 || id === 0xffff || skelType === 0xffff) continue;
    const kind = skelType === 1 ? 3 : skelType === 2 ? 2 : 0;
    if (!kind) continue;
    const key = `${kind}:${id}`;
    if (!seen.has(key)) {
      seen.add(key);
      parents.push({kind, id});
    }
  }
  return parents;
}

export function parsePapRecordNames(bytes) {
  if (bytes.byteLength < 26) return new Set();
  if (bytes[0] !== 0x70 || bytes[1] !== 0x61 || bytes[2] !== 0x70 || bytes[3] !== 0x20) {
    return new Set();
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(8, true);
  const infoOffset = view.getUint32(14, true);
  const names = new Set();
  for (let i = 0; i < count; i++) {
    const off = infoOffset + i * 40;
    if (off + 32 > bytes.byteLength) break;
    let end = off;
    const limit = off + 32;
    while (end < limit && bytes[end] !== 0) end++;
    if (end > off) {
      names.add(decoder.decode(bytes.subarray(off, end)));
    }
  }
  return names;
}

const attachWtdCache = new WeakMap();
const motionWtdCache = new WeakMap();
const atchCache = new WeakMap();
const pltCache = new WeakMap();
const papRecordsCache = new WeakMap();

async function loadAttachWtd(source, signal) {
  let promise = attachWtdCache.get(source);
  if (!promise) {
    promise = source.read('chara/xls/weapontype/attach.wtd', {signal}).then(parseWtd);
    attachWtdCache.set(source, promise);
    promise.catch(() => {
      if (attachWtdCache.get(source) === promise) attachWtdCache.delete(source);
    });
  }
  return promise;
}

async function loadMotionWtd(source, signal) {
  if (!source?.read) return null;
  let promise = motionWtdCache.get(source);
  if (!promise) {
    promise = (async () => {
      if (source.exists && !(await source.exists('chara/xls/weapontype/motion.wtd', {signal}))) {
        return null;
      }
      try {
        return parseMotionWtd(await source.read('chara/xls/weapontype/motion.wtd', {signal}));
      } catch {
        return null;
      }
    })();
    motionWtdCache.set(source, promise);
  }
  return promise;
}

async function loadAtch(source, clade, signal) {
  let perClade = atchCache.get(source);
  if (!perClade) {
    perClade = new Map();
    atchCache.set(source, perClade);
  }
  let promise = perClade.get(clade);
  if (!promise) {
    promise = source.read(`chara/xls/attachoffset/${clade}.atch`, {signal}).then(parseAtch);
    perClade.set(clade, promise);
    promise.catch(() => {
      if (perClade.get(clade) === promise) perClade.delete(clade);
    });
  }
  return promise;
}

async function loadPapLoadTable(source, signal) {
  if (!source?.read) return null;
  let promise = pltCache.get(source);
  if (!promise) {
    promise = (async () => {
      if (source.exists && !(await source.exists('chara/xls/animation/paploadtable.plt', {signal}))) {
        return null;
      }
      try {
        return parsePapLoadTable(await source.read('chara/xls/animation/paploadtable.plt', {signal}));
      } catch {
        return null;
      }
    })();
    pltCache.set(source, promise);
  }
  return promise;
}

export async function resolveCharaPltRedirect(source, mcKind, modelId, style, animRelPath, aid = 1, {signal} = {}) {
  const plt = await loadPapLoadTable(source, signal);
  if (!plt) return null;
  return plt.resolveChara(mcKind, modelId, style, animRelPath, aid);
}

export async function readPapRecordNames(source, papPath, {signal} = {}) {
  if (!source?.read || !papPath) return null;
  let perSource = papRecordsCache.get(source);
  if (!perSource) {
    perSource = new Map();
    papRecordsCache.set(source, perSource);
  }
  if (perSource.has(papPath)) return perSource.get(papPath);
  const promise = (async () => {
    if (source.exists && !(await source.exists(papPath, {signal}))) return null;
    try {
      return parsePapRecordNames(await source.read(papPath, {signal}));
    } catch {
      return null;
    }
  })();
  perSource.set(papPath, promise);
  return promise;
}

export function resolveAttachmentFromTables(ranges, atch, modelRaw, {slotIndex = 0, state = 1} = {}) {
  const key = lookupWtdTag(ranges, modelRaw);
  const row = key ? atch.get(key) : null;
  const raw = row?.states?.[state] ?? null;
  if (!raw) return null;
  const mirror = Boolean(row.mirrorBit) !== (slotIndex === 1);
  const anchor = mirror ? mirrorBoneName(raw.anchor) : raw.anchor;
  if (raw.hidden) {
    return {hidden: true, anchor, offset: null, tag: key, mirror};
  }
  const [x, y, rawZ] = raw.pos;
  const [rawRx, rawRy, rz] = raw.rot;
  const z = mirror ? -rawZ : rawZ;
  const rx = mirror ? -rawRx : rawRx;
  const ry = mirror ? -rawRy : rawRy;
  return {
    hidden: false,
    anchor,
    offset: trsMatrix(raw.scale, x, y, z, rx, ry, rz),
    tag: key,
    mirror,
  };
}

export async function resolveWeaponTag(source, modelRaw, {signal} = {}) {
  if (!source?.read || modelRaw == null) return null;
  try {
    const ranges = await loadAttachWtd(source, signal);
    return lookupWtdTag(ranges, modelRaw);
  } catch {
    return null;
  }
}

export async function resolveWeaponAttachment(source, clade, modelRaw, {slotIndex = 0, state = 1, signal} = {}) {
  const [ranges, atch] = await Promise.all([
    loadAttachWtd(source, signal),
    loadAtch(source, clade, signal),
  ]);
  const entry = resolveAttachmentFromTables(ranges, atch, modelRaw, {slotIndex, state});
  if (!entry) {
    const model = Number(BigInt(modelRaw) & 65535n);
    const key = lookupWtdTag(ranges, modelRaw);
    throw Error(`未找到武器挂点 ${clade}:${key ?? model}[${state}]`);
  }
  return entry;
}

export async function resolveHeldAttachment(source, clade, modelMain, {signal, state = 0, slotIndex = 0} = {}) {
  return resolveWeaponAttachment(source, clade, modelMain, {signal, state, slotIndex});
}

// ---- Weapon classification & motion style helpers ----

export const SCENE_PROP_SUB_TAGS = new Set(['tbl', 'stv', 'mrb', 'whl', 'fch']);
export const PAIRED_COMBAT_CATEGORIES = new Set([1, 4, 84, 88, 89, 96, 97, 107, 110, 111]);

const OFFHAND_CATEGORY_STYLE_TAG = new Map([
  [13, 'wod'],
  [15, 'blk'],
  [17, 'arm'],
  [19, 'gld'],
  [21, 'lth'],
  [23, 'sew'],
  [25, 'alc'],
  [27, 'cok'],
  [29, 'min'],
  [31, 'fel'],
  [99, 'fsh'],
]);

const CRAFT_STYLE_TAGS = new Set(['wod', 'blk', 'arm', 'gld', 'lth', 'sew', 'alc', 'cok']);
const GATHER_STYLE_TAGS = new Set(['min', 'fel']);
const SYMMETRIC_DUAL_TAGS = new Set(['clw', 'dgr', 'nin', 'chk', 'bld']);

export function isMonkGloveSub(modelMain, modelSub) {
  if (modelMain == null || modelSub == null) return false;
  const mainW = Number(BigInt(modelMain) & 65535n);
  const subId = Number(BigInt(modelSub) & 65535n);
  return mainW >= 1601 && mainW <= 1609 && subId >= 8800;
}

export function isScenePropSubTag(tag) {
  return Boolean(tag && SCENE_PROP_SUB_TAGS.has(tag));
}

export function isBowTag(tag) {
  return tag === '2bw';
}

export function isNinjaWeapon({jobCategory, classJob} = {}) {
  if (classJob === 30) return true;
  if (classJob === 29) return false;
  if (jobCategory === 91) return false;
  return jobCategory === 92 || jobCategory === 93;
}

export function resolveWeaponStyleFromRanges(motionRanges, {
  modelMain,
  modelSub,
  category,
  slot,
  jobCategory,
  classJob,
} = {}) {
  if (!motionRanges?.length || modelMain == null) return null;
  const isOffhand = slot === 2;
  const monkGlove = isMonkGloveSub(modelMain, modelSub);
  let mainTag = lookupWtdTag(motionRanges, modelMain) ?? 'emp';
  let subTag = 'emp';

  if (monkGlove) {
    mainTag = 'clw';
    subTag = 'clw';
  } else if (isOffhand && mainTag === 'sld') {
    mainTag = 'swd';
    subTag = 'sld';
  } else if (isOffhand && mainTag === 'emp' && OFFHAND_CATEGORY_STYLE_TAG.has(category)) {
    mainTag = OFFHAND_CATEGORY_STYLE_TAG.get(category);
    subTag = 'emp';
  } else if (modelSub != null && !monkGlove) {
    const rawSub = lookupWtdTag(motionRanges, modelSub);
    if (rawSub && rawSub !== 'emp' && !isScenePropSubTag(rawSub)) {
      subTag = rawSub;
    }
  }

  if (subTag === 'emp' && SYMMETRIC_DUAL_TAGS.has(mainTag)) {
    subTag = mainTag;
  } else if (mainTag === 'brs' && subTag === 'emp') {
    subTag = 'plt';
  }

  const baseStyle = `bt_${mainTag}_${subTag}`;
  const isNinja = mainTag === 'dgr' && isNinjaWeapon({jobCategory, classJob});
  const style = isNinja ? 'bt_nin_nin' : baseStyle;

  return {
    style,
    baseStyle,
    mainTag,
    subTag,
    isNinja,
    isViper: style === 'bt_bld_bld',
    isCrafter: CRAFT_STYLE_TAGS.has(mainTag),
    isGatherer: GATHER_STYLE_TAGS.has(mainTag),
    isFishing: mainTag === 'fsh',
    isOffhand,
  };
}

export async function resolveWeaponStyle(source, spec, {signal} = {}) {
  const ranges = await loadMotionWtd(source, signal);
  if (!ranges) return null;
  return resolveWeaponStyleFromRanges(ranges, {
    modelMain: spec.modelMain,
    modelSub: spec.modelSub,
    category: spec.category,
    slot: spec.slot,
    jobCategory: spec.jobCategory,
    classJob: spec.classJob,
  });
}

// ---- Pose definitions & PLT-backed motion resolution ----

export const STOWED_POSES = [
  {id: 'idle', label: '默认站姿', papRel: 'resident/idle', record: 'cbnm_id0'},
  {id: 'pose01', label: '站姿 1', papRel: 'emote/pose01_loop', record: 'cbem_pose01_2lp', introRel: 'emote/pose01_start', introRecord: 'cbem_pose01_1'},
  {id: 'pose02', label: '站姿 2', papRel: 'emote/pose02_loop', record: 'cbem_pose02_2lp', introRel: 'emote/pose02_start', introRecord: 'cbem_pose02_1'},
  {id: 'pose03', label: '站姿 3', papRel: 'emote/pose03_loop', record: 'cbem_pose03_2lp', introRel: 'emote/pose03_start', introRecord: 'cbem_pose03_1'},
  {id: 'pose04', label: '站姿 4', papRel: 'emote/pose04_loop', record: 'cbem_pose04_2lp', introRel: 'emote/pose04_start', introRecord: 'cbem_pose04_1'},
  {id: 'pose05', label: '站姿 5', papRel: 'emote/pose05_loop', record: 'cbem_pose05_2lp', introRel: 'emote/pose05_start', introRecord: 'cbem_pose05_1'},
  {id: 'pose06', label: '站姿 6', papRel: 'emote/pose06_loop', record: 'cbem_pose06_2lp', introRel: 'emote/pose06_start', introRecord: 'cbem_pose06_1'},
  {id: 'run', label: '奔跑', papRel: 'resident/move_a', record: 'cbnm_02f_lp0'},
  {id: 'walk', label: '走路', papRel: 'resident/move_a', record: 'cbnm_01f_lp0'},
];

const DRAWN_BASE_POSES = [
  {id: 'battle_idle', label: '战斗待机', papRel: 'resident/idle', record: 'cbbm_id0', atchState: 0, weaponRecords: ['cbbw_id0']},
  {id: 'b_pose01', label: '持武姿势', papRel: 'emote/b_pose01_loop', record: 'cbbm_pose01_2lp', introRel: 'emote/b_pose01_start', introRecord: 'cbbm_pose01_1', atchState: 0, weaponRecords: ['cbbw_id0']},
  {id: 'battle_run', label: '拔刀奔跑', papRel: 'resident/move_a', record: 'cbbm_02f_lp0', atchState: 0, weaponRecords: ['cbbw_id0']},
  {id: 'battle_walk', label: '拔刀走路', papRel: 'resident/move_a', record: 'cbbm_01f_lp0', atchState: 0, weaponRecords: ['cbbw_id0']},
  {id: 'battle_sprint', label: '拔刀冲刺', papRel: 'resident/move_a', record: 'cbbm_sprint_lp0', atchState: 0, weaponRecords: ['cbbw_id0']},
];

export function candidateDrawnPoses(styleInfo, {hasSceneSub = false} = {}) {
  const isDoHOrDoL = Boolean(styleInfo?.isCrafter || styleInfo?.isGatherer || styleInfo?.isFishing);
  const list = isDoHOrDoL
    ? DRAWN_BASE_POSES.filter(p => p.id !== 'b_pose01')
    : [...DRAWN_BASE_POSES];
  if (styleInfo?.isViper) {
    list.push({
      id: 'style1',
      label: '合剑架势',
      papRel: 'resident/style1',
      record: 'cbbm_id0_style1',
      atchState: 5,
      weaponRecords: ['cbbw_id0_style1', 'cbbw_id0'],
    });
  } else if (styleInfo?.isNinja) {
    list.push({
      id: 'style1',
      label: '忍术架势',
      papRel: 'resident/style1',
      record: 'cbbm_id0_style1',
      atchState: 0,
      weaponRecords: ['cbbw_id0'],
    });
  }
  if (styleInfo?.isCrafter) {
    list.push({
      id: 'work',
      label: '工作姿态',
      papRel: 'resident/craft',
      record: styleInfo.isOffhand ? 'cblm_id0_s_2lp' : 'cblm_id0_m_2lp',
      atchState: 0,
      weaponRecords: ['cblw_id0', 'cbbw_id0'],
      showSceneSub: !styleInfo.isOffhand && hasSceneSub,
    });
  } else if (styleInfo?.isGatherer) {
    list.push({
      id: 'work',
      label: '采集姿态',
      papRel: 'resident/gather',
      record: (styleInfo.style === 'bt_fel_emp' && styleInfo.isOffhand) ? 'cblm_id0_ps_2lp' : 'cblm_id0_pm_2lp',
      atchState: 0,
      weaponRecords: ['cblw_id0', 'cbbw_id0'],
    });
  } else if (styleInfo?.isFishing) {
    list.push({
      id: 'work',
      label: '垂钓姿态',
      papRel: 'resident/fishing',
      record: styleInfo.isOffhand ? 'cblm_swu_id0_hr_2lp' : (hasSceneSub ? 'cblm_id0_fsc' : 'cblm_id0_fs'),
      atchState: 0,
      weaponRecords: styleInfo.isOffhand ? ['cbbw_id0'] : ['cblw_id0_fs', 'cbbw_id0'],
      showSceneSub: !styleInfo.isOffhand && hasSceneSub,
    });
  }
  return list;
}

function actorPapPath(clade, style, papRel) {
  return `chara/human/${clade}/animation/a0001/${style}/${papRel}.pap`;
}

function actorSklbPath(clade) {
  return `chara/human/${clade}/skeleton/base/b0001/skl_${clade}b0001.sklb`;
}

async function resolveClipPath(source, plt, clade, style, fallbackStyle, papRel, signal) {
  const candidates = [];
  const push = (c, s) => {
    if (!c || !s) return;
    if (!candidates.some(([ec, es]) => ec === c && es === s)) candidates.push([c, s]);
  };

  if (plt) {
    const primary = plt.resolve(clade, style, papRel);
    if (primary) {
      push(primary.clade, primary.style);
    } else if (fallbackStyle && fallbackStyle !== style) {
      const fb = plt.resolve(clade, fallbackStyle, papRel);
      if (fb) push(fb.clade, fb.style);
    }
  }
  // Direct fallback (handles e.g. bt_nin_nin/resident/style1 which lives on c0101 outside PLT).
  push(clade, style);
  if (clade !== 'c0101') push('c0101', style);
  if (fallbackStyle && fallbackStyle !== style) {
    push(clade, fallbackStyle);
    if (clade !== 'c0101') push('c0101', fallbackStyle);
  }

  for (const [targetClade, targetStyle] of candidates) {
    const pap = actorPapPath(targetClade, targetStyle, papRel);
    const poseSklb = actorSklbPath(targetClade);
    if (!source?.exists) return {pap, poseSklb, clade: targetClade, style: targetStyle};
    const [hasPap, hasSklb] = await Promise.all([
      source.exists(pap, {signal}),
      source.exists(poseSklb, {signal}),
    ]);
    if (hasPap && hasSklb) {
      return {pap, poseSklb, clade: targetClade, style: targetStyle};
    }
  }
  return null;
}

export async function resolveWeaponMotion(source, modelRaw, {preferredRecords = ['cbbw_id0'], signal} = {}) {
  if (!source?.exists || modelRaw == null) return null;
  const w = Number(BigInt(modelRaw) & 65535n);
  if (w === 0) return null;
  const ws = pad4(w);
  const pap = `chara/weapon/w${ws}/animation/a0001/wp_common/resident/weapon.pap`;
  const sklb = `chara/weapon/w${ws}/skeleton/base/b0001/skl_w${ws}b0001.sklb`;
  const [hasPap, hasSklb] = await Promise.all([
    source.exists(pap, {signal}),
    source.exists(sklb, {signal}),
  ]);
  if (!hasPap || !hasSklb) return null;
  const records = await readPapRecordNames(source, pap, {signal});
  if (!records?.size) return null;
  const record = preferredRecords.find(name => records.has(name)) ?? null;
  return {
    pap,
    record,
    records,
    hasActiv: records.has('cbbw_activ'),
    hasDeact: records.has('cbbw_deact'),
  };
}

export async function resolveActorPose(source, clade, {
  style = 'bt_common',
  fallbackStyle = null,
  poseDef,
  includeIntro = true,
  signal,
} = {}) {
  if (!poseDef) return null;
  const plt = await loadPapLoadTable(source, signal);
  const main = await resolveClipPath(source, plt, clade, style, fallbackStyle, poseDef.papRel, signal);
  if (!main) return null;

  let intro = null;
  if (includeIntro && poseDef.introRel && poseDef.introRecord) {
    const resolvedIntro = await resolveClipPath(source, plt, clade, style, fallbackStyle, poseDef.introRel, signal);
    if (resolvedIntro) {
      intro = {
        pap: resolvedIntro.pap,
        poseSklb: resolvedIntro.poseSklb,
        record: poseDef.introRecord,
      };
    }
  }

  return {
    id: poseDef.id,
    label: poseDef.label,
    pap: main.pap,
    poseSklb: main.poseSklb,
    record: poseDef.record,
    style: main.style,
    clade: main.clade,
    atchState: poseDef.atchState ?? 1,
    weaponRecords: poseDef.weaponRecords ?? ['cbnw_id0'],
    showSceneSub: Boolean(poseDef.showSceneSub),
    ...(intro ? {intro} : {}),
  };
}

export async function listAvailableActorPoses(source, clade, {
  stance = 'stowed',
  styleInfo = null,
  hasSceneSub = false,
  signal,
} = {}) {
  if (stance === 'drawn') {
    if (!styleInfo) return [];
    const defs = candidateDrawnPoses(styleInfo, {hasSceneSub});
    const resolved = await Promise.all(defs.map(poseDef => resolveActorPose(source, clade, {
      style: styleInfo.style,
      fallbackStyle: styleInfo.baseStyle,
      poseDef,
      includeIntro: false,
      signal,
    })));
    return resolved.filter(Boolean).map(p => ({id: p.id, label: p.label, atchState: p.atchState, showSceneSub: p.showSceneSub}));
  }
  const resolved = await Promise.all(STOWED_POSES.map(poseDef => resolveActorPose(source, clade, {
    style: 'bt_common',
    poseDef,
    includeIntro: false,
    signal,
  })));
  return resolved.filter(Boolean).map(p => ({id: p.id, label: p.label, atchState: 1, showSceneSub: false}));
}

// GMP starts with a 64-bit presence map. Only populated blocks of 160
// eight-byte entries are stored, with the map occupying entry zero.
export function hasVisor(bytes, setId) {
  if (!setId || bytes.length < 8 || setId >= 64 * 160) return false;
  const bitmap = new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(0, true);
  const bit = 1n << BigInt(Math.floor(setId / 160));
  if (!(bitmap & bit)) return false;
  const before = bitmap & (bit - 1n);
  const rank = popcnt32(Number(before & 0xffffffffn)) + popcnt32(Number(before >> 32n));
  return Boolean(bytes[(rank * 160 + setId % 160) * 8] & 1);
}
