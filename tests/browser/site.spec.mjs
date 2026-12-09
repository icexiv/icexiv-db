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
    await expect(trigger).toHaveAttribute('href', new URL('updates/2026-12-09.html', baseURL).pathname);
    await expect(page.locator('.changelog-trigger-date')).toHaveText('12-09');
    await trigger.click();
    await expect(page).toHaveURL(new URL('updates/2026-12-09.html', baseURL).href);
    await expect(page.locator('.update-detail h1')).toHaveText('2026 年 12 月 9 日更新');
    await expect(page.locator('.update-sidebar a[aria-current="page"]')).toHaveText('2026-12-09');
    const sidebarList = page.locator('.update-sidebar ol');
    await expect(sidebarList.locator('a')).toHaveCount(12);
    expect(await sidebarList.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    await expect(page.locator('.update-detail article h2').first()).toHaveText('新增');
    await expect(page.locator('.update-detail article')).toContainText('任务星图');
    await page.goto('updates/2026-12-05.html');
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
  await expect(entries).toHaveCount(12);
  await expect(entries.first().locator(':scope > time')).toHaveText('2026-12-09');
  await expect(entries.first().locator('[data-changelog-preview]')).toContainText('任务星图');
  await expect(entries.nth(1).locator('a[href$="/issues/2"]')).toHaveText('#2');
  await expect(entries.first().locator('[data-changelog-preview]')).toHaveClass(/is-truncated/);
  await expect(entries.first().locator('.changelog-dialog-more')).toHaveAttribute('href', new URL('updates/2026-12-09.html', baseURL).pathname);
  const body = dialog.locator('.changelog-dialog-body');
  await expect(body).toHaveCSS('overflow-y', 'auto');
  expect(await body.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
  expect(await body.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await trigger.click();
  await entries.first().locator('.changelog-dialog-more').click();
  await expect(page).toHaveURL(new URL('updates/2026-12-09.html', baseURL).href);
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

test('the experimental quest atlas loads every quest and searches across series', async ({ page, baseURL }) => {
  await page.goto('/labs/quest-atlas');
  await expect(page).toHaveURL(new URL('labs/quest-atlas.html', baseURL).href);
  await expect(page.locator('#quest-atlas')).toHaveAttribute('data-ready', 'true');
  const total = await page.locator('.atlas-stats strong').first().textContent();
  await expect(page.locator('#atlas-status')).toContainText(total);
  await expect(page.locator('#atlas-canvas')).toBeVisible();
  await expect(page.locator('#atlas-show-series')).toBeChecked();
  await expect(page.locator('#atlas-show-cross-links')).toBeVisible();
  await expect(page.locator('#atlas-version-summary')).toHaveText('6 个版本 · 自上而下');
  expect(Number((await page.locator('#atlas-link-count').textContent()).replaceAll(',', ''))).toBeGreaterThan(0);

  await page.locator('#atlas-search').fill('招募冒险者');
  await expect(page.locator('.atlas-search-result')).toHaveCount(1);
  await page.locator('.atlas-search-result').click();
  await expect(page.locator('#inspector-title')).toHaveText('招募冒险者');
  await expect(page.locator('#inspector-detail')).toHaveAttribute('href', new URL('quests/65537.html', baseURL).href);
  await expect(page.locator('.atlas-series-stepper button').last()).toContainText('孢子变异');
  await expect(page.locator('#inspector-series-link')).toHaveText('查看完整系列');

  await page.locator('#atlas-search').fill('壮丽的皇都');
  await page.locator('.atlas-search-result').click();
  await expect(page.locator('#inspector-title')).toHaveText('壮丽的皇都');
  await expect(page.locator('.atlas-series-stepper button').first()).toContainText('前往伊修加德');
  await page.locator('.atlas-series-stepper button').last().click();
  await expect(page.locator('#inspector-title')).toHaveText('云雾缭绕');
  await expect(page.locator('#inspector-badges')).toContainText('分叉 · 2 条分支');

  await page.locator('#atlas-search').fill('挑战沙斯塔夏之人');
  await page.locator('.atlas-search-result').first().click();
  await expect(page.locator('#inspector-title')).toHaveText('挑战沙斯塔夏之人');
  await expect(page.locator('#inspector-badges')).toContainText('任选其一汇合 (OR · 2)');

  const mainCount = await page.locator('.atlas-layer').filter({ hasText: '主线' }).locator('.atlas-layer-count').textContent();
  await page.locator('#atlas-main-only').click();
  await expect(page.locator('#atlas-visible-count')).toHaveText(`${mainCount} / ${total}`);
  await page.locator('#atlas-all-layers').click();
  await expect(page.locator('#atlas-visible-count')).toHaveText(`${total} / ${total}`);
  await page.locator('#atlas-inspector-close').click();
  await expect(page.locator('#atlas-inspector')).toBeHidden();
});

test('unified quests workspace defaults to atlas, shares filters with master-detail table, and loads full inspector details', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto('quests/index.html');
  await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#qw-atlas-view')).toBeVisible();
  await expect(page.locator('#qw-table-view')).toBeHidden();

  // Search and select a quest with known rewards, todos & coordinates (67140 搜寻伊塞勒)
  await page.locator('#qw-search').fill('搜寻伊塞勒');
  await expect(page.locator('.qw-search-result').first()).toBeVisible();
  await page.locator('.qw-search-result').first().click();
  await expect(page.locator('#qw-inspector')).toBeVisible();
  await expect(page.locator('#qwi-title')).toHaveText('搜寻伊塞勒');
  await expect(page.locator('#qwi-rewards')).toContainText('753 G');
  await expect(page.locator('#qwi-rewards')).toContainText('47,580 EXP');
  await expect(page.locator('#qwi-todos-wrap')).toBeVisible();
  await expect(page.locator('#qwi-todos')).toContainText('讨伐戈尔加涅牧场的魔物');
  await expect(page.locator('#qwi-todos')).toContainText('福尔唐伯爵府 (6.1, 6.1)');
  await expect(page.locator('#qwi-todos')).toContainText('×2');
  await expect(page.locator('#qwi-facts')).toContainText('(13.4, 11.1)');
  await expect(page.locator('#qwi-facts')).toContainText('昔日重现');
  await page.locator('#qwi-tab-steps').click();
  await expect(page.locator('#qwi-steps li').first()).toBeVisible();
  await page.locator('#qwi-tab-dialogue').click();
  await expect(page.locator('#qwi-dialogue .qw-dialogue-line').first()).toBeVisible();
  await page.locator('#qwi-tab-overview').click();

  // Search a quest with script turn-in item (65540 带上笑容 -> 枫树树汁)
  await page.locator('#qw-search').fill('带上笑容');
  await expect(page.locator('.qw-search-result').first()).toBeVisible();
  await page.locator('.qw-search-result').first().click();
  await expect(page.locator('#qwi-title')).toHaveText('带上笑容');
  await expect(page.locator('#qwi-turnins-wrap')).toBeVisible();
  await expect(page.locator('#qwi-turnins')).toContainText('枫树树汁');
  await expect(page.locator('#qwi-facts')).toContainText('园艺工');

  // Search a duty by name (天然要害沙斯塔夏溶洞) -> opens Duty Inspector with linked quests & toggle works
  await page.locator('#qw-search').fill('沙斯塔夏溶洞');
  await expect(page.locator('.qw-search-result').first()).toContainText('副本');
  await page.locator('.qw-search-result').first().click();
  await expect(page.locator('#qwi-title')).toHaveText('天然要害沙斯塔夏溶洞');
  await expect(page.locator('#qwi-duty-body')).toContainText('挑战沙斯塔夏之人');
  await page.locator('#qwi-duty-body .qw-related-link').first().click();
  await expect(page.locator('#qwi-title')).toHaveText('挑战沙斯塔夏之人');
  await expect(page.locator('#qwi-duties')).toContainText('天然要害沙斯塔夏溶洞');

  // Inspector ‹ / › history buttons and browser Back/Forward stay in sync across quests & duties
  await expect(page.locator('#qwi-nav-back')).toBeEnabled();
  await expect(page.locator('#qwi-nav-forward')).toBeDisabled();
  await page.locator('#qwi-nav-back').click();
  await expect(page.locator('#qwi-title')).toHaveText('天然要害沙斯塔夏溶洞');
  await expect(page.locator('#qwi-nav-forward')).toBeEnabled();
  await page.goBack();
  await expect(page.locator('#qwi-title')).toHaveText('带上笑容');
  await page.goForward();
  await expect(page.locator('#qwi-title')).toHaveText('天然要害沙斯塔夏溶洞');
  await page.locator('#qwi-nav-forward').click();
  await expect(page.locator('#qwi-title')).toHaveText('挑战沙斯塔夏之人');

  await expect(page.locator('#qw-show-duties')).toBeChecked();
  await page.locator('#qw-show-duties').uncheck();
  await expect(page.locator('#qw-show-duties')).not.toBeChecked();
  await page.locator('#qw-show-duties').check();

  // Apply unified expansion chip (5.0 暗影) + 主线 tab and switch to Table without losing state
  await page.locator('#qw-search').fill('');
  await page.locator('#qw-exp-chips button[data-exp="3"]').click();
  await page.locator('#qw-main-only').click();
  await page.locator('#qw-mode-table').click();
  await expect(page.locator('#qw-table-view')).toBeVisible();
  await expect(page.locator('#qw-table-status')).toContainText('157 个任务');

  // Clicking a table row selects into docked right Inspector without navigating away
  const row = page.locator('#qw-table-body tr').filter({ hasText: '奔走在诺弗兰特的人们' }).first();
  await row.click();
  await expect(page).toHaveURL(/\/quests\/index\.html/);
  await expect(page.locator('#qwi-title')).toHaveText('奔走在诺弗兰特的人们');
  await expect(page.locator('#qwi-badges')).toContainText('分叉 · 2 条分支');
  await expect(page.locator('#qwi-permalink')).toHaveAttribute('href', new URL('quests/68817.html', baseURL).href);

  // Clicking "在星图中定位" jumps straight back to Atlas mode with Inspector intact
  await page.locator('#qwi-locate-atlas').click();
  await expect(page.locator('#qw-atlas-view')).toBeVisible();
  await expect(page.locator('#qw-table-view')).toBeHidden();
  await expect(page.locator('#qwi-title')).toHaveText('奔走在诺弗兰特的人们');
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

test('site lookup works from a detail page and searches across items, quests, and duties', async ({ page, baseURL }) => {
  await page.goto('quests/65537.html');
  await page.keyboard.press('Control+k');
  const input = page.locator('#lookup-query');
  await expect(input).toBeFocused();
  await input.fill('招募冒险者');
  const results = page.locator('#lookup-results');
  await expect(results).toBeVisible();
  await expect(results.locator('a').first()).toHaveAttribute('href', new URL('quests/65537.html', baseURL).href);

  // From the exact same quest page, Ctrl+K also finds items and duties site-wide
  await input.fill('过期草布僧袍');
  await expect(results.locator('a').first()).toHaveAttribute('href', new URL('items/708.html', baseURL).href);
  await input.fill('天然要害沙斯塔夏溶洞');
  await expect(results.locator('a').first()).toHaveAttribute('href', new URL('quests/index.html?duty=4', baseURL).href);
});

test('renderer v0.2 discovers and applies render settings before opening a scene', async ({ page, baseURL }) => {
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
      settingIds: capabilities.settings.map(item => item.id),
      type: setting.type,
      values: setting.values.map(option => option.value),
      default: setting.default,
      before: before ?? setting.default,
      after: await viewport.getRenderSetting('msaa'),
      eventDetail,
    };
  }, new URL('model-sdk/icexiv-viewport.js?v=v0.2.1', baseURL).href);
  expect(result).toEqual({
    version: 1,
    settingIds: ['msaa', 'modelLod', 'shadowsEnabled', 'ssaoEnabled', 'dofEnabled', 'taaEnabled', 'colorGradeStrength'],
    type: 'enum',
    values: [1, 4],
    default: 4,
    before: 4,
    after: 1,
    eventDetail: {id: 'msaa', value: 1},
  });
});

test('preview shell surfaces fatal WebGPU ShaderModule/RenderPipeline errors and stays silent when healthy', async ({ page }) => {
  await page.addInitScript(() => {
    if (!navigator.gpu) Object.defineProperty(navigator, 'gpu', { value: {} });
  });
  await page.route('https://cdn.icexiv.top/assets/**', route => route.fulfill({ status: 404, body: '' }));
  await page.route('**/model-sdk/icexiv-viewport.js*', route => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: `
      if (!customElements.get('icexiv-viewport')) {
        customElements.define('icexiv-viewport', class extends HTMLElement {
          async getRenderCapabilities() { return { version: 1, settings: [] }; }
          async getRenderSetting() { return null; }
          async setRenderSetting() {}
          getCamera() { return { yaw: 0.35, pitch: 0.1, roll: 0, zoom: 1, pan: [0, 0] }; }
          getSceneEnvironment() { return { background: { mode: 'studio', color: '#252c31' }, lighting: { yaw: 0, key: 1, ambient: 1 } }; }
          async loadScene() {
            const detail = { selected: {}, warnings: [] };
            this.dispatchEvent(new CustomEvent('scenechange', { detail }));
            return detail;
          }
          async getDiagnostics() {
            return {
              loaded: true,
              workerActive: true,
              deviceLoss: null,
              gpu: { uncapturedErrors: window.__mockGpuErrors ?? [] },
              logs: [{ t: 12.3, level: 'error', source: 'worker', message: 'WGSL ShaderModule validation failed' }],
            };
          }
        });
      }
      export {};
    `,
  }));
  await page.route('**/model-sdk/icexiv-controls.js*', route => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: `if (!customElements.get('icexiv-controls')) customElements.define('icexiv-controls', class extends HTMLElement {}); export {};`,
  }));

  await page.goto('items/708.html');
  const launch = page.getByRole('button', { name: '查看 3D 模型' });
  await expect(launch).toBeVisible();

  // Case 1: healthy WebGPU (uncapturedErrors = []) -> banner stays hidden
  await page.evaluate(() => { window.__mockGpuErrors = []; });
  await launch.click();
  const shell = page.locator('icexiv-preview-shell');
  await expect(shell).toBeVisible();
  await page.waitForTimeout(300);
  await expect(shell.locator('.gpu-error-banner')).toBeHidden();

  // Case 2: ShaderModule/RenderPipeline uncaptured error -> explicit non-blocking banner appears
  await page.evaluate(() => {
    window.__mockGpuErrors = [
      'Error while parsing WGSL: [ShaderModule] fwidth in non-uniform control flow',
      '[Invalid RenderPipeline] is invalid',
    ];
    const vp = document.querySelector('icexiv-preview-shell').shadowRoot.querySelector('icexiv-viewport');
    vp.dispatchEvent(new CustomEvent('rendersettingchange', { detail: { id: 'msaa', value: 4 } }));
  });
  const banner = shell.locator('.gpu-error-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('WebGPU 渲染异常');
  await expect(banner).toContainText('着色器编译异常');
  await expect(banner.getByRole('button', { name: '复制诊断信息' })).toBeVisible();
  await banner.getByRole('button', { name: '查看渲染日志' }).click();
  await expect(shell.locator('.debug-panel')).toBeVisible();
  await expect(shell.locator('[data-dbg-tab="logs"]')).toHaveAttribute('aria-selected', 'true');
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

test.describe('mobile layout and quest atlas touch gestures', () => {
  test.use({ hasTouch: true, isMobile: true });

  async function assertNoMobileOverflow(page) {
    const metrics = await page.evaluate(() => {
      const vw = window.innerWidth;
      const scrollWidth = document.documentElement.scrollWidth;
      const badControls = [];
      for (const el of document.querySelectorAll('button, a, select, input')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (el.closest('[hidden], .sr-only, .skip-link')) continue;
        if (el.closest('.view-tabs, .qw-exp-chips, .quest-graph-wrap, .update-sidebar ol, .table-scroll')) continue;
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        if (r.right > vw + 1 || r.left < -1) {
          badControls.push({ kind: 'overflow', text: (el.textContent || '').trim().slice(0, 24), left: Math.round(r.left), right: Math.round(r.right), vw });
        }
        if (el.tagName === 'BUTTON' && el.closest('.qw-pager, .pagination, .catalog-tabs-actions, .qw-tabs-actions, .results-toolbar') && r.height > 44) {
          badControls.push({ kind: 'squished', text: (el.textContent || '').trim().slice(0, 24), width: Math.round(r.width), height: Math.round(r.height) });
        }
      }
      return { vw, scrollWidth, badControls };
    });
    expect(metrics.scrollWidth, `horizontal overflow at ${metrics.vw}px`).toBeLessThanOrEqual(metrics.vw);
    expect(metrics.badControls, `clipped or squished controls at ${metrics.vw}px`).toEqual([]);
  }

  for (const vp of [
    { width: 375, height: 812 },
    { width: 390, height: 844 },
  ]) {
    test(`narrow mobile (${vp.width}x${vp.height}) keeps top chrome compact with zero overflow`, async ({ page }) => {
      await page.setViewportSize(vp);

      // 1. Items catalog: default collapsed filters, visible view tabs, compact chrome
      await page.goto('items/index.html');
      await expect(page.locator('#catalog .item-grid .item-card').first()).toBeVisible();
      await expect(page.locator('#catalog .catalog-filter-toggle')).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('#catalog .filter-box')).toBeHidden();
      const itemsTabsBox = await page.locator('#catalog .view-tabs').boundingBox();
      expect(itemsTabsBox.width).toBeGreaterThanOrEqual(vp.width - 32);
      const itemsGridTop = await page.locator('#catalog .item-grid').evaluate(el => Math.round(el.getBoundingClientRect().top));
      expect(itemsGridTop).toBeLessThanOrEqual(230);
      await assertNoMobileOverflow(page);

      // Expand item filters and verify still zero overflow
      await page.locator('#catalog .catalog-filter-toggle').click();
      await expect(page.locator('#catalog .filter-box')).toBeVisible();
      await assertNoMobileOverflow(page);

      // 2. Quests list (mobile default): collapsed filters, crisp pager, compact chrome
      await page.goto('quests/index.html');
      await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');
      await expect(page.locator('#qw-table-view')).toBeVisible();
      await expect(page.locator('#qw-filter-toggle')).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('#qw-filter-panel')).toBeHidden();
      const questTabsBox = await page.locator('#qw-layers').boundingBox();
      expect(questTabsBox.width).toBeGreaterThanOrEqual(vp.width - 32);
      const questTableTop = await page.locator('#qw-table-scroll').evaluate(el => Math.round(el.getBoundingClientRect().top));
      expect(questTableTop).toBeLessThanOrEqual(230);
      await assertNoMobileOverflow(page);

      // Expand quest filters and verify .qw-filters-grid stays inside viewport
      await page.locator('#qw-filter-toggle').click();
      await expect(page.locator('#qw-filter-panel')).toBeVisible();
      await assertNoMobileOverflow(page);

      // 3. Quests atlas: compact chrome leaving majority of screen for canvas
      await page.goto('quests/index.html?mode=atlas');
      await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');
      await expect(page.locator('#qw-atlas-view')).toBeVisible();
      await expect(page.locator('#qw-filter-panel')).toBeHidden();
      const canvasBox = await page.locator('#qw-canvas').boundingBox();
      expect(canvasBox.y).toBeLessThanOrEqual(190);
      expect(canvasBox.height).toBeGreaterThan(vp.height * 0.72);
      await assertNoMobileOverflow(page);

      // 4. Detail and update pages remain overflow-free
      for (const route of ['items/708.html', 'quests/65537.html', 'updates/2026-12-09.html']) {
        await page.goto(route);
        await assertNoMobileOverflow(page);
      }
    });
  }

  test('quest atlas supports single-finger pan, two-finger pinch zoom with smooth handoff, and tap selection', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('quests/index.html?mode=atlas');
    await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');
    const canvas = page.locator('#qw-canvas');
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveCSS('touch-action', 'none');

    // Wait for initial render to populate camera dataset
    await expect.poll(() => canvas.getAttribute('data-camera-scale')).not.toBeNull();
    const readCamera = () => canvas.evaluate(el => ({
      x: Number(el.dataset.cameraX),
      y: Number(el.dataset.cameraY),
      scale: Number(el.dataset.cameraScale),
    }));

    const box = await canvas.boundingBox();
    const cx = Math.round(box.x + box.width / 2);
    const cy = Math.round(box.y + box.height / 2);
    const cdp = await page.context().newCDPSession(page);

    // 1. Single-finger pan gesture
    const beforePan = await readCamera();
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: cx, y: cy, id: 1 }],
    });
    for (let step = 1; step <= 4; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: cx + step * 20, y: cy + step * 15, id: 1 }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await page.waitForTimeout(80);
    const afterPan = await readCamera();
    expect(afterPan.x).toBeLessThan(beforePan.x - 100);
    expect(afterPan.y).toBeLessThan(beforePan.y - 80);
    expect(afterPan.scale).toBeCloseTo(beforePan.scale, 3);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // 2. Two-finger pinch-to-zoom + smooth single-finger continuation after lifting one finger
    const beforePinch = await readCamera();
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: cx - 40, y: cy, id: 10 },
        { x: cx + 40, y: cy, id: 11 },
      ],
    });
    for (let step = 1; step <= 5; step += 1) {
      const half = 40 + step * 16; // 80px -> 240px (3x spread)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { x: cx - half, y: cy, id: 10 },
          { x: cx + half, y: cy, id: 11 },
        ],
      });
    }
    await page.waitForTimeout(80);
    const afterPinch = await readCamera();
    expect(afterPinch.scale).toBeGreaterThan(beforePinch.scale * 2.2);

    // Lift finger 11, continue panning with finger 10 (must not jump or trigger tap)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [{ x: cx + 120, y: cy, id: 11 }],
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: cx - 100, y: cy + 20, id: 10 }],
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await page.waitForTimeout(80);
    const afterHandoff = await readCamera();
    const expectedDx = 20 / afterPinch.scale;
    expect(Math.abs((afterPinch.x - afterHandoff.x) - expectedDx)).toBeLessThan(25);
    await expect(page.locator('#qw-inspector')).toBeHidden();

    // 3. Single-finger tap selects a quest node (with small natural finger jitter < 9px)
    await page.goto('quests/index.html?mode=atlas&quest=65537');
    await expect(page.locator('#qw-inspector')).toBeVisible();
    await expect(page.locator('#qwi-title')).toHaveText('招募冒险者');
    // Wait for the 400ms focusNode camera animation to finish centering the node.
    await page.waitForTimeout(520);
    const sheetH = await page.locator('#qw-inspector').evaluate(el => el.offsetHeight);
    const freshBox = await canvas.boundingBox();
    const tapX = Math.round(freshBox.x + freshBox.width / 2);
    const tapY = Math.round(freshBox.y + Math.max(44, (freshBox.height - sheetH) / 2));
    await page.locator('#qwi-close').click();
    await expect(page.locator('#qw-inspector')).toBeHidden();
    await page.waitForTimeout(60);

    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: tapX, y: tapY, id: 20 }],
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: tapX + 3, y: tapY - 2, id: 20 }],
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await expect(page.locator('#qw-inspector')).toBeVisible();
    await expect(page.locator('#qwi-title')).toHaveText('招募冒险者');
  });
});
