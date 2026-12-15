const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function buildSyntheticWtd(entries) {
  const buf = new ArrayBuffer(4 + entries.length * 8);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  view.setUint16(0, 1, true);
  view.setUint16(2, entries.length, true);
  entries.forEach(([start, tag], i) => {
    view.setUint32(4 + i * 8, start, true);
    const rev = [...tag].reverse();
    for (let k = 0; k < rev.length && k < 4; k++) {
      bytes[8 + i * 8 + k] = rev[k].charCodeAt(0);
    }
  });
  return bytes;
}

function buildSyntheticAtch(rows, stateCount = 6) {
  const strings = [];
  const strOffsets = new Map();
  let strCursor = 36 + 4 * rows.length + 32 * rows.length * stateCount;
  const intern = str => {
    if (!str) return 0;
    if (strOffsets.has(str)) return strOffsets.get(str);
    const off = strCursor;
    strOffsets.set(str, off);
    const enc = new TextEncoder().encode(`${str}\0`);
    strings.push({off, enc});
    strCursor += enc.length;
    return off;
  };
  for (const r of rows) {
    for (const s of r.states) {
      if (s?.bone) intern(s.bone);
    }
  }
  const buf = new ArrayBuffer(strCursor);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  view.setUint16(0, rows.length, true);
  view.setUint16(2, stateCount, true);
  const mirrorMaskOffset = 4 + 4 * rows.length;
  const start = 36 + 4 * rows.length;
  rows.forEach((r, i) => {
    const rev = [...r.tag].reverse();
    for (let k = 0; k < rev.length && k < 4; k++) {
      bytes[4 + i * 4 + k] = rev[k].charCodeAt(0);
    }
    if (r.mirrorBit) {
      const wordOff = mirrorMaskOffset + ((i >> 5) << 2);
      view.setUint32(wordOff, view.getUint32(wordOff, true) | (1 << (i & 31)), true);
    }
    for (let j = 0; j < stateCount; j++) {
      const st = r.states[j];
      if (!st) continue;
      const pos = start + 32 * (i * stateCount + j);
      view.setUint32(pos, intern(st.bone), true);
      view.setFloat32(pos + 4, st.scale, true);
      view.setFloat32(pos + 8, st.pos[0], true);
      view.setFloat32(pos + 12, st.pos[1], true);
      view.setFloat32(pos + 16, st.pos[2], true);
      view.setFloat32(pos + 20, st.rot[0], true);
      view.setFloat32(pos + 24, st.rot[1], true);
      view.setFloat32(pos + 28, st.rot[2], true);
    }
  });
  for (const {off, enc} of strings) bytes.set(enc, off);
  return bytes;
}

