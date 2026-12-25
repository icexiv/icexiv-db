import {hasVisor} from './game-tables.js';
import {previewHelmet} from './preview-scene-builder.js';

const STUDIO_TEXTURE = 'chara/common/texture/offscreen_reflection.tex';

export async function visorTarget(scene, source, signal) {
  const head = previewHelmet(scene);
  if (!head) return null;
  const bytes = await source.read('chara/xls/equipmentparameter/gimmickparameter.gmp', {signal}).catch(() => null);
  return bytes && hasVisor(bytes, head.setId) ? head.entity : null;
}

export function updateFrame(viewport, patch) {
  viewport.frameOptions = {...viewport.frameOptions, ...patch};
}

export async function setProbe(viewport, source, mode, signal) {
  if (mode === 'retailStudio') {
    // Preflight the optional texture only on demand. The SDK reuses the VFS cache.
    const texture = await source.read(STUDIO_TEXTURE, {signal}).catch(() => null);
    signal.throwIfAborted();
    if (!texture) mode = 'procedural';
  }
  await viewport.setSceneEnvironment({probe: {mode}});
  return mode;
}

export function effectSelect(label, choices, initial, apply, onError) {
  const row = document.createElement('label');
  row.className = 'field-label effect-row';
  row.textContent = label;
  const select = document.createElement('select');
  select.className = 'select';
  select.setAttribute('aria-label', label);
  for (const [key, text] of Object.entries(choices)) select.add(new Option(text, key));
  select.value = initial;
  let current = initial;
  select.onchange = async () => {
    select.disabled = true;
    try {
      await apply(select.value);
      current = select.value;
    } catch (error) {
      select.value = current;
      onError(error);
    } finally {
      select.disabled = false;
    }
  };
  row.append(select);
  return {
    row,
    select,
    setValue(value) {
      current = value;
      select.value = value;
    },
  };
}

export function createImageControls({
  viewport,
  source,
  signal,
  renderSettings,
  makeRangeControl,
  onError,
  initialQualityTier = 'auto',
  onQualityChange,
}) {
  const section = document.createElement('section');
  section.className = 'sec';
  const frame = patch => updateFrame(viewport, patch);
  const choice = (label, values, initial, apply) => effectSelect(label, values, initial, apply, onError);
  const {capabilities, values} = renderSettings;
  let antialiasing;
  let userChangedQuality = false;
  const syncAntialiasingForQuality = qualityTier => {
    // Medium and Low force one sample. Keep the preferred MSAA setting for Auto/High.
    if (!antialiasing) return;
    const singleSample = qualityTier === 'medium' || qualityTier === 'low';
    for (const option of antialiasing.options) option.disabled = singleSample && Number(option.value) > 1;
    if (!viewport.taaEnabled) antialiasing.value = String(singleSample ? 1 : viewport.msaaSamples ?? values.msaa);
  };
  const quality = choice('画质', {auto: '自动', high: '高', medium: '中', low: '低'}, initialQualityTier, qualityTier => {
    userChangedQuality = true;
    frame({qualityTier});
    syncAntialiasingForQuality(qualityTier);
    onQualityChange?.(qualityTier, {userInitiated: true});
  });
  const gamma = makeRangeControl({
    label: 'Gamma', min: 0, max: 100, step: 1, defaultValue: 50, format: String,
    onInput: gammaSlider => frame({gammaSlider}),
  });
  gamma.row.hidden = true;
  const output = choice('输出', {legacySrgb: '默认预览', gameSqrtUnorm: '游戏原版 (sqrt)'}, 'legacySrgb',
    outputColorMode => {
      gamma.row.hidden = outputColorMode !== 'gameSqrtUnorm';
      frame({outputColorMode, gammaSlider: Number(gamma.range.value)});
    });
  const probe = choice('环境反射', {procedural: '默认程序光', retailStudio: '游戏试衣间'}, 'procedural',
    async mode => {
      probe.select.value = await setProbe(viewport, source, mode, signal);
      if (probe.select.value !== mode) {
        probe.select.options[1].disabled = true;
        probe.select.options[1].textContent = '试衣间暂不可用';
      }
    });
  const ao = choice('环境遮蔽', {off: '关闭', gtao: 'GTAO', ssao: 'SSAO'}, 'off',
    aoMode => frame({aoMode}));

  // TAA forces a single sample. Expose it alongside the SDK's MSAA choices.
  const msaa = capabilities.settings.find(setting => setting.id === 'msaa');
  section.append(quality.row, output.row, gamma.row, probe.row, ao.row);
  const replaced = new Set(['ssaoEnabled']);
  if (msaa && capabilities.settings.some(s => s.id === 'taaEnabled')) {
    const samples = Object.fromEntries(msaa.values.map(({value, label}) => [value, label]));
    const aa = choice('抗锯齿', {...samples, taa: '时间抗锯齿 (TAA)'}, String(values.msaa), async mode => {
      if (mode !== 'taa') await viewport.setRenderSetting('msaa', Number(mode));
      await viewport.setRenderSetting('taaEnabled', mode === 'taa');
    });
    antialiasing = aa.select;
    syncAntialiasingForQuality(initialQualityTier);
    section.append(aa.row);
    replaced.add('msaa');
    replaced.add('taaEnabled');
  }
  const setQualityTier = (qualityTier, {userInitiated = false} = {}) => {
    if (userInitiated) userChangedQuality = true;
    quality.setValue(qualityTier);
    frame({qualityTier});
    syncAntialiasingForQuality(qualityTier);
    onQualityChange?.(qualityTier, {userInitiated});
  };
  const remaining = capabilities.settings.filter(s => !replaced.has(s.id));
  return {
    section,
    probe: probe.select,
    quality: quality.select,
    hasUserChangedQuality: () => userChangedQuality,
    setQualityTier,
    remaining,
  };
}
