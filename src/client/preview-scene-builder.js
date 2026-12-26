// Pure scene builder for IceXIV DB 3D previews: maps item spec + UI state to PreviewScene.
import {
  STOWED_POSES,
  candidateDrawnPoses,
  isBowTag,
  isMonkGloveSub,
  isScenePropSubTag,
  parseSklbParentSkeletons,
  readPapRecordNames,
  resolveActorPose,
  resolveCharaPltRedirect,
  resolveWeaponAttachment,
  resolveWeaponMotion,
  resolveWeaponStyle,
  resolveWeaponTag,
} from './game-tables.js';
import {equipmentPiece, equipmentMdlPath, isAccessorySlotCategory} from './equipment-model.js';

export const RACES = [
  ['1', '中原之民'], ['1h', '高地之民'], ['2', '精灵族'], ['3', '拉拉菲尔族'],
  ['4', '猫魅族'], ['5', '鲁加族'], ['6', '敖龙族'], ['7', '硌狮族'], ['8', '维埃拉族'],
];

export const HAIR_PRESETS = [
  {label: '默认', value: null, color: 'linear-gradient(135deg,#e5e7eb 45%,#9ca3af 55%)'},
  {label: '纯黑', value: 0, color: '#1f2024'},
  {label: '深棕', value: 28, color: '#4a3226'},
  {label: '栗棕', value: 54, color: '#7a4b31'},
  {label: '金发', value: 90, color: '#d8b46a'},
  {label: '银白', value: 184, color: '#e2e5ea'},
  {label: '樱粉', value: 132, color: '#e3a5b6'},
  {label: '酒红', value: 112, color: '#7d2638'},
  {label: '冰蓝', value: 156, color: '#7eaed9'},
  {label: '薄荷', value: 168, color: '#7bc6b3'},
];

export const PAINT_PRESETS = [
  {label: '黑', value: 0, color: '#1f2024'},
  {label: '白', value: 7, color: '#f3f4f6'},
  {label: '红', value: 12, color: '#c83232'},
  {label: '粉', value: 20, color: '#e07a9b'},
  {label: '蓝', value: 52, color: '#3b74c7'},
  {label: '紫', value: 68, color: '#7c4db8'},
  {label: '金', value: 36, color: '#d4a33b'},
];

export const SHADE_GROUPS = [
  {shade: 2, label: '白灰'},
  {shade: 4, label: '红'},
  {shade: 5, label: '棕'},
  {shade: 6, label: '黄'},
  {shade: 7, label: '绿'},
  {shade: 8, label: '蓝'},
  {shade: 9, label: '紫'},
  {shade: 10, label: '特殊'},
  {shade: 0, label: '其他'},
];

export function unpackWeaponModel(raw) {
  const v = BigInt(raw);
  return {w: Number(v & 65535n), b: Number((v >> 16n) & 65535n), variant: Number((v >> 32n) & 65535n)};
}

export function weaponMdlPath(raw) {
  const {w, b} = unpackWeaponModel(raw);
  return `chara/weapon/w${String(w).padStart(4, '0')}/obj/body/b${String(b).padStart(4, '0')}/model/w${String(w).padStart(4, '0')}b${String(b).padStart(4, '0')}.mdl`;
}

export function charaModelPath(mc) {
  const [t, m, b] = mc;
  const ms = String(m).padStart(4, '0'), bs = String(b).padStart(4, '0');
  return t === 2
    ? `chara/demihuman/d${ms}/obj/equipment/e${bs}/model/d${ms}e${bs}_top.mdl`
    : `chara/monster/m${ms}/obj/body/b${bs}/model/m${ms}b${bs}.mdl`;
}

function charaAnimCandidates(kind, isDemihuman) {
  if (kind === 'mount') return ['mount.pap'];
  if (kind === 'companion') return ['monster.pap'];
  if (kind === 'ornament') return ['ornament.pap'];
  if (kind === 'npc') {
    return isDemihuman ? ['idle.pap', 'demihuman.pap'] : ['monster.pap', 'mount.pap'];
  }
  return ['mount.pap'];
}

function charaPapPath(mcKind, modelId, bodyId, style, papName) {
  const isDemihuman = mcKind === 2;
  const charaKind = isDemihuman ? 'demihuman' : 'monster';
  const id = (isDemihuman ? 'd' : 'm') + String(modelId).padStart(4, '0');
  return `chara/${charaKind}/${id}/animation/a${String(bodyId || 1).padStart(4, '0')}/${style}/resident/${papName}`;
}

function charaSklbPath(mcKind, modelId) {
  const isDemihuman = mcKind === 2;
  const charaKind = isDemihuman ? 'demihuman' : 'monster';
  const id = (isDemihuman ? 'd' : 'm') + String(modelId).padStart(4, '0');
  return `chara/${charaKind}/${id}/skeleton/base/b0001/skl_${id}b0001.sklb`;
}

async function isPlayablePap(source, papPath, signal) {
  if (!(await source.exists(papPath, {signal}))) return false;
  if (!source.read) return true;
  const names = await readPapRecordNames(source, papPath, {signal});
  return Boolean(names && names.size > 0);
}

const charaPapCache = new WeakMap();
export async function resolveCharaAnimation(source, mc, {signal, kind = 'mount'} = {}) {
  if (!source?.exists || !Array.isArray(mc)) return null;
  const [t, m, b] = mc;
  if (!m) return null;
  const isDemihuman = t === 2;
  const charaKind = isDemihuman ? 'demihuman' : 'monster';
  const id = (isDemihuman ? 'd' : 'm') + String(m).padStart(4, '0');
  const key = `${charaKind}/${id}/${b}/${kind}`;
  let perSource = charaPapCache.get(source);
  if (!perSource) {
    perSource = new Map();
    charaPapCache.set(source, perSource);
  }
  if (perSource.has(key)) return perSource.get(key);

  const bodies = [...new Set([b || 1, 1])];
  const candidates = charaAnimCandidates(kind, isDemihuman);

  const accept = pap => {
    const anim = {pap, record: 'auto'};
    perSource.set(key, anim);
    return anim;
  };

  // 1. Direct resident PAP candidates on the model itself.
  for (const papName of candidates) {
    for (const body of bodies) {
      const pap = charaPapPath(t, m, body, 'bt_common', papName);
      if (await isPlayablePap(source, pap, signal)) return accept(pap);
    }
  }

  // 2. Parent skeleton fallback from the model's .sklb header (e.g. m0494->m0405, d1032->d1029).
  if (source.read) {
    const sklbPath = charaSklbPath(t, m);
    if (await source.exists(sklbPath, {signal})) {
      try {
        const sklbBytes = await source.read(sklbPath, {signal});
        for (const parent of parseSklbParentSkeletons(sklbBytes)) {
          if (parent.kind === t && parent.id === m) continue;
          for (const papName of candidates) {
            const pap = charaPapPath(parent.kind, parent.id, 1, 'bt_common', papName);
            if (await isPlayablePap(source, pap, signal)) return accept(pap);
          }
        }
      } catch {}
    }

    // 3. paploadtable.plt redirect fallback (handles style redirects such as d1087 -> bt_swd_emp).
    for (const papName of candidates) {
      const stem = papName.replace(/\.pap$/i, '');
      const rel = `resident/${stem}`;
      for (const body of bodies) {
        const redir = await resolveCharaPltRedirect(source, t, m, 'bt_common', rel, body, {signal});
        if (!redir) continue;
        const pap = charaPapPath(redir.kind, redir.id, redir.aid, redir.style, papName);
        if (await isPlayablePap(source, pap, signal)) return accept(pap);
      }
    }
  }

  perSource.set(key, null);
  return null;
}

