import test from 'node:test';
import assert from 'node:assert/strict';
import {createRenderSettingsPanel, discoverRenderSettings} from '../src/client/render-settings.js';

const capabilities = {
  version: 1,
  settings: [
    {
      id: 'msaa', label: '抗锯齿', type: 'enum', default: 4,
      values: [{value: 1, label: '关闭'}, {value: 4, label: '4× MSAA'}],
      runtimeSwitchable: true, getter: 'msaaSamples', setter: 'setMsaaSamples',
    },
    {
      id: 'enabled', label: '启用效果', type: 'boolean', default: true,
      runtimeSwitchable: true, getter: 'enabled', setter: 'setEnabled',
    },
    {
      id: 'scale', label: '分辨率倍率', type: 'number', default: 1, min: 0.5, max: 2, step: 0.25,
      runtimeSwitchable: true, getter: 'scale', setter: 'setScale',
    },
    {
      id: 'fixed', label: '固定设置', type: 'number', default: 2,
      runtimeSwitchable: false, getter: 'fixed', setter: 'setFixed',
    },
  ],
};

test('render settings are discovered through the schema with typed values and defaults', async () => {
  const reads = [];
  const viewport = {
    async getRenderCapabilities() { return structuredClone(capabilities); },
    async getRenderSetting(id) {
      reads.push(id);
      return id === 'msaa' ? null : id === 'enabled' ? false : id === 'scale' ? 1.25 : 2;
    },
  };
  const discovered = await discoverRenderSettings(viewport);
  assert.deepEqual(reads, ['msaa', 'enabled', 'scale', 'fixed']);
  assert.deepEqual(discovered.values, {msaa: 4, enabled: false, scale: 1.25, fixed: 2});
});

test('render settings panel builds enum, boolean, number, and read-only controls from the schema', async () => {
  class EventTargetStub {
    listeners = new Map();
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
    dispatchEvent(event) {
      for (const fn of this.listeners.get(event.type) ?? []) fn(event);
      return true;
    }
  }
  class ElementStub extends EventTargetStub {
    constructor(tag) {
      super();
      this.tag = tag;
      this.children = [];
      this.attributes = new Map();
      this.style = {setProperty() {}};
    }
    append(...children) { this.children.push(...children); }
    add(child) { this.children.push(child); }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
  }
  class OptionStub {
    constructor(text, value) { this.text = text; this.value = String(value); }
  }

  const previousDocument = globalThis.document;
  const previousOption = globalThis.Option;
  globalThis.document = {createElement: tag => new ElementStub(tag)};
  globalThis.Option = OptionStub;
  try {
    const calls = [];
    const viewport = new EventTargetStub();
    viewport.setRenderSetting = async (id, value) => {
      calls.push([id, value]);
      viewport.dispatchEvent({type: 'rendersettingchange', detail: {id, value}});
    };
    const panel = createRenderSettingsPanel({
      viewport,
      capabilities,
      values: {msaa: 4, enabled: true, scale: 1, fixed: 2},
    });
    const [enumField, booleanField, numberField, fixedField] = panel.section.children.slice(1);
    const enumSelect = enumField.children.at(-1);
    const booleanButton = booleanField.children.at(-1);
    const numberInput = numberField.children.at(-1);
    const fixedInput = fixedField.children.at(-1);

    assert.equal(enumSelect.value, '1');
    enumSelect.value = '0';
    await enumSelect.onchange();
    assert.deepEqual(calls.at(-1), ['msaa', 1]);
    assert.equal(enumField.children[0].children[1].textContent, '关闭');

    await booleanButton.onclick();
    assert.deepEqual(calls.at(-1), ['enabled', false]);
    assert.equal(booleanButton.textContent, '关闭');
    assert.equal(booleanButton.attributes.get('aria-pressed'), 'false');

    numberInput.value = '1.5';
    await numberInput.onchange();
    assert.deepEqual(calls.at(-1), ['scale', 1.5]);
    assert.equal(numberField.children[0].children[1].textContent, '1.5');

    assert.equal(fixedInput.disabled, true);
    assert.equal(fixedField.children[0].children[1].disabled, true);
    panel.destroy();
    assert.equal(viewport.listeners.get('rendersettingchange').size, 0);
  } finally {
    globalThis.document = previousDocument;
    globalThis.Option = previousOption;
  }
});
