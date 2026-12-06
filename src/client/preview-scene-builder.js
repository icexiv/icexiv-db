// Pure scene builder for IceXIV DB 3D previews: maps item spec + UI state to PreviewScene.
import {resolveHeldAttachment} from './game-tables.js';
import {equipmentPiece, equipmentMdlPath} from './equipment-model.js';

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

const mountPapCache = new WeakMap();
export async function resolveMountAnimation(source, mc, {signal, kind = 'mount'} = {}) {
  if (!source?.exists || !Array.isArray(mc)) return null;
  const [t, m, b] = mc;
  const charaKind = t === 2 ? 'demihuman' : 'monster';
  const id = (t === 2 ? 'd' : 'm') + String(m).padStart(4, '0');
  const key = `${charaKind}/${id}/${b}/${kind}`;
  let perSource = mountPapCache.get(source);
  if (!perSource) {
    perSource = new Map();
    mountPapCache.set(source, perSource);
  }
  if (perSource.has(key)) return perSource.get(key);
  const bodies = [...new Set([b || 1, 1])];
  const papName = kind === 'companion' ? 'monster.pap' : 'mount.pap';
  for (const body of bodies) {
    const pap = `chara/${charaKind}/${id}/animation/a${String(body).padStart(4, '0')}/bt_common/resident/${papName}`;
    if (await source.exists(pap, {signal})) {
      const anim = {pap, record: 'auto'};
      perSource.set(key, anim);
      return anim;
    }
  }
  perSource.set(key, null);
  return null;
}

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
      spec: {kind: 'emote', itemId: spec.itemId, ...target},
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
  return ['equipment', 'outfit', 'weapon', 'heldProp', 'facewear', 'mount', 'customize', 'emote'].includes(kind);
}

export async function loadEmoteProgram(source, spec, {signal} = {}) {
  // Item-keyed published programs identify their actual target by ActionTimeline.
  const meta = await source.readJson(`_actions/${spec.itemId}.json`, {signal});
  const target = meta.targets?.find(entry => entry.emote === spec.emote);
  const bundles = target?.programs?.length
    ? target.programs.map(program => program.bundle)
    : [meta.bundle];
  const matches = bundles.some(bundle => bundle && spec.timelines.some(([id, key]) =>
    id === bundle.timeline && bundle.entry === `chara/action/${key}.tmb`));
  if (!matches) throw new DOMException(`动作 #${spec.emote} 的时间轴尚未收录`, 'NotFoundError');
  return meta;
}

export function describeCapabilities(spec, {actors = {}, mountMeta = null, stains = {}} = {}) {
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
  };
}

export function availableGenders(race, {actors = {}, mountMeta = null} = {}) {
  return [0, 1].filter(g => actors[`${race}-${g}`] && (!mountMeta || mountMeta.seats?.[0]?.riders?.[`${race}-${g}`]));
}

export function buildStandaloneEntity(spec, stainIds = [0, 0], subIndex = 0) {
  const kind = spec.kind;
  if (kind === 'equipment' || kind === 'facewear') {
    const piece = equipmentPiece(spec, stainIds);
    return {
      id: 'item',
      asset: {
        kind: 'equipment',
        model: equipmentMdlPath(piece, 101),
        ...piece,
        raceId: 101,
      },
    };
  }
  if (kind === 'weapon' || kind === 'heldProp') {
    const models = [spec.modelMain, ...(spec.modelSub ? [spec.modelSub] : [])];
    const selected = models[subIndex] ?? models[0];
    if (stainIds[0] || stainIds[1]) {
      return {
        id: 'item',
        asset: {
          kind: 'weapon',
          model: weaponMdlPath(selected),
          itemId: spec.itemId ?? 0,
          modelMain: selected,
          stainIds,
        },
      };
    }
    return {
      id: 'item',
      asset: {kind: 'weapon', model: weaponMdlPath(selected), modelMain: selected, itemId: spec.itemId ?? 0, resident: true},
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

export async function buildPreviewScene(spec, state, {actors = {}, mountMeta = null, actionMeta = null, source, sdk, signal} = {}) {
  const {mode, race, gender, subIndex, stainIds, colorIdx, extraOn} = state;

  if (mode === 'standalone') {
    const entity = buildStandaloneEntity(spec, stainIds, subIndex);
    if (!entity) throw Error(`不支持的预览类型：${spec.kind}`);
    if (spec.kind === 'mount' || spec.kind === 'companion') {
      const forms = spec.forms ?? [{target: spec.target, modelChara: spec.modelChara}];
      const mc = forms[subIndex]?.modelChara ?? spec.modelChara;
      const animation = await resolveMountAnimation(source, mc, {signal, kind: spec.kind});
      if (animation) entity.asset = {...entity.asset, animation};
    }
    return {scene: {entities: [entity]}, recommendedPreset: 'full'};
  }

  const actorKey = `${race}-${gender}`;
  const baseActor = actors[actorKey];
  if (!baseActor) throw Error(`缺少角色预设 ${actorKey}`);
  const clade = baseActor.sklb.split('/')[2];

  if (spec.kind === 'equipment' || spec.kind === 'facewear' || spec.kind === 'outfit') {
    const outfit = spec.kind === 'outfit';
    const gear = (outfit ? spec.members : [spec]).map(member => ({
      id: outfit ? `gear:${member.itemId}` : 'gear',
      asset: {kind: 'equipment', ...equipmentPiece(member, stainIds)},
    }));
    return {
      scene: {
        entities: [{id: 'wearer', asset: {kind: 'actor', ...baseActor}}, ...gear],
        attachments: gear.map(({id}) => ({kind: 'wear', parent: 'wearer', child: id})),
      },
      recommendedPreset: !outfit && [3, 9, 10].includes(gear[0].asset.equipSlotCategory) ? 'head' : 'full',
    };
  }

  if (spec.kind === 'weapon' || spec.kind === 'heldProp') {
    const selected = (subIndex === 1 && spec.modelSub) ? spec.modelSub : spec.modelMain;
    const att = await resolveHeldAttachment(source, clade, selected, {signal});
    const weaponEntity = buildStandaloneEntity({...spec, modelMain: selected, modelSub: undefined}, stainIds, 0);
    return {
      scene: {
        entities: [
          {id: 'wearer', asset: {kind: 'actor', ...baseActor}},
          weaponEntity,
        ],
        attachments: [{parent: 'wearer', child: weaponEntity.id, anchor: att.anchor, offset: att.offset}],
      },
      recommendedPreset: 'full',
    };
  }

  if (spec.kind === 'mount' && mountMeta) {
    const mountEntity = buildStandaloneEntity(spec, stainIds, subIndex);
    const forms = spec.forms ?? [{target: spec.target, modelChara: spec.modelChara}];
    const mc = forms[subIndex]?.modelChara ?? spec.modelChara;
    const animation = await resolveMountAnimation(source, mc, {signal});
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
    return {
      scene: {
        entities: [{id: 'actor', asset: {kind: 'actor', ...baseActor}}],
        actions: [{
          id: 'emote',
          target: 'actor',
          label: spec.name,
          program,
          preview,
        }],
        initial: {action: 'emote'},
      },
      recommendedPreset: 'full',
    };
  }

  throw Error(`不支持的预览模式：${spec.kind} (${mode})`);
}
