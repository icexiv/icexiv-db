import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
function readItemRouteSummary() {
  const dbPath = fileURLToPath(new URL('../../cdn/data/icexiv.sqlite', import.meta.url));
  const query = 'SELECT unlock, preview_json FROM items';
  if (typeof globalThis.Bun !== 'undefined') {
    const { Database } = req('bun:sqlite');
    const db = new Database(dbPath, { readonly: true });
    try {
      return db.prepare(query).all();
    } finally {
      db.close();
    }
  }
  const { DatabaseSync } = req('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare(query).all();
  } finally {
    db.close();
  }
}

function hasItemRelationsTable() {
  const dbPath = fileURLToPath(new URL('../../cdn/data/icexiv.sqlite', import.meta.url));
  const query = "SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'item_relations'";
  if (typeof globalThis.Bun !== 'undefined') {
    const { Database } = req('bun:sqlite');
    const db = new Database(dbPath, { readonly: true });
    try {
      return Boolean(db.prepare(query).get());
    } finally {
      db.close();
    }
  }
  const { DatabaseSync } = req('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return Boolean(db.prepare(query).get());
  } finally {
    db.close();
  }
}

const HAS_V2_RELATIONS = hasItemRelationsTable();
test.beforeEach(async ({ page }) => {
  await page.route('https://**/*', route => route.abort());
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('catalog deep links, item fields, HQ effects and quest relationships are HTML', async ({ page, baseURL }) => {
    await page.goto('items/page/2.html');
    await expect(page.locator('#catalog tbody tr')).toHaveCount(100);
    await expect(page.getByRole('link', { name: '上一页' })).toHaveAttribute('href', new URL('items/index.html', baseURL).pathname);
    await page.goto('items/708.html');
    await expect(page.locator('h1')).toHaveText('过期草布僧袍');
    await expect(page.locator('#item-fields')).toContainText('装备部位');
    await expect(page.locator('.gear-relations .item-grid li').first()).toBeVisible();
    await page.goto('items/1602.html');
    await expect(page.locator('.crafting-recipes section[id^="recipe-"]').first()).toBeVisible();
    await page.goto('items/4639.html');
    await expect(page.locator('.buff-fields')).toContainText('HQ');
    await page.goto('quests/65537.html');
    await expect(page.locator('.quest-graph-fallback')).toContainText('欢迎来到森林之都');
    await page.locator('.quest-graph-head a').click();
    await expect(page.locator('#q65537')).toHaveText('招募冒险者');
  });

  test('changelog content and date navigation are available without JavaScript', async ({ page, baseURL }) => {
    await page.goto('index.html');
    const trigger = page.locator('.changelog-trigger');
    await expect(trigger).toHaveAttribute('href', new URL('updates/2026-12-05.html', baseURL).pathname);
    await expect(page.locator('.changelog-trigger-date')).toHaveText('12-05');
    await trigger.click();
    await expect(page).toHaveURL(new URL('updates/2026-12-05.html', baseURL).href);
    await expect(page.locator('.update-detail h1')).toHaveText('2026 年 12 月 5 日更新');
    await expect(page.locator('.update-sidebar a[aria-current="page"]')).toHaveText('2026-12-05');
    const sidebarList = page.locator('.update-sidebar ol');
    await expect(sidebarList.locator('a')).toHaveCount(11);
    expect(await sidebarList.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    await expect(page.locator('.update-detail article h2').first()).toHaveText('改进');
    await expect(page.locator('.update-detail article')).toContainText('同步最新国服物品与任务数据');
    await expect(page.locator('.update-detail article a[href$="/issues/2"]')).toHaveText('#2');
  });
});

test('the header changelog dialog shows a scrollable list with truncated previews', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('index.html');
  const trigger = page.locator('.changelog-trigger');
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: '更新日志' });
  await expect(dialog).toBeVisible();
  const entries = dialog.locator('.changelog-dialog-entry');
  await expect(entries).toHaveCount(11);
  await expect(entries.first().locator(':scope > time')).toHaveText('2026-12-05');
  await expect(entries.first().locator('[data-changelog-preview]')).toContainText('同步最新国服物品与任务数据');
  await expect(entries.first().locator('a[href$="/issues/2"]')).toHaveText('#2');
  await expect(entries.nth(3).locator('[data-changelog-preview]')).toHaveClass(/is-truncated/);
  await expect(entries.first().locator('.changelog-dialog-more')).toHaveAttribute('href', new URL('updates/2026-12-05.html', baseURL).pathname);
  const body = dialog.locator('.changelog-dialog-body');
  await expect(body).toHaveCSS('overflow-y', 'auto');
  expect(await body.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
  expect(await body.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await trigger.click();
  await entries.first().locator('.changelog-dialog-more').click();
  await expect(page).toHaveURL(new URL('updates/2026-12-05.html', baseURL).href);
});

