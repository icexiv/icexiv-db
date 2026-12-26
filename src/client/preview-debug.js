// Diagnostics, VFS file tracking, model spec decoding, and browser/WebGPU environment inspection
// for the IceXIV DB 3D preview component.
import {normalizeVfsPath} from './vfs-source.js';
import {equipmentPiece, equipmentMdlPath} from './equipment-model.js';
import {
  RACES,
  charaModelPath,
  unpackWeaponModel,
  usesActor,
  weaponMdlPath,
} from './preview-scene-builder.js';

export const FILE_CATEGORIES = [
  {id: 'all', label: '全部'},
  {id: 'model', label: '模型'},
  {id: 'material', label: '材质/着色'},
  {id: 'texture', label: '贴图'},
  {id: 'anim', label: '骨骼/动画'},
  {id: 'vfx', label: '特效/时间轴'},
  {id: 'table', label: '表/元数据'},
];

const EXT_INFO = {
  mdl: {badge: 'MDL', category: 'model', categoryLabel: '模型'},
  sgb: {badge: 'SGB', category: 'model', categoryLabel: '场景包'},
  mtrl: {badge: 'MTRL', category: 'material', categoryLabel: '材质'},
  shpk: {badge: 'SHPK', category: 'material', categoryLabel: '着色器包'},
  imc: {badge: 'IMC', category: 'material', categoryLabel: '变体表'},
  tex: {badge: 'TEX', category: 'texture', categoryLabel: '贴图'},
  atex: {badge: 'ATEX', category: 'texture', categoryLabel: '特效贴图'},
  sklb: {badge: 'SKLB', category: 'anim', categoryLabel: '骨架'},
  pap: {badge: 'PAP', category: 'anim', categoryLabel: '动画'},
  est: {badge: 'EST', category: 'anim', categoryLabel: '额外骨骼表'},
  eid: {badge: 'EID', category: 'anim', categoryLabel: '挂点表'},
  avfx: {badge: 'AVFX', category: 'vfx', categoryLabel: '视觉特效'},
  tmb: {badge: 'TMB', category: 'vfx', categoryLabel: '动作时间轴'},
  scd: {badge: 'SCD', category: 'vfx', categoryLabel: '音频'},
  cmp: {badge: 'CMP', category: 'table', categoryLabel: '捏脸色板'},
  eqp: {badge: 'EQP', category: 'table', categoryLabel: '装备参数'},
  eqdp: {badge: 'EQDP', category: 'table', categoryLabel: '种族装备表'},
  gmp: {badge: 'GMP', category: 'table', categoryLabel: '面罩参数'},
  wtd: {badge: 'WTD', category: 'table', categoryLabel: '武器类型表'},
  atch: {badge: 'ATCH', category: 'table', categoryLabel: '握持偏移表'},
  plt: {badge: 'PLT', category: 'table', categoryLabel: '动作重定向表'},
  json: {badge: 'JSON', category: 'table', categoryLabel: '元数据'},
};

const KIND_LABELS = {
  equipment: '防具 / 首饰 (equipment)',
  outfit: '幻化套装 (outfit)',
  weapon: '武器 / 盾牌 (weapon)',
  heldProp: '手持道具 (heldProp)',
  facewear: '面部配饰 (facewear)',
  mount: '坐骑 (mount)',
  companion: '宠物 (companion)',
  ornament: '时尚配饰 (ornament)',
  barding: '陆行鸟装甲 (barding)',
  indoor: '室内家具 (indoor)',
  outdoor: '室外庭具 (outdoor)',
  customize: '人物外观 (customize)',
  emote: '情感动作 (emote)',
  npc: 'NPC 外观 (npc)',
};

const EQUIP_SLOT_LABELS = {
  1: '主手武器 (1)',
  2: '副手盾/武 (2)',
  3: '头部防具 (3 · met)',
  4: '身体防具 (4 · top)',
  5: '手部防具 (5 · glv)',
  7: '腿部防具 (7 · dwn)',
  8: '脚部防具 (8 · sho)',
  9: '耳饰 (9 · ear)',
  10: '颈饰 (10 · nek)',
  11: '腕饰 (11 · wrs)',
  12: '右戒 / 戒指 (12 · rir)',
  13: '双手武器 (13)',
  15: '头身连体 (15 · top)',
  16: '身手腿脚连体 (16 · top)',
  17: '灵魂水晶 (17)',
  18: '腿脚连体 (18 · dwn)',
  19: '全身连体 (19 · top)',
  20: '身手连体 (20 · top)',
  21: '身腿脚连体 (21 · top)',
  22: '身手腿连体 (22 · top)',
  23: '头身手腿脚 (23 · top)',
  24: '左戒 (24 · ril)',
  100: '面部配饰 (100 · facewear)',
};

export const KEY_WEBGPU_FEATURES = [
  {id: 'texture-compression-bc', label: 'BC1–BC7 桌面纹理压缩'},
  {id: 'texture-compression-etc2', label: 'ETC2 移动纹理压缩'},
  {id: 'texture-compression-astc', label: 'ASTC 移动纹理压缩'},
  {id: 'shader-f16', label: 'WGSL FP16'},
  {id: 'float32-filterable', label: 'FP32 线性采样'},
  {id: 'rg11b10ufloat-renderable', label: 'RG11B10F 渲染目标'},
  {id: 'dual-source-blending', label: '双源混合'},
];