export const resolveMountAnimation = resolveCharaAnimation;

export function subPartLabels(spec) {
  if (spec.kind === 'weapon' && spec.modelSub) return ['主件', '副件'];
  if (spec.forms?.length > 1) return spec.forms.map((_, i) => `形态 ${i + 1}`);
  if (spec.housingKeys?.length > 1) return spec.housingKeys.map((k, i) => `模型 ${i + 1} (#${k})`);
  return null;
}

// The page offers whole scenes: an independently selected Emote, the whole
// outfit, or one of its members. Each viewer receives only the selected scene.
export function previewChoices(spec) {
  if (spec.kind === 'emote') {
    const choice = (target, variant = false) => ({
      label: `${target.name} #${target.emote}${variant ? '（关联变体）' : ''}`,
      spec: {
        kind: 'emote',
        ...(spec.itemId != null ? {itemId: spec.itemId} : {}),
        ...(spec.category != null ? {category: spec.category} : {}),
        ...target,
      },
    });
    return [
      ...spec.emotes.map(target => choice(target)),
      ...(spec.variants ?? []).map(target => choice(target, true)),
    ];
  }
  if (spec.kind === 'outfit') {
    return [{label: '整套试穿', spec}, ...spec.members.map(member => ({label: member.name, spec: member}))];
  }
  return [{spec}];
}

export function usesActor(kind) {
  return ['equipment', 'outfit', 'weapon', 'heldProp', 'facewear', 'mount', 'customize', 'emote', 'npc'].includes(kind);
}

const CHILD_SUPPORTED_ADULTS = new Set([101, 201, 501, 601, 801, 1301, 1401]);

export function raceCodeFromParts(race, tribe, gender, bodyType = 1) {
  let pair = 1;
  if (race === 1) pair = tribe === 2 ? 2 : 1;
  else if (race === 2) pair = 3;
  else if (race === 4) pair = 4;
  else if (race === 5) pair = 5;
  else if (race === 3) pair = 6;
  else if (race === 6) pair = 7;
  else if (race === 7) pair = 8;
  else if (race === 8) pair = 9;
  const adult = (pair * 2 - 1 + (gender ? 1 : 0)) * 100 + 1;
  return bodyType === 4 && CHILD_SUPPORTED_ADULTS.has(adult) ? adult + 3 : adult;
}

export function actorKeyFromParts(race, tribe, gender) {
  const r = race === 1 && tribe === 2 ? '1h' : String(race);
  return `${r}-${gender ? 1 : 0}`;
}

function scaleMatrix(scale) {
  const s = Number(scale);
  if (!Number.isFinite(s) || s <= 0 || Math.abs(s - 1) < 1e-4) return undefined;
  return [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];
}

function pad4(n) {
  return String(n).padStart(4, '0');
}

function equipmentImcPath(piece) {
  const id = pad4(Number(BigInt(piece.modelMain) & 65535n));
  const acc = isAccessorySlotCategory(piece.equipSlotCategory);
  return acc ? `chara/accessory/a${id}/a${id}.imc` : `chara/equipment/e${id}/e${id}.imc`;
}

function raceFallbackCodes(raceCode, gender) {
  let chain;
  if (raceCode % 100 === 4) chain = raceCode === 104 ? [104, 101] : [raceCode, 104, 101];
  else if (raceCode === 1201) chain = [1201, 1101, 101];
  else if (raceCode === 1501) chain = [1501, 901, 101];
  else if (gender === 1) chain = [raceCode, 201, 101];
  else chain = [raceCode, 101];
  return [...new Set(chain)];
}

export async function equipmentAvailable(source, piece, raceCode, gender, signal) {
  if (!source?.exists) return true;
  if (!(await source.exists(equipmentImcPath(piece), {signal}))) return false;
  for (const rc of raceFallbackCodes(raceCode, gender)) {
    if (await source.exists(equipmentMdlPath(piece, rc), {signal})) return true;
  }
  return false;
}

export async function loadEmoteProgram(source, spec, {signal} = {}) {
  const emoteId = spec.emote ?? spec.emotes?.[0]?.emote;
  if (!emoteId) throw new DOMException('缺少情感动作 ID', 'NotFoundError');
  const meta = await source.readJson(`_emotes/${emoteId}.json`, {signal});
  const target = meta.targets?.find(entry => entry.emote === emoteId);
  const bundles = target?.programs?.length
    ? target.programs.map(program => program.bundle)
    : meta.programs?.length
      ? meta.programs.map(program => program.bundle)
      : [meta.bundle];
  if (!bundles.some(Boolean)) {
    throw new DOMException(`动作 #${emoteId} 的动作资源尚未收录`, 'NotFoundError');
  }
  if (Array.isArray(spec.timelines) && spec.timelines.length > 0) {
    const matches = bundles.some(bundle => bundle && (
      !bundle.timeline || !bundle.entry
      || spec.timelines.some(([id, key]) => id === bundle.timeline && bundle.entry === `chara/action/${key}.tmb`)
    ));
    if (!matches) throw new DOMException(`动作 #${emoteId} 的时间轴尚未收录`, 'NotFoundError');
  }
  return meta;
}

function isValidNpcWeapon(weapon) {
  if (!weapon?.modelMain) return false;
  const {w} = unpackWeaponModel(weapon.modelMain);
  return w > 0 && w !== 65535;
}