test('a filtered catalog round trip preserves the query and the deployment base', async ({ page, baseURL }) => {
  await page.goto('items/index.html');
  await page.locator('.name-field input').fill('过期草布僧袍');
  const hit = page.locator('.item-card a[href$="/708.html"]:visible').first();
  await expect(hit).toBeVisible();
  await hit.click();
  await expect(page).toHaveTitle('过期草布僧袍 · IceXIV DB');
  const backLink = page.locator('.back-link a');
  // The HTML already has a working unfiltered link before its module restores the origin.
  await expect.poll(async () => new URL(await backLink.getAttribute('href'), page.url()).searchParams.get('q')).toBe('过期草布僧袍');
  expect(new URL(await backLink.getAttribute('href'), page.url()).pathname).toBe(new URL('items/index.html', baseURL).pathname);
  await backLink.click();
  await expect(page.locator('.name-field input')).toHaveValue('过期草布僧袍');
});

test('quest graph, SSR recipes, paginated uses API and redirects resolve cleanly', async ({ page, baseURL }) => {
  await page.goto('quests/page/2.html');
  await expect(page.locator('.results-toolbar #quest-catalog-status')).toContainText('第 2 /');
  await page.goto('quests/65537.html');
  const next = page.locator('.quest-node[href$="/65575.html"]').first();
  await expect(next).toHaveAttribute('href', new URL('quests/65575.html', baseURL).pathname);
  await next.click();
  await expect(page.locator('#quest-detail h1')).toHaveText('欢迎来到森林之都');

  await page.goto('items/1602.html');
  await expect(page.locator('#item-sources h2')).toHaveText('获取方式');
  const recipe = page.locator('.crafting-recipes section[id^="recipe-"]').first();
  await expect(recipe).toBeVisible();
  await expect(recipe.locator('a').first()).toHaveAttribute('href', new RegExp(new URL('items/', baseURL).pathname + '\\d+\\.html'));

  if (HAS_V2_RELATIONS) {
    await page.goto('items/5825.html');
    const questSources = page.locator('db-relation-panel[data-direction="source"][data-kind="quest"]');
    await expect(questSources.locator('.relation-row')).toHaveCount(24);
    const questMore = questSources.locator('button[data-relation-more]');
    await expect(questMore).toBeVisible();
    await questMore.click();
    await expect(questSources.locator('.relation-row')).toHaveCount(72);
  }

  await page.goto('items/10.html');
  await expect(page.locator('#item-uses h2')).toHaveText('用途');
  const usesPanel = page.locator('db-relation-panel[data-direction="use"][data-kind="recipe"]');
  await expect(usesPanel.locator('.recipe-products > div')).toHaveCount(48);
  const more = usesPanel.locator('button[data-relation-more]');
  await expect(more).toBeVisible();
  await more.click();
  await expect(usesPanel.locator('.recipe-products > div')).toHaveCount(96);

  if (HAS_V2_RELATIONS) {
    await page.goto('quests/67826.html');
    await expect(page.locator('.quest-rewards-section')).toContainText('精雕库啵果币');
    await expect(page.locator('.quest-rewards-section')).toContainText('×1~3');
  }

  await page.goto('items/708');
  await expect(page).toHaveURL(new URL('items/708.html', baseURL).href);
  const missing = await page.goto('items/99999999.html');
  expect(missing.status()).toBe(404);
  await expect(page.locator('#not-found')).toBeVisible();
});