export const ISSUE_CATEGORIES = [
  {id: 'model', label: '模型', hint: '网格穿模、材质贴图、挂点错位等'},
  {id: 'dye', label: '染色', hint: '染色通道、色差、高光/材质染色表现异常等'},
  {id: 'vfx', label: '特效', hint: '武器光效、AVFX 粒子、贴花、色调等'},
  {id: 'animation', label: '动作', hint: '骨骼动画、表情、骑乘姿态、时间轴等'},
  {id: 'performance', label: '性能', hint: '帧率卡顿、加载或编译慢、显存占用等'},
  {id: 'feature', label: '功能', hint: '预览器控件交互异常或功能改进建议'},
  {id: 'other', label: '其它', hint: '无法加载、渲染报错或其它问题'},
];

export const MAX_REPORT_IMAGES = 3;

const pad4 = n => String(Number(n) || 0).padStart(4, '0');

export function classifyGameFile(rawPath) {
  const path = normalizeVfsPath(rawPath);
  const dot = path.lastIndexOf('.');
  const slash = path.lastIndexOf('/');
  const ext = dot > slash ? path.slice(dot + 1) : '';
  const info = EXT_INFO[ext];
  if (info) return {ext, ...info};
  return {
    ext,
    badge: (ext ? ext.slice(0, 5).toUpperCase() : 'FILE'),
    category: 'table',
    categoryLabel: '其他',
  };
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 2 : 1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function extractSceneUnits(scene, selection = {}) {
  if (!scene || !Array.isArray(scene.entities)) return [];
  const units = [];
  const wornByParent = new Map();
  const wornChildren = new Set();

  for (const edge of scene.attachments ?? []) {
    if (edge?.kind === 'wear' && edge.parent && edge.child) {
      wornChildren.add(edge.child);
      if (!wornByParent.has(edge.parent)) wornByParent.set(edge.parent, []);
      const childNode = scene.entities.find(e => e.id === edge.child);
      if (childNode) wornByParent.get(edge.parent).push(childNode.asset);
    }
  }

  const activeActionId = selection?.action ?? scene.initial?.action ?? null;
  if (activeActionId != null) {
    const act = (scene.actions ?? []).find(a => a.id === activeActionId);
    if (act?.program?.entry) {
      const root = normalizeVfsPath(act.program.entry);
      units.push({
        id: act.id,
        kind: 'action',
        root,
        unitKey: JSON.stringify(['action', act.id, root, act.program.effects ?? [], act.preview ?? null]),
      });
    }
  }

  for (const entity of scene.entities) {
    if (wornChildren.has(entity.id)) continue;
    let asset = entity.asset;
    if (Array.isArray(entity.variants) && entity.variants.length) {
      const wanted = selection?.variants?.[entity.id] ?? selection?.part ?? entity.variants[0].id;
      asset = (entity.variants.find(v => v.id === wanted) ?? entity.variants[0])?.asset;
    }
    if (!asset?.kind) continue;
    if (asset.kind === 'actor' && asset.sklb) {
      const root = normalizeVfsPath(asset.sklb);
      const worn = wornByParent.get(entity.id) ?? [];
      units.push({
        id: entity.id,
        kind: 'actor',
        root,
        unitKey: JSON.stringify(['actor', asset, worn, entity.motion ?? null]),
      });
    } else if (asset.model) {
      const root = normalizeVfsPath(asset.model);
      units.push({
        id: entity.id,
        kind: asset.kind,
        root,
        unitKey: JSON.stringify(['entity', asset, entity.motion ?? null]),
      });
    }
  }

  return units;
}

export function expectedAuxEntries(spec, state, {actors = {}} = {}) {
  const entries = [];
  if (!spec) return entries;
  if (usesActor(spec.kind)) {
    entries.push({path: '_actors.json', scope: 'meta'});
  }
  if (spec.kind === 'mount' && spec.itemId != null) {
    entries.push({path: `_mounts/${spec.itemId}.json`, scope: 'meta'});
    const forms = spec.forms ?? [{target: spec.target, modelChara: spec.modelChara}];
    const mc = forms[state?.subIndex ?? 0]?.modelChara ?? spec.modelChara;
    if (Array.isArray(mc)) {
      const [t, m, b] = mc;
      const kind = t === 2 ? 'demihuman' : 'monster';
      const id = (t === 2 ? 'd' : 'm') + pad4(m);
      for (const body of [...new Set([b || 1, 1])]) {
        entries.push({
          path: `chara/${kind}/${id}/animation/a${pad4(body)}/bt_common/resident/mount.pap`,
          scope: 'item',
        });
      }
    }
  }
  if (spec.kind === 'emote') {
    const emoteId = spec.emote ?? spec.emotes?.[0]?.emote;
    if (emoteId != null) {
      entries.push({path: `_emotes/${emoteId}.json`, scope: 'meta'});
    }
  }
  if ((spec.kind === 'weapon' || spec.kind === 'heldProp') && state?.mode === 'actor') {
    entries.push({path: 'chara/xls/weapontype/attach.wtd', scope: 'table'});
    const baseActor = actors[`${state.race}-${state.gender}`];
    const clade = baseActor?.sklb?.split('/')?.[2];
    if (clade) {
      entries.push({path: `chara/xls/attachoffset/${normalizeVfsPath(clade)}.atch`, scope: 'table'});
    }
  }
  return entries;
}

export function createPreviewDebugTracker(baseSource) {
  const allRecords = new Map();
  const unitCache = new Map();
  const pendingByRoot = new Map();
  const pendingUnscoped = new Map();
  const decoder = new TextDecoder();

  function recordFile(rawPath, fields, root) {
    const path = normalizeVfsPath(rawPath);
    const cls = classifyGameFile(path);
    const prev = allRecords.get(path);
    const rec = {
      path,
      ...cls,
      status: fields.status,
      sha256: fields.sha256 ?? prev?.sha256 ?? null,
      bytes: fields.bytes ?? prev?.bytes ?? 0,
      cacheHit: Boolean(fields.cacheHit),
      durationMs: fields.durationMs ?? prev?.durationMs ?? 0,
      blobUrl: (fields.sha256 ?? prev?.sha256) ? (baseSource.blobUrl?.(fields.sha256 ?? prev?.sha256) ?? null) : null,
      error: fields.error ?? null,
    };
    allRecords.set(path, rec);
    if (root) {
      const r = normalizeVfsPath(root);
      if (!pendingByRoot.has(r)) pendingByRoot.set(r, new Map());
      pendingByRoot.get(r).set(path, rec);
    } else {
      pendingUnscoped.set(path, rec);
    }
    return rec;
  }

  async function read(rawPath, options = {}) {
    const t0 = performance.now();
    const {signal, root} = options;
    let sha;
    try {
      sha = await baseSource.lookup(rawPath, {signal});
    } catch (err) {
      if (!signal?.aborted) {
        recordFile(rawPath, {status: 'error', sha256: null, bytes: 0, cacheHit: false, durationMs: performance.now() - t0, error: err?.message ?? String(err)}, root);
      }
      throw err;
    }
    if (!sha) {
      recordFile(rawPath, {status: 'absent', sha256: null, bytes: 0, cacheHit: false, durationMs: performance.now() - t0}, root);
      throw new DOMException(`VFS 缺少 ${rawPath}`, 'NotFoundError');
    }
    const wasCached = Boolean(baseSource.hasBlob?.(sha));
    try {
      const bytes = await baseSource.read(rawPath, {signal});
      recordFile(rawPath, {
        status: 'loaded',
        sha256: sha,
        bytes: bytes.byteLength,
        cacheHit: wasCached,
        durationMs: performance.now() - t0,
      }, root);
      return bytes;
    } catch (err) {
      if (!signal?.aborted) {
        recordFile(rawPath, {status: 'error', sha256: sha, bytes: 0, cacheHit: wasCached, durationMs: performance.now() - t0, error: err?.message ?? String(err)}, root);
      }
      throw err;
    }
  }

  async function exists(rawPath, options = {}) {
    const t0 = performance.now();
    const {signal, root} = options;
    const sha = await baseSource.lookup(rawPath, {signal});
    if (!sha) {
      recordFile(rawPath, {status: 'absent', sha256: null, bytes: 0, cacheHit: false, durationMs: performance.now() - t0}, root);
      return false;
    }
    if (!allRecords.has(normalizeVfsPath(rawPath))) {
      recordFile(rawPath, {status: 'probed', sha256: sha, bytes: 0, cacheHit: Boolean(baseSource.hasBlob?.(sha)), durationMs: performance.now() - t0}, root);
    }
    return true;
  }

  async function readJson(rawPath, options = {}) {
    const bytes = await read(rawPath, options);
    return JSON.parse(decoder.decode(bytes));
  }

  function snapshotScene(scene, selection = {}, context = {}) {
    const units = extractSceneUnits(scene, selection);
    const matchedRoots = new Set();
    const merged = new Map();

    const addEntry = (rec, scope) => {
      if (!rec || rec.status === 'probed') return;
      const existing = merged.get(rec.path);
      if (existing) {
        if (scope && !existing.scopes.includes(scope)) existing.scopes.push(scope);
        return;
      }
      const latest = allRecords.get(rec.path) ?? rec;
      merged.set(rec.path, {
        ...latest,
        cacheHit: rec.cacheHit,
        scopes: scope ? [scope] : [],
      });
    };

    for (const unit of units) {
      matchedRoots.add(unit.root);
      const fresh = pendingByRoot.get(unit.root);
      if (fresh && fresh.size > 0) {
        unitCache.set(unit.unitKey, new Map(fresh));
        for (const rec of fresh.values()) addEntry(rec, unit.id);
      } else {
        const cached = unitCache.get(unit.unitKey);
        if (cached) {
          for (const rec of cached.values()) addEntry({...rec, cacheHit: true}, unit.id);
        }
      }
    }

    // Include any reads from roots not matched above so nothing is ever lost
    for (const [root, map] of pendingByRoot) {
      if (matchedRoots.has(root)) continue;
      for (const rec of map.values()) addEntry(rec, 'scene');
    }

    // Include auxiliary metadata & table files relevant to this scene
    for (const {path, scope} of expectedAuxEntries(context.spec, context.state, {actors: context.actors})) {
      const rec = allRecords.get(normalizeVfsPath(path));
      if (rec) addEntry(rec, scope);
    }

    pendingByRoot.clear();
    pendingUnscoped.clear();

    const loaded = [];
    const absent = [];
    const failed = [];
    let totalBytes = 0;
    let networkCount = 0;
    let cacheHitCount = 0;
    const byCategory = {all: 0, model: 0, material: 0, texture: 0, anim: 0, vfx: 0, table: 0};

    const sorted = [...merged.values()].sort((a, b) => a.path.localeCompare(b.path));
    for (const item of sorted) {
      if (item.status === 'loaded') {
        loaded.push(item);
        totalBytes += item.bytes;
        if (item.cacheHit) cacheHitCount++;
        else networkCount++;
        byCategory.all++;
        byCategory[item.category] = (byCategory[item.category] ?? 0) + 1;
      } else if (item.status === 'absent') {
        absent.push(item);
      } else if (item.status === 'error') {
        failed.push(item);
      }
    }

    return {
      loaded,
      absent,
      failed,
      totalBytes,
      networkCount,
      cacheHitCount,
      byCategory,
    };
  }

  const source = {
    get vfsRoot() { return baseSource.vfsRoot; },
    get manifestMeta() { return baseSource.manifestMeta; },
    manifest: opts => baseSource.manifest(opts),
    identityFor: root => baseSource.identityFor?.(root),
    hasBlob: sha => baseSource.hasBlob?.(sha) ?? false,
    blobUrl: sha => baseSource.blobUrl?.(sha) ?? null,
    stats: () => baseSource.stats?.() ?? null,
    lookup: (p, opts) => baseSource.lookup(p, opts),
    exists,
    read,
    readJson,
  };

  return {
    source,
    allRecords,
    hasPendingReads: () => pendingByRoot.size > 0 || pendingUnscoped.size > 0,
    snapshotScene,
  };
}

function unpackEquipmentModel(raw) {
  const v = BigInt(raw || 0);
  return {
    id: Number(v & 65535n),
    variant: Number((v >> 16n) & 65535n),
  };
}

export function describeModelSpec(spec, state, {stains = {}, actors = {}, mountMeta = null} = {}) {
  if (!spec) return [];
  const rows = [];
  if (spec.itemId != null) rows.push({label: '物品 ID', value: `#${spec.itemId}`, mono: true});
  rows.push({label: '预览类型', value: KIND_LABELS[spec.kind] ?? spec.kind});

  if (spec.kind === 'outfit') {
    rows.push({label: '套装成员', value: spec.members.map(member => `${member.name} #${member.itemId}`).join('、')});
  } else if (spec.kind === 'equipment') {
    const {id, variant} = unpackEquipmentModel(spec.modelMain);
    const acc = [9, 10, 11, 12].includes(spec.slot);
    const prefix = acc ? 'a' : 'e';
    rows.push({label: '装备槽位', value: EQUIP_SLOT_LABELS[spec.slot] ?? `Slot ${spec.slot}`});
    rows.push({label: '模型编号', value: `${prefix}${pad4(id)} · v${pad4(variant)} (raw: ${spec.modelMain})`, mono: true});
    rows.push({label: '默认入口 MDL', value: equipmentMdlPath(equipmentPiece(spec, [0, 0]), 101), mono: true});
  } else if (spec.kind === 'facewear') {
    const {id, variant} = unpackEquipmentModel(spec.model);
    rows.push({label: '配饰参数', value: `Glasses #${spec.glasses ?? '?'} · Style ${spec.style ?? '?'}`, mono: true});
    rows.push({label: '模型编号', value: `e${pad4(id)} · v${pad4(variant)} (raw: ${spec.model})`, mono: true});
    rows.push({label: '默认入口 MDL', value: equipmentMdlPath(equipmentPiece(spec, [0, 0]), 101), mono: true});
  } else if (spec.kind === 'weapon' || spec.kind === 'heldProp') {
    if (spec.slot != null) {
      rows.push({label: '装备槽位', value: EQUIP_SLOT_LABELS[spec.slot] ?? `Slot ${spec.slot}`});
    }
    const m1 = unpackWeaponModel(spec.modelMain);
    rows.push({
      label: spec.modelSub ? '主模型 (Main)' : '武器模型',
      value: `w${pad4(m1.w)} · b${pad4(m1.b)} · v${pad4(m1.variant)} (raw: ${spec.modelMain})`,
      mono: true,
    });
    rows.push({label: '主件入口 MDL', value: weaponMdlPath(spec.modelMain), mono: true});
    if (spec.modelSub) {
      const m2 = unpackWeaponModel(spec.modelSub);
      rows.push({
        label: '副模型 (Sub)',
        value: `w${pad4(m2.w)} · b${pad4(m2.b)} · v${pad4(m2.variant)} (raw: ${spec.modelSub})`,
        mono: true,
      });
      rows.push({label: '副件入口 MDL', value: weaponMdlPath(spec.modelSub), mono: true});
    }
  } else if (spec.kind === 'mount' || spec.kind === 'companion' || spec.kind === 'ornament') {
    if (spec.target != null) rows.push({label: '目标表行号', value: `#${spec.target}`, mono: true});
    const forms = spec.forms ?? [{target: spec.target, modelChara: spec.modelChara}];
    const mc = forms[state?.subIndex ?? 0]?.modelChara ?? spec.modelChara;
    if (Array.isArray(mc)) {
      const [t, m, b, v] = mc;
      const typeDesc = t === 2 ? `Demihuman (2) · d${pad4(m)} e${pad4(b)} v${pad4(v || 1)}` : `Monster (${t}) · m${pad4(m)} b${pad4(b)} v${pad4(v || 1)}`;
      rows.push({label: 'ModelChara', value: `${typeDesc} [${mc.join(', ')}]`, mono: true});
      rows.push({label: '入口 MDL', value: charaModelPath(mc), mono: true});
    }
    if (forms.length > 1) rows.push({label: '可选形态数', value: `${forms.length} 种形态 (当前 #${(state?.subIndex ?? 0) + 1})`});
    if (mountMeta?.seats?.length) {
      rows.push({label: '骑乘座位', value: `${mountMeta.capacity ?? mountMeta.seats.length} 座 · 挂点 ${mountMeta.seats[0]?.anchor ?? '?'}`});
    }
  } else if (spec.kind === 'barding') {
    if (spec.target != null) rows.push({label: 'BuddyEquip 行号', value: `#${spec.target}`, mono: true});
    if (Array.isArray(spec.parts)) {
      const unpack = raw => `e${pad4((Number(raw) & 65535) || 1)}·v${pad4(((Number(raw) >> 16) & 65535) || 1)}`;
      const [met, top, sho] = spec.parts;
      rows.push({label: '头 / 身 / 脚部件', value: `头 ${unpack(met)} · 身 ${unpack(top)} · 脚 ${unpack(sho)}`, mono: true});
    }
  } else if (spec.kind === 'indoor' || spec.kind === 'outdoor') {
    const keys = spec.housingKeys ?? [spec.housingKey];
    const mkey = keys[state?.subIndex ?? 0] ?? keys[0];
    const prefix = spec.kind === 'indoor' ? 'fun' : 'gar';
    rows.push({label: 'HousingKey', value: keys.length > 1 ? `${mkey} (共 ${keys.length} 个: ${keys.join(', ')})` : `#${mkey}`, mono: true});
    rows.push({
      label: '入口 SGB',
      value: `bgcommon/hou/${spec.kind}/general/${pad4(mkey)}/asset/${prefix}_b0_m${pad4(mkey)}.sgb`,
      mono: true,
    });
  } else if (spec.kind === 'customize') {
    if (spec.customize != null) rows.push({label: 'CharaMakeCustomize', value: `#${spec.customize}`, mono: true});
    rows.push({
      label: '外观特征',
      value: `${spec.featureKind === 'facepaint' ? '面妆 (facepaint)' : '发型 (hairstyle)'} · FeatureID #${spec.featureId}`,
      mono: true,
    });
  } else if (spec.kind === 'emote') {
    if (spec.emote != null) rows.push({label: 'Emote 行号', value: `#${spec.emote}`, mono: true});
    if (Array.isArray(spec.timelines) && spec.timelines.length) {
      rows.push({
        label: 'ActionTimeline',
        value: spec.timelines.map(([id, key]) => `#${id} → ${key}`).join('；'),
        mono: true,
      });
    }
  } else if (spec.kind === 'npc') {
    if (spec.npcId != null) rows.push({label: 'NPC ID', value: `#${spec.npcId}`, mono: true});
    rows.push({label: 'NPC 模型类型', value: spec.npcKind === 'humanoid' ? '人形角色 (Customize)' : 'ModelChara (怪物/亚人)'});
    if (spec.npcKind === 'humanoid' && Array.isArray(spec.customize)) {
      rows.push({
        label: '外观字节',
        value: `Race ${spec.customize[0]} · Tribe ${spec.customize[4]} · Gender ${spec.customize[1]} · Face ${spec.customize[5]} · Hair ${spec.customize[6]}`,
        mono: true,
      });
      if (spec.equipment?.length) {
        rows.push({label: '穿戴槽位', value: `${spec.equipment.length} 件装备${spec.mainHand || spec.offHand ? ' + 武器' : ''}`});
      }
    } else if (Array.isArray(spec.modelChara)) {
      const [t, m, b, v] = spec.modelChara;
      rows.push({label: 'ModelChara', value: `Type ${t} · m${pad4(m)} / b${pad4(b)} / v${pad4(v || 1)}`, mono: true});
      rows.push({label: '入口 MDL', value: charaModelPath(spec.modelChara), mono: true});
    }
  }

  if (spec.dyeCount > 0) {
    const activeDyes = (state?.stainIds ?? [0, 0]).slice(0, Math.min(2, spec.dyeCount)).map((sid, idx) => {
      if (!sid) return `通道${idx + 1}: 原色`;
      const info = stains[String(sid)];
      return `通道${idx + 1}: #${sid} ${info?.name ?? ''} (${info?.color ?? ''})`.trim();
    });
    rows.push({label: `染色 (${spec.dyeCount} 通道)`, value: activeDyes.join(' · ')});
  }

  if (state?.mode === 'actor') {
    const actorKey = `${state.race}-${state.gender}`;
    const raceLabel = RACES.find(([id]) => id === state.race)?.[1] ?? state.race;
    const genderLabel = state.gender === 1 ? '女' : '男';
    const baseActor = actors[actorKey];
    const clade = baseActor?.sklb?.split('/')?.[2] ?? '?';
    rows.push({
      label: '当前角色底模',
      value: `${raceLabel} ${genderLabel} (${actorKey} · ${clade})`,
      mono: true,
    });
  }

  return rows;
}

export function summarizeUserAgent(ua = '', uaData = null) {
  let browser = '';
  if (uaData?.brands?.length) {
    const meaningful = uaData.brands.find(b => !/Not.?A.?Brand|Chromium/i.test(b.brand))
      ?? uaData.brands.find(b => /Chromium/i.test(b.brand));
    if (meaningful) browser = `${meaningful.brand} ${meaningful.version}`;
  }
  if (!browser && ua) {
    const matchers = [
      [/Edg\/([\d.]+)/, 'Edge'],
      [/OPR\/([\d.]+)/, 'Opera'],
      [/Chrome\/([\d.]+)/, 'Chrome'],
      [/Firefox\/([\d.]+)/, 'Firefox'],
      [/Version\/([\d.]+).*Safari\//, 'Safari'],
    ];
    for (const [re, name] of matchers) {
      const m = ua.match(re);
      if (m) {
        browser = `${name} ${m[1].split('.')[0]}`;
        break;
      }
    }
  }
  let os = uaData?.platform || '';
  if (!os && ua) {
    if (/Windows NT/i.test(ua)) os = 'Windows';
    else if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Mac OS X/i.test(ua)) os = 'macOS';
    else if (/Linux/i.test(ua)) os = 'Linux';
  }
  const arch = [uaData?.architecture, uaData?.bitness ? `${uaData.bitness}-bit` : ''].filter(Boolean).join(' ');
  const osFull = [os, arch].filter(Boolean).join(' ');
  return [browser || '未知浏览器', osFull].filter(Boolean).join(' · ');
}

let cachedStaticEnvPromise = null;
let cachedStaticEnvGpu = undefined;
let cachedWebGpuPromise = null;
let cachedWebGpuRef = undefined;

export function resetBrowserEnvironmentCache() {
  cachedStaticEnvPromise = null;
  cachedStaticEnvGpu = undefined;
  cachedWebGpuPromise = null;
  cachedWebGpuRef = undefined;
}

async function queryWebGpuAdapter() {
  const nav = globalThis.navigator ?? {};
  const webgpu = {
    available: Boolean(nav.gpu),
    preferredCanvasFormat: null,
    adapterFound: false,
    isFallbackAdapter: false,
    info: null,
    features: [],
    limits: null,
    error: null,
  };

  if (nav.gpu) {
    try {
      webgpu.preferredCanvasFormat = nav.gpu.getPreferredCanvasFormat?.() ?? null;
      const adapter = await nav.gpu.requestAdapter?.();
      if (adapter) {
        webgpu.adapterFound = true;
        const rawInfo = adapter.info ?? (await adapter.requestAdapterInfo?.().catch(() => null));
        webgpu.isFallbackAdapter = Boolean(adapter.isFallbackAdapter ?? rawInfo?.isFallbackAdapter);
        if (rawInfo) {
          webgpu.info = {
            vendor: rawInfo.vendor || '',
            architecture: rawInfo.architecture || '',
            device: rawInfo.device || '',
            description: rawInfo.description || '',
          };
        }
        webgpu.features = adapter.features ? [...adapter.features].sort() : [];
        const lim = adapter.limits;
        if (lim) {
          webgpu.limits = {
            maxTextureDimension2D: lim.maxTextureDimension2D,
            maxBufferSize: lim.maxBufferSize,
            maxStorageBufferBindingSize: lim.maxStorageBufferBindingSize,
            maxUniformBufferBindingSize: lim.maxUniformBufferBindingSize,
            maxSampledTexturesPerShaderStage: lim.maxSampledTexturesPerShaderStage,
            maxColorAttachments: lim.maxColorAttachments,
          };
        }
      } else {
        webgpu.error = 'requestAdapter() 返回 null（无可用 WebGPU 适配器）';
      }
    } catch (err) {
      webgpu.error = err?.message ?? String(err);
    }
  }

  return webgpu;
}

export async function probeWebGpuAdapter({fresh = false} = {}) {
  const gpuRef = globalThis.navigator?.gpu;
  if (fresh || !cachedWebGpuPromise || cachedWebGpuRef !== gpuRef) {
    cachedWebGpuRef = gpuRef;
    cachedWebGpuPromise = queryWebGpuAdapter();
  }
  return cachedWebGpuPromise;
}

function probeWebglRenderer() {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return null;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
    const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return {vendor: vendor || '', renderer: renderer || ''};
  } catch {
    return null;
  }
}