export function describeCapabilities(spec, {actors = {}, mountMeta = null, stains = {}} = {}) {
  if (spec.kind === 'npc') {
    const humanoid = spec.npcKind === 'humanoid';
    return {
      canUseActor: humanoid,
      availRaces: [],
      actorOnly: humanoid,
      hasTryOn: false,
      tryLabel: '试穿',
      subLabels: null,
      dyeChannels: 0,
      customizeKind: null,
      hasWeapons: humanoid && (isValidNpcWeapon(spec.mainHand) || isValidNpcWeapon(spec.offHand)),
    };
  }
  const canUseActor = usesActor(spec.kind);
  const availRaces = canUseActor ? RACES.filter(([id]) => actors[`${id}-0`] || actors[`${id}-1`]) : [];
  const actorOnly = ['emote', 'customize', 'outfit'].includes(spec.kind);
  const hasTryOn = !actorOnly && availRaces.length > 0 && (
    ['equipment', 'weapon', 'heldProp', 'facewear'].includes(spec.kind) || Boolean(mountMeta?.seats?.length)
  );
  const tryLabel = spec.kind === 'mount' ? '骑乘' : '试穿';
  const subLabels = subPartLabels(spec);
  const dyeChannels = (spec.dyeCount > 0 && ['equipment', 'weapon'].includes(spec.kind) && Object.keys(stains).length > 0)
    ? Math.min(2, spec.dyeCount)
    : 0;
  const customizeKind = spec.kind === 'customize'
    ? (spec.featureKind === 'facepaint' ? 'facepaint' : 'hair')
    : null;
  return {
    canUseActor,
    availRaces,
    actorOnly,
    hasTryOn,
    tryLabel,
    subLabels,
    dyeChannels,
    customizeKind,
    hasWeapons: false,
  };
}

export function availableGenders(race, {actors = {}, mountMeta = null} = {}) {
  return [0, 1].filter(g => actors[`${race}-${g}`] && (!mountMeta || mountMeta.seats?.[0]?.riders?.[`${race}-${g}`]));
}

export function buildStandaloneEntity(spec, stainIds = [0, 0], subIndex = 0, options = {}) {
  const kind = spec.kind;
  const entityId = options.id ?? 'item';
  if (kind === 'equipment' || kind === 'facewear') {
    const piece = equipmentPiece(spec, stainIds);
    return {
      id: entityId,
      asset: {
        kind: 'equipment',
        model: equipmentMdlPath(piece, 101),
        ...piece,
        raceId: 101,
      },
    };
  }
  if (kind === 'weapon' || kind === 'heldProp') {
    if (subIndex === 1 && spec.modelSub && isMonkGloveSub(spec.modelMain, spec.modelSub)) {
      const piece = equipmentPiece({slot: 5, modelMain: spec.modelSub}, stainIds);
      return {
        id: entityId,
        asset: {
          kind: 'equipment',
          model: equipmentMdlPath(piece, 101),
          ...piece,
          raceId: 101,
        },
      };
    }
    const models = [spec.modelMain, ...(spec.modelSub ? [spec.modelSub] : [])];
    const selected = models[subIndex] ?? models[0];
    const hasDye = Boolean(stainIds[0] || stainIds[1]);
    const resident = options.resident ?? true;
    const asset = {
      kind: 'weapon',
      model: weaponMdlPath(selected),
      modelMain: selected,
      itemId: spec.itemId ?? 0,
      resident,
      ...(hasDye ? {stainIds} : {}),
      ...(options.hiddenAttributes?.length ? {hiddenAttributes: options.hiddenAttributes} : {}),
    };
    return {
      id: entityId,
      asset,
      ...(options.motion ? {motion: options.motion} : {}),
    };
  }
  if (kind === 'mount' || kind === 'companion' || kind === 'ornament') {
    const forms = spec.forms ?? [{target: spec.target, modelChara: spec.modelChara}];
    const mc = forms[subIndex]?.modelChara ?? spec.modelChara;
    const [t, m, b, v] = mc;
    return {
      id: 'item',
      asset: {
        kind: 'chara',
        model: charaModelPath(mc),
        charaKind: kind,
        modelId: m,
        baseId: b,
        variantId: v || 1,
        isDemihuman: t === 2,
      },
    };
  }
  if (kind === 'barding') {
    const [met, top, sho] = spec.parts;
    const unpack = raw => [(Number(raw) & 65535) || 1, ((Number(raw) >> 16) & 65535) || 1];
    const [headId, headVariant] = unpack(met);
    const [bodyId, bodyVariant] = unpack(top);
    const [feetId, feetVariant] = unpack(sho);
    return {
      id: 'item',
      asset: {
        kind: 'chocobo',
        model: `chara/demihuman/d0001/obj/equipment/e${String(bodyId).padStart(4, '0')}/model/d0001e${String(bodyId).padStart(4, '0')}_top.mdl`,
        headId, bodyId, feetId, headVariant, bodyVariant, feetVariant,
      },
    };
  }
  if (kind === 'indoor' || kind === 'outdoor') {
    const keys = spec.housingKeys ?? [spec.housingKey];
    const mkey = keys[subIndex] ?? keys[0];
    const prefix = kind === 'indoor' ? 'fun' : 'gar';
    return {
      id: 'item',
      asset: {
        kind: 'furniture',
        model: `bgcommon/hou/${kind}/general/${String(mkey).padStart(4, '0')}/asset/${prefix}_b0_m${String(mkey).padStart(4, '0')}.sgb`,
        furnitureKind: kind,
        modelKey: mkey,
      },
    };
  }
  return null;
}

function humanFaceFileBase(raceCode) {
  return raceCode === 1601 ? 5 : 1;
}

async function anyExists(source, paths, signal) {
  for (const p of paths) {
    if (await source.exists(p, {signal})) return true;
  }
  return false;
}

async function resolveWeaponPose(source, clade, {drawn, styleInfo, hasSceneSub = false, poseId, signal}) {
  const poses = drawn ? (styleInfo ? candidateDrawnPoses(styleInfo, {hasSceneSub}) : []) : STOWED_POSES;
  const wanted = poses.find(p => p.id === poseId) ?? poses[0];
  const resolve = poseDef => resolveActorPose(source, clade, {
    style: drawn ? styleInfo.style : 'bt_common',
    fallbackStyle: drawn ? styleInfo.baseStyle : null,
    poseDef,
    includeIntro: false,
    signal,
  });
  let pose = wanted ? await resolve(wanted) : null;
  if (!pose && wanted !== poses[0]) pose = await resolve(poses[0]);
  return pose;
}

function weaponPoseOptions(drawn, pose) {
  return {
    drawn,
    atchState: drawn ? (pose?.atchState ?? 0) : 1,
    preferredWeaponRecords: drawn ? (pose?.weaponRecords ?? ['cbbw_id0']) : ['cbnw_id0'],
  };
}

async function mountWeaponPart(
  {source, signal, clade, entities, attachments, drawn, preferredWeaponRecords, atchState, itemId, stainIds},
  {id, modelRaw, slotIndex, partState = atchState},
) {
  const [att, motionInfo] = await Promise.all([
    resolveWeaponAttachment(source, clade, modelRaw, {slotIndex, state: partState, signal}),
    resolveWeaponMotion(source, modelRaw, {preferredRecords: preferredWeaponRecords, signal}),
  ]);
  const isBow = isBowTag(att.tag);
  if (att.hidden) {
    return {id, modelRaw, slotIndex, tag: att.tag, isBow, motionInfo, hidden: true};
  }
  const motion = motionInfo?.record
    ? {clip: {pap: motionInfo.pap, record: motionInfo.record}, clock: 'scene'}
    : undefined;
  const weaponEntity = buildStandaloneEntity(
    {kind: 'weapon', itemId, modelMain: modelRaw},
    stainIds,
    0,
    {
      id,
      resident: drawn,
      motion,
      hiddenAttributes: (!drawn && isBow) ? ['atr_arrow'] : undefined,
    },
  );
  entities.push(weaponEntity);
  attachments.push({parent: 'wearer', child: id, anchor: att.anchor, offset: att.offset});
  return {id, modelRaw, slotIndex, tag: att.tag, isBow, motionInfo, hidden: false};
}