test('renderer book links its chapters and loads the item routing table', async ({ page, baseURL }) => {
  await page.goto('docs/renderer.html');
  await expect(page.locator('article h1')).toHaveText('从物品到渲染资源');
  await expect.poll(() => page.locator('[notist-source]').first().evaluate(el => !!customElements.get(el.localName))).toBe(true);
  await page.locator('#book-nav').getByRole('link', { name: /物品分流与核验/ }).click();
  await expect(page).toHaveURL(new URL('docs/renderer/routing.html', baseURL).href);
  const table = page.getByRole('region', { name: '物品分流表' });
  await table.getByRole('searchbox').fill('30111');
  const book = table.getByRole('row').filter({ hasText: '演技教材·看书' });
  await expect(book.getByRole('cell', { name: /情感动作.*#207、#296/ })).toHaveCount(2);
  await expect(book.getByRole('cell', { name: '一致', exact: true })).toBeVisible();
  await table.getByRole('searchbox').fill('45094');
  const outfit = table.getByRole('row').filter({ hasText: '梦幻套装' });
  await expect(outfit.getByRole('cell', { name: /幻化套装.*#2642、#2965、#3747/ })).toHaveCount(2);

  await page.locator('a[rel="next"]').click();
  await expect(page).toHaveURL(new URL('docs/renderer/appearance.html', baseURL).href);
  await page.locator('a[rel="next"]').click();
  await expect(page).toHaveURL(new URL('docs/renderer/resources.html', baseURL).href);
  await expect(page.locator('article h1')).toHaveText('模型、动作与资源引用');
  await page.locator('a[rel="prev"]').click();
  await expect(page.locator('article h1')).toHaveText('人物外观');

  await page.goto('docs/database.html');
  await expect(page.locator('article h1')).toHaveText('数据库总览');
  await page.locator('#book-nav').getByRole('link', { name: 'items', exact: true }).click();
  await expect(page).toHaveURL(new URL('docs/database/items.html', baseURL).href);
  await expect(page.locator('article h1')).toHaveText('items');
});

test('the routing Sankey accounts for every published item and preview kind', async ({ page }) => {
  await page.goto('docs/renderer/routing.html');
  const chart = page.locator('article [notist-source*="sankey"]');
  await expect(chart).toHaveAttribute('notist-source', /\nsankey\n/);
  const csv = (await chart.getAttribute('notist-source')).split('\nsankey\n')[1];
  const incoming = new Map(), outgoing = new Map();
  for (const row of csv.trim().split('\n')) {
    const [from, to, value] = row.split(',');
    const count = Number(value);
    expect(Number.isSafeInteger(count) && count > 0, row).toBe(true);
    incoming.set(to, (incoming.get(to) ?? 0) + count);
    outgoing.set(from, (outgoing.get(from) ?? 0) + count);
  }

  const items = readItemRouteSummary().map(row => ({
    unlock: row.unlock,
    preview: row.preview_json ? JSON.parse(row.preview_json) : null,
  }));
  expect([...outgoing.keys()].filter(name => !incoming.has(name))).toEqual(['Items']);
  expect(outgoing.get('Items')).toBe(items.length);
  for (const [name, count] of incoming) {
    if (outgoing.has(name)) expect(outgoing.get(name), name).toBe(count);
  }

  const names = {
    emote: '情感动作', hairstyle: '发型', facepaint: '面妆', mount: '坐骑', companion: '宠物',
    ornament: '时尚配饰', barding: '鸟甲', facewear: '面部配饰', indoor: '室内家具', outdoor: '庭具',
    weapon: '武器／工具', heldProp: '手持道具', outfit: '幻化套装', none: '无 3D 配方',
  };
  const expected = new Map();
  for (const { preview, unlock } of items) {
    let name = names[preview?.kind ?? 'none'];
    if (!preview && !['详细地图', '方城声援'].includes(unlock)) name = '未命中 · 无 3D 配方';
    if (preview?.kind === 'customize') name = names[preview.featureKind];
    if (preview?.kind === 'equipment') name = [9, 10, 11, 12].includes(preview.slot) ? '首饰' : '防具';
    expected.set(name, (expected.get(name) ?? 0) + 1);
  }
  const leaves = new Map([...incoming].filter(([name]) => !outgoing.has(name)));
  expect(leaves).toEqual(expected);
  expect(csv.trim().split('\n')).toContain(`Items,未命中 · 无 3D 配方,${expected.get('未命中 · 无 3D 配方')}`);
});

test('site lookup works from a detail page and uses the active catalog', async ({ page, baseURL }) => {
  await page.goto('quests/65537.html');
  await page.keyboard.press('Control+k');
  const input = page.locator('#lookup-query');
  await expect(input).toBeFocused();
  await input.fill('招募冒险者');
  const results = page.locator('#lookup-results');
  await expect(results).toBeVisible();
  await expect(results.locator('a').first()).toHaveAttribute('href', new URL('quests/65537.html', baseURL).href);
});

test('renderer v0.1 discovers and applies MSAA before opening a scene', async ({ page, baseURL }) => {
  await page.goto('/');
  const result = await page.evaluate(async url => {
    await import(url);
    const viewport = document.createElement('icexiv-viewport');
    const capabilities = await viewport.getRenderCapabilities();
    const setting = capabilities.settings.find(item => item.id === 'msaa');
    const before = await viewport.getRenderSetting('msaa');
    let eventDetail = null;
    viewport.addEventListener('rendersettingchange', event => { eventDetail = event.detail; });
    await viewport.setRenderSetting('msaa', 1);
    return {
      version: capabilities.version,
      type: setting.type,
      values: setting.values.map(option => option.value),
      default: setting.default,
      before: before ?? setting.default,
      after: await viewport.getRenderSetting('msaa'),
      eventDetail,
    };
  }, new URL('model-sdk/icexiv-viewport.js?v=v0.1.0', baseURL).href);
  expect(result).toEqual({
    version: 1,
    type: 'enum',
    values: [1, 4],
    default: 4,
    before: 4,
    after: 1,
    eventDetail: {id: 'msaa', value: 1},
  });
});

test('an installed renderer is loaded from the deployment base, only on activation', async ({ page, baseURL }) => {
  // Exercise SDK URL resolution in headless browsers even without a GPU.
  await page.addInitScript(() => {
    if (!navigator.gpu) Object.defineProperty(navigator, 'gpu', { value: {} });
  });
  const requests = [];
  page.on('request', req => { if (req.url().includes('/model-sdk/')) requests.push(req.url()); });
  await page.goto('items/708.html');
  const preview = page.locator('db-preview');
  if (await preview.count()) {
    const button = preview.getByRole('button', { name: '查看 3D 模型' });
    await expect(button).toBeVisible();
    expect(requests).toEqual([]);
    const sdkUrl = new URL('model-sdk/icexiv-viewport.js', baseURL);
    const loaded = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.origin === sdkUrl.origin && url.pathname === sdkUrl.pathname;
    });
    await button.click();
    expect((await loaded).status()).toBe(200);
  } else {
    await expect(page.locator('#item-fields')).toBeVisible();
    expect(requests).toEqual([]);
  }
});