async function queryStaticEnvironment() {
  const nav = globalThis.navigator ?? {};
  const ua = nav.userAgent ?? '';
  let uaData = null;
  if (nav.userAgentData) {
    try {
      const high = await nav.userAgentData.getHighEntropyValues?.(['architecture', 'bitness', 'platformVersion', 'model']);
      uaData = {
        brands: nav.userAgentData.brands ?? [],
        mobile: Boolean(nav.userAgentData.mobile),
        platform: nav.userAgentData.platform ?? '',
        ...high,
      };
    } catch {
      uaData = {
        brands: nav.userAgentData.brands ?? [],
        mobile: Boolean(nav.userAgentData.mobile),
        platform: nav.userAgentData.platform ?? '',
      };
    }
  }

  const webgpu = await probeWebGpuAdapter();

  const webglHint = probeWebglRenderer();

  return {
    summary: summarizeUserAgent(ua, uaData),
    userAgent: ua,
    platform: uaData?.platform || nav.platform || '未知',
    language: nav.language || '未知',
    hardwareConcurrency: nav.hardwareConcurrency ?? null,
    deviceMemoryGb: nav.deviceMemory ?? null,
    crossOriginIsolated: Boolean(globalThis.crossOriginIsolated),
    capabilities: {
      webgpu: Boolean(nav.gpu),
      offscreenCanvas: typeof OffscreenCanvas !== 'undefined'
        && typeof HTMLCanvasElement !== 'undefined'
        && 'transferControlToOffscreen' in HTMLCanvasElement.prototype,
      worker: typeof Worker !== 'undefined',
      wasm: typeof WebAssembly !== 'undefined',
    },
    webgpu,
    webglHint,
  };
}