function buildSyntheticPlt({entries, skels, redirs}) {
  // Layout: header(16) + entries(12*u0) + skels(0xa8*u1) + redirs(8*u2) + styleStrs + papStrs
  const styleTable = new Map();
  const styleBufs = [];
  let styleCursor = 0;
  const internStyle = s => {
    if (styleTable.has(s)) return styleTable.get(s);
    const off = styleCursor;
    styleTable.set(s, off);
    const enc = new TextEncoder().encode(`${s}\0`);
    styleBufs.push(enc);
    styleCursor += enc.length;
    return off;
  };
  const papTable = new Map();
  const papBufs = [];
  let papCursor = 0;
  const internPap = s => {
    if (papTable.has(s)) return papTable.get(s);
    const off = papCursor;
    papTable.set(s, off);
    const enc = new TextEncoder().encode(`${s}\0`);
    papBufs.push(enc);
    papCursor += enc.length;
    return off;
  };
  for (const [st, pap] of entries) {
    internStyle(st);
    internPap(pap);
  }
  for (const r of redirs) internStyle(r.style);

  const skelStart = 16 + entries.length * 12;
  const redirStart = skelStart + skels.length * 0xa8;
  const styleStart = redirStart + redirs.length * 8;
  const papStart = styleStart + styleCursor;
  const total = papStart + papCursor;
  const buf = new ArrayBuffer(total);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  view.setUint16(0, entries.length, true);
  view.setUint16(2, skels.length, true);
  view.setUint32(4, redirs.length, true);
  view.setUint32(8, styleStart, true);
  view.setUint32(12, papStart, true);

  entries.forEach(([st, pap], i) => {
    const off = 16 + i * 12;
    view.setUint32(off, 0, true);
    view.setUint32(off + 4, internStyle(st), true);
    view.setUint32(off + 8, internPap(pap), true);
  });

  skels.forEach((sk, idx) => {
    const off = skelStart + idx * 0xa8;
    view.setUint32(off, sk.skelId, true);
    view.setUint16(off + 4, sk.aid ?? 1, true);
    view.setUint16(off + 6, sk.baseBlk ?? 0, true);
    for (const blk of sk.blocks ?? []) {
      const w32 = blk >>> 5;
      const bit32 = blk & 31;
      const wOff = off + 8 + w32 * 4;
      view.setUint32(wOff, view.getUint32(wOff, true) | (1 << bit32), true);
    }
  });

  redirs.forEach((r, i) => {
    const off = redirStart + i * 8;
    view.setUint32(off, r.skelId, true);
    view.setUint16(off + 4, r.aid ?? 1, true);
    view.setUint16(off + 6, internStyle(r.style), true);
  });

  let pos = styleStart;
  for (const enc of styleBufs) { bytes.set(enc, pos); pos += enc.length; }
  pos = papStart;
  for (const enc of papBufs) { bytes.set(enc, pos); pos += enc.length; }
  return bytes;
}

function buildSyntheticPap(names) {
  const infoOffset = 26;
  const total = infoOffset + names.length * 40;
  const buf = new ArrayBuffer(total);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  bytes.set([0x70, 0x61, 0x70, 0x20], 0); // "pap "
  view.setUint16(8, names.length, true);
  view.setUint32(14, infoOffset, true);
  names.forEach((name, i) => {
    const enc = new TextEncoder().encode(name);
    bytes.set(enc.subarray(0, 31), infoOffset + i * 40);
  });
  return bytes;
}

