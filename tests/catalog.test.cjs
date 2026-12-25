// Offline search rendering test; no browser, network or game installation.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.events = {}; this.isConnected = true; }
  append(...children) { this.children.push(...children); }
  before(node) { node.preceding = this.preceding; this.preceding = node; }
  after(node) { this.following = node; }
  setAttribute(name, value) { (this.attributes ??= {})[name] = value; }
  getAttribute(name) { return this.attributes?.[name] ?? null; }
  addEventListener(name, callback) { this.events[name] = callback; }
  replaceChildren(...nodes) { this.children = nodes.flatMap(n => n.tag === 'fragment' ? n.children : [n]); }
}

for (const [path, prefix, gear] of [['index.html', '../', false], ['page/2.html', '../../', false],
  ['index.html', '../', true]]) {
  test(`search from ${path} with ${gear ? 'combined equipment filters' : 'keyword only'}`, async () => {
    const rows = new Element('tbody');
    const status = new Element('p');
    const pagination = new Element('p');
    const root = new Element('main');
    root.dataset = {
      pageSize: '100', assetRoot: prefix, indexUrl: `${prefix}generated/hash/index.json`,
      detailBase: path.startsWith('page/') ? '../' : './', catalogUrl: `${prefix}items/index.html`,
    };
    root.querySelector = selector => ({ '#catalog-status': status, table: { tBodies: [rows] },
      '.pagination': pagination })[selector];
    const search = '?q=甲&versions=0' + (gear ? '&view=gear&job=战斗精英&slot=主手&equipMin=49&equipMax=50&itemMin=90&itemMax=100' : '');
    const location = { href: `https://example.test/db/items/${path}${search}`,
      pathname: `/db/items/${path}`, search };
    const listeners = {};
    const custom = new Map();
    const context = {
      HTMLElement: Element, customElements: {define(name, cls) { custom.set(name, cls); }},
      document: {
        querySelector: () => root,
        createElement: tag => custom.has(tag) ? new (custom.get(tag))(tag) : new Element(tag),
        createDocumentFragment: () => new Element('fragment'),
        createTextNode: text => ({ text }),
      },
      location, URL, URLSearchParams, AbortController,
      window: { addEventListener: (event, callback) => { listeners[event] = callback; } },
      history: {
        state: null,
        pushState(st, __, url) {
          this.state = st;
          location.href = url.href;
          location.search = url.search;
        },
        replaceState(st, __, url) {
          this.state = st;
          location.href = url.href;
          location.search = url.search;
        },
      },
      fetch: async url => ({ ok: true, json: async () => url.endsWith('filters.json')
        ? { categories: {2:['单手剑','装备 · 武器与盾'], 35:['身体防具','装备 · 防具'], 44:['药品','药品与食品'], 46:['食品','药品与食品'],
          57:['家具','住宅与部队工房'], 76:['庭具','住宅与部队工房'], 78:['桌上','住宅与部队工房'], 90:['飞空艇部件（船体）','住宅与部队工房']}, jobs:{1:['骑士']}, slots:{1:['主手'], 3:['身体']},
          unlocks:{坐骑:[1], 宠物:[2]},
          consumables:{13:'经验 +3% · 耐力 +8% · 30分', 14:'力量 +8% · 30秒', 15:'经验 +3% · 耐力 +8% · 30分'},
          consumablesHq:{13:'经验 +3% · 耐力 +10% · 30分', 14:'力量 +10% · 30秒', 15:'经验 +3% · 耐力 +10% · 30分'},
          consumableBuffs:{
            13:{hq:true, values:{'耐力':[8,40,10,50], '经验+3%':[3,0,3,0]}},
            14:{hq:true, values:{'力量':[8,280,10,351]}},
            15:{hq:true, values:{'耐力':[8,100,10,200], '经验+3%':[3,0,3,0]}}
          },
          cardBuffs:{
            13:[['耐力','耐力 +8%（上限 40）'],['经验+3%','经验 +3%']],
            14:[['力量','力量 +8%（上限 280）']],
            15:[['耐力','耐力 +8%（上限 100）'],['经验+3%','经验 +3%']]
          },
          cardBuffsHq:{
            13:[['耐力','耐力 +10%（上限 50）'],['经验+3%','经验 +3%']],
            14:[['力量','力量 +10%（上限 351）']],
            15:[['耐力','耐力 +10%（上限 200）'],['经验+3%','经验 +3%']]
          },
          cardDurations:{13:'30分', 14:'30秒', 15:'30分'},
          buffCounts:{'力量':[0,1], '耐力':[2,0], '经验+3%':[2,0]},
          buffGroups:[['战斗',['力量','耐力']], ['经验',['经验+3%']]] } : [
        [1, '甲<script>', 2, gear ? 'https://cdn.example/objects/sha256/ab/cd' : '/generated/hash/icons/12.png', 50, 90, 1, 1, '7.0', 1, 0, 3],
        [2, '甲占位', 2, '/icon-placeholder.svg', 51, 90, 1, 1, '7.0', 0, 1, 2],
        [9, '室内座椅', 57, '/a'], [10, '庭院长椅', 76, '/a'], [11, '船体', 90, '/a'], [12, '花瓶', 78, '/a'],
        [13, '食物', 46, '/a'], [14, '药品', 44, '/a'], [15, '食物2', 46, '/a'],
        ...(gear ? [[16, '风衣', 35, '/a', 1, 1, 3, 1, '7.0', 1, 0, 1],
          [3, '甲', 2, '/a', 50, 89, 1, 1, '7.0', 1, 0, 3], [4, '甲', 2, '/a', 50, 90, 2, 1, '7.0', 1, 0, 3],
          [5, '甲', 2, '/a', 50, 90, 1, 2, '7.0', 1, 0, 3], [6, '甲', 45, '/a', 50, 99, 1, 1, '7.0', 1, 0, 3],
          [7, '甲', 2, '/a', 48, 90, 1, 1, '7.0', 1, 0, 3], [8, '甲', 2, '/a', 50, 101, 1, 1, '7.0', 1, 0, 3]] : []),
      ] }),
    };
    vm.createContext(context);
    const code = readFileSync(`${__dirname}/../src/client/catalog.js`, 'utf8')
      .replace("import {element, itemCard} from './item-list.js';",
        readFileSync(`${__dirname}/../src/client/item-list.js`, 'utf8').replaceAll('export function', 'function'))
      .replace("import {iconUrl as resolveIconUrl, portraitUrl as resolvePortraitUrl} from './assets.js';",
        readFileSync(`${__dirname}/../src/client/assets.js`, 'utf8')
          .replaceAll('export function', 'function')
          .replace('function iconUrl(', 'function resolveIconUrl(')
          .replace('function portraitUrl(', 'function resolvePortraitUrl('))
      .replace("import {onPageMount} from './page-lifecycle.js';",
        'function onPageMount(fn) { fn(new AbortController().signal); }')
      .replace("import {pushAppState, registerIntraPopState, replaceAppState} from './router-history.js';",
        `function pushAppState(state, url) { history.pushState(state, '', url); }
         function replaceAppState(state, url) { history.replaceState(state, '', url); }
         function registerIntraPopState(_scope, handler) { window.addEventListener('popstate', handler); }`)
      .replace('if (root) start(root, signal);', 'if (root) globalThis.completion = start(root, signal);');
    vm.runInContext(code, context);
    await context.completion;
    const grid = status.following.following;
    assert.equal(grid.hidden, false);
    assert.equal(grid.children.length, gear ? 1 : 2);
    const link = grid.children[0].children[0].children[0];
    const icon = link.children[0];
    assert.equal(icon.src, gear ? 'https://cdn.example/objects/sha256/ab/cd' : 'https://example.test/db/generated/hash/icons/12.png');
    assert.equal(link.children[1].children[2].textContent, '甲<script>');
    const form = status.preceding.preceding;
    const tabsBar = form.children.find(n => n.className === 'catalog-tabs-bar');
    const tabsActions = tabsBar.children.find(n => n.className === 'catalog-tabs-actions');
    const [cards, list] = tabsActions.children.find(n => n.className?.includes('layout-switch')).children;
    list.events.click();
    assert.equal(new URL(location.href).searchParams.get('layout'), 'list');
    assert.equal(grid.hidden, true);
    assert.equal(rows.children.length, gear ? 1 : 2);
    assert.equal(rows.children[0].children[1].children[2].href, link.href);
    if (!gear) assert.equal(rows.children[1].children[1].children[0].src,
      'https://example.test/db/icon-placeholder.svg');
    if (gear) {
      const form = status.preceding.preceding;
      const box = form.children.find(n => n.className === 'filter-box');
      const panel = box.children.at(-1).children.find(n => n.tag === 'details');
      const jobBand = panel.children.find(n => n.getAttribute('aria-label') === '职业');
      const rarityBand = panel.children.find(n => n.getAttribute('aria-label') === '稀有度');
      assert.ok(rarityBand && !rarityBand.hidden);
      const rareBtn = rarityBand.children[1].children.find(n => n.getAttribute('data-rarity') === '3');
      const epicBtn = rarityBand.children[1].children.find(n => n.getAttribute('data-rarity') === '4');
      epicBtn.events.click();
      assert.equal(new URL(location.href).searchParams.get('rarity'), '4');
      assert.equal(epicBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(rows.children.length, 0);
      rareBtn.events.click();
      assert.equal(new URL(location.href).searchParams.get('rarity'), '3');
      assert.equal(rareBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(epicBtn.getAttribute('aria-pressed'), 'false');
      assert.equal(rows.children.length, 1);
      rarityBand.children[1].children[0].events.click();
      assert.equal(new URL(location.href).searchParams.get('rarity'), null);
      const [all, group] = jobBand.children[1].children;
      const [combat, choices] = group.children;
      const [paladin] = choices.children;
      assert.equal(combat.textContent, '战斗精英');
      assert.equal(paladin.textContent, '骑士');
      assert.equal(combat.getAttribute('aria-pressed'), 'true');
      paladin.events.click();
      assert.equal(new URLSearchParams(location.search).get('job'), '骑士');
      assert.equal(paladin.getAttribute('aria-pressed'), 'true');
      assert.equal(combat.getAttribute('aria-pressed'), 'false');
      assert.equal(rows.children.length, 1);
      all.events.click();
      assert.equal(new URLSearchParams(location.search).get('job'), null);
      assert.equal(rows.children.length, 2);

      // Fashion mode greys out empty slot/rarity chips instead of hiding them.
      const fashionSwitch = box.children.at(-1).children.find(n => n.className?.includes('fashion-switch'));
      const slotBand = panel.children.find(n => n.getAttribute('aria-label') === '部位');
      const mainHandBtn = slotBand.children[1].children.find(n => n.textContent === '主手');
      const bodyBtn = slotBand.children[1].children.find(n => n.textContent === '身体');
      const commonBtn = rarityBand.children[1].children.find(n => n.getAttribute('data-rarity') === '1');
      fashionSwitch.events.click();
      assert.equal(mainHandBtn.hidden, false);
      assert.equal(mainHandBtn.disabled, true);
      assert.equal(bodyBtn.disabled, false);
      assert.equal(commonBtn.disabled, false);
      assert.equal(rareBtn.hidden, false);
      assert.equal(rareBtn.disabled, true);
      fashionSwitch.events.click();
      assert.equal(mainHandBtn.disabled, false);
      assert.equal(rareBtn.disabled, false);
      location.search = search;
    }
    if (!gear) {
      for (const [flags, names] of [
        ['tradable=1&craftable=0', ['甲<script>']], ['tradable=0&craftable=1', ['甲占位']],
        ['tradable=1&craftable=1', []], ['tradable=0&craftable=0', ['甲<script>', '甲占位']],
      ]) {
        location.search = `?${flags}&q=甲&layout=list&versions=0`;
        listeners.popstate();
        assert.deepEqual(rows.children.map(r => r.children[1].children[2].textContent), names);
      }
      location.search = '?view=unlock&category=坐骑&q=甲&layout=list&versions=0';
      listeners.popstate();
      assert.equal(rows.children.length, 1);
      assert.equal(rows.children[0].children[2].textContent, '坐骑');
      const form = status.preceding.preceding;
      const box = form.children.find(n => n.className === 'filter-box');
      const queryInput = box.children.find(n => n.className.startsWith('filters')).children
        .find(n => n.className === 'name-field').children[0];
      assert.equal(queryInput.value, '甲');
      queryInput.value = '1';
      queryInput.events.input({});
      assert.equal(new URLSearchParams(location.search).get('q'), '1');
      assert.equal(rows.children[0].children[1].children[2].textContent, '甲<script>');
      const section = box.children.at(-1);
      const panel = section.children.find(n => n.tag === 'details');
      const [, areaBox, consumableBox, buffBox] = panel.children;
      for (const [filters, expected] of [['', ['家具','庭具','桌上']], ['category=76', ['庭具']],
        ['area=indoor', ['家具','桌上']], ['area=indoor&category=78', ['桌上']], ['area=garden&category=78', ['庭具']]]) {
        location.search = `?view=furnishing&${filters}&layout=list&versions=0&sort=id`;
        listeners.popstate();
        assert.deepEqual(rows.children.map(r => r.children[2].textContent), expected);
      }
      assert.equal(queryInput.value, '');
      const [all, garden, indoor] = areaBox.children[1].children;
      for (const [button, expected] of [[indoor.children[1].children.find(b => b.textContent === '桌上'), ['桌上']],
        [garden.children[0], ['庭具']], [indoor.children[0], ['家具','桌上']], [all, ['家具','庭具','桌上']]]) {
        button.events.click();
        assert.deepEqual(rows.children.map(r => r.children[2].textContent), expected);
      }
      location.search = '?view=consumable&layout=list&versions=0&sort=id';
      listeners.popstate();
      assert.deepEqual(rows.children.map(r => r.children[2].textContent), ['食品','药品','食品']);
      const [allFood, food, medicine] = consumableBox.children[1].children;
      for (const [button, expected] of [[medicine, ['药品']], [food, ['食品','食品']], [allFood, ['食品','药品','食品']]]) {
        button.events.click();
        assert.deepEqual(rows.children.map(r => r.children[2].textContent), expected);
      }
      const buffContent = buffBox.children[1];
      const combatRow = buffContent.children[0];
      const expRow = buffContent.children[1];
      const buffControls = buffContent.children[2];
      const [powerChip, staminaChip] = combatRow.children[1].children;
      const expChip = expRow.children[1].children[0];
      const hqSwitch = buffControls.children[1];
      assert.equal(hqSwitch.getAttribute('aria-checked'), 'true');
      location.search = '?view=consumable&layout=list&versions=0';
      listeners.popstate();
      staminaChip.events.click();
      assert.equal(new URLSearchParams(location.search).get('buffs'), '耐力');
      assert.equal(new URLSearchParams(location.search).get('sort'), 'buff-desc');
      assert.deepEqual(rows.children.map(r => r.children[1].children[2].textContent), ['食物2','食物']);
      powerChip.events.click();
      assert.equal(rows.children.length, 0);
      powerChip.events.click();
      assert.equal(rows.children.length, 2);
      expChip.events.click();
      assert.equal(rows.children.length, 2);
      location.search = `?view=consumable&layout=list&versions=0&sort=buff-desc&buffs=${encodeURIComponent('经验+3%,耐力')}`;
      listeners.popstate();
      assert.deepEqual(rows.children.map(r => r.children[1].children[2].textContent), ['食物2','食物']);
      location.search = '?view=consumable&layout=list&versions=0&sort=buff-asc&buffs=耐力';
      listeners.popstate();
      assert.deepEqual(rows.children.map(r => r.children[1].children[2].textContent), ['食物','食物2']);
      medicine.events.click();
      assert.deepEqual(rows.children.map(r => r.children[2].textContent), ['药品']);
      assert.equal(new URLSearchParams(location.search).get('buffs'), null);
      assert.equal(new URLSearchParams(location.search).get('sort'), null);
      hqSwitch.events.click();
      assert.equal(new URLSearchParams(location.search).get('hq'), '0');
      assert.equal(hqSwitch.getAttribute('aria-checked'), 'false');
      location.search = '?view=consumable&layout=cards&versions=0&sort=id';
      listeners.popstate();
      const foodLink = grid.children[0].children[0].children[0];
      const foodBuffs = foodLink.children[1].children[3];
      assert.equal(foodBuffs.children[0].textContent, '耐力 +10%（上限 50）');
      assert.equal(foodBuffs.children[1].textContent, '经验 +3%');
      assert.equal(foodBuffs.children[2].textContent, '30分');
      const medicineLink = grid.children[1].children[0].children[0];
      const medicineBuffs = medicineLink.children[1].children[3];
      assert.equal(medicineBuffs.children[0].textContent, '力量 +10%（上限 351）');
      assert.equal(medicineBuffs.children[1].textContent, '30秒');
      location.search = '?view=consumable&layout=cards&versions=0&sort=id&hq=0';
      listeners.popstate();
      assert.equal(grid.children[0].children[0].children[0].children[1].children[3].children[0].textContent,
        '耐力 +8%（上限 40）');
      location.search = '?view=consumable&layout=cards&versions=0&sort=id&buffs=耐力';
      listeners.popstate();
      const highlighted = grid.children[0].children[0].children[0].children[1].children[3].children;
      assert.match(highlighted[0].className, /is-selected/);
      assert.doesNotMatch(highlighted[1].className, /is-selected/);
      location.search = search;
    }
    listeners.popstate();
    cards.events.click();
    assert.equal(grid.hidden, false);
    assert.equal(grid.children[0].children[0].children[0].children[0].src, icon.src);
  });
}