export function measureViewportCanvas(vp) {
  const dpr = Number(globalThis.devicePixelRatio) || 1;
  const canvas = vp?.shadowRoot?.querySelector?.('canvas');
  if (!canvas) {
    return {dpr, cssWidth: 0, cssHeight: 0, pixelWidth: 0, pixelHeight: 0, effectiveRatio: dpr};
  }
  const box = canvas.getBoundingClientRect();
  const cssWidth = Math.round(box.width);
  const cssHeight = Math.round(box.height);
  const ratio = Math.min(dpr, 2.5, 2560 / Math.max(1, box.width, box.height));
  return {
    dpr,
    cssWidth,
    cssHeight,
    pixelWidth: box.width > 0 ? Math.max(1, Math.round(box.width * ratio)) : 0,
    pixelHeight: box.height > 0 ? Math.max(1, Math.round(box.height * ratio)) : 0,
    effectiveRatio: Number(ratio.toFixed(2)),
  };
}

export async function collectBrowserEnvironment({sdkRev = '', vp = null, vfsStats = null} = {}) {
  const gpuRef = globalThis.navigator?.gpu;
  if (!cachedStaticEnvPromise || cachedStaticEnvGpu !== gpuRef) {
    cachedStaticEnvGpu = gpuRef;
    cachedStaticEnvPromise = queryStaticEnvironment();
  }
  const base = await cachedStaticEnvPromise;
  return {
    ...base,
    sdkRev,
    canvas: measureViewportCanvas(vp),
    screen: typeof screen !== 'undefined' ? {width: screen.width, height: screen.height} : null,
    vfs: vfsStats,
  };
}