test('parseAtch reads mirror_mask, marks scale==0 as hidden, and applies exact XOR mirror transform', async () => {
  const {parseWtd, parseAtch, resolveAttachmentFromTables} = await import('../src/client/game-tables.js');
  const wtd = parseWtd(buildSyntheticWtd([
    [1801, 'dgr'],
    [2251, 'ksh'],
    [5061, 'csr'],
  ]));
  const atch = parseAtch(buildSyntheticAtch([
    {
      tag: 'dgr',
      mirrorBit: false,
      states: [
        {bone: 'n_buki_r', scale: 0.85, pos: [0.1, 0.2, 0.3], rot: [0.4, -0.5, 0.6]},
        {bone: 'j_buki_kosi_r', scale: 0.75, pos: [0.05, -0.1, 0.2], rot: [0.1, 0.2, 0.3]},
      ],
    },
    {
      tag: 'ksh',
      mirrorBit: true,
      states: [
        {bone: 'j_buki_kosi_l', scale: 0.75, pos: [0.1, 0.2, 0.3], rot: [0.4, 0.5, 0.6]},
        {bone: 'j_buki_kosi_l', scale: 0.75, pos: [0.1, 0.2, 0.3], rot: [0.4, 0.5, 0.6]},
      ],
    },
    {
      tag: 'csr',
      mirrorBit: false,
      states: [
        {bone: 'n_buki_r', scale: 0.82, pos: [0, 0, 0], rot: [0, 0, 0]},
        {bone: 'j_buki_kosi_l', scale: 0.0, pos: [0, 0, 0], rot: [0, 0, 0]},
      ],
    },
  ]));

  assert.equal(atch.get('dgr').mirrorBit, false);
  assert.equal(atch.get('ksh').mirrorBit, true);

  // Main hand dgr (slot 0, mirrorBit 0 -> mirror=false)
  const dgrMain = resolveAttachmentFromTables(wtd, atch, 1801n, {slotIndex: 0, state: 0});
  assert.equal(dgrMain.hidden, false);
  assert.equal(dgrMain.anchor, 'n_buki_r');
  assert.equal(dgrMain.mirror, false);
  assert.ok(Math.abs(dgrMain.offset[14] - 0.3) < 1e-6);

  // Offhand dgr (slot 1, mirrorBit 0 -> mirror=true: _r -> _l, -z, -rx, -ry)
  const dgrSub = resolveAttachmentFromTables(wtd, atch, 1801n, {slotIndex: 1, state: 0});
  assert.equal(dgrSub.hidden, false);
  assert.equal(dgrSub.anchor, 'n_buki_l');
  assert.equal(dgrSub.mirror, true);
  assert.ok(Math.abs(dgrSub.offset[12] - 0.1) < 1e-6);
  assert.ok(Math.abs(dgrSub.offset[13] - 0.2) < 1e-6);
  assert.ok(Math.abs(dgrSub.offset[14] - (-0.3)) < 1e-6);

  // Offhand ksh (slot 1, mirrorBit 1 -> mirror=false: stays j_buki_kosi_l, +z)
  const kshSub = resolveAttachmentFromTables(wtd, atch, 2251n, {slotIndex: 1, state: 0});
  assert.equal(kshSub.anchor, 'j_buki_kosi_l');
  assert.equal(kshSub.mirror, false);
  assert.ok(Math.abs(kshSub.offset[14] - 0.3) < 1e-6);

  // Stowed crafter offhand csr (scale=0 -> hidden: true, does not throw)
  const csrStowed = resolveAttachmentFromTables(wtd, atch, 5061n, {slotIndex: 1, state: 1});
  assert.equal(csrStowed.hidden, true);
  assert.equal(csrStowed.offset, null);
  const csrDrawn = resolveAttachmentFromTables(wtd, atch, 5061n, {slotIndex: 1, state: 0});
  assert.equal(csrDrawn.hidden, false);
  assert.equal(csrDrawn.anchor, 'n_buki_l');
});

test('parsePapLoadTable decodes sparse 4-entry-block rank/popcount redirections and wildcards', async () => {
  const {parsePapLoadTable} = await import('../src/client/game-tables.js');
  // Put entries in block 0 (indices 0..3) and block 35 (index 140, spans into bitmap word 1!)
  const entries = [];
  for (let i = 0; i < 144; i++) entries.push([`bt_pad_${i}`, 'resident/idle']);
  entries[1] = ['bt_2ff_emp', 'resident/idle'];
  entries[2] = ['bt_2ff_emp', 'emote/*'];
  entries[141] = ['bt_nin_nin', 'resident/move_a'];

  const redirs = [
    // block 0 (4 slots): slot 0..3
    {skelId: 1401, style: 'bt_pad_0'},
    {skelId: 101, style: 'bt_2ff_emp'}, // index 1 -> c0101
    {skelId: 801, style: 'bt_2ff_emp'}, // index 2 -> c0801
    {skelId: 1401, style: 'bt_pad_3'},
    // block 35 (4 slots): slot 4..7
    {skelId: 1401, style: 'bt_pad_140'},
    {skelId: 101, style: 'bt_nin_nin'}, // index 141 -> c0101
    {skelId: 1401, style: 'bt_pad_142'},
    {skelId: 1401, style: 'bt_pad_143'},
  ];

  const plt = parsePapLoadTable(buildSyntheticPlt({
    entries,
    skels: [{skelId: 1401, aid: 1, baseBlk: 0, blocks: [0, 35]}],
    redirs,
  }));

  assert.deepEqual(plt.resolve('c1401', 'bt_2ff_emp', 'resident/idle'), {
    clade: 'c0101', style: 'bt_2ff_emp', redirected: true,
  });
  assert.deepEqual(plt.resolve('c1401', 'bt_2ff_emp', 'emote/b_pose01_loop.pap'), {
    clade: 'c0801', style: 'bt_2ff_emp', redirected: true,
  });
  assert.deepEqual(plt.resolve('c1401', 'bt_nin_nin', 'resident/move_a'), {
    clade: 'c0101', style: 'bt_nin_nin', redirected: true,
  });
  assert.equal(plt.resolve('c1401', 'bt_nin_nin', 'emote/b_pose01_loop'), null);
});

