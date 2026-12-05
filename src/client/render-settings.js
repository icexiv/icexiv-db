// Renderer-owned settings are discovered from the SDK schema. The DB must not
// duplicate option lists, defaults, ranges, or setting IDs in its UI.
function formatSettingValue(setting, value) {
  if (setting.type === 'enum') {
    return setting.values?.find(option => Object.is(option.value, value))?.label ?? String(value);
  }
  if (setting.type === 'boolean') return value ? '开启' : '关闭';
  return String(value);
}

export async function discoverRenderSettings(viewport) {
  const capabilities = await viewport.getRenderCapabilities();
  const values = {};
  for (const setting of capabilities.settings) {
    values[setting.id] = (await viewport.getRenderSetting(setting.id)) ?? setting.default;
  }
  return {capabilities, values};
}

export function createRenderSettingsPanel({viewport, capabilities, values, onError} = {}) {
  const section = document.createElement('section');
  section.className = 'sec';
  section.hidden = capabilities.settings.length === 0;
  const title = document.createElement('h4');
  title.className = 'sec-title';
  title.textContent = '渲染';
  section.append(title);

  const records = new Map();
  const onRenderSettingChange = event => {
    const record = records.get(event.detail?.id);
    if (!record) return;
    record.current = event.detail.value;
    record.sync(record.current);
  };
  viewport.addEventListener('rendersettingchange', onRenderSettingChange);

  for (const setting of capabilities.settings) {
    const field = document.createElement('div');
    field.className = 'field';

    const head = document.createElement('div');
    head.className = 'param-head';
    const label = document.createElement('span');
    label.textContent = setting.label;
    const valueButton = document.createElement('button');
    valueButton.type = 'button';
    valueButton.className = 'param-val';
    valueButton.title = '点击恢复此项默认值';
    head.append(label, valueButton);

    const record = {
      setting,
      current: values[setting.id] ?? setting.default,
      controls: [],
      busy: false,
      sync: value => { valueButton.textContent = formatSettingValue(setting, value); },
    };
    const setDisabled = disabled => {
      for (const control of record.controls) control.disabled = disabled || !setting.runtimeSwitchable;
    };
    const apply = async value => {
      if (record.busy || !setting.runtimeSwitchable || Object.is(value, record.current)) return;
      record.busy = true;
      setDisabled(true);
      try {
        await viewport.setRenderSetting(setting.id, value);
        record.current = value;
        record.sync(value);
      } catch (error) {
        record.sync(record.current);
        onError?.(error);
      } finally {
        record.busy = false;
        setDisabled(false);
      }
    };
    valueButton.onclick = () => apply(setting.default);
    record.controls.push(valueButton);
    field.append(head);

    if (setting.description) {
      const description = document.createElement('span');
      description.className = 'field-help';
      description.textContent = setting.description;
      field.append(description);
    }

    if (setting.type === 'enum') {
      const select = document.createElement('select');
      select.className = 'select';
      select.setAttribute('aria-label', setting.label);
      for (const [index, option] of setting.values.entries()) {
        select.add(new Option(option.label, String(index)));
      }
      select.value = String(Math.max(0, setting.values.findIndex(option => Object.is(option.value, record.current))));
      select.onchange = () => apply(setting.values[Number(select.value)].value);
      record.controls.push(select);
      record.sync = value => {
        const index = setting.values.findIndex(option => Object.is(option.value, value));
        select.value = String(Math.max(0, index));
        valueButton.textContent = formatSettingValue(setting, value);
      };
      field.append(select);
    } else if (setting.type === 'boolean') {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pill-toggle render-toggle';
      button.setAttribute('aria-label', setting.label);
      button.onclick = () => apply(!record.current);
      record.controls.push(button);
      record.sync = value => {
        button.textContent = formatSettingValue(setting, value);
        button.setAttribute('aria-pressed', String(Boolean(value)));
        valueButton.textContent = formatSettingValue(setting, value);
      };
      field.append(button);
    } else if (setting.type === 'number') {
      const hasRange = Number.isFinite(setting.min) && Number.isFinite(setting.max) && setting.max > setting.min;
      const control = document.createElement('input');
      control.type = hasRange ? 'range' : 'number';
      control.className = hasRange ? 'param-range' : 'select render-number';
      control.setAttribute('aria-label', setting.label);
      if (setting.min !== undefined) control.min = String(setting.min);
      if (setting.max !== undefined) control.max = String(setting.max);
      if (setting.step !== undefined) control.step = String(setting.step);
      else if (hasRange) control.step = 'any';
      const syncControl = value => {
        control.value = String(value);
        if (hasRange) {
          const progress = (value - setting.min) / (setting.max - setting.min) * 100;
          control.style.setProperty('--progress', `${Math.max(0, Math.min(100, progress)).toFixed(1)}%`);
        }
      };
      control.onchange = () => apply(Number(control.value));
      record.controls.push(control);
      record.sync = value => {
        syncControl(value);
        valueButton.textContent = formatSettingValue(setting, value);
      };
      field.append(control);
    } else {
      const unsupported = document.createElement('span');
      unsupported.className = 'field-help';
      unsupported.textContent = `不支持的渲染设置类型：${setting.type}`;
      field.append(unsupported);
    }

    record.sync(record.current);
    setDisabled(false);
    records.set(setting.id, record);
    section.append(field);
  }

  return {
    section,
    destroy() {
      viewport.removeEventListener('rendersettingchange', onRenderSettingChange);
    },
  };
}