async function buildNpcScene(spec, state, {actors = {}, source, signal} = {}) {
  const transform = scaleMatrix(spec.scale);

  if (spec.npcKind === 'chara') {
    const mc = spec.modelChara;
    const [t, m, b, v] = mc;
    const model = charaModelPath(mc);
    if (source?.exists && !(await source.exists(model, {signal}))) {
      throw new DOMException('当前资产库尚未收录该 NPC 的模型文件，需先运行 db-assets 从游戏客户端补充提取。', 'NotFoundError');
    }
    const entity = {
      id: 'npc',
      ...(transform ? {transform} : {}),
      asset: {
        kind: 'chara',
        model,
        charaKind: 'npc',
        modelId: m,
        baseId: b,
        variantId: v || 1,
        isDemihuman: t === 2,
      },
    };
    const animation = await resolveCharaAnimation(source, mc, {signal, kind: 'npc'});
    if (animation) entity.asset = {...entity.asset, animation};
    // The delivery moogle's idle animation lifts it above its bind-pose bounds.
    const fullCamera = t === 2 && m === 1013 && animation?.pap.endsWith('/idle.pap')
      ? {pan: [0, 1.5], zoom: 0.6}
      : undefined;
    return {scene: {entities: [entity]}, recommendedPreset: 'full', fullCamera};
  }

  const rawCustomize = spec.customize;
  const race = rawCustomize[0];
  const gender = rawCustomize[1];
  const bodyType = spec.bodyType || rawCustomize[2] || 1;
  const tribe = rawCustomize[4];
  const actorKey = actorKeyFromParts(race, tribe, gender);
  const adultActor = actors[actorKey];

  let raceCode = raceCodeFromParts(race, tribe, gender, bodyType);
  let baseActor = adultActor;
  const missingParts = [];
  const notes = [];

  if (raceCode % 100 === 4) {
    const childSklb = `chara/human/c${pad4(raceCode)}/skeleton/base/b0001/skl_c${pad4(raceCode)}b0001.sklb`;
    const childPoseSklb = 'chara/human/c0104/skeleton/base/b0001/skl_c0104b0001.sklb';
    const childPap = 'chara/human/c0104/animation/a0001/bt_common/resident/idle.pap';
    const hasChildSklb = !source?.exists || (await source.exists(childSklb, {signal}));
    if (hasChildSklb) {
      const hasChildPap = !source?.exists || (
        (await source.exists(childPap, {signal})) && (await source.exists(childPoseSklb, {signal}))
      );
      baseActor = {
        customize: adultActor?.customize ?? Array.from(rawCustomize),
        equipment: [],
        sklb: childSklb,
        ...(hasChildPap ? {pap: childPap, poseSklb: childPoseSklb, record: 0} : {}),
      };
    } else {
      raceCode = raceCodeFromParts(race, tribe, gender, 1);
      notes.push('当前资产库尚未收录少年/少女骨骼（已暂用标准成人骨骼近似）');
    }
  } else if (bodyType === 4) {
    notes.push('该种族无独立少年/少女骨骼（按标准骨骼渲染）');
  }

  if (!baseActor) throw Error(`缺少 NPC 对应种族预设 ${actorKey}`);

  const isChild = raceCode % 100 === 4;
  const rc = `c${pad4(raceCode)}`;
  const customize = Uint8Array.from(rawCustomize);
  customize[2] = isChild ? 4 : 1;
  if (customize[3] > 100) customize[3] = 50;

  // ENpcBase.Face is a 1-based direct file ID (e.g. f0003, f0201, Hrothgar F f0005..f0008),
  // whereas icexiv-renderer's CharacterCustomize.head is 0-based (+1, or +5 for c1601).
  const faceBase = humanFaceFileBase(raceCode);
  const rawFaceId = Math.max(faceBase, rawCustomize[5]);
  customize[5] = Math.max(0, rawFaceId - faceBase);

  if (source?.exists) {
    // Verify required humanoid face/hair meshes exist in VFS; gracefully fall back individual parts if not yet seeded.
    const facePaths = [`chara/human/${rc}/obj/face/f${pad4(rawFaceId)}/model/${rc}f${pad4(rawFaceId)}_fac.mdl`];
    if (race === 1 && tribe === 2) {
      const mid = gender === 1 ? 'c0201' : 'c0101';
      facePaths.push(`chara/human/${mid}/obj/face/f${pad4(rawFaceId)}/model/${mid}f${pad4(rawFaceId)}_fac.mdl`);
    }
    if (rawFaceId >= 101 && rawFaceId < 200) {
      const baseFace = rawFaceId - 100;
      facePaths.push(`chara/human/${rc}/obj/face/f${pad4(baseFace)}/model/${rc}f${pad4(baseFace)}_fac.mdl`);
    }
    if (!(await anyExists(source, facePaths, signal))) {
      missingParts.push(`脸型 f${pad4(rawFaceId)}`);
      customize[5] = isChild ? 0 : baseActor.customize[5];
    }

    const hairId = customize[6];
    const hairPaths = [`chara/human/${rc}/obj/hair/h${pad4(hairId)}/model/${rc}h${pad4(hairId)}_hir.mdl`];
    if (hairId >= 101 && hairId <= 200) {
      hairPaths.push(
        `chara/human/c0101/obj/hair/h${pad4(hairId)}/model/c0101h${pad4(hairId)}_hir.mdl`,
        `chara/human/c0201/obj/hair/h${pad4(hairId)}/model/c0201h${pad4(hairId)}_hir.mdl`,
      );
    }
    if (isChild) {
      hairPaths.push(
        `chara/human/c0104/obj/hair/h${pad4(hairId)}/model/c0104h${pad4(hairId)}_hir.mdl`,
        `chara/human/c${pad4(raceCode - 3)}/obj/hair/h${pad4(hairId)}/model/c${pad4(raceCode - 3)}h${pad4(hairId)}_hir.mdl`,
      );
    }
    if (!(await anyExists(source, hairPaths, signal))) {
      missingParts.push(`发型 h${pad4(hairId)}`);
      customize[6] = isChild ? 1 : baseActor.customize[6];
    }

    const facePaintId = customize[24] & 0x7f;
    if (facePaintId > 0) {
      const decalPath = `chara/common/texture/decal_face/_decal_${facePaintId}.tex`;
      if (!(await source.exists(decalPath, {signal}))) {
        customize[24] = 0;
      }
    }

    if (race === 4 || race === 6) {
      const tailId = customize[22] + 1;
      const tailPath = `chara/human/${rc}/obj/tail/t${pad4(tailId)}/model/${rc}t${pad4(tailId)}_til.mdl`;
      if (!(await source.exists(tailPath, {signal}))) {
        customize[22] = isChild ? 0 : baseActor.customize[22];
      }
    } else if (race === 8) {
      const earId = customize[22] + 1;
      const earPath = `chara/human/${rc}/obj/zear/z${pad4(earId)}/model/${rc}z${pad4(earId)}_zer.mdl`;
      if (!(await source.exists(earPath, {signal}))) {
        customize[22] = baseActor.customize[22];
      }
    }
  }

  const entities = [{
    id: 'wearer',
    ...(transform ? {transform} : {}),
    asset: {
      kind: 'actor',
      ...baseActor,
      customize: Array.from(customize),
      equipment: [],
    },
  }];
  const attachments = [];

  for (const rawPiece of spec.equipment ?? []) {
    const piece = equipmentPiece(rawPiece, rawPiece.stainIds ?? [0, 0]);
    const modelId = Number(BigInt(piece.modelMain) & 65535n);
    if (modelId === 9903 || modelId === 65535) continue;
    if (await equipmentAvailable(source, piece, raceCode, gender, signal)) {
      const id = `gear:${piece.equipSlotCategory}`;
      entities.push({id, asset: {kind: 'equipment', ...piece}});
      attachments.push({kind: 'wear', parent: 'wearer', child: id});
    } else {
      const prefix = isAccessorySlotCategory(piece.equipSlotCategory) ? 'a' : 'e';
      missingParts.push(`${rawPiece.label || '装备'} ${prefix}${pad4(modelId)}`);
    }
  }

  let poseContext;
  if (state.extraOn !== false && (isValidNpcWeapon(spec.mainHand) || isValidNpcWeapon(spec.offHand))) {
    const clade = baseActor.sklb.split('/')[2];
    const drawn = state.weaponStance === 'drawn';
    const hasMain = isValidNpcWeapon(spec.mainHand);
    const styleInfo = await resolveWeaponStyle(source, {
      modelMain: hasMain ? spec.mainHand.modelMain : spec.offHand.modelMain,
      modelSub: hasMain && isValidNpcWeapon(spec.offHand) ? spec.offHand.modelMain : undefined,
      slot: hasMain ? 1 : 2,
    }, {signal});
    // Keep the NPC's original idle clip, including the c0104 child skeleton.
    const pose = drawn || (state.poseId && state.poseId !== 'idle')
      ? await resolveWeaponPose(source, clade, {drawn, styleInfo, poseId: state.poseId, signal})
      : null;
    if (pose) Object.assign(entities[0].asset, {pap: pose.pap, poseSklb: pose.poseSklb, record: pose.record});
    const options = weaponPoseOptions(drawn, pose);
    const weapons = [];
    const attachWeapon = async (weapon, id, label, slotIndex) => {
      if (!isValidNpcWeapon(weapon)) return;
      const mdl = weaponMdlPath(weapon.modelMain);
      if (source?.exists && !(await source.exists(mdl, {signal}))) {
        const {w} = unpackWeaponModel(weapon.modelMain);
        missingParts.push(`${label} w${pad4(w)}`);
        return;
      }
      try {
        weapons.push(await mountWeaponPart({
          source, signal, clade, entities, attachments, stainIds: weapon.stainIds, ...options,
        }, {id, modelRaw: weapon.modelMain, slotIndex}));
      } catch {
        // Ignore weapons without an ATCH binding for this skeleton.
      }
    };
    await attachWeapon(spec.mainHand, 'weapon:main', '主手', 0);
    await attachWeapon(spec.offHand, 'weapon:off', '副手', 1);
    if (weapons.length) {
      poseContext = {
        kind: 'weapon-actor', clade, styleInfo, weapons, residentLoaded: drawn,
        activeStance: drawn ? 'drawn' : 'stowed',
        activePoseId: pose?.id ?? (drawn ? 'battle_idle' : 'idle'),
        activeAtchState: options.atchState,
      };
    }
  }

  if (missingParts.length > 0) {
    notes.push(`当前资产库尚未收录部分 NPC 专属资源（${missingParts.slice(0, 4).join('、')}${missingParts.length > 4 ? ` 等 ${missingParts.length} 项` : ''}），其余部位已按游戏数据渲染`);
  }
  const notice = notes.length > 0 ? `${notes.join('；')}。` : '';

  return {
    scene: {
      entities,
      ...(attachments.length > 0 ? {attachments} : {}),
    },
    recommendedPreset: 'full',
    ...(poseContext ? {poseContext} : {}),
    ...(notice ? {notice} : {}),
  };
}

