// Offline unit test for site-wide Leve search in src/client/lookup.js.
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

function runLeveLookupHarness(section = 'items') {
  const input = new MockEl('input');
  input.value = '';
  const popup = new MockEl('div');
  popup.hidden = true;
  const form = new MockEl('form');
  form.elements = { q: input };
  form.dataset = {
    section,
    assets: 'https://example.test/',
    itemsUrl: 'https://example.test/items/index.html',
    questsUrl: 'https://example.test/quests/index.html',
    levesUrl: 'https://example.test/leves/index.html',
    npcsUrl: 'https://example.test/npcs/index.html',
    emotesUrl: 'https://example.test/emotes/index.html',
    itemsIndex: 'https://example.test/generated/items/index.json',
    questsIndex: 'https://example.test/generated/quests/index.json',
    levesIndex: 'https://example.test/generated/leves/index.json',
    npcsIndex: 'https://example.test/generated/npcs/index.json',
    emotesIndex: 'https://example.test/generated/emotes/index.json',
  };

  const fixtures = {
    'https://example.test/generated/items/index.json': [
      [36115, '巨匠药酒', 44, 20654],
    ],
    'https://example.test/generated/items/filters.json': {
      categories: { '44': ['药品', '药品与食品'] },
    },
    'https://example.test/generated/quests/index.json': [],
    'https://example.test/generated/quests/filters.json': { categories: {} },
    'https://example.test/generated/leves/index.json': [
      [1635, '制作委托：提高品质用的炼金药', 86, 'craft', 11, 4, 3706, 1, 0, 1248870, 5000, '复读生 本格尔', '巨匠药酒', 3, 1],
      [794, '防卫指令：被野兽盯上的补给物资', 20, 'company', 13, 0, 16, 1, 0, 0, 0, '黑涡团补给官', '', 0, 0],
    ],
    'https://example.test/generated/leves/filters.json': {
      assignmentTypes: {
        '11': { name: '炼金术士', icon: 62508, category: 'craft' },
        '13': { name: '黑涡团', icon: 61461, category: 'company' },
      },
      places: { '3706': '旧萨雷安', '16': '拉诺西亚低地' },
    },
    'https://example.test/generated/npcs/index.json': [
      [1037263, '格里格', '理符发行人', 65, 1, 3706, 3702],
    ],
    'https://example.test/generated/npcs/filters.json': { places: { '3706': '旧萨雷安' } },
    'https://example.test/generated/emotes/index.json': [],
    'https://example.test/generated/emotes/filters.json': { categories: {} },
  };

  const context = {
    URL,
    URLSearchParams,
    AbortController,
    location: { href: 'https://example.test/leves/index.html' },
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

test('lookup searches leves by name, turn-in item, client name, and ID with canonical leve icon', async () => {
  const { query, form } = runLeveLookupHarness('items');

  const byName = await query('提高品质用的炼金药');
  assert.ok(byName.headings.includes('理符 · 1'));
  const hit = byName.links.find(l => l.href.endsWith('/leves/1635.html'));
  assert.ok(hit);
  assert.equal(hit.iconKey, 'leve');
  assert.match(hit.meta, /炼金术士 · Lv\.86 · 巨匠药酒×3/);

  const byTurnIn = await query('巨匠药酒');
  assert.ok(byTurnIn.headings.includes('理符 · 1'));
  assert.ok(byTurnIn.links.some(l => l.href.endsWith('/leves/1635.html')));

  const byClient = await query('复读生 本格尔');
  assert.equal(byClient.headings[0], '理符 · 1');
  assert.equal(byClient.links[0].label, '制作委托：提高品质用的炼金药');

  const byId = await query('794');
  assert.equal(byId.headings[0], '理符 · 1');
  assert.match(byId.links[0].href, /\/leves\/794\.html$/);

  // Submitting when only leves matched routes form action to /leves/index.html
  for (const fn of form.events.submit || []) fn({ preventDefault() {} });
  assert.equal(form.action, 'https://example.test/leves/index.html');

  // NPC lookup includes FLAG_HAS_LEVE = 64 tag
  const npcHit = await query('格里格');
  assert.ok(npcHit.links.some(l => l.href.endsWith('/npcs/1037263.html') && l.meta.includes('理符')));
});
