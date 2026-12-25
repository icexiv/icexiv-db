// Offline unit test for site-wide Emote slash-command search in src/client/lookup.js.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

class MockEl {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.events = {};
    this.attributes = {};
    this.style = { setProperty() {} };
    this.dataset = {};
    this.hidden = false;
    this.className = '';
    this.textContent = '';
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) {
    this.children = nodes.flatMap(n => (n && n.tag === 'fragment' ? n.children : [n]));
  }
  setAttribute(k, v) { this.attributes[k] = v; }
  addEventListener(k, fn) { (this.events[k] ??= []).push(fn); }
  contains() { return false; }
  querySelectorAll() { return []; }
}

function runLookupHarness() {
  const input = new MockEl('input');
  input.value = '';
  const popup = new MockEl('div');
  popup.hidden = true;
  const form = new MockEl('form');
  form.elements = { q: input };
  form.dataset = {
    section: 'items',
    assets: 'https://example.test/',
    itemsUrl: 'https://example.test/items/index.html',
    questsUrl: 'https://example.test/quests/index.html',
    npcsUrl: 'https://example.test/npcs/index.html',
    emotesUrl: 'https://example.test/emotes/index.html',
    itemsIndex: 'https://example.test/generated/items/index.json',
    questsIndex: 'https://example.test/generated/quests/index.json',
    npcsIndex: 'https://example.test/generated/npcs/index.json',
    emotesIndex: 'https://example.test/generated/emotes/index.json',
  };

  const fixtures = {
    'https://example.test/generated/items/index.json': [
      [30111, '演技教材·看书', 61, 26435],
      [999, '深呼吸药水', 44, 20001],
    ],
    'https://example.test/generated/items/filters.json': {
      categories: { '61': ['杂货', '其他'], '44': ['药品', '药品与食品'] },
    },
    'https://example.test/generated/quests/index.json': [
      [65882, '释放破坏的冲动', 'job', 10, 10, 1, 0, 1, 1, 8, 115, 400, 1, 'feature'],
    ],
    'https://example.test/generated/quests/filters.json': { categories: { '10': ['咒术师任务', 'job', 10] } },
    'https://example.test/generated/npcs/index.json': [],
    'https://example.test/generated/npcs/filters.json': { places: {} },
    'https://example.test/generated/emotes/index.json': [
      [50, '坐下', 2, 246256, '/坐下', '', '/lounge', '/sit', 1, 8, 1, 13001],
      [121, '准备战斗', 1, 246286, '/准备战斗', '/备战', '/battlestance', '/bstance', 4, 16, 1, 1000],
      [156, '俯卧撑', 2, 246317, '/俯卧撑', '', '/pushups', '', 8, 64, 1, 10010],
      [158, '深呼吸', 2, 246319, '/深呼吸', '', '/breathcontrol', '', 8, 64, 1, 10012],
    ],
    'https://example.test/generated/emotes/filters.json': {
      categories: { '1': '通常', '2': '特别', '3': '表情' },
    },
  };

  const context = {
    URL,
    URLSearchParams,
    AbortController,
    location: { href: 'https://example.test/items/index.html' },
    document: {
      activeElement: null,
      querySelector: sel => (sel === '#item-lookup' ? form : sel === '#lookup-results' ? popup : null),
      createElement: tag => new MockEl(tag),
      createDocumentFragment: () => new MockEl('fragment'),
      addEventListener() {},
    },
    fetch: async url => ({
      ok: true,
      json: async () => fixtures[String(url)] ?? [],
    }),
  };

  vm.createContext(context);
  const questUiCode = readFileSync(`${__dirname}/../src/client/quest-ui.js`, 'utf8')
    .replace(/^export\s+/gm, '');
  const code = readFileSync(`${__dirname}/../src/client/lookup.js`, 'utf8')
    .replace("import {iconUrl} from './assets.js';", 'function iconUrl(id) { return `/icons/${id}.webp`; }')
    .replace("import {onPageMount} from './page-lifecycle.js';", 'function onPageMount(fn) { fn(new AbortController().signal); }')
    .replace(/import\s+\{[^}]+\}\s+from\s+'\.\/quest-ui\.js';/, '');
  vm.runInContext(`${questUiCode}\n${code}`, context);

  async function query(text) {
    input.value = text;
    for (const fn of input.events.input || []) fn({ isComposing: false });
    await new Promise(r => setTimeout(r, 15));
    return {
      headings: popup.children.filter(c => c.tag === 'h2').map(c => c.textContent),
      links: popup.children.filter(c => c.tag === 'a').map(a => ({
        href: a.href,
        iconKey: a.children.find(c => c.className?.includes('quest-icon'))?.dataset?.questIcon ?? '',
        label: a.children.find(c => c.tag === 'span' && !c.className?.includes('quest-icon'))?.textContent ?? '',
        meta: a.children.find(c => c.tag === 'small')?.textContent ?? '',
      })),
    };
  }

  return { query, form };
}

test('lookup prioritizes emotes for /slash queries and matches zh/en/short aliases', async () => {
  const { query, form } = runLookupHarness();

  const resSlashZh = await query('/深呼吸');
  assert.equal(resSlashZh.headings[0], '情感动作 · 1');
  assert.equal(resSlashZh.links[0].label, '深呼吸');
  assert.match(resSlashZh.links[0].href, /\/emotes\/158\.html$/);

  const resShortEn = await query('/sit');
  assert.equal(resShortEn.headings[0], '情感动作 · 1');
  assert.equal(resShortEn.links[0].label, '坐下');
  assert.match(resShortEn.links[0].href, /\/emotes\/50\.html$/);

  const resShortZh = await query('/备战');
  assert.equal(resShortZh.headings[0], '情感动作 · 1');
  assert.equal(resShortZh.links[0].label, '准备战斗');

  const resEn = await query('/pushups');
  assert.equal(resEn.headings[0], '情感动作 · 1');
  assert.equal(resEn.links[0].label, '俯卧撑');

  // Quest lookup entries carry canonical FFXIV quest icon keys (no dot/square fallback)
  const resQuest = await query('释放破坏的冲动');
  assert.equal(resQuest.headings[0], '任务 · 1');
  assert.equal(resQuest.links[0].label, '释放破坏的冲动');
  assert.equal(resQuest.links[0].iconKey, 'feature');

  // Submitting a /query routes form action to /emotes/index.html
  await query('/深呼吸');
  for (const fn of form.events.submit || []) fn({ preventDefault() {} });
  assert.equal(form.action, 'https://example.test/emotes/index.html');
});
