// Unified WebGPU 3D preview viewer: builds generic Scenes from data/ item facts
// and feeds viewport.loadScene(scene, { source }) backed by the B+Tree VFS.
import {sharedVfsSource} from './vfs-source.js';
import {resolveHeldAttachment} from './game-tables.js';

const RACES = [
  ['1', '中原之民'], ['1h', '高地之民'], ['2', '精灵族'], ['3', '拉拉菲尔族'],
  ['4', '猫魅族'], ['5', '鲁加族'], ['6', '敖龙族'], ['7', '硌狮族'], ['8', '维埃拉族'],
];

const HAIR_PRESETS = [
  ['默认', null], ['纯黑', 0], ['深棕', 28], ['栗棕', 54], ['金发', 90],
  ['银白', 184], ['樱粉', 132], ['酒红', 112], ['冰蓝', 156], ['薄荷', 168],
];
const PAINT_PRESETS = [
  ['黑', 0], ['白', 7], ['红', 12], ['粉', 20], ['蓝', 52], ['紫', 68], ['金', 36],
];

const PHASES = {
  engine: '加载渲染器',
  'model-files': '加载模型文件',
  'actor-files': '加载角色文件',
  'action-files': '加载动作文件',
  'unpack-model': '装配模型',
  'unpack-effect': '装配特效',
  'first-frame': '绘制首帧',
  materials: '加载材质',
  geometry: '读取模型几何',
};

let stainsPromise;
function loadStains(root) {
  if (!stainsPromise) {
    const indexAttr = document.querySelector('#item-lookup')?.dataset.index;
    const stainsUrl = indexAttr
      ? new URL('stains.json', new URL(indexAttr, document.baseURI))
      : new URL('stains.json', root);
    stainsPromise = fetch(stainsUrl).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
  }
  return stainsPromise;
}

function unpackWeaponModel(raw) {
  const v = BigInt(raw);
  return {w: Number(v & 65535n), b: Number((v >> 16n) & 65535n), variant: Number((v >> 32n) & 65535n)};
}

function weaponMdlPath(raw) {
  const {w, b} = unpackWeaponModel(raw);
  return `chara/weapon/w${String(w).padStart(4, '0')}/obj/body/b${String(b).padStart(4, '0')}/model/w${String(w).padStart(4, '0')}b${String(b).padStart(4, '0')}.mdl`;
}

function equipmentMdlPath(slot, modelMain, raceId = 101) {
  const id = Number(BigInt(modelMain) & 65535n);
  const acc = [9, 10, 11, 12].includes(slot);
  const slotNames = {3: 'met', 4: 'top', 5: 'glv', 7: 'dwn', 8: 'sho', 9: 'ear', 10: 'nek', 11: 'wrs', 12: 'rir', 15: 'top', 16: 'top', 18: 'dwn', 19: 'top', 20: 'top', 21: 'top', 22: 'top', 23: 'top'};
  const part = slotNames[slot] ?? 'top';
  const key = (acc ? 'a' : 'e') + String(id).padStart(4, '0');
  const folder = acc ? 'accessory' : 'equipment';
  return `chara/${folder}/${key}/model/c${String(raceId).padStart(4, '0')}${key}_${part}.mdl`;
}

function charaModelPath(mc) {
  const [t, m, b] = mc;
  const ms = String(m).padStart(4, '0'), bs = String(b).padStart(4, '0');
  return t === 2
    ? `chara/demihuman/d${ms}/obj/equipment/e${bs}/model/d${ms}e${bs}_top.mdl`
    : `chara/monster/m${ms}/obj/body/b${bs}/model/m${ms}b${bs}.mdl`;
}