export function buildDiagnosticReport({
  env,
  spec,
  state,
  scene,
  sceneControls,
  camera,
  sceneEnvironment,
  timings,
  fileSnapshot,
  renderer,
  error,
}) {
  return {
    timestamp: new Date().toISOString(),
    pageUrl: globalThis.location?.href ?? null,
    error: error ?? null,
    environment: env ?? null,
    itemSpec: spec ?? null,
    uiState: state ?? null,
    camera: camera ?? null,
    ...(sceneEnvironment ? {sceneEnvironment} : {}),
    timingsMs: timings ?? null,
    scene: scene ?? null,
    sceneControls: sceneControls ?? null,
    renderer: renderer ?? null,
    files: fileSnapshot ? {
      loadedCount: fileSnapshot.loaded.length,
      absentProbeCount: fileSnapshot.absent.length,
      failedCount: fileSnapshot.failed?.length ?? 0,
      totalBytes: fileSnapshot.totalBytes,
      byCategory: fileSnapshot.byCategory,
      loaded: fileSnapshot.loaded.map(f => ({
        path: f.path,
        ext: f.ext,
        bytes: f.bytes,
        sha256: f.sha256,
        scopes: f.scopes,
        cacheHit: f.cacheHit,
      })),
      absentProbes: fileSnapshot.absent.map(f => ({
        path: f.path,
        ext: f.ext,
        scopes: f.scopes,
      })),
      ...(fileSnapshot.failed?.length ? {
        failed: fileSnapshot.failed.map(f => ({
          path: f.path,
          ext: f.ext,
          sha256: f.sha256,
          scopes: f.scopes,
          error: f.error,
        })),
      } : {}),
    } : null,
  };
}