// The SDK may select a one-frame weapon clip before the actor's idle clip.
export async function preferWearerTransport(viewport, controls) {
  if (!controls.animations?.wearer || controls.transport === 'wearer') return controls;
  await viewport.setTransportEntity('wearer');
  return viewport.sceneControls;
}

// Wear attachments are compiled into the actor's render instance.
export function previewHelmet(scene) {
  const helmet = scene.entities.find(({id, asset}) =>
    id !== 'gear:facewear'
    && asset?.kind === 'equipment'
    && asset.equipSlotCategory === 3
    && asset.slotVariant !== 'facewear');
  if (!helmet) return null;
  const owner = scene.attachments?.find(a => a.kind === 'wear' && a.child === helmet.id);
  return {entity: owner?.parent ?? helmet.id, setId: Number(BigInt(helmet.asset.modelMain) & 65535n)};
}

export async function buildPreviewScene(spec, state, options = {}) {
  const result = await buildModelScene(spec, state, options);
  const visor = state.visorEnabled && previewHelmet(result.scene);
  const kind = state.combatStatus;
  if (!visor && !kind) return result;

  for (const entity of result.scene.entities) {
    if (kind) {
      const combatStatus = kind === 'hitFlash'
        ? {kind, strength: 1, color: [1, 1, 1]}
        : {kind, strength: 1};
      entity.optics = {...entity.optics, combatStatus};
    }
    if (entity.id === visor?.entity) entity.optics = {...entity.optics, visorEnabled: true};
  }
  return result;
}