function bindSceneChoices(viewport, before, onError) {
  let menus = [];
  const sync = () => {
    for (const m of menus) m.remove();
    menus = [];
    const {parts, actions, selected, variants = {}} = viewport.sceneControls;
    const groups = Object.entries(variants);
    for (const [label, choices, current, select] of [
      ...(groups.length > 1 ? groups.map(([entity, options]) => [entity, options, selected.variants?.[entity] ?? options[0].id, id => viewport.selectVariant(entity, id)]) : []),
      ['模型部件', parts, selected.part, id => viewport.selectPart(id)],
      ['动作', actions, selected.action, id => viewport.selectAction(id || null)],
    ]) {
      if (choices.length < (label === '动作' ? 1 : 2)) continue;
      const menu = document.createElement('select');
      menu.setAttribute('aria-label', label);
      if (label === '动作') menu.add(new Option('无动作', ''));
      for (const choice of choices) menu.add(new Option(choice.label, choice.id));
      menu.value = current ?? '';
      menu.onchange = async () => {
        menu.disabled = true;
        try { await select(menu.value); }
        catch (e) { menu.value = current ?? ''; if (menu.isConnected) onError(e); }
        finally { menu.disabled = false; }
      };
      before.before(menu);
      menus.push(menu);
    }
  };
  viewport.addEventListener('scenechange', sync);
  viewport.addEventListener('emptied', () => { for (const m of menus) m.remove(); menus = []; });
}

function buildStandaloneEntity(spec, stainIds, subIndex = 0) {
  const kind = spec.kind;
  if (kind === 'equipment') {
    return {
      id: 'item',
      asset: {
        kind: 'object',
        model: equipmentMdlPath(spec.slot, spec.modelMain),
        spec: {
          kind: 'equipment',
          itemId: spec.itemId ?? 0,
          modelMain: spec.modelMain,
          ...(spec.modelSub ? {modelSub: spec.modelSub} : {}),
          equipSlotCategory: spec.slot,
          raceId: 101,
          stainIds,
        },
      },
    };
  }
  if (kind === 'facewear') {
    return {
      id: 'item',
      asset: {
        kind: 'object',
        model: equipmentMdlPath(3, spec.model),
        spec: {
          kind: 'equipment',
          itemId: spec.itemId ?? 0,
          modelMain: spec.model,
          equipSlotCategory: 3,
          raceId: 101,
          stainIds: [0, 0],
        },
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
          kind: 'object',
          model: weaponMdlPath(selected),
          spec: {kind: 'weapon', itemId: spec.itemId ?? 0, modelMain: selected, stainIds},
        },
      };
    }
    return {
      id: 'item',
      asset: {kind: 'weapon', model: weaponMdlPath(selected), main: selected, resident: true},
    };
  }
  if (kind === 'mount' || kind === 'companion' || kind === 'ornament') {
    const forms = spec.forms ?? [{target: spec.target, modelChara: spec.modelChara}];
    const mc = forms[subIndex]?.modelChara ?? spec.modelChara;
    const [t, m, b, v] = mc;
    return {
      id: 'item',
      asset: {
        kind: 'object',
        model: charaModelPath(mc),
        spec: {
          kind: 'chara',
          charaKind: kind,
          modelId: m,
          baseId: b,
          variantId: v || 1,
          isDemihuman: t === 2,
        },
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
        kind: 'object',
        model: `chara/demihuman/d0001/obj/equipment/e${String(bodyId).padStart(4, '0')}/model/d0001e${String(bodyId).padStart(4, '0')}_top.mdl`,
        spec: {kind: 'chocobo', headId, bodyId, feetId, headVariant, bodyVariant, feetVariant},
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
        kind: 'object',
        model: `bgcommon/hou/${kind}/general/${String(mkey).padStart(4, '0')}/asset/${prefix}_b0_m${String(mkey).padStart(4, '0')}.sgb`,
        spec: {kind: 'furniture', furnitureKind: kind, modelKey: mkey},
      },
    };
  }
  return null;
}