test('parsePapRecordNames reads record names from PAP headers', async () => {
  const {parsePapRecordNames} = await import('../src/client/game-tables.js');
  const names = parsePapRecordNames(buildSyntheticPap(['cbnw_id0', 'cbbw_id0', 'cbbw_activ', 'cbbw_deact']));
  assert.deepEqual([...names], ['cbnw_id0', 'cbbw_id0', 'cbbw_activ', 'cbbw_deact']);
  assert.equal(parsePapRecordNames(new Uint8Array([1, 2, 3, 4])).size, 0);
});

test('resolveWeaponStyleFromRanges handles NIN vs ROG, Monk w16xx+e88xx, shields, and DoH/DoL offhands', async () => {
  const {parseMotionWtd, resolveWeaponStyleFromRanges} = await import('../src/client/game-tables.js');
  const ranges = parseMotionWtd(buildSyntheticWtd([
    [101, 'sld'],
    [201, 'swd'],
    [301, 'clw'],
    [1601, 'clw'],
    [1801, 'dgr'],
    [2201, '2kt'],
    [2251, 'emp'],
    [2701, '2ff'],
    [2901, 'brs'],
    [2951, 'plt'],
    [3001, 'bld'],
    [5001, 'wod'],
    [5061, 'emp'],
    [7201, 'fsh'],
    [7255, 'emp'],
    [8041, 'bld'],
  ]));

  // SGE #48190
  assert.equal(resolveWeaponStyleFromRanges(ranges, {modelMain: '8590592653', category: 109, slot: 13}).style, 'bt_2ff_emp');

  // NIN vs ROG
  const nin = resolveWeaponStyleFromRanges(ranges, {modelMain: '1801', modelSub: '1851', category: 84, slot: 13, jobCategory: 92});
  assert.equal(nin.style, 'bt_nin_nin');
  assert.equal(nin.baseStyle, 'bt_dgr_dgr');
  assert.equal(nin.isNinja, true);

  const rogNin = resolveWeaponStyleFromRanges(ranges, {modelMain: '1801', modelSub: '1851', category: 84, slot: 13, jobCategory: 93});
  assert.equal(rogNin.style, 'bt_nin_nin');

  const rogOnly = resolveWeaponStyleFromRanges(ranges, {modelMain: '1801', modelSub: '1851', category: 84, slot: 13, jobCategory: 91});
  assert.equal(rogOnly.style, 'bt_dgr_dgr');
  assert.equal(rogOnly.isNinja, false);

  // Monk glove-type fist weapon (#39921 w1601 + e8818) must NOT be polluted by w8041->bld!
  const mnkGlove = resolveWeaponStyleFromRanges(ranges, {modelMain: '8590526017', modelSub: '74354', category: 1, slot: 13});
  assert.equal(mnkGlove.style, 'bt_clw_clw');

  // Standalone shield (slot 2) -> bt_swd_sld
  assert.equal(resolveWeaponStyleFromRanges(ranges, {modelMain: '101', category: 11, slot: 2}).style, 'bt_swd_sld');

  // Crafter offhand tool (cat 13, slot 2, w5061 -> emp in motion.wtd) -> bt_wod_emp
  const crpSub = resolveWeaponStyleFromRanges(ranges, {modelMain: '5061', category: 13, slot: 2});
  assert.equal(crpSub.style, 'bt_wod_emp');
  assert.equal(crpSub.isCrafter, true);
  assert.equal(crpSub.isOffhand, true);

  // Fishing gig offhand (cat 99, slot 2, w7255 -> emp) -> bt_fsh_emp
  const gig = resolveWeaponStyleFromRanges(ranges, {modelMain: '7255', category: 99, slot: 2});
  assert.equal(gig.style, 'bt_fsh_emp');
  assert.equal(gig.isFishing, true);
  assert.equal(gig.isOffhand, true);

  // VPR & PCT
  assert.equal(resolveWeaponStyleFromRanges(ranges, {modelMain: '3001', modelSub: '3051', category: 110, slot: 13}).style, 'bt_bld_bld');
  assert.equal(resolveWeaponStyleFromRanges(ranges, {modelMain: '2901', modelSub: '2951', category: 111, slot: 13}).style, 'bt_brs_plt');
});