async function buildModelScene(spec, state, {actors = {}, mountMeta = null, actionMeta = null, source, sdk, signal} = {}) {
  const {mode, race, gender, subIndex = 0, stainIds = [0, 0], colorIdx = null, extraOn = false} = state;

  if (spec.kind === 'npc') {
    return buildNpcScene(spec, state, {actors, source, signal});
  }

  if (mode === 'standalone') {
    if (spec.kind === 'weapon') {
      const isMonkSub = subIndex === 1 && spec.modelSub && isMonkGloveSub(spec.modelMain, spec.modelSub);
      if (isMonkSub) {
        const entity = buildStandaloneEntity(spec, stainIds, subIndex);
        return {scene: {entities: [entity]}, recommendedPreset: 'full'};
      }
      const selected = (subIndex === 1 && spec.modelSub) ? spec.modelSub : spec.modelMain;
      const expanded = state.standaloneExpanded !== false;
      const [tag, motionInfo] = await Promise.all([
        resolveWeaponTag(source, selected, {signal}),
        resolveWeaponMotion(source, selected, {
          preferredRecords: expanded ? ['cbbw_id0'] : ['cbnw_id0'],
          signal,
        }),
      ]);
      const isBow = isBowTag(tag);
      const motion = motionInfo?.record
        ? {clip: {pap: motionInfo.pap, record: motionInfo.record}, clock: 'scene'}
        : undefined;
      const entity = buildStandaloneEntity(spec, stainIds, subIndex, {
        resident: expanded,
        motion,
        hiddenAttributes: (!expanded && isBow) ? ['atr_arrow'] : undefined,
      });
      return {
        scene: {entities: [entity]},
        recommendedPreset: 'full',
        poseContext: {
          kind: 'weapon-standalone',
          entityId: entity.id,
          modelRaw: selected,
          tag,
          isBow,
          motionInfo,
          expanded,
          residentLoaded: expanded,
        },
      };
    }

    const entity = buildStandaloneEntity(spec, stainIds, subIndex);
    if (!entity) throw Error(`不支持的预览类型：${spec.kind}`);
    if (spec.kind === 'mount' || spec.kind === 'companion' || spec.kind === 'ornament') {
      const forms = spec.forms ?? [{target: spec.target, modelChara: spec.modelChara}];
      const mc = forms[subIndex]?.modelChara ?? spec.modelChara;
      const animation = await resolveCharaAnimation(source, mc, {signal, kind: spec.kind});
      if (animation) entity.asset = {...entity.asset, animation};
    }
    return {scene: {entities: [entity]}, recommendedPreset: 'full'};
  }

  const actorKey = `${race}-${gender}`;
  const baseActor = actors[actorKey];
  if (!baseActor) throw Error(`缺少角色预设 ${actorKey}`);
  const clade = baseActor.sklb.split('/')[2];

  if (spec.kind === 'wardrobe' || (state.wardrobe && ['equipment', 'facewear', 'outfit', 'weapon'].includes(spec.kind))) {
    return buildWardrobeScene(state, {baseActor, clade, gender, source, signal});
  }

  if (spec.kind === 'equipment' || spec.kind === 'facewear' || spec.kind === 'outfit') {
    const outfit = spec.kind === 'outfit';
    const requestedPoseId = state.poseId || 'idle';
    const poseDef = STOWED_POSES.find(p => p.id === requestedPoseId) ?? STOWED_POSES[0];
    const resolvedPose = source?.read
      ? await resolveActorPose(source, clade, {
          style: 'bt_common',
          poseDef,
          includeIntro: false,
          signal,
        })
      : null;
    const actorAsset = {
      kind: 'actor',
      ...baseActor,
      ...(resolvedPose ? {
        pap: resolvedPose.pap,
        poseSklb: resolvedPose.poseSklb,
        record: resolvedPose.record,
      } : {}),
    };
    const gear = (outfit ? spec.members : [spec]).map(member => ({
      id: outfit ? `gear:${member.itemId}` : 'gear',
      asset: {kind: 'equipment', ...equipmentPiece(member, stainIds)},
    }));
    return {
      scene: {
        entities: [{id: 'wearer', asset: actorAsset}, ...gear],
        attachments: gear.map(({id}) => ({kind: 'wear', parent: 'wearer', child: id})),
      },
      recommendedPreset: !outfit && [3, 9, 10, 100].includes(gear[0].asset.equipSlotCategory) ? 'head' : 'full',
      poseContext: {
        kind: 'actor-stowed',
        clade,
        activePoseId: resolvedPose?.id ?? 'idle',
      },
    };
  }

  if (spec.kind === 'heldProp') {
    const att = await resolveWeaponAttachment(source, clade, spec.modelMain, {slotIndex: 0, state: 0, signal});
    const weaponEntity = buildStandaloneEntity(spec, stainIds, 0, {resident: true});
    return {
      scene: {
        entities: [
          {id: 'wearer', asset: {kind: 'actor', ...baseActor}},
          ...(att.hidden ? [] : [weaponEntity]),
        ],
        ...(att.hidden ? {} : {attachments: [{parent: 'wearer', child: weaponEntity.id, anchor: att.anchor, offset: att.offset}]}),
      },
      recommendedPreset: 'full',
    };
  }

  if (spec.kind === 'weapon') {
    const stance = state.weaponStance === 'stowed' ? 'stowed' : 'drawn';
    const drawn = stance === 'drawn';
    const monkGlove = isMonkGloveSub(spec.modelMain, spec.modelSub);
    const isOffhandOnly = spec.slot === 2;

    const [styleInfo, mainTag, rawSubTag] = await Promise.all([
      resolveWeaponStyle(source, spec, {signal}),
      resolveWeaponTag(source, spec.modelMain, {signal}),
      (spec.modelSub && !monkGlove) ? resolveWeaponTag(source, spec.modelSub, {signal}) : Promise.resolve(null),
    ]);
    const hasSceneSub = Boolean(spec.modelSub && !monkGlove && isScenePropSubTag(rawSubTag));
    const hasPairedCombatSub = Boolean(spec.modelSub && !monkGlove && !hasSceneSub);

    const resolvedPose = await resolveWeaponPose(source, clade, {drawn, styleInfo, hasSceneSub, poseId: state.poseId, signal});
    const actorAsset = {
      kind: 'actor',
      ...baseActor,
      ...(resolvedPose ? {
        pap: resolvedPose.pap,
        poseSklb: resolvedPose.poseSklb,
        record: resolvedPose.record,
      } : {}),
    };

    const options = weaponPoseOptions(drawn, resolvedPose);
    const {atchState} = options;
    const entities = [{id: 'wearer', asset: actorAsset}];
    const attachments = [];
    const mountedWeapons = [];

    const mountPart = part => mountWeaponPart({
      source, signal, clade, entities, attachments, itemId: spec.itemId, stainIds, ...options,
    }, part);

    const showingSceneSub = Boolean(hasSceneSub && drawn && resolvedPose?.showSceneSub);

    if (monkGlove) {
      const glovePiece = equipmentPiece({slot: 5, modelMain: spec.modelSub}, stainIds);
      entities.push({id: 'gear:glv', asset: {kind: 'equipment', ...glovePiece}});
      attachments.push({kind: 'wear', parent: 'wearer', child: 'gear:glv'});
      const mainInfo = await mountPart({id: 'item', modelRaw: spec.modelMain, slotIndex: 0});
      const subInfo = await mountPart({id: 'item:sub', modelRaw: spec.modelMain, slotIndex: 1});
      mountedWeapons.push(mainInfo, subInfo);
    } else {
      const mainInfo = await mountPart({
        id: 'item',
        modelRaw: spec.modelMain,
        slotIndex: isOffhandOnly ? 1 : 0,
      });
      mountedWeapons.push(mainInfo);
      if (hasPairedCombatSub || showingSceneSub) {
        const subInfo = await mountPart({
          id: 'item:sub',
          modelRaw: spec.modelSub,
          slotIndex: 1,
          partState: showingSceneSub ? 0 : atchState,
        });
        mountedWeapons.push(subInfo);
      }
    }

    return {
      scene: {
        entities,
        ...(attachments.length > 0 ? {attachments} : {}),
      },
      recommendedPreset: 'full',
      poseContext: {
        kind: 'weapon-actor',
        clade,
        styleInfo,
        mainTag,
        subTag: rawSubTag,
        monkGlove,
        hasSceneSub,
        hasPairedCombatSub,
        isOffhandOnly,
        showingSceneSub,
        weapons: mountedWeapons,
        residentLoaded: drawn,
        activeStance: stance,
        activePoseId: resolvedPose?.id ?? (drawn ? 'battle_idle' : 'idle'),
        activeAtchState: atchState,
      },
    };
  }

  if (spec.kind === 'mount' && mountMeta) {
    const mountEntity = buildStandaloneEntity(spec, stainIds, subIndex);
    const forms = spec.forms ?? [{target: spec.target, modelChara: spec.modelChara}];
    const mc = forms[subIndex]?.modelChara ?? spec.modelChara;
    const animation = await resolveCharaAnimation(source, mc, {signal, kind: 'mount'});
    if (animation) mountEntity.asset = {...mountEntity.asset, animation};
    const baseScene = {entities: [mountEntity]};
    return {
      scene: sdk.mountedScene(baseScene, mountMeta, [{seat: 0, key: actorKey, actor: baseActor, id: 'rider:0'}]),
      recommendedPreset: 'full',
    };
  }

  if (spec.kind === 'customize') {
    const appearance = spec.featureKind === 'facepaint'
      ? {kind: 'facePaint', feature: spec.featureId, color: colorIdx ?? 0, flip: Boolean(extraOn)}
      : {
          kind: 'hair',
          feature: spec.featureId,
          ...(colorIdx !== null ? {color: colorIdx} : {}),
          ...(extraOn ? {highlight: colorIdx !== null ? colorIdx : 184} : {}),
        };
    return {
      scene: {entities: [{id: 'actor', asset: {kind: 'actor', ...baseActor, appearance}}]},
      recommendedPreset: 'head',
    };
  }

  if (spec.kind === 'emote' && actionMeta) {
    const target = actionMeta.targets?.find(entry => entry.emote === spec.emote);
    const programs = target?.programs ?? actionMeta.programs;
    const actorPrograms = target?.actorPrograms ?? actionMeta.actorPrograms;
    const progIdx = actorPrograms?.[actorKey];
    const entry = Number.isInteger(progIdx) && progIdx >= 0
      ? programs?.[progIdx]
      : null;
    const program = entry?.bundle ?? target?.programs?.[0]?.bundle ?? actionMeta.bundle;
    const preview = entry?.preview ?? target?.programs?.[0]?.preview ?? actionMeta.preview ?? {units_per_second: 30, bindings: []};
    const entities = [{id: 'actor', asset: {kind: 'actor', ...baseActor}}];
    const attachments = [];
    if (actionMeta.weapon?.main && source?.read) {
      const atchState = actionMeta.weapon.drawn === false ? 1 : 0;
      const mountEmoteWeapon = async (id, modelRaw, slotIndex) => {
        if (!modelRaw) return;
        const mdl = weaponMdlPath(modelRaw);
        if (source.exists && !(await source.exists(mdl, {signal}))) return;
        try {
          const att = await resolveWeaponAttachment(source, clade, modelRaw, {slotIndex, state: atchState, signal});
          if (att.hidden) return;
          const entity = buildStandaloneEntity(
            {kind: 'weapon', itemId: 0, modelMain: modelRaw},
            [0, 0],
            0,
            {id, resident: true},
          );
          entities.push(entity);
          attachments.push({parent: 'actor', child: id, anchor: att.anchor, offset: att.offset});
        } catch {
          // Gracefully skip if attachment table is absent.
        }
      };
      await mountEmoteWeapon('weapon:main', actionMeta.weapon.main, 0);
      if (actionMeta.weapon.sub) {
        await mountEmoteWeapon('weapon:off', actionMeta.weapon.sub, 1);
      }
    }
    const recommendedPreset = actionMeta.recommendedPreset
      ?? (spec.category === 3 ? 'head' : 'full');
    return {
      scene: {
        entities,
        ...(attachments.length > 0 ? {attachments} : {}),
        actions: [{
          id: 'emote',
          target: 'actor',
          label: spec.name,
          program,
          preview,
        }],
        initial: {action: 'emote'},
      },
      recommendedPreset,
    };
  }

  throw Error(`不支持的预览模式：${spec.kind} (${mode})`);
}