export function mountPreview(host, spec, assets, root) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = spec.kind === 'emote' ? '查看动作' : spec.kind === 'customize' ? '预览外观' : '查看 3D 模型';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  host.append(button, status);
  host.hidden = false;

  const viewportUrl = new URL('./model-sdk/icexiv-viewport.js', import.meta.url);
  const controlsUrl = new URL('./model-sdk/icexiv-controls.js', import.meta.url);
  let session;
  let frame;

  function close() {
    session?.abort();
    session = undefined;
    frame?.remove();
    frame = undefined;
    button.disabled = false;
    button.hidden = false;
    status.textContent = '';
  }

  async function open() {
    session = new AbortController();
    const {signal} = session;
    const fail = err => {
      if (signal.aborted) return;
      if (err?.name === 'NotFoundError') {
        close();
        status.textContent = ' 该物品暂无可用的 3D 资源。';
        return;
      }
      close();
      status.textContent = ` 无法加载预览：${err.message}`;
    };

    button.hidden = true;
    status.textContent = '';
    frame = document.createElement('div');
    frame.innerHTML = `<section class="preview-frame" aria-label="3D 预览视窗">
      <div class="preview-head"><strong></strong><div class="preview-head-tools">
      <button type="button" class="preview-close" aria-label="关闭预览">关闭 <span aria-hidden="true">×</span></button>
      </div></div>
      <div class="preview-stage"><label class="preview-progress"><span></span><progress></progress></label></div>
    </section>`;
    const headTools = frame.querySelector('.preview-head-tools');
    const titleEl = frame.querySelector('.preview-head strong');
    const closeBtn = frame.querySelector('.preview-close');
    const stageBox = frame.querySelector('.preview-stage');
    const meter = stageBox.querySelector('.preview-progress');
    const meterText = meter.querySelector('span');
    const meterBar = meter.querySelector('progress');

    titleEl.textContent = document.querySelector('#item-detail h1')?.textContent || '3D 预览';
    status.before(frame);
    closeBtn.onclick = () => { close(); button.focus({preventScroll: true}); };
    closeBtn.focus({preventScroll: true});

    const progress = (phase, done = 0, total = 0) => {
      if (signal.aborted) return;
      meter.hidden = !phase;
      if (!phase) return;
      meterText.textContent = (PHASES[phase] ?? phase) + (total > 0 ? ` · ${done}/${total}` : '…');
      if (total > 0) { meterBar.max = total; meterBar.value = done; } else meterBar.removeAttribute('value');
    };

    try {
      if (!navigator.gpu) throw Error('浏览器不支持 WebGPU');
      progress('engine');
      const source = sharedVfsSource(assets);
      const [sdk] = await Promise.all([import(viewportUrl), import(controlsUrl)]);
      signal.throwIfAborted();

      const vp = document.createElement('icexiv-viewport');
      const transport = document.createElement('icexiv-controls');
      transport.target = vp;
      transport.hidden = true;
      meter.after(vp, transport);

      const toggleFx = document.createElement('button');
      const replayFx = document.createElement('button');
      toggleFx.type = replayFx.type = 'button';
      toggleFx.hidden = replayFx.hidden = true;
      toggleFx.textContent = '常驻特效';
      replayFx.textContent = '重播';
      closeBtn.before(toggleFx, replayFx);

      bindSceneChoices(vp, closeBtn, err => { status.textContent = err.message; });
      vp.addEventListener('loadprogress', ({detail}) => progress(detail.phase, detail.done, detail.total));
      vp.addEventListener('error', ({detail}) => { if (!signal.aborted) status.textContent = detail?.message ?? String(detail); });
      vp.addEventListener('scenechange', ({detail}) => {
        transport.hidden = !detail.timeline && !detail.playback;
        toggleFx.hidden = !detail.resident;
        const on = Boolean(detail.resident && vp.residentEnabled);
        replayFx.hidden = !on;
        toggleFx.setAttribute('aria-pressed', String(on));
      });
      toggleFx.onclick = () => vp.setEffectEnabled(!vp.residentEnabled).catch(e => { status.textContent = e.message; });
      replayFx.onclick = () => vp.replayEffect().catch(e => { status.textContent = e.message; });

      // Load shared actor table when relevant
      const canUseActor = ['equipment', 'weapon', 'heldProp', 'facewear', 'mount', 'customize', 'emote'].includes(spec.kind);
      const actors = canUseActor ? await source.readJson('_actors.json', {signal}).catch(() => ({})) : {};
      const mountMeta = spec.kind === 'mount'
        ? await source.readJson(`_mounts/${spec.itemId}.json`, {signal}).catch(() => null)
        : null;
      const actionMeta = spec.kind === 'emote'
        ? await source.readJson(`_actions/${spec.itemId}.json`, {signal}).catch(() => null)
        : null;
      if (spec.kind === 'emote' && !actionMeta) {
        throw new DOMException('动作资源尚未收录', 'NotFoundError');
      }

      const actorOnly = spec.kind === 'emote' || spec.kind === 'customize';
      const hasTryOn = !actorOnly && Object.keys(actors).length > 0 && (
        ['equipment', 'weapon', 'heldProp', 'facewear'].includes(spec.kind) || Boolean(mountMeta?.seats?.length)
      );

      let mode = actorOnly ? 'actor' : 'standalone';
      let race = '6';
      let gender = 1;
      let subIndex = 0;
      let stainIds = [0, 0];
      let colorIdx = null;
      let extraOn = false;
      let activeReq;

      const availRaces = RACES.filter(([id]) => actors[`${id}-0`] || actors[`${id}-1`]);
      if (!availRaces.some(([id]) => id === race) && availRaces.length) race = availRaces[0][0];

      // Build dynamic runtime controls
      const actorTools = document.createElement('div');
      actorTools.className = 'preview-head-tools';
      actorTools.hidden = !actorOnly;

      let raceSelect, genderBtns = [];
      if (canUseActor && availRaces.length) {
        raceSelect = document.createElement('select');
        raceSelect.className = 'action-race';
        raceSelect.setAttribute('aria-label', '预览种族');
        for (const [id, label] of availRaces) raceSelect.add(new Option(label, id));
        raceSelect.value = race;

        const gBox = document.createElement('div');
        gBox.className = 'action-gender';
        gBox.setAttribute('role', 'group');
        gBox.innerHTML = `<button type="button" data-gender="0" aria-pressed="false">男</button><button type="button" data-gender="1" aria-pressed="true">女</button>`;
        genderBtns = [...gBox.querySelectorAll('button')];

        const pBox = document.createElement('div');
        pBox.className = 'preview-camera-presets';
        pBox.setAttribute('role', 'group');
        pBox.innerHTML = `<button type="button" data-preset="full" aria-pressed="true">全身</button><button type="button" data-preset="upper" aria-pressed="false">半身</button><button type="button" data-preset="head" aria-pressed="false">头部</button>`;
        const pBtns = [...pBox.querySelectorAll('button')];
        for (const b of pBtns) {
          b.onclick = () => {
            for (const x of pBtns) x.setAttribute('aria-pressed', String(x === b));
            vp.setCameraPreset?.(b.dataset.preset);
          };
        }
        actorTools.append(raceSelect, gBox, pBox);
      }

      const syncGender = () => {
        if (!raceSelect) return;
        const opts = [0, 1].filter(g => actors[`${race}-${g}`] && (!mountMeta || mountMeta.seats[0]?.riders?.[`${race}-${g}`]));
        if (!opts.includes(gender)) gender = opts[0] ?? 0;
        for (const b of genderBtns) {
          const v = Number(b.dataset.gender);
          b.setAttribute('aria-pressed', String(v === gender));
          b.disabled = !opts.includes(v);
        }
      };

      // Mode switch (Standalone vs Try-On / Mount)
      if (hasTryOn) {
        const modeBox = document.createElement('div');
        modeBox.className = 'preview-mode';
        modeBox.setAttribute('role', 'group');
        const tryLabel = spec.kind === 'mount' ? '骑乘' : '试穿';
        modeBox.innerHTML = `<button type="button" data-mode="standalone" aria-pressed="true">单件</button><button type="button" data-mode="actor" aria-pressed="false">${tryLabel}</button>`;
        const modeBtns = [...modeBox.querySelectorAll('button')];
        for (const b of modeBtns) {
          b.onclick = () => {
            if (b.dataset.mode === mode) return;
            mode = b.dataset.mode;
            for (const x of modeBtns) x.setAttribute('aria-pressed', String(x === b));
            actorTools.hidden = mode !== 'actor';
            renderScene().catch(e => { progress(null); status.textContent = e.message; });
          };
        }
        closeBtn.before(modeBox);
      }

      // Sub-part / variant selector (weapon main+sub, multi-form companions, multi-key furniture)
      const subLabels = spec.kind === 'weapon' && spec.modelSub ? ['主件', '副件']
        : spec.forms?.length > 1 ? spec.forms.map((_, i) => `形态 ${i + 1}`)
        : spec.housingKeys?.length > 1 ? spec.housingKeys.map((k, i) => `模型 ${i + 1} (#${k})`)
        : null;
      if (subLabels) {
        const subSel = document.createElement('select');
        subSel.setAttribute('aria-label', '选择部件');
        subLabels.forEach((lbl, i) => subSel.add(new Option(lbl, String(i))));
        subSel.onchange = () => {
          subIndex = Number(subSel.value);
          renderScene().catch(e => { progress(null); status.textContent = e.message; });
        };
        closeBtn.before(subSel);
      }

      // Dye pickers (runtime stainIds control!)
      if (spec.dyeCount > 0 && ['equipment', 'weapon'].includes(spec.kind)) {
        const stains = await loadStains(root);
        const stainEntries = Object.entries(stains).sort((a, b) => Number(a[0]) - Number(b[0]));
        if (stainEntries.length) {
          for (let channel = 0; channel < Math.min(2, spec.dyeCount); channel++) {
            const sel = document.createElement('select');
            sel.setAttribute('aria-label', channel === 0 ? '染色槽 1' : '染色槽 2');
            sel.add(new Option(channel === 0 ? '染色1：原色' : '染色2：原色', '0'));
            for (const [id, info] of stainEntries) sel.add(new Option(info.name, id));
            sel.onchange = () => {
              stainIds = [...stainIds];
              stainIds[channel] = Number(sel.value);
              renderScene().catch(e => { progress(null); status.textContent = e.message; });
            };
            closeBtn.before(sel);
          }
        }
      }

      // Customize controls (hair / facepaint color & highlight/flip)
      if (spec.kind === 'customize') {
        const isPaint = spec.featureKind === 'facepaint';
        const colorSel = document.createElement('select');
        colorSel.setAttribute('aria-label', isPaint ? '面妆颜色' : '发色');
        for (const [lbl, val] of (isPaint ? PAINT_PRESETS : HAIR_PRESETS)) {
          colorSel.add(new Option(`${isPaint ? '面妆色' : '发色'}：${lbl}`, val === null ? '' : String(val)));
        }
        colorSel.onchange = () => {
          colorIdx = colorSel.value === '' ? null : Number(colorSel.value);
          renderScene().catch(e => { progress(null); status.textContent = e.message; });
        };
        const extraBtn = document.createElement('button');
        extraBtn.type = 'button';
        extraBtn.textContent = isPaint ? '左右翻转' : '挑染';
        extraBtn.setAttribute('aria-pressed', 'false');
        extraBtn.onclick = () => {
          extraOn = !extraOn;
          extraBtn.setAttribute('aria-pressed', String(extraOn));
          renderScene().catch(e => { progress(null); status.textContent = e.message; });
        };
        actorTools.append(colorSel, extraBtn);
      }

      if (canUseActor && availRaces.length) {
        closeBtn.before(actorTools);
        raceSelect.onchange = () => {
          race = raceSelect.value;
          syncGender();
          renderScene().catch(e => { progress(null); status.textContent = e.message; });
        };
        for (const b of genderBtns) {
          b.onclick = () => {
            if (b.disabled) return;
            gender = Number(b.dataset.gender);
            syncGender();
            renderScene().catch(e => { progress(null); status.textContent = e.message; });
          };
        }
      }

      syncGender();

      async function renderScene() {
        activeReq?.abort();
        activeReq = new AbortController();
        const sig = AbortSignal.any([signal, activeReq.signal]);
        status.textContent = '';

        let scene;
        let preset = null;

        if (mode === 'standalone') {
          const entity = buildStandaloneEntity(spec, stainIds, subIndex);
          if (!entity) throw Error(`不支持的预览类型：${spec.kind}`);
          scene = {entities: [entity]};
        } else {
          const actorKey = `${race}-${gender}`;
          const baseActor = actors[actorKey];
          if (!baseActor) throw Error(`缺少角色预设 ${actorKey}`);
          const clade = baseActor.sklb.split('/')[2];

          if (spec.kind === 'equipment' || spec.kind === 'facewear') {
            const slot = spec.kind === 'facewear' ? 3 : spec.slot;
            const modelMain = spec.kind === 'facewear' ? spec.model : spec.modelMain;
            scene = {
              entities: [
                {id: 'wearer', asset: {kind: 'actor', ...baseActor}},
                {id: 'gear', asset: {kind: 'equipment', piece: {
                  itemId: spec.itemId ?? 0,
                  modelMain,
                  ...(spec.modelSub ? {modelSub: spec.modelSub} : {}),
                  equipSlotCategory: slot,
                  stainIds,
                }}},
              ],
              attachments: [{kind: 'wear', parent: 'wearer', child: 'gear'}],
            };
            preset = [3, 9, 10].includes(slot) ? 'head' : 'full';
          } else if (spec.kind === 'weapon' || spec.kind === 'heldProp') {
            const selected = (subIndex === 1 && spec.modelSub) ? spec.modelSub : spec.modelMain;
            const att = await resolveHeldAttachment(source, clade, selected, {signal: sig});
            const weaponEntity = buildStandaloneEntity({...spec, modelMain: selected, modelSub: undefined}, stainIds, 0);
            scene = {
              entities: [
                {id: 'wearer', asset: {kind: 'actor', ...baseActor}},
                weaponEntity,
              ],
              attachments: [{parent: 'wearer', child: weaponEntity.id, anchor: att.anchor, offset: att.offset}],
            };
            preset = 'full';
          } else if (spec.kind === 'mount' && mountMeta) {
            const mountEntity = buildStandaloneEntity(spec, stainIds, subIndex);
            const baseScene = {entities: [mountEntity]};
            scene = sdk.mountedScene(baseScene, mountMeta, [{seat: 0, key: actorKey, actor: baseActor, id: 'rider:0'}]);
          } else if (spec.kind === 'customize') {
            const customize = [...baseActor.customize];
            if (spec.featureKind === 'facepaint') {
              customize[16] = spec.featureId;
              customize[17] = extraOn ? 128 : 0;
              if (colorIdx !== null) customize[18] = colorIdx;
            } else {
              customize[6] = spec.featureId;
              if (colorIdx !== null) customize[7] = colorIdx;
              customize[8] = extraOn ? 128 : 0;
              if (extraOn) customize[9] = colorIdx !== null ? colorIdx : 184;
            }
            scene = {entities: [{id: 'actor', asset: {kind: 'actor', ...baseActor, customize}}]};
            preset = 'head';
          } else if (spec.kind === 'emote' && actionMeta) {
            const progIdx = actionMeta.actorPrograms?.[actorKey];
            const program = progIdx !== undefined ? actionMeta.programs[progIdx].bundle : actionMeta.bundle;
            scene = {
              entities: [{id: 'actor', asset: {kind: 'actor', ...baseActor}}],
              actions: [{id: 'emote', target: 'actor', label: '情感动作', program, preview: actionMeta.preview ?? {units_per_second: 30, bindings: []}}],
              initial: {action: 'emote'},
            };
            preset = 'full';
          }
        }

        const caps = await vp.loadScene(scene, {source, signal: sig});
        sig.throwIfAborted();
        if (preset) await vp.setCameraPreset?.(preset);
        if (caps.resident) await vp.setEffectEnabled(true);
        progress(null);
        if (caps.warnings?.length) status.textContent = caps.warnings.join('；');
      }

      await renderScene();
    } catch (err) {
      fail(err);
    } finally {
      if (!signal.aborted) button.disabled = false;
    }
  }

  button.onclick = () => open();
  return close;
}