const ALLOWED_IMAGE_MIMES = new Set(['image/webp', 'image/png', 'image/jpeg']);

export function bytesToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode(...u8.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export async function prepareReportImage(blob, {maxDim = 1600, quality = 0.85, maxBytes = 1_500_000} = {}) {
  if (!blob || typeof blob.arrayBuffer !== 'function') {
    throw Error('无效的图片文件');
  }
  let targetBlob = blob;
  if (typeof createImageBitmap === 'function' && (typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined')) {
    try {
      const bmp = await createImageBitmap(blob);
      const scale = Math.min(1, maxDim / Math.max(1, bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      if (scale < 1 || !ALLOWED_IMAGE_MIMES.has(blob.type) || blob.size > 450_000) {
        if (typeof OffscreenCanvas !== 'undefined') {
          const c = new OffscreenCanvas(w, h);
          c.getContext('2d').drawImage(bmp, 0, 0, w, h);
          targetBlob = await c.convertToBlob({type: 'image/webp', quality});
        } else {
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          c.getContext('2d').drawImage(bmp, 0, 0, w, h);
          const encoded = await new Promise(res => c.toBlob(res, 'image/webp', quality));
          if (encoded) targetBlob = encoded;
        }
      }
      bmp.close?.();
    } catch {}
  }

  const mime = ALLOWED_IMAGE_MIMES.has(targetBlob.type) ? targetBlob.type : 'image/png';
  const buf = new Uint8Array(await targetBlob.arrayBuffer());
  if (!buf.byteLength) throw Error('图片内容为空');
  if (buf.byteLength > maxBytes) {
    throw Error(`单张图片压缩后仍超过 ${(maxBytes / (1024 * 1024)).toFixed(1)} MB，请裁剪后重试`);
  }
  const previewUrl = typeof URL?.createObjectURL === 'function' ? URL.createObjectURL(targetBlob) : '';
  return {
    mime,
    bytes: buf.byteLength,
    dataBase64: bytesToBase64(buf),
    previewUrl,
  };
}

export function buildIssueSubmission({category, itemTitle, description, images = [], report}) {
  const validCat = ISSUE_CATEGORIES.some(c => c.id === category) ? category : 'other';
  const cleanTitle = String(itemTitle ?? '').trim().slice(0, 120);
  const cleanDesc = String(description ?? '').trim().slice(0, 2000);
  const cleanImages = (Array.isArray(images) ? images : [])
    .slice(0, MAX_REPORT_IMAGES)
    .filter(img => img && ALLOWED_IMAGE_MIMES.has(img.mime) && typeof img.dataBase64 === 'string' && img.dataBase64.length > 0)
    .map(img => ({mime: img.mime, dataBase64: img.dataBase64}));

  let safeReport = report;
  const rawReportLen = JSON.stringify(safeReport ?? null).length;
  if (rawReportLen > 110_000 && safeReport?.files?.loaded?.length > 40) {
    safeReport = {
      ...safeReport,
      files: {
        ...safeReport.files,
        loadedTruncatedFrom: safeReport.files.loaded.length,
        loaded: safeReport.files.loaded
          .filter(f => f.ext === 'mdl' || f.ext === 'sgb' || f.ext === 'mtrl' || f.ext === 'avfx' || f.ext === 'sklb' || f.ext === 'pap' || f.ext === 'tmb')
          .slice(0, 60),
      },
    };
  }
  return {
    category: validCat,
    itemTitle: cleanTitle,
    description: cleanDesc,
    ...(cleanImages.length ? {images: cleanImages} : {}),
    report: safeReport,
  };
}

export async function submitIssueReport(submission, {
  endpoint,
  fetcher = globalThis.fetch,
  signal,
} = {}) {
  const payloadStr = JSON.stringify(submission);
  const send = url => fetcher(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: payloadStr,
    signal,
  });

  const primary = endpoint ?? '/_report/renderer';
  let resp = await send(primary);

  const host = globalThis.location?.hostname ?? '';
  if (!endpoint && (resp.status === 404 || resp.status === 405) && (host === '127.0.0.1' || host === 'localhost')) {
    resp = await send('http://127.0.0.1:18182/_report/renderer');
  }

  let body = null;
  try {
    body = await resp.json();
  } catch {}
  if (!resp.ok) {
    throw Error(body?.error || `上报服务返回 HTTP ${resp.status}`);
  }
  return body;
}

const FATAL_WEBGPU_ERROR_RE = /shadermodule|renderpipeline|computepipeline|createshadermodule|createrenderpipeline|wgsl|shader\s+compil|pipeline\s+is\s+invalid|invalid\s+(?:shader|render\s*pipeline|pipeline)/i;
const SHADER_ERROR_RE = /shadermodule|createshadermodule|wgsl|shader\s+compil|invalid\s+shader/i;

export function extractFatalWebGpuErrors(diagnostics) {
  const rawErrors = Array.isArray(diagnostics?.gpu?.uncapturedErrors)
    ? diagnostics.gpu.uncapturedErrors.map(e => String(e ?? '').trim()).filter(Boolean)
    : [];
  const errors = rawErrors.filter(msg => FATAL_WEBGPU_ERROR_RE.test(msg));
  if (!errors.length) {
    return {
      fatal: false,
      kind: null,
      errors: [],
      allUncapturedCount: rawErrors.length,
      headline: '',
      detail: '',
      signature: '',
    };
  }
  const hasShader = errors.some(msg => SHADER_ERROR_RE.test(msg));
  const kind = hasShader ? 'shader' : 'pipeline';
  const headline = hasShader
    ? 'WebGPU 着色器编译异常，3D 模型可能无法正常显示。'
    : 'WebGPU 渲染管线校验失败，3D 模型可能无法正常显示。';
  const firstLine = errors[0].split(/\r?\n/, 1)[0].trim();
  const detail = firstLine.length > 140 ? `${firstLine.slice(0, 139)}…` : firstLine;
  const signature = `${errors.length}:${errors[0]}`;
  return {
    fatal: true,
    kind,
    errors,
    allUncapturedCount: rawErrors.length,
    headline,
    detail,
    signature,
  };
}

const SOFTWARE_ADAPTER_PATTERNS = [
  {re: /swiftshader/i, label: 'SwiftShader'},
  {re: /llvmpipe/i, label: 'llvmpipe'},
  {re: /lavapipe/i, label: 'Lavapipe'},
  {re: /softpipe/i, label: 'softpipe'},
  {re: /microsoft\s+basic\s+render|\bwarp\b/i, label: 'WARP'},
];

function matchSoftwareAdapterLabel(fields) {
  const text = fields
    .filter(v => typeof v === 'string' && v.trim())
    .join(' ');
  if (!text) return '';
  for (const {re, label} of SOFTWARE_ADAPTER_PATTERNS) {
    if (re.test(text)) return label;
  }
  return '';
}

export function detectSoftwareRendering(envOrWebgpu, renderer = null, {qualityTier = 'auto', autoDowngraded = false} = {}) {
  const webgpu = envOrWebgpu && typeof envOrWebgpu === 'object' && 'webgpu' in envOrWebgpu
    ? envOrWebgpu.webgpu
    : envOrWebgpu;
  const gpu = renderer?.gpu ?? null;
  const wgpuAdapter = gpu?.adapter ?? null;

  const adapterLabel = matchSoftwareAdapterLabel([
    webgpu?.info?.vendor,
    webgpu?.info?.architecture,
    webgpu?.info?.device,
    webgpu?.info?.description,
    wgpuAdapter?.name,
    typeof wgpuAdapter?.vendor === 'string' ? wgpuAdapter.vendor : '',
    wgpuAdapter?.architecture,
    wgpuAdapter?.description,
    wgpuAdapter?.driver,
    wgpuAdapter?.driverInfo,
  ]);

  const fallbackFlag = Boolean(
    webgpu?.isFallbackAdapter
    || gpu?.isFallbackAdapter
    || wgpuAdapter?.isFallbackAdapter,
  );
  const softwareFlag = Boolean(
    renderer?.softwareFallback
    || gpu?.softwareFallback,
  );
  const cpuDeviceType = String(wgpuAdapter?.deviceType ?? '').trim().toLowerCase() === 'cpu';

  let reason = null;
  if (fallbackFlag) reason = 'isFallbackAdapter';
  else if (softwareFlag) reason = 'softwareFallback';
  else if (cpuDeviceType) reason = 'cpuDeviceType';
  else if (adapterLabel) reason = 'adapterName';

  const isSoftware = reason !== null;
  const effectiveTier = typeof gpu?.effectiveTier === 'string' ? gpu.effectiveTier : null;
  const autoLowActive = isSoftware && (
    Boolean(autoDowngraded)
    || (qualityTier === 'auto' && effectiveTier === 'low')
  );

  let message = '';
  if (isSoftware) {
    const labelPart = adapterLabel ? `（${adapterLabel}）` : '';
    message = autoLowActive
      ? `当前使用 CPU 软渲染${labelPart}，已自动切至低画质，画面可能偏慢；可尝试开启浏览器硬件 WebGPU`
      : `当前使用 CPU 软渲染${labelPart}，画面可能偏慢；可尝试开启浏览器硬件 WebGPU`;
  }

  return {
    isSoftware,
    adapterLabel,
    reason,
    effectiveTier,
    autoLowActive,
    message,
  };
}