const WARDROBE_GEAR_ORDER = ['head', 'body', 'hands', 'legs', 'feet', 'ear', 'neck', 'wrist', 'rir', 'ril', 'facewear'];

async function buildWardrobeScene(state, {baseActor, clade, gender, source, signal}) {
  const slots = state.wardrobe?.slots ?? {};
  const raceCode = Number(clade?.slice(1)) || (gender === 1 ? 201 : 101);
  const mainSlot = slots.main ?? null;
  const offSlot = slots.off ?? null;
  const mainPreview = mainSlot?.item?.preview ?? null;
  const offPreview = offSlot?.item?.preview ?? null;

  const hasMainWeapon = Boolean(mainPreview?.modelMain);
  const hasOffWeapon = Boolean(offPreview?.modelMain);
  const monkGlove = hasMainWeapon && isMonkGloveSub(mainPreview.modelMain, mainPreview.modelSub);

  const entities = [{id: 'wearer', asset: {kind: 'actor', ...baseActor}}];
  const attachments = [];
  const skippedSlots = [];
  const notes = [];

  if (monkGlove && slots.hands?.item) {
    notes.push(`武僧拳套副件已覆盖手部装备「${slots.hands.item.name}」显示`);
  }

  const mountedGear = [];
  for (const slotKey of WARDROBE_GEAR_ORDER) {
    if (slotKey === 'hands' && monkGlove) continue;
    const equipped = slots[slotKey] ?? (slotKey === 'rir' ? slots.ring : null);
    if (!equipped?.item?.preview) continue;
    const slotVariant = (slotKey === 'rir' || slotKey === 'ril' || slotKey === 'facewear') ? slotKey : undefined;
    const piece = equipmentPiece(equipped.item.preview, equipped.stainIds ?? [0, 0], {slotVariant});
    const available = await equipmentAvailable(source, piece, raceCode, gender, signal);
    if (!available) {
      skippedSlots.push({slotKey, item: equipped.item});
      continue;
    }
    const id = `gear:${slotKey}`;
    entities.push({id, asset: {kind: 'equipment', ...piece}});
    attachments.push({kind: 'wear', parent: 'wearer', child: id});
    mountedGear.push({slotKey, piece});
  }

  let poseContext;
  if (hasMainWeapon || hasOffWeapon) {
    const stance = state.weaponStance === 'stowed' ? 'stowed' : 'drawn';
    const drawn = stance === 'drawn';
    const primaryPreview = hasMainWeapon ? mainPreview : offPreview;
    const isOffhandOnly = !hasMainWeapon && hasOffWeapon;

    // Combine separate offhand (e.g. shield) into style resolution for 1H weapons.
    const styleSpec = hasMainWeapon && hasOffWeapon && !primaryPreview.modelSub
      ? {...primaryPreview, modelSub: offPreview.modelMain}
      : primaryPreview;

    const [styleInfo, mainTag, rawSubTag] = await Promise.all([
      resolveWeaponStyle(source, styleSpec, {signal}),
      resolveWeaponTag(source, primaryPreview.modelMain, {signal}),
      (hasMainWeapon && primaryPreview.modelSub && !monkGlove)
        ? resolveWeaponTag(source, primaryPreview.modelSub, {signal})
        : Promise.resolve(null),
    ]);
    const hasSceneSub = Boolean(hasMainWeapon && primaryPreview.modelSub && !monkGlove && isScenePropSubTag(rawSubTag));
    const hasPairedCombatSub = Boolean(hasMainWeapon && primaryPreview.modelSub && !monkGlove && !hasSceneSub);

    const resolvedPose = await resolveWeaponPose(source, clade, {drawn, styleInfo, hasSceneSub, poseId: state.poseId, signal});
    if (resolvedPose) {
      Object.assign(entities[0].asset, {
        pap: resolvedPose.pap,
        poseSklb: resolvedPose.poseSklb,
        record: resolvedPose.record,
      });
    }

    const options = weaponPoseOptions(drawn, resolvedPose);
    const {atchState} = options;
    const mountedWeapons = [];
    const showingSceneSub = Boolean(hasSceneSub && drawn && resolvedPose?.showSceneSub);

    const mountCheckedWeapon = async (part, weaponSlot) => {
      const mdl = weaponMdlPath(part.modelRaw);
      if (source?.exists && !(await source.exists(mdl, {signal}))) {
        skippedSlots.push({slotKey: weaponSlot === offSlot ? 'off' : 'main', item: weaponSlot.item});
        return null;
      }
      return mountWeaponPart({
        source,
        signal,
        clade,
        entities,
        attachments,
        itemId: weaponSlot.item.id ?? weaponSlot.item.preview?.itemId ?? 0,
        stainIds: weaponSlot.stainIds ?? [0, 0],
        ...options,
      }, part);
    };

    if (monkGlove) {
      const glovePiece = equipmentPiece({slot: 5, modelMain: mainPreview.modelSub}, mainSlot.stainIds ?? [0, 0]);
      if (await equipmentAvailable(source, glovePiece, raceCode, gender, signal)) {
        entities.push({id: 'gear:glv', asset: {kind: 'equipment', ...glovePiece}});
        attachments.push({kind: 'wear', parent: 'wearer', child: 'gear:glv'});
      }
      const m1 = await mountCheckedWeapon({id: 'item', modelRaw: mainPreview.modelMain, slotIndex: 0}, mainSlot);
      const m2 = await mountCheckedWeapon({id: 'item:sub', modelRaw: mainPreview.modelMain, slotIndex: 1}, mainSlot);
      if (m1) mountedWeapons.push(m1);
      if (m2) mountedWeapons.push(m2);
    } else if (hasMainWeapon) {
      const m1 = await mountCheckedWeapon({id: 'item', modelRaw: mainPreview.modelMain, slotIndex: 0}, mainSlot);
      if (m1) mountedWeapons.push(m1);
      if (hasOffWeapon) {
        const mOff = await mountCheckedWeapon({id: 'item:off', modelRaw: offPreview.modelMain, slotIndex: 1}, offSlot);
        if (mOff) mountedWeapons.push(mOff);
      } else if (hasPairedCombatSub || showingSceneSub) {
        const mSub = await mountCheckedWeapon({
          id: 'item:sub',
          modelRaw: mainPreview.modelSub,
          slotIndex: 1,
          partState: showingSceneSub ? 0 : atchState,
        }, mainSlot);
        if (mSub) mountedWeapons.push(mSub);
      }
    } else if (hasOffWeapon) {
      const mOff = await mountCheckedWeapon({id: 'item', modelRaw: offPreview.modelMain, slotIndex: 1}, offSlot);
      if (mOff) mountedWeapons.push(mOff);
    }

    poseContext = {
      kind: 'weapon-actor',
      clade,
      styleInfo,
      mainTag,
      subTag: rawSubTag,
      monkGlove,
      hasSceneSub,
      hasPairedCombatSub,
      isOffhandOnly,
      showingSceneSub,
      weapons: mountedWeapons,
      residentLoaded: drawn,
      activeStance: stance,
      activePoseId: resolvedPose?.id ?? (drawn ? 'battle_idle' : 'idle'),
      activeAtchState: atchState,
    };
  } else {
    const requestedPoseId = state.poseId || 'idle';
    const poseDef = STOWED_POSES.find(p => p.id === requestedPoseId) ?? STOWED_POSES[0];
    const resolvedPose = source?.read
      ? await resolveActorPose(source, clade, {
          style: 'bt_common',
          poseDef,
          includeIntro: false,
          signal,
        })
      : null;
    if (resolvedPose) {
      Object.assign(entities[0].asset, {
        pap: resolvedPose.pap,
        poseSklb: resolvedPose.poseSklb,
        record: resolvedPose.record,
      });
    }
    poseContext = {
      kind: 'actor-stowed',
      clade,
      activePoseId: resolvedPose?.id ?? 'idle',
    };
  }

  if (skippedSlots.length > 0) {
    const names = skippedSlots.map(s => s.item?.name || s.slotKey).join('、');
    notes.push(`当前种族/性别暂无「${names}」模型，已跳过渲染`);
  }
  const notice = notes.length > 0 ? `${notes.join('；')}。` : '';

  const singleHeadLike = !hasMainWeapon && !hasOffWeapon
    && mountedGear.length === 1
    && [3, 9, 10, 100].includes(mountedGear[0].piece.equipSlotCategory);

  return {
    scene: {
      entities,
      ...(attachments.length > 0 ? {attachments} : {}),
    },
    recommendedPreset: singleHeadLike ? 'head' : 'full',
    poseContext,
    ...(notice ? {notice} : {}),
    ...(skippedSlots.length > 0 ? {skippedSlots} : {}),
  };
}