test('real FFXIV binary tables match verified #48190, mirror, and PLT rules', async t => {
  const candidates = [
    process.env.FFXIV_TABLES_DIR,
    '/tmp/weapon-stance-probe',
  ].filter(Boolean);
  const dir = candidates.find(d =>
    fs.existsSync(path.join(d, 'attach.wtd'))
    && fs.existsSync(path.join(d, 'motion.wtd'))
    && fs.existsSync(path.join(d, 'paploadtable.plt'))
    && fs.existsSync(path.join(d, 'c0101.atch'))
    && fs.existsSync(path.join(d, 'c1401.atch')),
  );
  if (!dir) {
    t.skip('real FFXIV binary tables not present on this host');
    return;
  }

  const {
    parseWtd,
    parseMotionWtd,
    parseAtch,
    parsePapLoadTable,
    resolveAttachmentFromTables,
    resolveWeaponStyleFromRanges,
  } = await import('../src/client/game-tables.js');

  const attachWtd = parseWtd(new Uint8Array(fs.readFileSync(path.join(dir, 'attach.wtd'))));
  const motionWtd = parseMotionWtd(new Uint8Array(fs.readFileSync(path.join(dir, 'motion.wtd'))));
  const plt = parsePapLoadTable(new Uint8Array(fs.readFileSync(path.join(dir, 'paploadtable.plt'))));
  const c0101 = parseAtch(new Uint8Array(fs.readFileSync(path.join(dir, 'c0101.atch'))));
  const c1401 = parseAtch(new Uint8Array(fs.readFileSync(path.join(dir, 'c1401.atch'))));

  // #48190 圣辉飞翼 (w2701b0010v02, modelMain = 8590592653) on c1401
  const sgeDrawn = resolveAttachmentFromTables(attachWtd, c1401, '8590592653', {slotIndex: 0, state: 0});
  assert.equal(sgeDrawn.tag, '2ff');
  assert.equal(sgeDrawn.anchor, 'n_throw');
  assert.equal(sgeDrawn.hidden, false);
  assert.ok(Math.abs(sgeDrawn.offset[0] - (-0.85)) < 1e-4);
  assert.ok(Math.abs(sgeDrawn.offset[5] - 0.85) < 1e-4);
  assert.ok(Math.abs(sgeDrawn.offset[10] - (-0.85)) < 1e-4);
  assert.ok(Math.abs(sgeDrawn.offset[13] - 1.374) < 1e-3);
  assert.ok(Math.abs(sgeDrawn.offset[14] - (-0.154)) < 1e-3);

  const sgeStowed = resolveAttachmentFromTables(attachWtd, c1401, '8590592653', {slotIndex: 0, state: 1});
  assert.equal(sgeStowed.anchor, 'j_buki_sebo_l');
  assert.ok(Math.abs(sgeStowed.offset[12] - 0.048) < 1e-3);

  // Verify exclusive offhand tags have mirrorBit=true and symmetric tags have mirrorBit=false on both c0101 and c1401
  for (const tag of ['bag', 'bl2', 'bll', 'crd', 'fha', 'ksh', 'nph', 'orb', 'plt', 'qvr', 'sic', 'sld']) {
    assert.equal(c0101.get(tag)?.mirrorBit, true, `c0101 ${tag}`);
    assert.equal(c1401.get(tag)?.mirrorBit, true, `c1401 ${tag}`);
  }
  for (const tag of ['2ff', 'clw', 'cls', 'clg', 'dgr', 'chk', '2bw', '2kt', 'bld']) {
    assert.equal(c0101.get(tag)?.mirrorBit, false, `c0101 ${tag}`);
    assert.equal(c1401.get(tag)?.mirrorBit, false, `c1401 ${tag}`);
  }

  // Verify symmetric dgr offhand mirrors _r -> _l, while exclusive ksh does not
  const dgrMain = resolveAttachmentFromTables(attachWtd, c1401, '1801', {slotIndex: 0, state: 0});
  const dgrOff = resolveAttachmentFromTables(attachWtd, c1401, '1851', {slotIndex: 1, state: 0});
  assert.equal(dgrMain.anchor, 'n_buki_r');
  assert.equal(dgrOff.anchor, 'n_buki_l');

  const kshOff = resolveAttachmentFromTables(attachWtd, c1401, '2251', {slotIndex: 1, state: 0});
  assert.equal(kshOff.anchor, 'j_buki_kosi_l');
  assert.equal(kshOff.mirror, false);

  // Verify crafter offhand csr is hidden in stowed state[1] and visible in drawn state[0]
  const csrStowed = resolveAttachmentFromTables(attachWtd, c1401, '5061', {slotIndex: 1, state: 1});
  const csrDrawn = resolveAttachmentFromTables(attachWtd, c1401, '5061', {slotIndex: 1, state: 0});
  assert.equal(csrStowed.hidden, true);
  assert.equal(csrDrawn.hidden, false);
  assert.equal(csrDrawn.anchor, 'n_buki_l');

  // Verify PLT two-level redirections on real paploadtable.plt
  assert.deepEqual(plt.resolve('c1401', 'bt_2ff_emp', 'resident/idle'), {clade: 'c0101', style: 'bt_2ff_emp', redirected: true});
  assert.deepEqual(plt.resolve('c1401', 'bt_2ff_emp', 'emote/b_pose01_loop'), {clade: 'c0801', style: 'bt_2ff_emp', redirected: true});
  assert.deepEqual(plt.resolve('c1401', 'bt_2ff_emp', 'resident/move_a'), {clade: 'c0101', style: 'bt_2ff_emp', redirected: true});
  assert.deepEqual(plt.resolve('c1401', 'bt_nin_nin', 'resident/move_a'), {clade: 'c0101', style: 'bt_nin_nin', redirected: true});
  assert.deepEqual(plt.resolve('c1401', 'bt_dgr_dgr', 'resident/move_a'), {clade: 'c0101', style: 'bt_swd_sld', redirected: true});
  assert.deepEqual(plt.resolve('c1401', 'bt_bld_bld', 'resident/style1'), {clade: 'c0101', style: 'bt_bld_bld', redirected: true});
  assert.deepEqual(plt.resolve('c1401', 'bt_2st_emp', 'emote/b_pose01_loop'), {clade: 'c0801', style: 'bt_2st_emp', redirected: true});
  assert.deepEqual(plt.resolve('c0101', 'bt_2st_emp', 'emote/b_pose01_loop'), {clade: 'c0101', style: 'bt_stf_sld', redirected: true});
  assert.deepEqual(plt.resolve('c1401', 'bt_common', 'emote/pose01_loop'), {clade: 'c1401', style: 'bt_common', redirected: false});

  // Verify style resolution with real motion.wtd
  assert.equal(resolveWeaponStyleFromRanges(motionWtd, {modelMain: '8590592653', category: 109, slot: 13}).style, 'bt_2ff_emp');
  assert.equal(resolveWeaponStyleFromRanges(motionWtd, {modelMain: '8590526017', modelSub: '74354', category: 1, slot: 13}).style, 'bt_clw_clw');
});
