import { test, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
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

function hasTable(tableName) {
  const dbPath = fileURLToPath(new URL('../../cdn/data/icexiv.sqlite', import.meta.url));
  const query = `SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = '${tableName}'`;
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

const HAS_V2_RELATIONS = hasTable('item_relations');
const HAS_SHOP_TABLES = hasTable('shop_trades');
const HAS_MAPS_TABLE = hasTable('maps');
const HAS_V8_SOURCES = hasTable('gathering_points') && hasTable('fishing_spots') && hasTable('retainer_tasks') && hasTable('company_crafts') && hasTable('leves');
const HAS_NPCS_TABLE = hasTable('npcs');
const HAS_ACHIEVEMENTS_TABLE = hasTable('achievements');
const HAS_EMOTES_TABLE = hasTable('emotes');
const HAS_V9_LEVES = (() => {
  if (!HAS_V8_SOURCES) return false;
  const dbPath = fileURLToPath(new URL('../../cdn/data/icexiv.sqlite', import.meta.url));
  const query = 'PRAGMA table_info(leves)';
  if (typeof globalThis.Bun !== 'undefined') {
    const { Database } = req('bun:sqlite');
    const db = new Database(dbPath, { readonly: true });
    try {
      return db.prepare(query).all().some(col => col.name === 'category');
    } finally {
      db.close();
    }
  }
  const { DatabaseSync } = req('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare(query).all().some(col => col.name === 'category');
  } finally {
    db.close();
  }
})();

function readNpcFilterCounts() {
  if (!HAS_NPCS_TABLE) return { shop: 0, shopLocated: 0, located: 0 };
  const dbPath = fileURLToPath(new URL('../../cdn/data/icexiv.sqlite', import.meta.url));
  const query = `
    SELECT
      SUM(CASE WHEN (flags & 2) != 0 THEN 1 ELSE 0 END) AS shop,
      SUM(CASE WHEN (flags & 3) = 3 THEN 1 ELSE 0 END) AS shopLocated,
      SUM(CASE WHEN (flags & 1) != 0 THEN 1 ELSE 0 END) AS located
    FROM npcs
  `;
  if (typeof globalThis.Bun !== 'undefined') {
    const { Database } = req('bun:sqlite');
    const db = new Database(dbPath, { readonly: true });
    try {
      return db.prepare(query).get();
    } finally {
      db.close();
    }
  }
  const { DatabaseSync } = req('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare(query).get();
  } finally {
    db.close();
  }
}

const NPC_COUNTS = readNpcFilterCounts();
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
    if (HAS_NPCS_TABLE) {
      await page.goto('npcs/page/2.html');
      await expect(page.locator('#npc-catalog tbody tr')).toHaveCount(100);
      await expect(page.getByRole('link', { name: '上一页' })).toHaveAttribute('href', new URL('npcs/index.html', baseURL).pathname);
      await page.goto('npcs/1000100.html');
      await expect(page.locator('h1')).toHaveText('缪恩');
      await expect(page.locator('#npc-fields')).toContainText('魔女咖啡馆总管');
      await expect(page.locator('#九宫幻卡')).toBeVisible();
      await expect(page.locator('#外观与穿搭')).toBeVisible();
      await expect(page.locator('#同名-npc')).toBeVisible();
      await expect(page.locator('.npc-section .relation-rows .relation-quest-icon img').first()).toBeVisible();
      await expect(page.locator('.npc-section .relation-mark')).toHaveCount(0);
      await expect(page.locator('db-preview')).toHaveCount(1);
    }
    if (HAS_EMOTES_TABLE) {
      await page.goto('emotes/index.html');
      await expect(page.locator('#emote-catalog .emote-card')).toHaveCount(295);
      await expect(page.locator('#emote-catalog a a')).toHaveCount(0);
      await expect(page.locator('#emote-catalog .emote-card[data-emote-id="207"] .emote-src-link[href$="/items/30111.html"]')).toContainText('演技教材·看书');
      await expect(page.locator('#emote-catalog .emote-card[data-emote-id="207"] .emote-src-item img.emote-src-img-item')).toHaveCount(1);
      const quest113Ssr = page.locator('#emote-catalog .emote-card[data-emote-id="113"] .emote-src-link[href$="/quests/index.html?quest=67114"]');
      await expect(quest113Ssr).toContainText('天长地久');
      await expect(quest113Ssr).not.toContainText('任务 · ');
      await expect(quest113Ssr).toHaveAttribute('title', '前往任务：天长地久');
      await expect(quest113Ssr).toHaveAttribute('data-quest-icon', 'side');
      await expect(quest113Ssr.locator('img.emote-src-img-quest')).toHaveAttribute('src', /quest-icons\/side\.png$/);
      const quest121Ssr = page.locator('#emote-catalog .emote-card[data-emote-id="121"] .emote-src-quest');
      await expect(quest121Ssr).toHaveAttribute('data-quest-icon', 'msq');
      await expect(quest121Ssr.locator('img.emote-src-img-quest')).toHaveAttribute('src', /quest-icons\/msq\.png$/);
      const quest252Ssr = page.locator('#emote-catalog .emote-card[data-emote-id="252"] .emote-src-quest');
      await expect(quest252Ssr).toHaveAttribute('data-quest-icon', 'feature');
      await expect(quest252Ssr.locator('img.emote-src-img-quest')).toHaveAttribute('src', /quest-icons\/feature\.png$/);
      await expect(page.locator('#emote-catalog .emote-card[data-emote-id="109"] .emote-src-link[href$="/items/12040.html"]')).toContainText('演技教材·火盆舞');
      await expect(page.locator('#emote-catalog .emote-card[data-emote-id="109"] .emote-src-link[href$="/quests/index.html?quest=67079"]')).toContainText('任务');
      await expect(page.locator('#emote-catalog .emote-card[data-emote-id="109"] .emote-src-quest-sub img.emote-src-img-quest')).toHaveAttribute('src', /quest-icons\/side\.png$/);
      await expect(page.locator('#emote-catalog .emote-card[data-emote-id="331"] .emote-src-quest-sub img.emote-src-img-quest')).toHaveAttribute('src', /quest-icons\/feature\.png$/);
      const ach158Ssr = page.locator('#emote-catalog .emote-card[data-emote-id="158"] .emote-badge-ach');
      await expect(ach158Ssr).toContainText('可靠的队长1');
      await expect(ach158Ssr).not.toContainText('成就 · ');
      await expect(ach158Ssr).toHaveAttribute('title', /成就「可靠的队长1」/);
      await expect(ach158Ssr.locator('img.emote-src-img-ach')).toHaveAttribute('src', /achievement-icons\/510\.png$/);
      await expect(page.locator('#emote-catalog .emote-card[data-emote-id="151"] .emote-badge-static')).toHaveText('特殊解锁');
      await expect(page.locator('#emote-catalog .emote-card[data-emote-id="151"] .emote-badge-static img')).toHaveCount(0);
      await page.goto('emotes/158.html');
      await expect(page.locator('h1')).toHaveText('深呼吸');
      await expect(page.locator('#emote-sources')).toContainText('可靠的队长1');
      await expect(page.locator('#emote-sources')).toContainText('完成10次分队攻略任务');
      await expect(page.locator('#emote-sources img.emote-ach-icon')).toHaveAttribute('src', /achievement-icons\/510\.png$/);
      await expect(page.locator('db-preview')).toHaveCount(1);
      await page.goto('emotes/60.html');
      await expect(page.locator('h1')).toHaveText('头部装备操作');
      await expect(page.locator('db-preview')).toHaveCount(0);
      await page.goto('emotes/90.html');
      await expect(page.locator('h1')).toHaveText('改变姿势');
      await expect(page.locator('db-preview')).toHaveCount(0);
      await page.goto('emotes/113.html');
      await expect(page.locator('h1')).toHaveText('深情拥抱');
      await expect(page.locator('#emote-sources')).toContainText('天长地久');
      await expect(page.locator('#emote-sources .relation-quest-icon img')).toHaveAttribute('src', /quest-icons\/side\.png$/);
      await expect(page.locator('#emote-sources .relation-mark')).toHaveCount(0);
      await page.goto('emotes/121.html');
      await expect(page.locator('h1')).toHaveText('准备战斗');
      await expect(page.locator('#emote-sources .relation-quest-icon img')).toHaveAttribute('src', /quest-icons\/msq\.png$/);
      await expect(page.locator('#emote-sources .relation-mark')).toHaveCount(0);
      await page.goto('emotes/207.html');
      await expect(page.locator('h1')).toHaveText('看书');
      await expect(page.locator('#emote-sources')).toContainText('演技教材·看书');
      await expect(page.locator('#emote-sources')).toContainText('认真看书');
      await expect(page.locator('db-preview')).toHaveCount(1);
      await page.goto('items/30111.html');
      await expect(page.locator('.item-unlocked-emotes')).toContainText('看书');
      await expect(page.locator('.item-unlocked-emotes')).toContainText('认真看书');
      await page.goto('quests/index.html?quest=67777');
      await expect(page.locator('.quest-rewards a[href$="/emotes/121.html"]')).toContainText('准备战斗');
    }
  });

  test('changelog content and date navigation are available without JavaScript', async ({ page, baseURL }) => {
    await page.goto('index.html');
    const trigger = page.locator('.changelog-trigger');
    await expect(trigger).toHaveAttribute('href', new URL('updates/2026-12-26.html', baseURL).pathname);
    await expect(page.locator('.changelog-trigger-date')).toHaveText('12-26');
    await trigger.click();
    await expect(page).toHaveURL(new URL('updates/2026-12-26.html', baseURL).href);
    await expect(page.locator('.update-detail h1')).toHaveText('2026 年 12 月 26 日更新');
    await expect(page.locator('.update-sidebar a[aria-current="page"]')).toHaveText('2026-12-26');
    const sidebarList = page.locator('.update-sidebar ol');
    await expect(sidebarList.locator('a')).toHaveCount(22);
    expect(await sidebarList.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    await expect(page.locator('.update-detail article h2').first()).toHaveText('3D 预览（渲染器 v0.7.0）');
    await expect(page.locator('.update-detail article')).toContainText('v0.7.0');
    await expect(page.locator('.update-detail article')).toContainText('左右双戒');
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
  await expect(entries).toHaveCount(22);
  await expect(entries.first().locator(':scope > time')).toHaveText('2026-12-26');
  await expect(entries.first().locator('[data-changelog-preview]')).toContainText('v0.7.0');
  await expect(entries.nth(11).locator('a[href$="/issues/2"]')).toHaveText('#2');
  await expect(entries.nth(9).locator('[data-changelog-preview]')).toHaveClass(/is-truncated/);
  await expect(entries.first().locator('.changelog-dialog-more')).toHaveAttribute('href', new URL('updates/2026-12-26.html', baseURL).pathname);
  const body = dialog.locator('.changelog-dialog-body');
  await expect(body).toHaveCSS('overflow-y', 'auto');
  expect(await body.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
  expect(await body.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await trigger.click();
  await entries.first().locator('.changelog-dialog-more').click();
  await expect(page).toHaveURL(new URL('updates/2026-12-26.html', baseURL).href);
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
  await expect(page).toHaveURL(new URL('quests/index.html?quest=65537', baseURL).href);
  await expect(page.locator('#qwi-title')).toHaveText('招募冒险者');
  const prev = page.locator('#qwi-prev .qw-related-link', { hasText: '欢迎来到森林之都' }).first();
  await expect(prev).toBeVisible();
  await prev.click();
  await expect(page.locator('#qwi-title')).toHaveText('欢迎来到森林之都');

  await page.goto('items/1602.html');
  await expect(page.locator('#item-sources h2')).toHaveText('获取方式');
  const craftTabs = page.locator('.crafting-recipes .recipe-craft-tab');
  await expect(craftTabs).toHaveCount(8);
  await expect(page.locator('.crafting-recipes .recipe-craft-tab[data-craft="锻铁匠"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.crafting-recipes .recipe-craft-tab[data-craft="刻木匠"]')).toBeDisabled();
  const recipe = page.locator('.crafting-recipes section[id^="recipe-"]').first();
  await expect(recipe).toBeVisible();
  await expect(recipe.locator('.item-grid a').first()).toHaveAttribute('href', new RegExp(new URL('items/', baseURL).pathname + '\\d+\\.html'));

  // Multi-crafter product (8091 气囊元件): all 8 crafter tabs enabled and switch in-place
  await page.goto('items/8091.html');
  await expect(page.locator('.crafting-recipes .recipe-craft-tab:not(:disabled)')).toHaveCount(8);
  await page.locator('.crafting-recipes .recipe-craft-tab[data-craft="炼金术士"]').click();
  await expect(page.locator('.crafting-recipes [data-active-craft]')).toHaveText('炼金术士');
  await expect(page.locator('.crafting-recipes section[data-craft="炼金术士"]')).toBeVisible();
  await expect(page.locator('.crafting-recipes section[data-craft="刻木匠"]')).toBeHidden();

  if (HAS_V2_RELATIONS) {
    await page.goto('items/5825.html');
    const questSources = page.locator('db-relation-panel[data-direction="source"][data-kind="quest"]');
    await expect(questSources.locator('.relation-row')).toHaveCount(10);
    await expect(questSources.locator('[data-page-status]')).toContainText('第 1 /');
    await questSources.locator('[data-page-next]').click();
    await expect(questSources.locator('[data-page-status]')).toContainText('第 2 /');
    await expect(questSources.locator('.relation-row')).toHaveCount(10);
    await questSources.locator('[data-page-prev]').click();
    await expect(questSources.locator('[data-page-status]')).toContainText('第 1 /');
  }

  await page.goto('items/10.html');
  await expect(page.locator('#item-uses h2')).toHaveText('用途');
  const usesPanel = page.locator('db-relation-panel[data-direction="use"][data-kind="recipe"]');
  await expect(usesPanel.locator('.recipe-products > div')).toHaveCount(16);
  const firstPageFirstText = await usesPanel.locator('.recipe-products > div').first().textContent();
  await usesPanel.locator('[data-page-next]').click();
  await expect(usesPanel.locator('[data-page-status]')).toContainText('第 2 /');
  await expect(usesPanel.locator('.recipe-products > div')).toHaveCount(16);
  expect(await usesPanel.locator('.recipe-products > div').first().textContent()).not.toBe(firstPageFirstText);

  if (HAS_V2_RELATIONS) {
    await page.goto('quests/67826.html');
    await expect(page.locator('#qwi-rewards')).toContainText('精雕库啵果币');
    await expect(page.locator('#qwi-rewards')).toContainText('×1~3');
  }

  if (HAS_SHOP_TABLES) {
    // 恢复药 (4551): sell price + grouped GilShop vendors collapsible details + heading anchors
    await page.goto('items/4551.html');
    await expect(page.locator('#item-fields')).toContainText('售店价格');
    await expect(page.locator('#item-fields')).toContainText('金币');
    const gilSource = page.locator('db-relation-panel[data-direction="source"][data-kind="shop_gil"]');
    await expect(gilSource.locator('.shop-offer').first()).toContainText('金币');
    const npcMore = gilSource.locator('details.shop-npc-more').first();
    await expect(npcMore).toBeVisible();
    await npcMore.locator('summary').click();
    await expect(npcMore).toHaveAttribute('open', '');
    const shopAnchor = page.locator('#source-shop_gil .relation-group-title a.heading-anchor');
    await expect(shopAnchor).toHaveAttribute('href', '#source-shop_gil');
    await shopAnchor.click();
    await expect(page).toHaveURL(/#source-shop_gil$/);

    // 兽语手斧 (50736): duplicate nameless-location Calamity Salvager/Antiquarian variants deduplicate cleanly
    await page.goto('items/50736.html');
    await expect(page.locator('#source-shop_gil .shop-npc')).toHaveCount(2);

    // 改良型加隆德御敌头盔 (8876): SpecialShop tomestone exchange source
    await page.goto('items/8876.html');
    const exSource = page.locator('db-relation-panel[data-direction="source"][data-kind="shop_exchange"]');
    await expect(exSource).toContainText('亚拉戈诗学神典石');

    // 金币 (1): GilShop uses in-place pagination (10 per page)
    await page.goto('items/1.html');
    const gilUse = page.locator('db-relation-panel[data-direction="use"][data-kind="shop_gil"]');
    await expect(gilUse.locator('.shop-use-row')).toHaveCount(10);
    await gilUse.locator('[data-page-next]').click();
    await expect(gilUse.locator('[data-page-status]')).toContainText('第 2 /');
    await expect(gilUse.locator('.shop-use-row')).toHaveCount(10);

    // 亚拉戈诗学神典石 (28): SpecialShop uses in-place pagination (10 per page)
    await page.goto('items/28.html');
    const exUse = page.locator('db-relation-panel[data-direction="use"][data-kind="shop_exchange"]');
    await expect(exUse.locator('.shop-use-row')).toHaveCount(10);
    await exUse.locator('[data-page-next]').click();
    await expect(exUse.locator('[data-page-status]')).toContainText('第 2 /');
    await expect(exUse.locator('.shop-use-row')).toHaveCount(10);
  }

  await page.goto('items/708');
  await expect(page).toHaveURL(new URL('items/708.html', baseURL).href);
  const missing = await page.goto('items/99999999.html');
  expect(missing.status()).toBe(404);
  await expect(page.locator('#not-found')).toBeVisible();
});

test('reusable map dialog opens from shop NPCs and quest coordinates with aetherytes and multi-pins', async ({ page }) => {
  test.skip(!HAS_MAPS_TABLE, 'maps table not present in current SQLite fixture');
  await page.setViewportSize({ width: 1280, height: 800 });

  // 1. Item shop NPC coordinate button opens map modal
  await page.goto('items/4551.html');
  const shopCoordBtn = page.locator('#source-shop_gil .map-coord-btn').first();
  await expect(shopCoordBtn).toBeVisible();
  await shopCoordBtn.click();

  const dialog = page.locator('dialog.map-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.map-dialog-title')).not.toHaveText('');
  await expect(dialog.locator('.map-overlay .map-pin.is-active .map-flag-icon')).toHaveCount(1);
  await expect(dialog.locator('.map-stage .map-pin')).toHaveCount(0);
  await expect(dialog.locator('.map-stage .map-aetheryte')).toHaveCount(0);

  // Zoom in and verify stage scale increases while overlay markers stay unscaled
  const stage = dialog.locator('.map-stage');
  const scaleBefore = await stage.evaluate(el => Number(el.style.getPropertyValue('--map-scale')));
  await dialog.getByRole('button', { name: '放大地图' }).click();
  const scaleAfter = await stage.evaluate(el => Number(el.style.getPropertyValue('--map-scale')));
  expect(scaleAfter).toBeGreaterThan(scaleBefore);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // 2. Unified Quest Workspace: overlay drawer (0px canvas resize), expand/shrink reading mode, and map popup buttons
  await page.goto('quests/index.html?quest=67140');
  await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');
  const inspector = page.locator('#qw-inspector');
  await expect(inspector).toBeVisible();
  await expect(page.locator('#qwi-title')).toHaveText('搜寻伊塞勒');

  // Verify Atlas overlay drawer does NOT shrink or jump the canvas when toggled
  const canvasWidthOpen = await page.locator('#qw-canvas').evaluate(el => Math.round(el.getBoundingClientRect().width));
  await page.locator('#qwi-close').click();
  await expect(inspector).toBeHidden();
  const canvasWidthClosed = await page.locator('#qw-canvas').evaluate(el => Math.round(el.getBoundingClientRect().width));
  expect(canvasWidthOpen).toBe(canvasWidthClosed);

  // Re-open via URL and test expand -> full-stage fill -> shrink back to right drawer
  await page.goto('quests/index.html?quest=67140');
  await expect(inspector).toBeVisible();
  const drawerWidth = await inspector.evaluate(el => Math.round(el.getBoundingClientRect().width));
  await expect(page.locator('#qwi-expand .qw-icon-expand')).toBeVisible();
  await expect(page.locator('#qwi-expand .qw-icon-shrink')).toBeHidden();
  await page.locator('#qwi-expand').click();
  await expect(inspector).toHaveClass(/is-expanded/);
  await expect(page.locator('#qwi-expand .qw-icon-shrink')).toBeVisible();
  await expect(page.locator('#qwi-expand .qw-icon-expand')).toBeHidden();
  const expandedWidth = await inspector.evaluate(el => Math.round(el.getBoundingClientRect().width));
  const stageWidth = await page.locator('.qw-stage').evaluate(el => Math.round(el.getBoundingClientRect().width));
  expect(expandedWidth).toBe(stageWidth);
  expect(expandedWidth).toBeGreaterThan(drawerWidth + 400);
  await page.locator('#qwi-expand').click();
  await expect(inspector).not.toHaveClass(/is-expanded/);
  await expect(page.locator('#qwi-expand .qw-icon-expand')).toBeVisible();

  // Clicking issuer coordinate inside Inspector opens map dialog with Foundation Aetherytes & multi-pins
  const issuerBtn = page.locator('#qwi-facts .map-coord-btn');
  await expect(issuerBtn).toBeVisible();
  await issuerBtn.click();

  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.map-dialog-title')).toContainText('伊修加德基础层');
  await expect(dialog.locator('.map-aetheryte')).toHaveCount(4);
  await expect(dialog.locator('.map-pin-bar')).toBeVisible();
  const chips = dialog.locator('.map-pin-chip');
  expect(await chips.count()).toBeGreaterThanOrEqual(2);

  // Toggle Aetherytes off and back on
  const aethToggle = dialog.getByRole('button', { name: '以太之光' });
  await expect(aethToggle).toHaveAttribute('aria-pressed', 'true');
  await aethToggle.click();
  await expect(aethToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(dialog.locator('.map-aetherytes')).toBeHidden();
  await aethToggle.click();
  await expect(dialog.locator('.map-aetherytes')).toBeVisible();

  // Switch active pin via multi-pin bar
  const subBefore = await dialog.locator('.map-dialog-sub').textContent();
  await chips.nth(1).click();
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true');
  const subAfter = await dialog.locator('.map-dialog-sub').textContent();
  expect(subAfter).not.toBe(subBefore);

  await dialog.getByRole('button', { name: '关闭地图' }).click();
  await expect(dialog).toBeHidden();

  // 3. Quest todo step coordinate inside Inspector opens directly on that step's map
  const firstTodoBtn = page.locator('#qwi-todos .map-coord-btn').first();
  await expect(firstTodoBtn).toBeVisible();
  await firstTodoBtn.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.map-dialog-title')).toContainText('福尔唐伯爵府');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('quest atlas name bubbles support hover preview and click selection while blank space clears selection', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('quests/index.html?quest=67140');
  await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');
  const inspector = page.locator('#qw-inspector');
  const canvas = page.locator('#qw-canvas');
  await expect(inspector).toBeVisible();
  await expect(page.locator('#qwi-title')).toHaveText('搜寻伊塞勒');

  // Wait for initial focus animation to settle so the node sits cleanly at openCanvasMetrics center.
  await expect.poll(async () => Number(await canvas.getAttribute('data-camera-scale'))).toBeGreaterThanOrEqual(0.94);
  await page.waitForTimeout(500);

  const canvasBox = await canvas.boundingBox();
  const drawerBox = await inspector.boundingBox();
  const dotX = canvasBox.x + Math.max(120, (canvasBox.width - drawerBox.width) / 2);
  const dotY = canvasBox.y + canvasBox.height / 2;

  // Close inspector without moving camera; the quest name bubble remains rendered beside the dot.
  await page.locator('#qwi-close').click();
  await expect(inspector).toBeHidden();

  // Hover 36px to the right of the dot (well beyond the 12px dot radius, squarely inside the name bubble).
  const bubbleX = dotX + 36;
  const bubbleY = dotY;
  await page.mouse.move(bubbleX, bubbleY);
  await expect(canvas).toHaveClass(/is-hovering/);
  await expect(page.locator('#qw-tooltip')).toBeVisible();
  await expect(page.locator('#qw-tooltip')).toContainText('搜寻伊塞勒');

  // Clicking the quest name bubble selects the quest and opens the inspector.
  await page.mouse.click(bubbleX, bubbleY);
  await expect(inspector).toBeVisible();
  await expect(page.locator('#qwi-title')).toHaveText('搜寻伊塞勒');

  // Clicking empty canvas space clears selection and hides the inspector.
  const blankX = dotX - 110;
  const blankY = dotY;
  await page.mouse.move(blankX, blankY);
  await expect(canvas).not.toHaveClass(/is-hovering/);
  await page.mouse.click(blankX, blankY);
  await expect(inspector).toBeHidden();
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
  await expect(page.locator('#inspector-detail')).toHaveAttribute('href', new URL('quests/index.html?quest=65537', baseURL).href);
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
  await expect(page.locator('#qwi-expand')).toBeVisible();

  // Clicking "在星图中定位" jumps straight back to Atlas mode with Inspector intact
  await page.locator('#qwi-locate-atlas').click();
  await expect(page.locator('#qw-atlas-view')).toBeVisible();
  await expect(page.locator('#qw-table-view')).toBeHidden();
  await expect(page.locator('#qwi-title')).toHaveText('奔走在诺弗兰特的人们');
});

test('quest atlas highlights solo quest battles, filters by solo-only, and renders battle details', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto('quests/index.html');
  await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');

  // Solo marker display toggle defaults to checked and syncs with URL
  await expect(page.locator('#qw-show-solo')).toBeChecked();
  await page.locator('#qw-show-solo').uncheck();
  await expect(page).toHaveURL(/solo=0/);
  await page.locator('#qw-show-solo').check();

  // Solo-only filter narrows to all 276 quests with built-in solo battles
  await page.locator('#qw-solo-only').click();
  await expect(page.locator('#qw-solo-only')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#qw-hit-count')).toHaveText('276');
  await expect(page.locator('#qw-filter-match-label')).toHaveText('命中 276 项');
  await expect(page).toHaveURL(/soloOnly=1/);

  // Search by distinct solo battle name -> finds parent quest and renders solo battle card
  await page.locator('#qw-search').fill('里塔提恩强攻战');
  await expect(page.locator('.qw-search-result').first()).toContainText('贤者行军行动');
  await expect(page.locator('.qw-search-result').first()).toContainText('单人战');
  await page.locator('.qw-search-result').first().click();
  await expect(page.locator('#qwi-title')).toHaveText('贤者行军行动');
  await expect(page.locator('#qwi-badges')).toContainText('单人任务 · 里塔提恩强攻战');
  await expect(page.locator('#qwi-solo-wrap')).toBeVisible();
  await expect(page.locator('#qwi-solo')).toContainText('里塔提恩强攻战');
  await expect(page.locator('#qwi-solo')).toContainText('任务战斗');

  // Legacy multi-battle quest renders both solo battle stages
  await page.goto('quests/index.html?quest=65592');
  await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#qwi-title')).toHaveText('命运的长枪');
  await expect(page.locator('#qwi-badges')).toContainText('单人任务 · 2 场');
  await expect(page.locator('#qwi-solo .qw-solo-card')).toHaveCount(2);
  await expect(page.locator('#qwi-solo')).toContainText('单人剧情战');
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
  await page.goto('items/708.html');
  await page.keyboard.press('Control+k');
  const input = page.locator('#lookup-query');
  await expect(input).toBeFocused();
  await input.fill('招募冒险者');
  const results = page.locator('#lookup-results');
  await expect(results).toBeVisible();
  await expect(results.locator('a').first()).toHaveAttribute('href', new URL('quests/index.html?quest=65537', baseURL).href);

  // From the exact same quest page, Ctrl+K also finds items and duties site-wide
  await input.fill('过期草布僧袍');
  await expect(results.locator('a').first()).toHaveAttribute('href', new URL('items/708.html', baseURL).href);
  await input.fill('天然要害沙斯塔夏溶洞');
  await expect(results.locator('a').first()).toHaveAttribute('href', new URL('quests/index.html?duty=4', baseURL).href);
  if (HAS_NPCS_TABLE) {
    await input.fill('缪恩');
    await expect(results.locator(`a[href="${new URL('npcs/1000100.html', baseURL).href}"]`).first()).toBeVisible();
  }
});

test('NPC catalog, detail sections, map dialog, cross-links and redirects work cleanly', async ({ page, baseURL }) => {
  test.skip(!HAS_NPCS_TABLE, 'npcs table not present in current SQLite fixture');

  await page.goto('npcs/index.html');
  await expect(page.locator('#npc-catalog .npc-list-table tbody tr').first()).toBeVisible();

  // Role tabs exclude 有坐标; located filter lives orthogonally in the filter bar
  const npcTabs = page.locator('#npc-catalog .npc-tab-btn');
  await expect(npcTabs).toHaveText(['全部 NPC', '商店', '任务', '九宫幻卡', '老主顾']);
  const locatedSwitch = page.locator('#npc-catalog .npc-located-switch');
  const resetBtn = page.locator('#npc-catalog .npc-reset-btn');
  const filterBadge = page.locator('#npc-catalog .catalog-filter-badge');
  await expect(locatedSwitch).toHaveText('仅显示有坐标');
  await expect(locatedSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(resetBtn).toBeHidden();
  await expect(filterBadge).toBeHidden();

  // Combine 商店 tab with 仅显示有坐标 orthogonal switch
  const shopCountText = Number(NPC_COUNTS.shop).toLocaleString('en-US');
  const shopLocatedText = Number(NPC_COUNTS.shopLocated).toLocaleString('en-US');
  const locatedText = Number(NPC_COUNTS.located).toLocaleString('en-US');
  await page.locator('#npc-catalog .npc-tab-btn', { hasText: '商店' }).click();
  await expect(page.locator('#npc-catalog-status')).toContainText(shopCountText);
  await expect(resetBtn).toBeVisible();
  await locatedSwitch.click();
  await expect(locatedSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#npc-catalog-status')).toContainText(shopLocatedText);
  await expect(filterBadge).toHaveText('1');
  expect(new URL(page.url()).searchParams.get('tab')).toBe('shop');
  expect(new URL(page.url()).searchParams.get('located')).toBe('1');

  // Reset clears tab and located filter together
  await resetBtn.click();
  await expect(locatedSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#npc-catalog .npc-tab-btn', { hasText: '全部 NPC' })).toHaveAttribute('aria-pressed', 'true');
  await expect(resetBtn).toBeHidden();
  await expect(filterBadge).toBeHidden();
  expect(new URL(page.url()).searchParams.get('tab')).toBeNull();
  expect(new URL(page.url()).searchParams.get('located')).toBeNull();

  // Legacy ?tab=located link maps cleanly to tab='all' + located=true and supports history navigation
  await page.goto('npcs/index.html?tab=located');
  await expect(page.locator('#npc-catalog .npc-list-table tbody tr').first()).toBeVisible();
  await expect(page.locator('#npc-catalog .npc-tab-btn', { hasText: '全部 NPC' })).toHaveAttribute('aria-pressed', 'true');
  await expect(locatedSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#npc-catalog-status')).toContainText(locatedText);
  await expect(filterBadge).toHaveText('1');
  await expect(resetBtn).toBeVisible();
  expect(new URL(page.url()).searchParams.get('tab')).toBeNull();
  expect(new URL(page.url()).searchParams.get('located')).toBe('1');
  await page.locator('#npc-catalog .npc-tab-btn', { hasText: '商店' }).click();
  await expect(page.locator('#npc-catalog-status')).toContainText(shopLocatedText);
  await page.goBack();
  await expect(page.locator('#npc-catalog .npc-tab-btn', { hasText: '全部 NPC' })).toHaveAttribute('aria-pressed', 'true');
  await expect(locatedSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#npc-catalog-status')).toContainText(locatedText);

  await resetBtn.click();
  await page.locator('#npc-catalog .npc-tab-btn', { hasText: '九宫幻卡' }).click();
  await page.locator('#npc-catalog .npc-filter-query input').fill('缪恩');
  const hit = page.locator('#npc-catalog .npc-list-table a[href$="/1000100.html"]').first();
  await expect(hit).toBeVisible();
  await hit.click();
  await expect(page).toHaveURL(/\/npcs\/1000100\.html/);
  await expect(page.locator('h1')).toHaveText('缪恩');

  const backLink = page.locator('.back-link a');
  await expect.poll(async () => new URL(await backLink.getAttribute('href'), page.url()).searchParams.get('q')).toBe('缪恩');

  // Map coordinate modal opens from NPC location button
  const locBtn = page.locator('.npc-loc-btn').first();
  await expect(locBtn).toBeVisible();
  await locBtn.click();
  const mapDialog = page.locator('dialog.map-dialog');
  await expect(mapDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(mapDialog).toBeHidden();

  // Satisfaction NPC renders its customer section
  await page.goto('npcs/1019615.html');
  await expect(page.locator('h1')).toHaveText('熙洛·阿里亚珀');
  await expect(page.locator('#老主顾')).toBeVisible();

  // Cross-links from item shop vendor and quest inspector land on NPC detail
  await page.goto('items/4551.html');
  const vendorLink = page.locator('#source-shop_gil a[href*="/npcs/"]').first();
  await expect(vendorLink).toBeVisible();
  await vendorLink.click();
  await expect(page).toHaveURL(/\/npcs\/\d+\.html$/);
  await expect(page.locator('#商店与兑换')).toBeVisible();

  await page.goto('quests/index.html?quest=65537');
  await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');
  const questNpcLink = page.locator('#qwi-facts a[href*="/npcs/"]').first();
  await expect(questNpcLink).toBeVisible();
  await questNpcLink.click();
  await expect(page).toHaveURL(/\/npcs\/\d+\.html$/);
  await expect(page.locator('#npc-fields')).toBeVisible();

  // Redirect and 404
  await page.goto('npcs/1000100');
  await expect(page).toHaveURL(new URL('npcs/1000100.html', baseURL).href);
  const missing = await page.goto('npcs/99999999.html');
  expect(missing.status()).toBe(404);
  await expect(page.locator('#not-found')).toBeVisible();
});

test('NPC shop trade tables allocate balanced column widths on desktop and stack cleanly on mobile', async ({ page }) => {
  test.skip(!HAS_NPCS_TABLE || !HAS_SHOP_TABLES, 'npcs/shop tables not present in current SQLite fixture');

  // 1. Gil shop with achievement conditions at narrow desktop (1024px): /npcs/1025763.html
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('npcs/1025763.html');
  const gilMetrics = await page.evaluate(() => {
    const table = document.querySelector('table.npc-trade-table');
    const ths = [...table.querySelectorAll('thead th')].map(el => ({
      text: el.textContent.trim(),
      w: el.getBoundingClientRect().width,
    }));
    const rows = [...table.querySelectorAll('tbody tr')];
    const longRow = rows.find(r => r.textContent.includes('管弦乐琴乐谱：胜利或是死亡'));
    const longLink = longRow?.querySelector('.col-receive .shop-item-link');
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      tableW: table.getBoundingClientRect().width,
      ths,
      longRowH: longRow ? longRow.getBoundingClientRect().height : 0,
      longLinkH: longLink ? longLink.getBoundingClientRect().height : 0,
    };
  });
  expect(gilMetrics.overflow).toBeLessThanOrEqual(0);
  expect(gilMetrics.ths.map(t => t.text)).toEqual(['获得', '消耗', '条件']);
  expect(gilMetrics.ths[0].w).toBeGreaterThanOrEqual(220);
  expect(gilMetrics.ths[0].w / gilMetrics.tableW).toBeGreaterThanOrEqual(0.35);
  expect(gilMetrics.ths[1].w / gilMetrics.tableW).toBeLessThan(0.45);
  expect(gilMetrics.longRowH).toBeGreaterThan(0);
  expect(gilMetrics.longRowH).toBeLessThanOrEqual(56);
  expect(gilMetrics.longLinkH).toBeLessThanOrEqual(36);

  // 2. Complex multi-currency + quest requirement shop at desktop (1280px): /npcs/1006972.html
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('npcs/1006972.html');
  const complexMetrics = await page.evaluate(() => {
    const table = document.querySelector('table.npc-trade-table');
    const ths = [...table.querySelectorAll('thead th')].map(el => ({
      text: el.textContent.trim(),
      w: el.getBoundingClientRect().width,
    }));
    const firstRow = table.querySelector('tbody tr');
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      hasMultiClass: table.classList.contains('is-multi-cost'),
      ths,
      firstRowH: firstRow ? firstRow.getBoundingClientRect().height : 0,
    };
  });
  expect(complexMetrics.overflow).toBeLessThanOrEqual(0);
  expect(complexMetrics.hasMultiClass).toBe(true);
  expect(complexMetrics.ths.map(t => t.text)).toEqual(['获得', '消耗', '条件']);
  expect(complexMetrics.ths[0].w).toBeGreaterThanOrEqual(220);
  expect(complexMetrics.ths[1].w).toBeGreaterThanOrEqual(300);
  expect(complexMetrics.ths[2].w).toBeGreaterThanOrEqual(180);
  expect(complexMetrics.firstRowH).toBeLessThanOrEqual(64);

  // 3. No-requirement shop omits empty 条件 column: /npcs/1000215.html
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto('npcs/1000215.html');
  const twoColMetrics = await page.evaluate(() => {
    const table = document.querySelector('table.npc-trade-table');
    const ths = [...table.querySelectorAll('thead th')].map(el => ({
      text: el.textContent.trim(),
      w: el.getBoundingClientRect().width,
    }));
    return {
      tableW: table.getBoundingClientRect().width,
      hasTwoColClass: table.classList.contains('is-two-col'),
      ths,
    };
  });
  expect(twoColMetrics.hasTwoColClass).toBe(true);
  expect(twoColMetrics.ths.map(t => t.text)).toEqual(['获得', '消耗']);
  expect(twoColMetrics.ths[0].w / twoColMetrics.tableW).toBeGreaterThanOrEqual(0.5);

  // 4. Mobile 390x844: stacked layout with 0px page overflow and full-width item names
  await page.setViewportSize({ width: 390, height: 844 });
  for (const url of ['npcs/1025763.html', 'npcs/1006972.html']) {
    await page.goto(url);
    const mob = await page.evaluate(() => {
      const receiveCell = document.querySelector('table.npc-trade-table tbody tr .col-receive');
      const longLink = [...document.querySelectorAll('table.npc-trade-table .col-receive .shop-item-link')]
        .find(el => el.textContent.includes('管弦乐琴乐谱：胜利或是死亡'));
      return {
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        receiveW: receiveCell ? receiveCell.getBoundingClientRect().width : 0,
        longLinkH: longLink ? longLink.getBoundingClientRect().height : 0,
      };
    });
    expect(mob.overflow, `${url} should have 0px horizontal overflow at 390px`).toBeLessThanOrEqual(0);
    expect(mob.receiveW, `${url} receive cell should span mobile card width`).toBeGreaterThanOrEqual(220);
    if (url === 'npcs/1025763.html') {
      expect(mob.longLinkH).toBeGreaterThan(0);
      expect(mob.longLinkH).toBeLessThanOrEqual(44);
    }
  }
});

test('toggling NPC located switch and Quest filter reset causes zero layout shift on desktop and mobile', async ({ page }) => {
  test.skip(!HAS_NPCS_TABLE, 'npcs table not present in current SQLite fixture');

  const readNpcFilterRects = () => page.evaluate(() => {
    const controls = {
      query: document.querySelector('#npc-catalog .npc-filter-query input'),
      region: document.querySelectorAll('#npc-catalog .npc-filters select')[0],
      race: document.querySelectorAll('#npc-catalog .npc-filters select')[1],
      locatedSwitch: document.querySelector('#npc-catalog .npc-located-switch'),
    };
    const out = {};
    for (const [name, el] of Object.entries(controls)) {
      const r = el.getBoundingClientRect();
      out[name] = { x: r.x, y: r.y, width: r.width, height: r.height };
    }
    return out;
  });

  const expectZeroShift = (before, after, context) => {
    for (const [name, b] of Object.entries(before)) {
      const a = after[name];
      for (const prop of ['x', 'y', 'width', 'height']) {
        expect(Math.abs(a[prop] - b[prop]), `${context}: ${name}.${prop} shifted (${b[prop]} -> ${a[prop]})`).toBe(0);
      }
    }
  };

  // 1. Desktop (1280x800): NPC filter bar stays pixel-locked when toggling 仅显示有坐标
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('npcs/index.html');
  await expect(page.locator('#npc-catalog .npc-list-table tbody tr').first()).toBeVisible();
  const locatedSwitch = page.locator('#npc-catalog .npc-located-switch');
  const resetBtn = page.locator('#npc-catalog .npc-reset-btn');
  await expect(resetBtn).toBeHidden();
  await expect(resetBtn).toBeDisabled();
  await expect(resetBtn).toHaveAttribute('tabindex', '-1');
  await expect(resetBtn).toHaveAttribute('aria-hidden', 'true');

  const desktopBefore = await readNpcFilterRects();
  await locatedSwitch.click();
  await expect(locatedSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(resetBtn).toBeVisible();
  await expect(resetBtn).toBeEnabled();
  await expect(resetBtn).toHaveAttribute('tabindex', '0');
  await expect(resetBtn).toHaveAttribute('aria-hidden', 'false');
  const desktopAfterOn = await readNpcFilterRects();
  expectZeroShift(desktopBefore, desktopAfterOn, 'desktop /npcs/ off->on');

  await locatedSwitch.click();
  await expect(locatedSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(resetBtn).toBeHidden();
  const desktopAfterOff = await readNpcFilterRects();
  expectZeroShift(desktopBefore, desktopAfterOff, 'desktop /npcs/ on->off');

  // 2. Mobile (390x844): NPC filter bar stays pixel-locked when toggling 仅显示有坐标
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('npcs/index.html');
  await expect(page.locator('#npc-catalog .npc-list-table tbody tr').first()).toBeVisible();
  await page.locator('#npc-catalog .catalog-filter-toggle').click();
  await expect(page.locator('#npc-catalog .filter-box')).toBeVisible();
  await expect(resetBtn).toBeHidden();

  const mobileBefore = await readNpcFilterRects();
  await locatedSwitch.click();
  await expect(locatedSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(resetBtn).toBeVisible();
  const mobileAfterOn = await readNpcFilterRects();
  expectZeroShift(mobileBefore, mobileAfterOn, 'mobile /npcs/ off->on');

  await locatedSwitch.click();
  await expect(locatedSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(resetBtn).toBeHidden();
  const mobileAfterOff = await readNpcFilterRects();
  expectZeroShift(mobileBefore, mobileAfterOff, 'mobile /npcs/ on->off');

  // 3. Desktop (1280x800): Quest filter bar stays pixel-locked when reset button appears
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('quests/index.html');
  await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');
  const readQuestFilterRects = () => page.evaluate(() => {
    const controls = {
      search: document.querySelector('#qw-search'),
      cat: document.querySelector('#qw-cat'),
      place: document.querySelector('#qw-place'),
      lvlMin: document.querySelector('#qw-lvl-min'),
      lvlMax: document.querySelector('#qw-lvl-max'),
    };
    const out = {};
    for (const [name, el] of Object.entries(controls)) {
      const r = el.getBoundingClientRect();
      out[name] = { x: r.x, y: r.y, width: r.width, height: r.height };
    }
    return out;
  });
  const qwReset = page.locator('#qw-reset-filters');
  await expect(qwReset).toBeHidden();
  const qwBefore = await readQuestFilterRects();
  await page.locator('#qw-solo-only').click();
  await expect(qwReset).toBeVisible();
  const qwAfterOn = await readQuestFilterRects();
  expectZeroShift(qwBefore, qwAfterOn, 'desktop /quests/ off->on');
  await qwReset.click();
  await expect(qwReset).toBeHidden();
  const qwAfterOff = await readQuestFilterRects();
  expectZeroShift(qwBefore, qwAfterOff, 'desktop /quests/ on->off');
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
  }, new URL('model-sdk/icexiv-viewport.js?v=v0.6.3', baseURL).href);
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

test('preview shell shows restrained dismissible CPU soft-render hint only on fallback adapters, auto-downgrades quality, and has 0px mobile overflow', async ({ page }) => {
  await page.route('https://cdn.icexiv.top/assets/**', route => route.fulfill({ status: 404, body: '' }));
  await page.route('**/model-sdk/icexiv-viewport.js*', route => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: `
      if (!customElements.get('icexiv-viewport')) {
        customElements.define('icexiv-viewport', class extends HTMLElement {
          constructor() {
            super();
            this._frameOptions = {};
            this._msaaSamples = 4;
            this._renderSettingCalls = [];
          }
          get frameOptions() { return { ...this._frameOptions }; }
          set frameOptions(v) { this._frameOptions = { ...v }; }
          get msaaSamples() { return this._msaaSamples; }
          set msaaSamples(v) { this._msaaSamples = v; }
          async setMsaaSamples(v) { this._msaaSamples = v; }
          async getRenderCapabilities() {
            return {
              version: 1,
              settings: [
                { id: 'msaa', label: '多重采样', type: 'enum', default: 4, runtimeSwitchable: true, values: [{ value: 1, label: '关闭' }, { value: 4, label: '4x MSAA' }] },
                { id: 'taaEnabled', label: 'TAA', type: 'boolean', default: false, runtimeSwitchable: true },
              ],
            };
          }
          async getRenderSetting(id) { return id === 'msaa' ? this._msaaSamples : false; }
          async setRenderSetting(id, value) {
            this._renderSettingCalls.push({ id, value });
            if (id === 'msaa') this._msaaSamples = value;
          }
          getCamera() { return { yaw: 0.35, pitch: 0.1, roll: 0, zoom: 1, pan: [0, 0] }; }
          getSceneEnvironment() { return { background: { mode: 'studio', color: '#252c31' }, lighting: { yaw: 0, key: 1, ambient: 1 } }; }
          async loadScene() {
            window.__mockViewport = this;
            window.__loadSceneSnapshot = {
              frameOptions: { ...this._frameOptions },
              msaaSamples: this._msaaSamples,
            };
            const detail = { selected: {}, warnings: [] };
            this.dispatchEvent(new CustomEvent('scenechange', { detail }));
            return detail;
          }
          async getDiagnostics() {
            return {
              loaded: true,
              workerActive: true,
              deviceLoss: null,
              gpu: window.__mockDiagGpu ?? {
                adapter: { name: 'NVIDIA GeForce RTX 4070', deviceType: 'DiscreteGpu', backend: 'Vulkan' },
                effectiveTier: 'high',
                msaaSamples: this._msaaSamples,
                uncapturedErrors: [],
              },
              logs: [],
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

  // Case 1: Normal hardware GPU -> soft-render hint completely hidden, quality & MSAA untouched
  await page.addInitScript(() => {
    const mode = sessionStorage.getItem('__mockGpuMode') || 'hardware';
    const adapter = mode === 'swiftshader'
      ? {
          isFallbackAdapter: true,
          info: { vendor: 'google', architecture: 'swiftshader', device: '', description: 'SwiftShader Device (Subzero)' },
          features: new Set(['texture-compression-bc']),
        }
      : {
          isFallbackAdapter: false,
          info: { vendor: 'nvidia', architecture: 'ampere', device: 'rtx-4070', description: 'NVIDIA GeForce RTX 4070' },
          features: new Set(['texture-compression-bc']),
        };
    Object.defineProperty(navigator, 'gpu', {
      configurable: true,
      value: {
        getPreferredCanvasFormat: () => 'bgra8unorm',
        requestAdapter: async () => adapter,
      },
    });
  });

  await page.goto('items/708.html');
  await page.evaluate(() => sessionStorage.setItem('__mockGpuMode', 'hardware'));
  await page.reload();
  await page.getByRole('button', { name: '查看 3D 模型' }).click();
  const shell = page.locator('icexiv-preview-shell');
  await expect(shell).toBeVisible();
  await page.waitForFunction(() => Boolean(window.__loadSceneSnapshot));
  await page.waitForTimeout(250);
  await expect(shell.locator('.soft-render-hint')).toBeHidden();
  const hwSnap = await page.evaluate(() => window.__loadSceneSnapshot);
  expect(hwSnap.frameOptions.qualityTier).toBeUndefined();
  expect(hwSnap.msaaSamples).toBe(4);

  // Case 2: Simulated WebGPU software fallback (isFallbackAdapter=true + SwiftShader)
  await page.evaluate(() => sessionStorage.setItem('__mockGpuMode', 'swiftshader'));
  await page.reload();
  await page.evaluate(() => {
    window.__mockDiagGpu = {
      adapter: { name: 'SwiftShader Device (Subzero)', deviceType: 'Cpu', backend: 'Vulkan' },
      effectiveTier: 'low',
      msaaSamples: 1,
      uncapturedErrors: [],
    };
  });
  await page.getByRole('button', { name: '查看 3D 模型' }).click();
  await expect(shell).toBeVisible();
  await page.waitForFunction(() => Boolean(window.__loadSceneSnapshot));

  const swSnap = await page.evaluate(() => window.__loadSceneSnapshot);
  expect(swSnap.frameOptions.qualityTier).toBe('low');
  expect(swSnap.msaaSamples).toBe(1);

  const hint = shell.locator('.soft-render-hint');
  await expect(hint).toBeVisible();
  await expect(hint).toContainText('CPU 软渲染（SwiftShader）');
  await expect(hint).toContainText('已自动切至低画质');
  await expect(hint).toContainText('硬件 WebGPU');

  // Hint sits above stage without overlapping the 3D viewport stage
  const overlap = await shell.evaluate(el => {
    const sr = el.shadowRoot;
    const h = sr.querySelector('.soft-render-hint').getBoundingClientRect();
    const s = sr.querySelector('.stage').getBoundingClientRect();
    return { hintBottom: h.bottom, stageTop: s.top, width: h.width };
  });
  expect(overlap.hintBottom).toBeLessThanOrEqual(overlap.stageTop + 1);

  // Mobile 390x844: hint remains visible with 0px page & shell horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(hint).toBeVisible();
  const mobLayout = await page.evaluate(() => {
    const sh = document.querySelector('icexiv-preview-shell');
    const hintEl = sh.shadowRoot.querySelector('.soft-render-hint');
    return {
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      hintOverflow: hintEl.scrollWidth - hintEl.clientWidth,
      hintRight: hintEl.getBoundingClientRect().right,
      vw: window.innerWidth,
    };
  });
  expect(mobLayout.pageOverflow).toBeLessThanOrEqual(0);
  expect(mobLayout.hintOverflow).toBeLessThanOrEqual(1);
  expect(mobLayout.hintRight).toBeLessThanOrEqual(mobLayout.vw + 1);

  // Restore desktop viewport, open env tab via hint action, test manual quality switch & dismiss
  await page.setViewportSize({ width: 1280, height: 800 });
  await hint.getByRole('button', { name: '查看环境' }).click();
  await expect(shell.locator('.debug-panel')).toBeVisible();
  await expect(shell.locator('[data-dbg-tab="env"]')).toHaveAttribute('aria-selected', 'true');

  // Dismiss hint cleanly
  await hint.getByRole('button', { name: '关闭软渲染提示' }).click();
  await expect(hint).toBeHidden();
});

test('preview shell shows staged initial loading progress before renderer loadprogress and hides on first frame', async ({ page }) => {
  await page.addInitScript(() => {
    if (!navigator.gpu) Object.defineProperty(navigator, 'gpu', { value: {} });
  });
  await page.route('https://cdn.icexiv.top/assets/**', route => route.fulfill({ status: 404, body: '' }));

  let releaseSdk;
  const sdkGate = new Promise(resolve => { releaseSdk = resolve; });
  await page.route('**/model-sdk/icexiv-viewport.js*', async route => {
    await sdkGate;
    await route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: `
        if (!customElements.get('icexiv-viewport')) {
          customElements.define('icexiv-viewport', class extends HTMLElement {
            async getRenderCapabilities() {
              await new Promise(resolve => { window.__releaseMeta = resolve; });
              return { version: 1, settings: [] };
            }
            async getRenderSetting() { return null; }
            async setRenderSetting() {}
            getCamera() { return { yaw: 0.35, pitch: 0.1, roll: 0, zoom: 1, pan: [0, 0] }; }
            getSceneEnvironment() { return { background: { mode: 'studio', color: '#252c31' }, lighting: { yaw: 0, key: 1, ambient: 1 } }; }
            async loadScene() {
              window.__mockViewport = this;
              await new Promise(resolve => { window.__finishLoadScene = resolve; });
              const detail = { selected: {}, warnings: [] };
              this.dispatchEvent(new CustomEvent('scenechange', { detail }));
              return detail;
            }
            async getDiagnostics() {
              return { loaded: true, workerActive: true, deviceLoss: null, gpu: { uncapturedErrors: [] }, logs: [] };
            }
          });
        }
        export {};
      `,
    });
  });
  await page.route('**/model-sdk/icexiv-controls.js*', route => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: `if (!customElements.get('icexiv-controls')) customElements.define('icexiv-controls', class extends HTMLElement {}); export {};`,
  }));

  await page.goto('items/708.html');
  const launch = page.getByRole('button', { name: '查看 3D 模型' });
  await expect(launch).toBeVisible();
  await launch.click();

  const shell = page.locator('icexiv-preview-shell');
  const pill = shell.locator('.load-pill');
  const bar = shell.locator('.load-bar');
  const fill = shell.locator('.load-bar-fill');

  // Stage 1: immediately shows SDK loading stage while dynamic import is in flight
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAttribute('data-phase', 'sdk');
  await expect(pill.locator('.load-text')).toHaveText('加载 3D 渲染组件…');
  await expect(pill.locator('.load-detail')).toContainText('SDK');
  await expect(bar).toHaveAttribute('data-indeterminate', '');

  // Stage 2: after SDK import, shows metadata fetch stage while meta/capabilities load
  releaseSdk();
  await expect(pill).toHaveAttribute('data-phase', 'meta');
  await expect(pill.locator('.load-text')).toHaveText('获取模型信息…');
  await expect(pill.locator('.load-detail')).toContainText('元数据');

  // Stage 3: entering loadScene before first loadprogress event shows engine/WASM init
  await page.waitForFunction(() => typeof window.__releaseMeta === 'function');
  await page.evaluate(() => window.__releaseMeta());
  await page.waitForFunction(() => Boolean(window.__mockViewport));
  await expect(pill).toHaveAttribute('data-phase', 'engine');
  await expect(pill.locator('.load-text')).toHaveText('初始化 3D 引擎…');
  await expect(pill.locator('.load-detail')).toContainText('WASM');

  // Seamless handoff to renderer loadprogress events (engine -> equipment -> first-frame)
  await page.evaluate(() => {
    window.__mockViewport.dispatchEvent(new CustomEvent('loadprogress', {
      detail: { phase: 'engine', done: 0, total: 0, detail: '' },
    }));
  });
  await expect(pill).toHaveAttribute('data-phase', 'engine');
  await expect(pill.locator('.load-detail')).toContainText('WASM');

  await page.evaluate(() => {
    window.__mockViewport.dispatchEvent(new CustomEvent('loadprogress', {
      detail: { phase: 'equipment', done: 2, total: 4, detail: 'c0101e0001_top.mdl' },
    }));
  });
  await expect(pill).toHaveAttribute('data-phase', 'equipment');
  await expect(pill.locator('.load-text')).toHaveText('下载装备资源 · 2/4');
  await expect(pill.locator('.load-detail')).toHaveText('c0101e0001_top.mdl');
  await expect(bar).not.toHaveAttribute('data-indeterminate', '');
  await expect(bar).toHaveAttribute('aria-valuenow', '50');
  await expect(fill).toHaveCSS('width', /.+/);
  expect(await fill.evaluate(el => el.style.width)).toBe('50%');

  await page.evaluate(() => {
    window.__mockViewport.dispatchEvent(new CustomEvent('loadprogress', {
      detail: { phase: 'first-frame', done: 0, total: 0, detail: '' },
    }));
  });
  await expect(pill).toHaveAttribute('data-phase', 'first-frame');
  await expect(pill.locator('.load-text')).toHaveText('编译管线并绘制首帧…');
  await expect(bar).toHaveAttribute('data-indeterminate', '');

  // First frame ready -> load-pill hides cleanly and no error notices appear
  await page.evaluate(() => window.__finishLoadScene());
  await expect(pill).toBeHidden();
  await expect(shell.locator('.notice')).toBeHidden();
  await expect(shell.locator('.gpu-error-banner')).toBeHidden();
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

      // 4. NPC catalog & detail pages remain overflow-free (filters default-collapsed like Items & Quests)
      if (HAS_NPCS_TABLE) {
        await page.goto('npcs/index.html');
        await expect(page.locator('#npc-catalog .npc-list-table tbody tr').first()).toBeVisible();
        await expect(page.locator('#npc-catalog .catalog-filter-toggle')).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator('#npc-catalog .filter-box')).toBeHidden();
        await assertNoMobileOverflow(page);
        await page.locator('#npc-catalog .catalog-filter-toggle').click();
        await expect(page.locator('#npc-catalog .filter-box')).toBeVisible();
        await assertNoMobileOverflow(page);
        await page.locator('#npc-catalog .npc-located-switch').click();
        await expect(page.locator('#npc-catalog .npc-reset-btn')).toBeVisible();
        await assertNoMobileOverflow(page);
      }

      // 5. Detail and update pages remain overflow-free
      const detailRoutes = ['items/708.html', 'quests/65537.html', 'updates/2026-12-09.html'];
      if (HAS_NPCS_TABLE) detailRoutes.push('npcs/1000100.html');
      for (const route of detailRoutes) {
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

  test('mobile quest bottom sheet scrolls banner with body and supports handle tap/swipe gestures', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('quests/index.html?mode=atlas&quest=65985');
    await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');
    await expect(page.locator('#qw-inspector')).toBeVisible();
    await expect(page.locator('#qwi-facts')).toContainText('格里达尼亚新街');

    // Banner lives inside scrollable overview pane, leaving generous readable body height without a heavy footer bar
    const metrics = await page.evaluate(() => {
      const banner = document.querySelector('#qwi-banner-wrap');
      const overview = document.querySelector('#qwi-pane-overview');
      const body = document.querySelector('#qwi-quest-body');
      const foot = document.querySelector('.qw-inspector-foot');
      return {
        bannerInOverview: Boolean(banner && overview && overview.contains(banner)),
        bodyHeight: Math.round(body?.getBoundingClientRect().height || 0),
        hasFoot: Boolean(foot),
      };
    });
    expect(metrics.bannerInOverview).toBe(true);
    expect(metrics.bodyHeight).toBeGreaterThanOrEqual(190);
    expect(metrics.hasFoot).toBe(false);
    await expect(page.locator('#qwi-locate-atlas')).toBeVisible();
    await assertNoMobileOverflow(page);

    // Switching to steps tab hides overview pane (and banner with it)
    await page.locator('#qwi-tab-steps').click();
    await expect(page.locator('#qwi-pane-overview')).toBeHidden();
    await expect(page.locator('#qwi-steps li').first()).toBeVisible();

    // Tapping grabber handle expands full-screen and tapping again shrinks back
    const handle = page.locator('#qwi-sheet-handle');
    await expect(handle).toBeVisible();
    await handle.click();
    await expect(page.locator('#qw-inspector')).toHaveClass(/is-expanded/);
    await page.waitForTimeout(260);
    await handle.click();
    await expect(page.locator('#qw-inspector')).not.toHaveClass(/is-expanded/);
    await page.waitForTimeout(260);

    // Swiping up on grabber handle expands full-screen, swiping down collapses, and swiping down again dismisses
    const cdp = await page.context().newCDPSession(page);
    const swipeHandle = async (deltaY) => {
      const hBox = await handle.boundingBox();
      const sx = Math.round(hBox.x + hBox.width / 2);
      const sy = Math.round(hBox.y + hBox.height / 2);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: sx, y: sy, id: 31 }],
      });
      for (let step = 1; step <= 5; step += 1) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: sx, y: Math.round(sy + (deltaY * step) / 5), id: 31 }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
    };

    await swipeHandle(-120);
    await expect(page.locator('#qw-inspector')).toHaveClass(/is-expanded/);
    await page.waitForTimeout(260);

    await swipeHandle(110);
    await expect(page.locator('#qw-inspector')).not.toHaveClass(/is-expanded/);
    await page.waitForTimeout(260);

    await swipeHandle(130);
    await expect(page.locator('#qw-inspector')).toBeHidden();
  });
});

test('国内页面每次加载只向同源请求一次统计脚本', async ({ page, baseURL }) => {
  const requests = [];
  await page.route('**/_analytics/**', route => {
    requests.push(route.request().url());
    return route.fulfill({ contentType: 'application/javascript', body: '' });
  });
  for (const path of ['/', '/items/708.html', '/docs/renderer.html']) {
    requests.length = 0;
    await page.goto(path);
    expect(requests).toEqual([new URL('/_analytics/tracker.js', baseURL).href]);
  }
});

test('Phase 1 新增物品来源分组（活跃未链接商店、九宫幻卡、成就奖励、幻化套装、任务货币）桌面与移动端正常渲染且零横向溢出', async ({ page }) => {
  test.skip(!HAS_ACHIEVEMENTS_TABLE, 'achievements table not present in current SQLite fixture');

  const checkZeroOverflow = async () => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  };

  for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(vp);

    // 1. 活跃未链接商店捞回（优雷卡元素防具 24087 & 无人岛 38217）
    await page.goto('items/24087.html');
    await expect(page.locator('#source-shop_exchange')).toContainText('调查队的工匠');
    await expect(page.locator('#source-shop_exchange .map-coord-btn').first()).toBeVisible();
    await checkZeroOverflow();

    // 2. 九宫幻卡多来源（副本 + NPC 对战 + 幻卡包）
    await page.goto('items/12260.html');
    await expect(page.locator('#source-triple_triad')).toContainText('副本掉落');
    await expect(page.locator('#source-triple_triad')).toContainText('NPC 对战');
    await expect(page.locator('#source-triple_triad .shop-npc-link').first()).toBeVisible();
    await checkZeroOverflow();

    await page.goto('items/9836.html');
    await expect(page.locator('#source-triple_triad')).toContainText('幻卡包');
    await expect(page.locator('#source-triple_triad .shop-item-link').first()).toBeVisible();
    await checkZeroOverflow();

    // 3. 成就奖励（战狮角笛 7848）
    await page.goto('items/7848.html');
    await expect(page.locator('#source-achievement')).toContainText('顽强骑士');
    await expect(page.locator('#source-achievement')).toContainText('20 成就点');
    await checkZeroOverflow();

    // 4. 幻化柜套装打包（幻象套装 50631）与部件用途
    await page.goto('items/50631.html');
    await expect(page.locator('#source-mirage_outfit')).toContainText('在旅馆幻化柜中将以下');
    await expect(page.locator('#source-mirage_outfit .recipe-mat-link')).toHaveCount(9);
    await checkZeroOverflow();

    // 5. 任务神典石奖励（亚拉戈诗学神典石 28）
    await page.goto('items/28.html');
    await expect(page.locator('#source-quest')).toContainText('神典石奖励');
    await checkZeroOverflow();
  }
});

test.describe('emotes catalog, detail, search and mobile layout', () => {
  test.skip(!HAS_EMOTES_TABLE, 'requires emotes table in icexiv.sqlite');

  test('catalog filters, URL sync, header slash lookup, and bidirectional links work', async ({ page }) => {
    const fs = req('node:fs');
    const path = req('node:path');
    const localIconsDir = fileURLToPath(new URL('../../cdn/assets/icons', import.meta.url));
    await page.route('https://cdn.icexiv.top/assets/icons/*.webp', route => {
      const file = path.basename(new URL(route.request().url()).pathname);
      const localPath = path.join(localIconsDir, file);
      if (fs.existsSync(localPath)) {
        return route.fulfill({ contentType: 'image/webp', body: fs.readFileSync(localPath) });
      }
      return route.continue();
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('emotes/index.html');
    await expect(page.locator('#emote-catalog-status')).toContainText('295');
    await expect(page.locator('.emote-card')).toHaveCount(295);

    // Non-nested card links: zero nested <a> tags, top-right version+category, and clickable direct sources
    await expect(page.locator('#emote-catalog a a')).toHaveCount(0);
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(desktopOverflow).toBeLessThanOrEqual(0);

    // Uniform card heights across all 295 cards and every game source icon loads cleanly (naturalWidth > 0)
    const iconAndHeightStats = await page.evaluate(async () => {
      const imgs = [...document.querySelectorAll('#emote-catalog .emote-src-img')];
      imgs.forEach(img => { img.loading = 'eager'; });
      await Promise.all(imgs.map(img => img.complete ? null : new Promise(r => { img.onload = r; img.onerror = r; })));
      const broken = imgs.filter(img => !img.complete || img.naturalWidth === 0).map(img => img.src);
      const heights = [...new Set([...document.querySelectorAll('#emote-catalog .emote-card')].map(el => Math.round(el.getBoundingClientRect().height)))];
      const questTypes = {};
      for (const node of document.querySelectorAll('#emote-catalog [data-quest-icon]')) {
        questTypes[node.dataset.questIcon] = (questTypes[node.dataset.questIcon] || 0) + 1;
      }
      return { heights, totalSrcImgs: imgs.length, broken, questTypes };
    });
    expect(iconAndHeightStats.heights).toHaveLength(1);
    expect(iconAndHeightStats.heights[0]).toBeGreaterThanOrEqual(94);
    expect(iconAndHeightStats.heights[0]).toBeLessThanOrEqual(102);
    expect(iconAndHeightStats.totalSrcImgs).toBe(217);
    expect(iconAndHeightStats.broken).toEqual([]);
    expect(iconAndHeightStats.questTypes).toEqual({ msq: 9, feature: 10, side: 26 });

    // Feature icons extracted from ui/uld/emote_hr1.tex render on catalog cards with official tooltips
    const amazedCard = page.locator('#emote-catalog .emote-card[data-emote-id="1"]');
    await expect(amazedCard).toBeVisible();
    await expect(amazedCard.locator('.emote-card-link')).toHaveAttribute('href', /\/emotes\/1\.html$/);
    await expect(amazedCard.locator('.emote-badge-static')).toHaveText('初始自带');
    await expect(amazedCard.locator('.emote-badge-static img')).toHaveCount(0);
    for (const [flag, title] of [
      ['chair', '坐椅子上时可用'],
      ['ground', '坐在地面时可用'],
      ['mounted', '骑乘时可用'],
      ['swimming', '在水面时可用'],
      ['diving', '在水下时可用'],
    ]) {
      const icon = amazedCard.locator(`.emote-card-flags .emote-flag-icon[data-flag="${flag}"]`);
      await expect(icon).toBeVisible();
      await expect(icon).toHaveAttribute('title', title);
    }
    const breathCard = page.locator('#emote-catalog .emote-card[data-emote-id="158"]');
    await expect(breathCard.locator('.emote-card-flags .emote-flag-icon[data-flag="loop"]')).toBeVisible();
    await expect(breathCard.locator('.emote-badge-ach')).toContainText('可靠的队长1');
    await expect(breathCard.locator('.emote-badge-ach')).not.toContainText('成就 · ');
    await expect(breathCard.locator('.emote-badge-ach img.emote-src-img-ach')).toHaveAttribute('src', /achievement-icons\/510\.png$/);
    await expect(breathCard.locator('.emote-badge-ach')).toHaveAttribute('title', /完成10次分队攻略任务/);
    const embraceCard = page.locator('#emote-catalog .emote-card[data-emote-id="113"]');
    await expect(embraceCard.locator('.emote-src-quest')).toContainText('天长地久');
    await expect(embraceCard.locator('.emote-src-quest')).not.toContainText('任务 · ');
    await expect(embraceCard.locator('.emote-src-quest')).toHaveAttribute('title', '前往任务：天长地久');
    await expect(embraceCard.locator('.emote-src-quest')).toHaveAttribute('data-quest-icon', 'side');
    await expect(embraceCard.locator('.emote-src-quest img.emote-src-img-quest')).toHaveAttribute('src', /quest-icons\/side\.png$/);
    const battleStanceCard = page.locator('#emote-catalog .emote-card[data-emote-id="121"]');
    await expect(battleStanceCard.locator('.emote-src-quest')).toHaveAttribute('data-quest-icon', 'msq');
    await expect(battleStanceCard.locator('.emote-src-quest img.emote-src-img-quest')).toHaveAttribute('src', /quest-icons\/msq\.png$/);
    const earWiggleCard = page.locator('#emote-catalog .emote-card[data-emote-id="252"]');
    await expect(earWiggleCard.locator('.emote-src-quest')).toHaveAttribute('data-quest-icon', 'feature');
    await expect(earWiggleCard.locator('.emote-src-quest img.emote-src-img-quest')).toHaveAttribute('src', /quest-icons\/feature\.png$/);
    const victoryCard = page.locator('#emote-catalog .emote-card[data-emote-id="110"]');
    await expect(victoryCard.locator('.emote-card-flags .emote-flag-icon[data-flag="weapon"]')).toHaveAttribute('title', '亮出武器');

    // Top-right shows version · category when ungrouped; version hides when grouped by version
    const readCard = page.locator('#emote-catalog .emote-card[data-emote-id="207"]');
    await expect(readCard.locator('.emote-card-cat')).toHaveText('5.21 · 通常');
    await expect(readCard.locator('.emote-src-item')).toContainText('演技教材·看书');
    await expect(readCard.locator('.emote-src-item')).toHaveAttribute('title', '前往物品：演技教材·看书');
    await expect(readCard.locator('.emote-src-item img.emote-src-img-item')).toHaveAttribute('src', /26435\.webp$/);

    // Dual-source emotes render both textbook icon and typed quest icon (#109 side, #331 blue+ feature)
    const bombDanceCard = page.locator('#emote-catalog .emote-card[data-emote-id="109"]');
    await expect(bombDanceCard.locator('.emote-src-item')).toContainText('演技教材·火盆舞');
    await expect(bombDanceCard.locator('.emote-src-item img.emote-src-img-item')).toHaveCount(1);
    await expect(bombDanceCard.locator('.emote-src-quest-sub')).toContainText('任务');
    await expect(bombDanceCard.locator('.emote-src-quest-sub')).toHaveAttribute('data-quest-icon', 'side');
    await expect(bombDanceCard.locator('.emote-src-quest-sub img.emote-src-img-quest')).toHaveAttribute('src', /quest-icons\/side\.png$/);
    await expect(bombDanceCard.locator('.emote-src-quest-sub')).toHaveAttribute('title', '前往任务：红莲节与委员长那不得不说的故事');
    const tacoCard = page.locator('#emote-catalog .emote-card[data-emote-id="331"]');
    await expect(tacoCard.locator('.emote-src-quest-sub')).toHaveAttribute('data-quest-icon', 'feature');
    await expect(tacoCard.locator('.emote-src-quest-sub img.emote-src-img-quest')).toHaveAttribute('src', /quest-icons\/feature\.png$/);

    // Special unlock (#151 水中翻跟头) renders restrained static capsule without icon
    await expect(page.locator('#emote-catalog .emote-card[data-emote-id="151"] .emote-badge-static')).toHaveText('特殊解锁');
    await expect(page.locator('#emote-catalog .emote-card[data-emote-id="151"] .emote-badge-static img')).toHaveCount(0);

    // Filter by category tab "表情" (pure label without parenthesized count, aligned with /items/, /quests/, /npcs/)
    await page.getByRole('button', { name: '表情', exact: true }).click();
    await expect(page.locator('.emote-card')).toHaveCount(29);
    await expect(page).toHaveURL(/cat=3/);

    // Reset restores all 295 without shifting filter box height or control rects
    const readFilterRects = () => page.evaluate(() => {
      const els = {
        query: document.querySelector('#emote-catalog .emote-filter-query input'),
        src: document.querySelectorAll('#emote-catalog .emote-filters select')[0],
        feat: document.querySelectorAll('#emote-catalog .emote-filters select')[1],
        patch: document.querySelectorAll('#emote-catalog .emote-filters select')[2],
      };
      return Object.fromEntries(Object.entries(els).map(([k, el]) => {
        const r = el.getBoundingClientRect();
        return [k, { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }];
      }));
    });
    const rectsBefore = await readFilterRects();
    const filterBox = page.locator('#emote-catalog .emote-filter-box');
    const boxBefore = await filterBox.boundingBox();
    await page.getByRole('button', { name: '重置筛选' }).click();
    await expect(page.locator('#emote-catalog .emote-card')).toHaveCount(295);
    const boxAfter = await filterBox.boundingBox();
    expect(Math.round(boxBefore.height)).toBe(Math.round(boxAfter.height));
    expect(await readFilterRects()).toEqual(rectsBefore);

    // Toggle "按照版本分组" -> URL syncs ?versions=1, chronological group headings with counts
    const groupBtn = page.getByRole('button', { name: '按照版本分组' });
    await expect(groupBtn).toHaveAttribute('aria-pressed', 'false');
    await groupBtn.click();
    await expect(groupBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/versions=1/);
    const headings = page.locator('#emote-catalog .emote-grid .result-heading');
    expect(await headings.count()).toBeGreaterThanOrEqual(20);
    await expect(headings.first()).toContainText('7.55');
    await expect(headings.first()).toContainText('条');
    await expect(headings.last()).toContainText('5.5 以前');
    await expect(page.locator('#emote-catalog .emote-card')).toHaveCount(295);
    await expect(page.locator('#emote-catalog .emote-card[data-emote-id="207"] .emote-card-cat')).toHaveText('通常');

    // Filter by major expansion (7.x) and specific minor patch (7.4) with URL sync
    const patchSelect = page.locator('#emote-catalog .emote-filters select').nth(2);
    await patchSelect.selectOption('7');
    await expect(page).toHaveURL(/patch=7(?:&|$)/);
    await expect(page.locator('#emote-catalog .emote-card')).toHaveCount(51);
    await expect(headings.first()).toContainText('7.55');
    await expect(headings.last()).toContainText('7.0');

    await patchSelect.selectOption('7.4');
    await expect(page).toHaveURL(/patch=7\.4/);
    await expect(page.locator('#emote-catalog .emote-card')).toHaveCount(11);
    await expect(headings).toHaveCount(1);

    // Reset clears patch filter while keeping group toggle controllable
    await page.getByRole('button', { name: '重置筛选' }).click();
    await expect(page.locator('#emote-catalog .emote-card')).toHaveCount(295);
    await groupBtn.click();
    await expect(groupBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(headings).toHaveCount(0);

    // Filter by source "成就" -> 4 squadron exercises; clicking card title/achievement navigates to emote detail
    await page.locator('#emote-catalog .emote-filters select').first().selectOption('achievement');
    await expect(page.locator('#emote-catalog .emote-card')).toHaveCount(4);
    await expect(page.locator('#emote-catalog .emote-grid')).toContainText('深呼吸');
    await page.locator('#emote-catalog .emote-card[data-emote-id="158"] .emote-card-link').click();
    await expect(page).toHaveURL(/\/emotes\/158\.html/);
    await expect(page.locator('h1')).toHaveText('深呼吸');

    // Direct card source clicks: item textbook -> /items/<id>.html, quest reward -> /quests/index.html?quest=<id>
    await page.goto('emotes/index.html');
    await page.locator('#emote-catalog .emote-card[data-emote-id="207"] .emote-src-item').click();
    await expect(page).toHaveURL(/\/items\/30111\.html$/);
    await expect(page.locator('h1')).toHaveText('演技教材·看书');

    await page.goto('emotes/index.html');
    await page.locator('#emote-catalog .emote-card[data-emote-id="113"] .emote-src-quest').click();
    await expect(page).toHaveURL(/\/quests\/index\.html\?quest=67114$/);
    await expect(page.locator('#qwi-title')).toHaveText('天长地久');

    await page.goto('emotes/index.html');
    await page.locator('#emote-catalog .emote-card[data-emote-id="109"] .emote-src-quest-sub').click();
    await expect(page).toHaveURL(/\/quests\/index\.html\?quest=67079$/);
    await expect(page.locator('#qwi-title')).toHaveText('红莲节与委员长那不得不说的故事');

    // Clicking non-source area (card icon) on an emote card navigates to emote detail via stretched ::after
    await page.goto('emotes/index.html');
    const icon207 = page.locator('#emote-catalog .emote-card[data-emote-id="207"] .emote-card-icon');
    await icon207.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const iconBox = await icon207.boundingBox();
    await page.mouse.click(iconBox.x + iconBox.width / 2, iconBox.y + iconBox.height / 2);
    await expect(page).toHaveURL(/\/emotes\/207\.html/);
    await expect(page.locator('h1')).toHaveText('看书');

    // Header global Ctrl+K slash search prioritizes emotes
    const lookupInput = page.locator('#lookup-query');
    await lookupInput.fill('/深呼吸');
    const results = page.locator('#lookup-results');
    await expect(results).toBeVisible();
    await expect(results.locator('h2').first()).toContainText('情感动作');
    await expect(results.locator('a[href$="/emotes/158.html"]')).toBeVisible();

    await lookupInput.fill('/bstance');
    await expect(results.locator('h2').first()).toContainText('情感动作');
    await expect(results.locator('a[href$="/emotes/121.html"]')).toBeVisible();

    // Navigate to /emotes/207.html and verify 1:N sibling + textbook + preview + detail flag icons + resolved item patch (5.21)
    await page.goto('emotes/207.html');
    await expect(page.locator('h1')).toHaveText('看书');
    await expect(page.locator('.emote-heading-meta')).toContainText('5.21');
    await expect(page.locator('.emote-flag-list .emote-flag-badge .emote-flag-icon')).toHaveCount(5);
    await expect(page.locator('#emote-sources a[href$="/items/30111.html"]')).toBeVisible();
    await expect(page.locator('#emote-sources a[href$="/emotes/296.html"]')).toBeVisible();
    await expect(page.locator('db-preview')).toHaveCount(1);

    // Click textbook item -> bidirectional link back to both emotes
    await page.locator('#emote-sources a[href$="/items/30111.html"]').first().click();
    await expect(page.locator('h1')).toHaveText('演技教材·看书');
    await expect(page.locator('.item-unlocked-emotes a[href$="/emotes/207.html"]')).toBeVisible();
    await expect(page.locator('.item-unlocked-emotes a[href$="/emotes/296.html"]')).toBeVisible();

    // Navigate to /emotes/1.html and verify all 5 in-game usability icons on detail page
    await page.goto('emotes/1.html');
    await expect(page.locator('.emote-flag-list .emote-flag-icon[data-flag="chair"]')).toBeVisible();
    await expect(page.locator('.emote-flag-list .emote-flag-icon[data-flag="ground"]')).toBeVisible();
    await expect(page.locator('.emote-flag-list .emote-flag-icon[data-flag="mounted"]')).toBeVisible();
    await expect(page.locator('.emote-flag-list .emote-flag-icon[data-flag="swimming"]')).toBeVisible();
    await expect(page.locator('.emote-flag-list .emote-flag-icon[data-flag="diving"]')).toBeVisible();

    // Achievement-sourced emote (#158 深呼吸) reuses achievements table for points & category + bundled icon
    await page.goto('emotes/158.html');
    await expect(page.locator('#emote-sources .achievement-row')).toContainText('可靠的队长1');
    await expect(page.locator('#emote-sources .achievement-row')).toContainText('成就点');
    await expect(page.locator('#emote-sources .achievement-head .relation-sub').nth(1)).not.toBeEmpty();
    const achImgW = await page.locator('#emote-sources img.emote-ach-icon').evaluate(el => el.naturalWidth);
    expect(achImgW).toBeGreaterThan(0);

    // Quest-sourced emote detail (#121 准备战斗) displays in-game MSQ quest icon instead of black text square
    await page.goto('emotes/121.html');
    await expect(page.locator('#emote-sources .relation-mark')).toHaveCount(0);
    const msqImg = page.locator('#emote-sources .relation-quest-icon[data-quest-icon="msq"] img');
    await expect(msqImg).toHaveAttribute('src', /quest-icons\/msq\.png$/);
    expect(await msqImg.evaluate(el => el.naturalWidth)).toBeGreaterThan(0);
  });

  test('quest rows and single-target source rows are full-row clickable without hijacking secondary links', async ({ page }) => {
    // 1. Emote #59 (帝国式军礼): clicking quest icon or blank row area navigates to quest 66538 (另一类军礼)
    await page.goto('emotes/59.html');
    await expect(page.locator('#emote-sources a a')).toHaveCount(0);
    const questRow59 = page.locator('#emote-sources .relation-row.relation-row-linkable').first();
    await expect(questRow59).toBeVisible();
    const icon59 = questRow59.locator('.relation-quest-icon');
    await icon59.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const iconBox59 = await icon59.boundingBox();
    await page.mouse.click(iconBox59.x + iconBox59.width / 2, iconBox59.y + iconBox59.height / 2);
    await expect(page).toHaveURL(/\/quests\/index\.html\?quest=66538$/);
    await expect(page.locator('#qwi-title')).toHaveText('另一类军礼');

    // Clicking blank area / right side of the same quest row also navigates to quest 66538
    await page.goto('emotes/59.html');
    const row59Again = page.locator('#emote-sources .relation-row.relation-row-linkable').first();
    await row59Again.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const rowBox59 = await row59Again.boundingBox();
    await page.mouse.click(rowBox59.x + rowBox59.width * 0.72, rowBox59.y + rowBox59.height / 2);
    await expect(page).toHaveURL(/\/quests\/index\.html\?quest=66538$/);
    await expect(page.locator('#qwi-title')).toHaveText('另一类军礼');

    // 2. Emote #113 (深情拥抱): clicking quest icon navigates to main quest 67114,
    //    while clicking the prerequisite quest link navigates to prereq quest 66045 (not hijacked)
    await page.goto('emotes/113.html');
    await expect(page.locator('#emote-sources a a')).toHaveCount(0);
    const icon113 = page.locator('#emote-sources .relation-row.relation-row-linkable .relation-quest-icon').first();
    await icon113.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const iconBox113 = await icon113.boundingBox();
    await page.mouse.click(iconBox113.x + iconBox113.width / 2, iconBox113.y + iconBox113.height / 2);
    await expect(page).toHaveURL(/\/quests\/index\.html\?quest=67114$/);
    await expect(page.locator('#qwi-title')).toHaveText('天长地久');

    await page.goto('emotes/113.html');
    const prereqLink = page.locator('#emote-sources .emote-hint-meta a.quest-chip').first();
    await expect(prereqLink).toHaveAttribute('href', /\/quests\/index\.html\?quest=66045$/);
    await expect(prereqLink.locator('.quest-icon img')).toBeVisible();
    await prereqLink.click();
    await expect(page).toHaveURL(/\/quests\/index\.html\?quest=66045$/);
    await expect(page.locator('#qwi-title')).not.toHaveText('天长地久');

    // 3. Emote #207 (看书): textbook source card header is full-row clickable via stretched ::after
    await page.goto('emotes/207.html');
    const head207 = page.locator('#emote-sources .emote-source-card-head.is-linkable').first();
    await expect(head207).toBeVisible();
    await head207.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const headBox207 = await head207.boundingBox();
    await page.mouse.click(headBox207.x + headBox207.width - 28, headBox207.y + headBox207.height / 2);
    await expect(page).toHaveURL(/\/items\/30111\.html$/);
    await expect(page.locator('h1')).toHaveText('演技教材·看书');

    // 4. Item quest relations (SSR page 1 & paginated page 2) keep full-row clickability
    if (HAS_V2_RELATIONS) {
      await page.goto('items/5825.html');
      const questPanel = page.locator('db-relation-panel[data-direction="source"][data-kind="quest"]');
      await expect(questPanel.locator('.relation-row.relation-row-linkable')).toHaveCount(10);
      await questPanel.locator('[data-page-next]').click();
      await expect(questPanel.locator('[data-page-status]')).toContainText('第 2 /');
      const page2Row = questPanel.locator('.relation-row.relation-row-linkable').first();
      await expect(page2Row).toBeVisible();
      const targetHref = await page2Row.locator('a.relation-row-link').getAttribute('href');
      const lvl = page2Row.locator('.relation-level');
      await lvl.evaluate(el => el.scrollIntoView({ block: 'center' }));
      const lvlBox = await lvl.boundingBox();
      await page.mouse.click(lvlBox.x + lvlBox.width / 2, lvlBox.y + lvlBox.height / 2);
      await expect(page).toHaveURL(new RegExp(`${targetHref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    }

    // 5. Secondary pill link inside a stretched recipe-use-row keeps z-index priority over primary link
    await page.goto('items/10.html');
    const recipeRow = page.locator('db-relation-panel[data-direction="use"][data-kind="recipe"] .recipe-use-row.relation-row-linkable').first();
    await expect(recipeRow).toBeVisible();
    await expect(recipeRow.locator('a a')).toHaveCount(0);
    const pill = recipeRow.locator('a.recipe-use-pill').first();
    const pillHref = await pill.getAttribute('href');
    expect(pillHref).toMatch(/#recipe-\d+$/);
    await pill.click();
    await expect(page).toHaveURL(new RegExp(`${pillHref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  });

  test('mobile 390x844 has zero horizontal overflow on emote catalog and detail pages', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const url of ['emotes/index.html', 'emotes/index.html?versions=1', 'emotes/index.html?cat=2', 'emotes/1.html', 'emotes/121.html', 'emotes/158.html', 'emotes/207.html', 'items/30111.html']) {
      await page.goto(url);
      if (url.startsWith('emotes/index.html')) {
        await expect(page.locator('#emote-catalog .emote-card').first()).toBeVisible();
        await expect(page.locator('#emote-catalog a a')).toHaveCount(0);
        const mobileHeights = await page.evaluate(() => [
          ...new Set([...document.querySelectorAll('#emote-catalog .emote-card')].map(el => Math.round(el.getBoundingClientRect().height))),
        ]);
        expect(mobileHeights, `${url} uniform mobile card height`).toHaveLength(1);
        expect(mobileHeights[0], `${url} mobile card height`).toBeGreaterThanOrEqual(92);
        expect(mobileHeights[0], `${url} mobile card height`).toBeLessThanOrEqual(100);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${url} horizontal overflow`).toBeLessThanOrEqual(0);
    }
  });
});

test.describe('unified sticky catalog tabs and secondary headers', () => {
  async function measureSticky(page, { rootSel, secondarySel, scrollY }) {
    await page.evaluate(y => window.scrollTo(0, y), scrollY);
    await page.waitForTimeout(80);
    return page.evaluate(({ rootSel, secondarySel }) => {
      const header = document.querySelector('.site-header');
      const tabs = document.querySelector(`${rootSel} .catalog-tabs-bar`);
      const filterBox = document.querySelector(`${rootSel} .filter-box`);
      const secondaries = [...document.querySelectorAll(`${rootSel} ${secondarySel}`)];
      const headerRect = header.getBoundingClientRect();
      const tabsRect = tabs.getBoundingClientRect();
      const stuckList = secondaries
        .map(el => ({ el, r: el.getBoundingClientRect(), text: (el.textContent || '').trim().slice(0, 32) }))
        .filter(({ r }) => r.width > 0 && r.height > 0 && Math.abs(r.top - tabsRect.bottom) <= 1.5);
      const stuckLast = stuckList.at(-1);
      const filterRect = filterBox && !filterBox.hidden ? filterBox.getBoundingClientRect() : null;
      return {
        scrollY: window.scrollY,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        header: { top: headerRect.top, bottom: headerRect.bottom, height: headerRect.height },
        tabs: { top: tabsRect.top, bottom: tabsRect.bottom, height: tabsRect.height, left: tabsRect.left, right: tabsRect.right },
        secondary: stuckLast ? {
          top: stuckLast.r.top,
          bottom: stuckLast.r.bottom,
          height: stuckLast.r.height,
          left: Math.min(...stuckList.map(x => x.r.left)),
          right: Math.max(...stuckList.map(x => x.r.right)),
          text: stuckLast.text,
        } : null,
        filterBottom: filterRect ? filterRect.bottom : null,
      };
    }, { rootSel, secondarySel });
  }

  for (const vp of [
    { name: 'desktop', width: 1280, height: 800, topbar: 52, tabsH: 44 },
    { name: 'mobile', width: 390, height: 844, topbar: 44, tabsH: 76 },
  ]) {
    test(`${vp.name} (${vp.width}x${vp.height}): /items/, /npcs/, /emotes/ align sticky tabs and secondary headers with 0px gap/overlap`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      const cases = [
        {
          url: 'items/index.html',
          ready: '#catalog .item-grid .item-card',
          rootSel: '#catalog',
          secondarySel: '.item-grid .result-group > .result-heading',
          scrollY: 900,
        },
      ];
      if (HAS_NPCS_TABLE) {
        cases.push({
          url: 'npcs/index.html',
          ready: '#npc-catalog .npc-list-table tbody tr',
          rootSel: '#npc-catalog',
          secondarySel: '.npc-list-table thead th',
          scrollY: 750,
        });
      }
      if (HAS_EMOTES_TABLE) {
        cases.push({
          url: 'emotes/index.html?versions=1',
          ready: '#emote-catalog .emote-grid .emote-card',
          rootSel: '#emote-catalog',
          secondarySel: '.emote-grid .result-group > .result-heading',
          scrollY: 1120,
        });
      }

      for (const c of cases) {
        await page.goto(c.url);
        await expect(page.locator(c.ready).first()).toBeVisible();

        const m = await measureSticky(page, c);
        expect(m.scrollY, `${c.url} actually scrolled`).toBeGreaterThanOrEqual(600);
        expect(m.overflow, `${c.url} zero horizontal overflow`).toBeLessThanOrEqual(0);
        expect(Math.abs(m.header.bottom - vp.topbar), `${c.url} header bottom`).toBeLessThanOrEqual(1);
        expect(Math.abs(m.tabs.top - m.header.bottom), `${c.url} tabs flush below header`).toBeLessThanOrEqual(1);
        expect(Math.abs(m.tabs.height - vp.tabsH), `${c.url} tabs height matches --catalog-tabs-h`).toBeLessThanOrEqual(1);
        expect(m.secondary, `${c.url} secondary sticky header stuck below tabs`).not.toBeNull();
        expect(Math.abs(m.secondary.top - m.tabs.bottom), `${c.url} secondary header flush below tabs`).toBeLessThanOrEqual(1);
        expect(Math.abs(m.secondary.left - m.tabs.left), `${c.url} secondary left aligned with tabs`).toBeLessThanOrEqual(1);
        expect(Math.abs(m.secondary.right - m.tabs.right), `${c.url} secondary right aligned with tabs`).toBeLessThanOrEqual(1);
        if (m.filterBottom !== null) {
          expect(m.filterBottom, `${c.url} filter-box scrolls away and is not sticky`).toBeLessThan(m.tabs.top);
        }

        // Clicking filter toggle to expand while scrolled deep scrolls filter-box cleanly into view below sticky tabs
        const toggle = page.locator(`${c.rootSel} .catalog-filter-toggle`);
        if ((await toggle.getAttribute('aria-expanded')) === 'true') {
          await toggle.click();
          await expect(toggle).toHaveAttribute('aria-expanded', 'false');
          await page.evaluate(y => window.scrollTo(0, y), c.scrollY);
          await page.waitForTimeout(60);
        }
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator(`${c.rootSel} .filter-box`)).toBeVisible();
        await expect.poll(async () => page.evaluate(rootSel => {
          const tabs = document.querySelector(`${rootSel} .catalog-tabs-bar`);
          const box = document.querySelector(`${rootSel} .filter-box`);
          return Math.round(box.getBoundingClientRect().top - tabs.getBoundingClientRect().bottom);
        }, c.rootSel), { timeout: 2000 }).toBeGreaterThanOrEqual(-2);
      }
    });
  }
});

test('unified quest UI uses authentic FFXIV quest icons site-wide with zero legacy squares/dots and upgraded inspector header/navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 860 });

  // 1. Quest Workspace Inspector (#65882 释放破坏的冲动): authentic icon header, crosshair locate button beside expand, top series nav + icon pills
  await page.goto('quests/index.html?quest=65882');
  await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#qw-inspector')).toBeVisible();
  await expect(page.locator('#qwi-title')).toHaveText('释放破坏的冲动');
  await expect(page.locator('.relation-mark, .quest-mark, .lookup-quest-mark, .qw-row-dot')).toHaveCount(0);
  await expect(page.locator('.qw-inspector-foot')).toHaveCount(0);

  // Header shows authentic quest icon + section label (no colored circle dot)
  const sectionBadge = page.locator('#qwi-section');
  await expect(sectionBadge).toContainText('职业');
  await expect(sectionBadge.locator('.quest-icon img')).toHaveAttribute('src', /quest-icons\/feature\.png$/);

  // Crosshair locate button sits directly beside expand button with accessible label & title
  const locateBtn = page.locator('#qwi-locate-atlas');
  await expect(locateBtn).toBeVisible();
  await expect(locateBtn).toHaveAttribute('title', '定位到剧情图');
  await expect(locateBtn).toHaveAttribute('aria-label', '定位到剧情图');
  await expect(locateBtn.locator('svg')).toHaveCount(1);
  const headLayout = await page.evaluate(() => {
    const loc = document.querySelector('#qwi-locate-atlas').getBoundingClientRect();
    const exp = document.querySelector('#qwi-expand').getBoundingClientRect();
    const series = document.querySelector('#qwi-series-wrap').getBoundingClientRect();
    const tabs = document.querySelector('#qwi-tabs').getBoundingClientRect();
    return {
      locateLeftOfExpand: loc.right <= exp.left + 2 && Math.abs(loc.top - exp.top) <= 4,
      seriesAboveTabs: series.bottom <= tabs.top + 2 && series.height > 20,
    };
  });
  expect(headLayout.locateLeftOfExpand).toBe(true);
  expect(headLayout.seriesAboveTabs).toBe(true);

  // Series prev/next stepper buttons at top & prereq/next pills in body all carry authentic quest icons
  await expect(page.locator('#qwi-series .qw-series-btn .quest-icon img')).toHaveCount(2);
  await expect(page.locator('#qwi-series .qw-series-btn.is-prev')).toContainText('濒临深渊的咒术师');
  await expect(page.locator('#qwi-series .qw-series-btn.is-next')).toContainText('迫近之危');
  await expect(page.locator('#qwi-prev .qw-related-link .quest-icon img').first()).toHaveAttribute('src', /quest-icons\/feature\.png$/);
  await expect(page.locator('#qwi-next .qw-related-link .quest-icon img').first()).toHaveAttribute('src', /quest-icons\/feature\.png$/);

  // Switch to table mode: quest rows show authentic icons (no .qw-row-dot)
  await page.locator('#qw-mode-table').click();
  await expect(page.locator('#qw-table-body .quest-icon img').first()).toBeVisible();
  await expect(page.locator('.qw-row-dot')).toHaveCount(0);

  // 2. Item Detail quest reward (#52428 继承者兜帽 -> MSQ 循风而行): authentic MSQ icon, zero black square
  if (HAS_V2_RELATIONS) {
    await page.goto('items/52428.html');
    await expect(page.locator('#source-quest .relation-mark')).toHaveCount(0);
    await expect(page.locator('#source-quest .relation-quest-icon img').first()).toHaveAttribute('src', /quest-icons\/msq\.png$/);
    await expect(page.locator('#source-quest .relation-row-link').first()).toContainText('循风而行');

    // Paginated client quest rows (#5825 page 2) also render authentic icons via shared createQuestRow()
    await page.goto('items/5825.html');
    const qPanel = page.locator('db-relation-panel[data-direction="source"][data-kind="quest"]');
    await expect(qPanel.locator('.relation-mark')).toHaveCount(0);
    await expect(qPanel.locator('.relation-quest-icon img')).toHaveCount(10);
    await qPanel.locator('[data-page-next]').click();
    await expect(qPanel.locator('[data-page-status]')).toContainText('第 2 /');
    await expect(qPanel.locator('.relation-mark')).toHaveCount(0);
    await expect(qPanel.locator('.relation-quest-icon img')).toHaveCount(10);
  }

  // 3. NPC Detail (#1006748 雅伯里克): unified QuestRow with authentic icons, zero black squares
  if (HAS_NPCS_TABLE) {
    await page.goto('npcs/1006748.html');
    await expect(page.locator('.relation-mark')).toHaveCount(0);
    await expect(page.locator('.npc-section .relation-quest-icon img').first()).toBeVisible();
  }

  // 4. Ctrl+K global lookup search for quests shows authentic quest icons (no .lookup-quest-mark)
  await page.locator('#lookup-query').fill('释放破坏的冲动');
  const lookupQuestIcon = page.locator('#lookup-results .lookup-quest-icon img').first();
  await expect(lookupQuestIcon).toBeVisible();
  await expect(lookupQuestIcon).toHaveAttribute('src', /quest-icons\/feature\.png$/);
  await expect(page.locator('#lookup-results .lookup-quest-mark')).toHaveCount(0);
});

test('Phase 2 item sources: gathering, fishing, retainer, company craft, leves, map modal & 390px mobile zero overflow', async ({ page }) => {
  test.skip(!HAS_V8_SOURCES, 'Requires Schema v8 database tables');
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.setViewportSize({ width: 1280, height: 800 });

  // 1. Gathering item with timed ET window, folklore ItemInline, and clickable MapCoordButton (#16724 钨华)
  await page.goto('items/16724.html');
  const gatherSec = page.locator('#source-gathering');
  await expect(gatherSec).toBeVisible();
  await expect(gatherSec).toContainText('采矿');
  await expect(gatherSec).toContainText('限时 ET');
  await expect(gatherSec.locator('.gather-folklore a')).toContainText('矿物传承录');
  await gatherSec.locator('[data-map-trigger]').first().click();
  await expect(page.locator('.map-dialog[open]')).toBeVisible();
  await page.locator('.map-close-btn').click();
  await expect(page.locator('.map-dialog[open]')).toHaveCount(0);

  // 1b. Gathering item with RequiredQuest uses unified QuestChip with authentic game quest icon (#29670)
  await page.goto('items/29670.html');
  const gatherQuestChip = page.locator('#source-gathering .quest-chip').first();
  await expect(gatherQuestChip).toBeVisible();
  await expect(gatherQuestChip.locator('.quest-icon img')).toHaveAttribute('src', /quest-icons\/.+\.png$/);

  // 2. Fishing item with spot coords, time/weather badges & folklore (#13728 库尔札斯海若螺)
  await page.goto('items/13728.html');
  const fishSec = page.locator('#source-fishing');
  await expect(fishSec).toBeVisible();
  await expect(fishSec).toContainText('库尔札斯不冻池');
  await expect(fishSec).toContainText('常规钓鱼');
  await expect(fishSec).toContainText('限时');
  await expect(fishSec).toContainText('天气限制');
  await fishSec.locator('[data-map-trigger]').first().click();
  await expect(page.locator('.map-dialog[open]')).toBeVisible();
  await page.locator('.map-close-btn').click();

  // 3. Retainer venture item (#20003 瞪羚的粗皮) with 5 quantity tiers
  await page.goto('items/20003.html');
  const retSec = page.locator('#source-retainer');
  await expect(retSec).toBeVisible();
  await expect(retSec).toContainText('探险币');
  await expect(retSec.locator('.retainer-tier')).toHaveCount(5);

  // 4. Company craft product (#10372 大型武器店外墙) + material use (#5066 绿金锭)
  await page.goto('items/10372.html');
  const ccSec = page.locator('#source-company_craft');
  await expect(ccSec).toBeVisible();
  await expect(ccSec.locator('.cc-draft')).toContainText('解锁设计图');
  await expect(ccSec.locator('.cc-stage')).not.toHaveCount(0);

  await page.goto('items/5066.html');
  const ccUseSec = page.locator('#use-company_craft');
  await expect(ccUseSec).toBeVisible();
  await expect(ccUseSec.locator('.recipe-use-row').first()).toContainText('部队合建');

  // 5. Leve reward item (#6141 强心剂): unified QuestRow/QuestIcon, PUA prefix cleanup, pagination & alignment with regular QuestRow
  await page.goto('items/6141.html');
  // Verify #68639/#68641/#68642/#68643 quest titles have no FFXIV PUA prefix (U+E0BE/U+E0BF) or leading whitespace
  const questLinks6141 = await page.locator('#source-quest .quest-row-item .relation-row-link').allTextContents();
  expect(questLinks6141.length).toBeGreaterThan(0);
  for (const text of questLinks6141) {
    expect(text).not.toMatch(/[\ue000-\uf8ff]/);
    expect(text).toBe(text.trim());
  }
  expect(questLinks6141).toContain('祭礼的传统服装');
  expect(questLinks6141).toContain('净身仪式');
  expect(questLinks6141).toContain('大鲶大祭不眠不休');
  expect(questLinks6141).toContain('呜噗噗的礼品');

  const levePanel = page.locator('db-relation-panel[data-direction="source"][data-kind="leve"]');
  await expect(levePanel).toBeVisible();
  await expect(levePanel.locator('.leve-row')).toHaveCount(0);
  await expect(levePanel.locator('.quest-row-item')).toHaveCount(6);
  await expect(levePanel.locator('.quest-row-item.relation-row-linkable')).toHaveCount(6);
  await expect(levePanel.locator('.quest-row-item a.relation-row-link').first()).toHaveAttribute('href', /\/leves\/\d+\.html$/);
  const firstLeveIcon = levePanel.locator('.quest-row-item .relation-quest-icon[data-quest-icon="leve"] img').first();
  await expect(firstLeveIcon).toBeVisible();
  await expect(firstLeveIcon).toHaveAttribute('src', /quest-icons\/leve\.png$/);
  await firstLeveIcon.scrollIntoViewIfNeeded();
  await expect.poll(() => firstLeveIcon.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);

  // Verify geometric alignment between regular QuestRow (#source-quest) and Leve QuestRow (#source-leve)
  const alignCheck = await page.evaluate(() => {
    const qRow = document.querySelector('#source-quest .quest-row-item');
    const lRow = document.querySelector('#source-leve .quest-row-item');
    if (!qRow || !lRow) return null;
    const qIcon = qRow.querySelector('.relation-quest-icon img').getBoundingClientRect();
    const lIcon = lRow.querySelector('.relation-quest-icon img').getBoundingClientRect();
    const qLvl = qRow.querySelector('.relation-level').getBoundingClientRect();
    const lLvl = lRow.querySelector('.relation-level').getBoundingClientRect();
    return {
      iconLeftDiff: Math.abs(qIcon.left - lIcon.left),
      iconSizeMatch: Math.abs(qIcon.width - lIcon.width) <= 0.5 && Math.abs(qIcon.height - lIcon.height) <= 0.5,
      levelLeftDiff: Math.abs(qLvl.left - lLvl.left),
    };
  });
  expect(alignCheck).not.toBeNull();
  expect(alignCheck.iconLeftDiff).toBeLessThanOrEqual(1);
  expect(alignCheck.iconSizeMatch).toBe(true);
  expect(alignCheck.levelLeftDiff).toBeLessThanOrEqual(1);

  await expect(levePanel.locator('[data-page-status]')).toContainText('第 1 /');
  await levePanel.locator('[data-page-next]').click();
  await expect(levePanel.locator('[data-page-status]')).toContainText('第 2 /');
  await expect(levePanel.locator('.quest-row-item')).toHaveCount(6);
  const page2LeveIcon = levePanel.locator('.quest-row-item .relation-quest-icon[data-quest-icon="leve"] img').first();
  await expect(page2LeveIcon).toHaveAttribute('src', /quest-icons\/leve\.png$/);
  await expect.poll(() => page2LeveIcon.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);

  // 5b. CraftLeve turn-in item (#5506 黑胶): unified QuestRow/QuestIcon for use:leve
  await page.goto('items/5506.html');
  const leveUsePanel = page.locator('db-relation-panel[data-direction="use"][data-kind="leve"]');
  await expect(leveUsePanel).toBeVisible();
  await expect(leveUsePanel.locator('.quest-row-item')).not.toHaveCount(0);
  const turnInLeveIcon = leveUsePanel.locator('.quest-row-item .relation-quest-icon[data-quest-icon="leve"] img').first();
  await expect(turnInLeveIcon).toHaveAttribute('src', /quest-icons\/leve\.png$/);
  await turnInLeveIcon.scrollIntoViewIfNeeded();
  await expect.poll(() => turnInLeveIcon.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);

  // 6. Mobile 390x844 zero horizontal overflow check across all 5 Phase 2 views
  await page.setViewportSize({ width: 390, height: 844 });
  for (const url of ['items/16724.html', 'items/13728.html', 'items/20003.html', 'items/10372.html', 'items/6141.html']) {
    await page.goto(url);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${url} should have 0px horizontal overflow at 390px`).toBeLessThanOrEqual(0);
  }
  expect(errors).toEqual([]);
});

test('wardrobe phase 1: API, set try-on, same-model swap, per-slot dye, back camera, photo menu, card try-on, and mobile zero overflow', async ({ page, request }) => {
  // 1. Verify SSR wardrobe API endpoints & validation codes
  const r30690 = await request.get('api/items/30690/wardrobe.json');
  expect(r30690.status()).toBe(200);
  expect(r30690.headers()['cache-control']).toContain('s-maxage=86400');
  const w30690 = await r30690.json();
  expect(w30690.set.members.map(m => m.id)).toEqual([30689, 30690, 30691, 30692, 30693]);
  expect(w30690.sameModel.variants.some(v => v.id === 30685)).toBe(true);

  const r2900 = await request.get('api/items/2900/wardrobe.json');
  expect(r2900.status()).toBe(200);
  const w2900 = await r2900.json();
  expect(w2900.set.members.length).toBe(5);
  expect(w2900.set.members.some(m => m.id === 3223)).toBe(true);
  expect(w2900.sameModel.exact[0].id).toBe(8406);

  const r42773 = await request.get('api/items/42773/wardrobe.json');
  expect(r42773.status()).toBe(200);
  const w42773 = await r42773.json();
  expect(w42773.weaponSeries.members.length).toBe(22);

  expect((await request.get('api/items/abc/wardrobe.json')).status()).toBe(400);
  expect((await request.get('api/items/1/wardrobe.json')).status()).toBe(404);
  expect((await request.get('api/items/99999999/wardrobe.json')).status()).toBe(404);

  // 2. Mock renderer SDK + actor VFS so headless E2E tests full wardrobe UI & scene documents
  await page.addInitScript(() => {
    if (!navigator.gpu) Object.defineProperty(navigator, 'gpu', { value: {} });
    window.__wardrobeScenes = [];
    window.__wardrobeCamera = { yaw: 0.35, pitch: 0.1, roll: 0, zoom: 1, pan: [0, 0] };
    window.__wardrobeShots = [];
    window.__wardrobeSlotCalls = [];
    window.__wardrobeStainCalls = [];
  });
  await page.route('https://cdn.icexiv.top/assets/**', route => route.fulfill({ status: 404, body: '' }));
  await page.route('**/model-sdk/icexiv-viewport.js*', route => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: `
      if (!customElements.get('icexiv-viewport')) {
        customElements.define('icexiv-viewport', class extends HTMLElement {
          keepAlive = false;
          async park() { return { parked: true, releasedTransientBytes: 0, offscreenPeakBytes: 0 }; }
          async resume() { return { parked: false }; }
          async getRenderCapabilities() { return { version: 1, settings: [] }; }
          async getRenderSetting() { return null; }
          async setRenderSetting() {}
          getCamera() { return window.__wardrobeCamera; }
          async setCamera(patch) {
            window.__wardrobeCamera = { ...window.__wardrobeCamera, ...patch };
            this.dispatchEvent(new CustomEvent('camerachange'));
          }
          async setCameraPreset(name) {
            const p = { full: { yaw: 0.35, pitch: 0.1, zoom: 1 }, upper: { yaw: 0.25, pitch: 0.08, zoom: 1.45 }, head: { yaw: 0.18, pitch: 0.04, zoom: 2.1 } }[name] || { yaw: 0.35, pitch: 0.1, zoom: 1 };
            window.__wardrobeCamera = { ...window.__wardrobeCamera, ...p };
            this.dispatchEvent(new CustomEvent('camerachange'));
          }
          getSceneEnvironment() { return { background: { mode: 'studio', color: '#252c31' }, lighting: { yaw: 0, key: 1, ambient: 1 } }; }
          async captureScreenshot(opts = {}) {
            window.__wardrobeShots.push(opts);
            return new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
          }
          async setEquipmentStain(...args) {
            window.__wardrobeStainCalls.push(args);
            return { updated: true, entity: args[0], slot: args.length === 3 ? args[1] : null, stainIds: args.at(-1) };
          }
          async setActorEquipmentSlot(entity, slot, piece) {
            window.__wardrobeSlotCalls.push({ entity, slot, piece });
            const detail = { selected: {}, warnings: [] };
            this.dispatchEvent(new CustomEvent('scenechange', { detail }));
            return { entity, slot, visorSupported: slot === 'met', residents: [] };
          }
          async loadScene(scene) {
            window.__wardrobeScenes.push(scene);
            const detail = { selected: {}, warnings: [] };
            this.dispatchEvent(new CustomEvent('scenechange', { detail }));
            return detail;
          }
          async getDiagnostics() {
            return { loaded: true, workerActive: true, keepAlive: this.keepAlive, deviceLoss: null, gpu: { uncapturedErrors: [] }, logs: [] };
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
  const actorsPayload = JSON.stringify({
    '6-1': {
      customize: [6, 1, 1, 50, 11, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      equipment: [],
      sklb: 'chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb',
    },
  });
  const actorsBytes = Buffer.from(actorsPayload, 'utf8');
  const dummyBytes = Buffer.from([1, 2, 3, 4]);
  const { createHash } = await import('node:crypto');
  const actorsSha = createHash('sha256').update(actorsBytes).digest('hex');
  const dummySha = createHash('sha256').update(dummyBytes).digest('hex');
  const leafJson = JSON.stringify({
    kind: 'leaf',
    entries: {
      '_actors.json': actorsSha,
      'chara/equipment/e0671/e0671.imc': dummySha,
      'chara/equipment/e0671/model/c1401e0671_met.mdl': dummySha,
      'chara/equipment/e0671/model/c1401e0671_glv.mdl': dummySha,
      'chara/equipment/e0671/model/c1401e0671_dwn.mdl': dummySha,
      'chara/equipment/e0671/model/c1401e0671_sho.mdl': dummySha,
      'chara/equipment/e0672/e0672.imc': dummySha,
      'chara/equipment/e0672/model/c1401e0672_top.mdl': dummySha,
      'chara/equipment/e5501/e5501.imc': dummySha,
      'chara/equipment/e5501/model/c0101e5501_met.mdl': dummySha,
      'chara/accessory/a0121/a0121.imc': dummySha,
      'chara/accessory/a0121/model/c0101a0121_rir.mdl': dummySha,
      'chara/accessory/a0186/a0186.imc': dummySha,
      'chara/accessory/a0186/model/c0101a0186_ril.mdl': dummySha,
    },
  });
  const leafBuf = Buffer.from(leafJson, 'utf8');
  const rootSha = createHash('sha256').update(leafBuf).digest('hex');

  await page.unroute('https://cdn.icexiv.top/assets/**');
  await page.route('https://cdn.icexiv.top/assets/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (path === '/assets/manifest.json') {
      return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ vfsRoot: rootSha }) });
    }
    if (path === `/assets/index/${rootSha.slice(0, 2)}/${rootSha}.json`) {
      return route.fulfill({ status: 200, headers, contentType: 'application/json', body: leafBuf });
    }
    if (path === `/assets/blobs/${actorsSha.slice(0, 2)}/${actorsSha}`) {
      return route.fulfill({ status: 200, headers, contentType: 'application/octet-stream', body: actorsBytes });
    }
    if (path === `/assets/blobs/${dummySha.slice(0, 2)}/${dummySha}`) {
      return route.fulfill({ status: 200, headers, contentType: 'application/octet-stream', body: dummyBytes });
    }
    return route.fulfill({ status: 404, headers, body: '' });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('items/30690.html');

  // Detail page related card has "试穿" button without breaking link
  const firstCardTryOn = page.locator('.gear-relations .card-tryon-btn').first();
  await expect(firstCardTryOn).toBeVisible();
  const firstCardHref = await page.locator('.gear-relations .item-card a').first().getAttribute('href');
  expect(firstCardHref).toMatch(/\/items\/\d+\.html$/);

  // Open previewer and switch to full set (5)
  await page.getByRole('button', { name: '查看 3D 模型' }).click();
  const shell = page.locator('icexiv-preview-shell');
  await expect(shell).toBeVisible();
  const fullSetBtn = shell.locator('.mode-seg [data-mode="set"]');
  await expect(fullSetBtn).toHaveText('整套 (5)');
  await fullSetBtn.click();

  // Wardrobe tab is default active in try-on/set mode, with 4x2 grid and 5 equipped slots
  await expect(shell.locator('[data-insp-tab="wardrobe"]')).toHaveAttribute('aria-selected', 'true');
  await expect(shell.locator('.wd-slot[data-slot="body"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(shell.locator('.wd-slot[data-slot="head"]')).toHaveAttribute('aria-label', /寄叶五三式强袭/);

  // Same-model color variant (#30685) swaps via incremental setActorEquipmentSlot('wearer', 'top', ...) with 0 full loadScene fallback
  const scenesBeforeSwap = await page.evaluate(() => window.__wardrobeScenes.length);
  const variantBtn = shell.locator('.wd-cand[data-cand-id="30685"]');
  await expect(variantBtn).toBeVisible();
  await variantBtn.click();
  await expect(shell.locator('.wd-active-name')).toHaveText('寄叶五三式制敌军装');
  expect(await page.evaluate(() => window.__wardrobeScenes.length)).toBe(scenesBeforeSwap);
  const slotCallsAfterSwap = await page.evaluate(() => window.__wardrobeSlotCalls);
  expect(slotCallsAfterSwap.at(-1)).toMatchObject({ entity: 'wearer', slot: 'top' });

  // Accessory panel expands to 3x2 grid (6 slots: ear, neck, wrist, rir, ril, facewear)
  await shell.locator('[data-wardrobe-action="toggle-acc"]').click();
  const accSlots = shell.locator('.wd-acc-row .wd-slot');
  await expect(accSlots).toHaveCount(6);
  expect(await accSlots.evaluateAll(els => els.map(e => e.dataset.slot))).toEqual(['ear', 'neck', 'wrist', 'rir', 'ril', 'facewear']);
  const accCols = await shell.locator('.wd-acc-row').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(accCols).toBe(3);

  // Per-slot dye on body hits incremental setEquipmentStain('wearer', 'top', ...) with 0 full loadScene fallback
  const firstSwatch = shell.locator('.swatch-grid .swatch:not(.original)').first();
  await expect(firstSwatch).toBeVisible();
  await firstSwatch.click();
  await expect(shell.locator('.wd-slot[data-slot="body"] .wd-slot-dot')).toHaveCount(1);
  await expect(shell.locator('.wd-slot[data-slot="head"] .wd-slot-dot')).toHaveCount(0);
  expect(await page.evaluate(() => window.__wardrobeScenes.length)).toBe(scenesBeforeSwap);
  expect(await page.evaluate(() => window.__wardrobeStainCalls.at(-1)?.slice(0, 2))).toEqual(['wearer', 'top']);
  await shell.locator('[data-wardrobe-action="dye-all"]').click();
  await expect(shell.locator('.wd-slot[data-slot="head"] .wd-slot-dot')).toHaveCount(1);
  expect(await page.evaluate(() => window.__wardrobeScenes.length)).toBe(scenesBeforeSwap);

  // Independent 7.0 facewear coexists with head, and two rings fill rir + ril incrementally
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('icexiv:try-on-item', { detail: { itemId: 44259 } }));
  });
  await expect(shell.locator('.wd-slot[data-slot="facewear"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(shell.locator('.wd-slot[data-slot="head"]')).toHaveAttribute('aria-label', /寄叶五三式强袭/);
  expect(await page.evaluate(() => window.__wardrobeSlotCalls.at(-1))).toMatchObject({
    entity: 'wearer',
    slot: 'facewear',
    piece: { equipSlotCategory: 100, slotVariant: 'facewear' },
  });
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('icexiv:try-on-item', { detail: { itemId: 51186 } }));
  });
  await expect(shell.locator('.wd-slot[data-slot="rir"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.__wardrobeSlotCalls.at(-1))).toMatchObject({
    entity: 'wearer',
    slot: 'rir',
    piece: { equipSlotCategory: 12, slotVariant: 'rir' },
  });
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('icexiv:try-on-item', { detail: { itemId: 50969 } }));
  });
  await expect(shell.locator('.wd-slot[data-slot="ril"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(shell.locator('.wd-slot[data-slot="rir"]')).toHaveAttribute('aria-label', /指环/);
  expect(await page.evaluate(() => window.__wardrobeSlotCalls.at(-1))).toMatchObject({
    entity: 'wearer',
    slot: 'ril',
    piece: { equipSlotCategory: 24, slotVariant: 'ril' },
  });
  expect(await page.evaluate(() => window.__wardrobeScenes.length)).toBe(scenesBeforeSwap);
  await shell.locator('.wd-slot[data-slot="body"]').click();

  // Back camera preset + keyboard shortcut '4' & 'R'
  await shell.locator('.cam-hud [data-preset="back"]').click();
  expect(await page.evaluate(() => window.__wardrobeCamera.yaw)).toBeCloseTo(Math.PI, 2);
  await page.keyboard.press('r');
  expect(await page.evaluate(() => window.__wardrobeCamera.yaw)).toBeCloseTo(0.35, 2);
  await page.keyboard.press('4');
  expect(await page.evaluate(() => window.__wardrobeCamera.yaw)).toBeCloseTo(Math.PI, 2);

  // Header photo menu (transparent PNG option)
  await shell.locator('.shot-caret').click();
  await expect(shell.locator('.shot-menu')).toBeVisible();
  await shell.locator('.shot-menu [data-shot="transparent"]').click();
  const shots = await page.evaluate(() => window.__wardrobeShots);
  expect(shots.some(s => s.background === 'transparent')).toBe(true);

  // Detail card "试穿" button triggers in-page equip
  await firstCardTryOn.click();
  await expect(shell.locator('[data-insp-tab="wardrobe"]')).toHaveAttribute('aria-selected', 'true');

  // Mobile 390x844: zero horizontal overflow, compact slot strip outside canvas, compact cam-hud,
  // and immediately visible active slot detail, same-model candidates, and dye controls inside inspector
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(shell.locator('.mobile-slot-strip')).toBeVisible();
  await expect(shell.locator('.cam-hud [data-preset="upper"]')).toBeHidden();
  await expect(shell.locator('.wd-grid')).toBeHidden();
  await expect(shell.locator('.wd-active-name')).toBeVisible();
  await expect(shell.locator('.wd-cand').first()).toBeVisible();
  await expect(shell.locator('.swatch-grid').first()).toBeVisible();

  const activeNameBox = await shell.locator('.wd-active-name').boundingBox();
  const candBox = await shell.locator('.wd-cand').first().boundingBox();
  const swatchBox = await shell.locator('.swatch-grid').first().boundingBox();
  expect(activeNameBox?.height ?? 0).toBeGreaterThan(0);
  expect(candBox?.height ?? 0).toBeGreaterThan(0);
  expect(swatchBox?.height ?? 0).toBeGreaterThan(0);

  const mobileLayout = await shell.evaluate(el => {
    const sr = el.shadowRoot;
    const insp = sr.querySelector('aside.inspector');
    const strip = sr.querySelector('.mobile-slot-strip');
    const stage = sr.querySelector('.stage');
    const vp = sr.querySelector('icexiv-viewport');
    const camHud = sr.querySelector('.cam-hud').getBoundingClientRect();
    const camBtns = [...sr.querySelectorAll('.cam-hud button')]
      .filter(b => getComputedStyle(b).display !== 'none' && !b.hidden)
      .map(b => ({ text: b.innerText.trim(), h: b.getBoundingClientRect().height }));
    const stageRect = stage.getBoundingClientRect();
    const vpRect = vp.getBoundingClientRect();
    const stripRect = strip.getBoundingClientRect();
    const inspRect = insp.getBoundingClientRect();
    const activeRect = sr.querySelector('.wd-active-name').getBoundingClientRect();
    const firstCandRect = sr.querySelector('.wd-cand').getBoundingClientRect();
    return {
      docOverflow: document.documentElement.scrollWidth > window.innerWidth,
      inspOverflow: insp.scrollWidth > insp.clientWidth,
      stripBelowStage: stripRect.top >= stageRect.bottom - 1,
      stageMatchesVp: Math.abs(stageRect.height - vpRect.height) <= 1 && stageRect.height >= 280,
      camHudWidth: camHud.width,
      camBtns,
      activeInView: activeRect.top >= inspRect.top && activeRect.bottom <= inspRect.bottom,
      candInView: firstCandRect.top >= inspRect.top && firstCandRect.bottom <= inspRect.bottom,
    };
  });
  expect(mobileLayout.docOverflow).toBe(false);
  expect(mobileLayout.inspOverflow).toBe(false);
  expect(mobileLayout.stripBelowStage).toBe(true);
  expect(mobileLayout.stageMatchesVp).toBe(true);
  expect(mobileLayout.camHudWidth).toBeLessThan(180);
  expect(mobileLayout.camBtns.map(b => b.text)).toEqual(['全身', '头', '背', '↺']);
  for (const b of mobileLayout.camBtns) expect(b.h).toBeGreaterThan(0);
  expect(mobileLayout.activeInView).toBe(true);
  expect(mobileLayout.candInView).toBe(true);
});

test('Leve Entity Phase 1: /leves/ catalog, tarot plate 3-layer render, map modal, cross-links, Ctrl+K & 390px mobile zero overflow', async ({ page }) => {
  test.skip(!HAS_V9_LEVES, 'Requires Schema v9 leves table');
  const errors = [];
  page.on('pageerror', err => {
    if (/ViewTransition/.test(err.message)) return;
    errors.push(err.message);
  });

  // Serve locally extracted 65 leve tarot WebPs from cdn/assets/icons/ when present on disk
  // so 3-layer tarot plates render real pixels even before TOS sync.
  const localIconsDir = fileURLToPath(new URL('../../cdn/assets/icons', import.meta.url));
  const hasLocalTarot = existsSync(`${localIconsDir}/80005.webp`);
  if (hasLocalTarot) {
    await page.route('**/icons/*.webp', async route => {
      const m = route.request().url().match(/\/icons\/(\d+)\.webp(?:\?.*)?$/);
      if (m) {
        const localFile = `${localIconsDir}/${m[1]}.webp`;
        if (existsSync(localFile)) {
          await route.fulfill({
            status: 200,
            contentType: 'image/webp',
            body: readFileSync(localFile),
          });
          return;
        }
      }
      await route.continue();
    });
  }

  await page.setViewportSize({ width: 1280, height: 800 });

  // 1. App Rail has 5 tabs in canonical order: 物品 -> 任务 -> 理符 -> NPC -> 动作
  await page.goto('leves/index.html');
  const navLabels = await page.locator('.primary-nav a span').allTextContents();
  expect(navLabels).toEqual(['物品', '任务', '理符', 'NPC', '动作']);
  await expect(page.locator('.primary-nav a[aria-current="location"]')).toContainText('理符');

  // 2. /leves/ catalog: pure-text tabs without parenthesized counts, job icon tabs, reward sort, sticky grouping & pagination
  const tabTexts = await page.locator('#leve-catalog .view-tabs button').allTextContents();
  expect(tabTexts).toEqual(['全部', '制作', '采集', '战斗', '军队']);
  await expect(page.locator('#leve-catalog-status')).toContainText('1,757');
  await expect(page.locator('#leve-catalog .quest-row-item')).toHaveCount(50);

  // Redundant job <select> removed: only 资料片 + 发行据点 (with <optgroup>) remain
  await expect(page.locator('#leve-catalog .leve-filters select')).toHaveCount(2);
  const placeOptgroups = await page.locator('#leve-catalog .leve-filters select').nth(1).locator('optgroup').count();
  expect(placeOptgroups).toBe(6); // 2.0..7.0

  // Default 全部 tab shows 全部 + 15 job/GC icon tabs separated by 3 thin dividers
  await expect(page.locator('#leve-catalog .leve-job-bar')).toBeVisible();
  await expect(page.locator('#leve-catalog .leve-job-tab')).toHaveCount(16);
  await expect(page.locator('#leve-catalog .leve-job-tab img')).toHaveCount(15);
  await expect(page.locator('#leve-catalog .leve-job-sep')).toHaveCount(3);

  // Default grouping is 按资料片 with sticky .result-heading (2.0 重生之境 first on level-asc)
  await expect(page.locator('#leve-catalog .leve-results.is-grouped .result-heading').first()).toContainText('2.0 重生之境');
  const headingSticky = await page.locator('#leve-catalog .result-heading').first().evaluate(el => getComputedStyle(el).position);
  expect(headingSticky).toBe('sticky');

  // 2b. Dedicated top pagination row (page 1 -> page 4): toolbar height invariant, pager strictly below toolbar, zero overlap & 0px overflow
  const toolbarEl = page.locator('#leve-catalog .leve-results-toolbar');
  const pagerBarEl = page.locator('#leve-catalog .leve-pager-bar');
  await expect(pagerBarEl).toBeVisible();
  await expect(pagerBarEl.locator('.leve-pager-info')).toContainText('第 1 / 36 页 · 共 1,757 条');
  const toolbarBoxP1 = await toolbarEl.boundingBox();
  await pagerBarEl.locator('.leve-top-pager button', { hasText: /^4$/ }).click();
  await expect(page).toHaveURL(/[?&]page=4\b/);
  await expect(pagerBarEl.locator('.leve-pager-info')).toContainText('第 4 / 36 页 · 共 1,757 条');
  const page4Metrics = await page.evaluate(() => {
    const tb = document.querySelector('#leve-catalog .leve-results-toolbar').getBoundingClientRect();
    const pb = document.querySelector('#leve-catalog .leve-pager-bar').getBoundingClientRect();
    const info = document.querySelector('#leve-catalog .leve-pager-info').getBoundingClientRect();
    const nav = document.querySelector('#leve-catalog .leve-top-pager').getBoundingClientRect();
    return {
      toolbarHeight: tb.height,
      toolbarBottom: tb.bottom,
      pagerTop: pb.top,
      pagerHeight: pb.height,
      infoRight: info.right,
      navLeft: nav.left,
      infoTop: info.top,
      navTop: nav.top,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  expect(Math.abs(page4Metrics.toolbarHeight - toolbarBoxP1.height), 'toolbar height must not change on page 4').toBeLessThanOrEqual(1);
  expect(page4Metrics.pagerTop, 'pager bar must sit below toolbar with zero overlap').toBeGreaterThanOrEqual(page4Metrics.toolbarBottom - 1);
  expect(page4Metrics.navLeft, 'pager buttons must not overlap pager info on desktop').toBeGreaterThan(page4Metrics.infoRight);
  expect(page4Metrics.pagerHeight, 'pager bar stays compact single line on 1280px desktop').toBeLessThanOrEqual(48);
  expect(page4Metrics.overflow, '/leves/?page=4 should have 0px overflow at 1280px').toBeLessThanOrEqual(0);
  // Return to page 1 before subsequent filter checks
  await pagerBarEl.locator('.leve-top-pager button', { hasText: /^1$/ }).click();
  await expect(pagerBarEl.locator('.leve-pager-info')).toContainText('第 1 / 36 页');

  // 2c. Repeat/wholesale switch copy ("仅批发 / 连交"), tooltip & filtering (294 leves: 256 craft + 38 fisher)
  const repeatSwitch = page.locator('#leve-catalog .leve-switch', { hasText: '仅批发 / 连交' });
  await expect(repeatSwitch).toBeVisible();
  await expect(repeatSwitch).toHaveAttribute('title', /批发委托.*大量采集/);
  await repeatSwitch.click();
  await expect(page).toHaveURL(/[?&]repeat=1\b/);
  await expect(page.locator('#leve-catalog-status')).toContainText('找到 294 / 1,757');
  await expect(page.locator('#leve-catalog .quest-row-item').first()).toContainText(/可连交 [36] 次/);
  await repeatSwitch.click();
  await expect(page.locator('#leve-catalog-status')).toContainText('1,757');

  // Sort by 经验 -> defaults to exp-desc (7.0 first in expansion mode); click again -> exp-asc (0-value rows sink, first row has >0 EXP)
  const expSortBtn = page.locator('#leve-catalog .leve-seg-btn[data-sort-field="exp"]');
  await expSortBtn.click();
  await expect(expSortBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(expSortBtn).toHaveAttribute('data-sort-dir', 'desc');
  await expect(page).toHaveURL(/[?&]sort=exp-desc\b/);
  await expect(page.locator('#leve-catalog .result-heading').first()).toContainText('7.0 金曦之遗辉');

  await expSortBtn.click();
  await expect(expSortBtn).toHaveAttribute('data-sort-dir', 'asc');
  await expect(page).toHaveURL(/[?&]sort=exp-asc\b/);
  // Switch to 不分组 (flat) to confirm 0 EXP rows are NOT on page 1 in ascending order
  await page.locator('#leve-catalog .leve-seg-btn[data-group="none"]').click();
  await expect(page).toHaveURL(/[?&]group=none\b/);
  await expect(page.locator('#leve-catalog .result-heading')).toHaveCount(0);
  await expect(page.locator('#leve-catalog .quest-row-item').first()).toContainText('EXP');

  // Sort by 金币 -> defaults to gil-desc, click again -> gil-asc (first row still has >0 Gil)
  const gilSortBtn = page.locator('#leve-catalog .leve-seg-btn[data-sort-field="gil"]');
  await gilSortBtn.click();
  await expect(gilSortBtn).toHaveAttribute('data-sort-dir', 'desc');
  await gilSortBtn.click();
  await expect(gilSortBtn).toHaveAttribute('data-sort-dir', 'asc');
  await expect(page.locator('#leve-catalog .quest-row-item').first()).toContainText('Gil');

  // Test 采集 (3 icons), 军队 (3 icons), 战斗 (job bar hidden)
  await page.locator('#leve-catalog .view-tabs button', { hasText: '采集' }).click();
  await expect(page.locator('#leve-catalog .leve-job-tab img')).toHaveCount(3);
  await page.locator('#leve-catalog .view-tabs button', { hasText: '军队' }).click();
  await expect(page.locator('#leve-catalog .leve-job-tab img')).toHaveCount(3);
  await page.locator('#leve-catalog .view-tabs button', { hasText: '战斗' }).click();
  await expect(page.locator('#leve-catalog .leve-job-bar')).toBeHidden();

  // Switch to 制作 tab -> 全部 + 8 crafter icon tabs; click 炼金术士 + 按发行据点 + 金币降序
  await page.locator('#leve-catalog .view-tabs button', { hasText: '制作' }).click();
  await expect(page.locator('#leve-catalog-status')).toContainText('1,120');
  await expect(page.locator('#leve-catalog .leve-job-bar')).toBeVisible();
  await expect(page.locator('#leve-catalog .leve-job-tab img')).toHaveCount(8);

  await page.locator('#leve-catalog .leve-job-tab[data-type="11"]').click();
  await expect(page).toHaveURL(/[?&]type=11\b/);
  await expect(page.locator('#leve-catalog .leve-job-tab[data-type="11"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#leve-catalog .leve-seg-btn[data-group="hub"]').click();
  await expect(page).toHaveURL(/[?&]group=hub\b/);
  await gilSortBtn.click(); // toggle back to gil-desc
  await expect(gilSortBtn).toHaveAttribute('data-sort-dir', 'desc');
  const firstHubHeading = await page.locator('#leve-catalog .result-heading').first().textContent();
  expect(firstHubHeading).toMatch(/·\s*\d\.0\s+.+·\s*\d+\s*条/);

  // Selecting a specific expansion narrows the 发行据点 <select> optgroups to that expansion
  const expSelect = page.locator('#leve-catalog .leve-filters select').first();
  const placeSelect = page.locator('#leve-catalog .leve-filters select').nth(1);
  await expSelect.selectOption('4'); // 6.0 晓月之终途
  await expect(placeSelect.locator('optgroup')).toHaveCount(1);
  await expect(placeSelect.locator('optgroup')).toHaveAttribute('label', /6\.0/);
  await expSelect.selectOption('');
  await expect(placeSelect.locator('optgroup')).toHaveCount(6);

  // Filter by keyword 巨匠药酒
  const qInput = page.locator('#leve-catalog .leve-filters input[type="search"]');
  await qInput.fill('巨匠药酒');
  await expect(page.locator('#leve-catalog-status')).toContainText('找到 1 / 1,757');
  await expect(page.locator('#leve-catalog .quest-row-item a.relation-row-link').first()).toContainText('提高品质用的炼金药');

  // Click through to /leves/1635.html
  await page.locator('#leve-catalog .quest-row-item a.relation-row-link').first().click();
  await expect(page).toHaveURL(/\/leves\/1635\.html$/);
  await expect(page.locator('h1')).toContainText('制作委托：提高品质用的炼金药');

  // 3. /leves/1635.html: 3-layer LevePlate, dual NPCs, map dialog, HQ x2 rewards & reward pool
  const plateImgs = page.locator('.leve-plate-canvas img');
  await expect(plateImgs).toHaveCount(3);
  await expect(plateImgs.nth(0)).toHaveAttribute('src', /\/80033\.webp$/);
  await expect(plateImgs.nth(1)).toHaveAttribute('src', /\/80005\.webp$/);
  await expect(plateImgs.nth(2)).toHaveAttribute('src', /\/80017\.webp$/);
  if (hasLocalTarot) {
    for (let i = 0; i < 3; i++) {
      await expect.poll(() => plateImgs.nth(i).evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
    }
  }
  await expect(page.locator('.leve-npc-card')).toHaveCount(2);
  await expect(page.locator('#leve-detail')).toContainText('复读生 本格尔');
  await expect(page.locator('.leve-reward-table')).toContainText('2,497,740');
  await expect(page.locator('.leve-reward-table')).toContainText('10,000');
  await expect(page.locator('.leve-reward-pool .leve-reward-item')).not.toHaveCount(0);

  // 3b. Unified UI audit on /leves/1635.html (格里格 vs 阿尔德伊恩) & /leves/1694.html (玛利哈利 vs 坡纳梅):
  //     3-row NPC card vertical alignment <= 1px, unified .relation-rows frame & stretched-link rows, middle-dot count headings.
  const verifyLeveDetailLayout = async (label) => {
    const metrics = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.leve-npc-card')];
      const [a, b] = cards.map(c => ({
        card: c.getBoundingClientRect(),
        role: c.querySelector('.leve-npc-role').getBoundingClientRect(),
        entity: c.querySelector('.leve-npc-entity').getBoundingClientRect(),
        link: c.querySelector('.leve-npc-link').getBoundingClientRect(),
        coord: c.querySelector('.leve-npc-coord .map-coord-btn').getBoundingClientRect(),
      }));
      const pool = document.querySelector('.leve-reward-pool');
      const poolStyle = getComputedStyle(pool);
      const poolItems = [...pool.querySelectorAll('.leve-reward-item')];
      const turninList = document.querySelector('.leve-turnin-list');
      const turninRow = document.querySelector('.leve-turnin-row');
      return {
        cardTopDiff: Math.abs(a.card.top - b.card.top),
        cardHeightDiff: Math.abs(a.card.height - b.card.height),
        roleTopDiff: Math.abs(a.role.top - b.role.top),
        entityTopDiff: Math.abs(a.entity.top - b.entity.top),
        linkTopDiff: Math.abs(a.link.top - b.link.top),
        linkBottomDiff: Math.abs(a.link.bottom - b.link.bottom),
        coordTopDiff: Math.abs(a.coord.top - b.coord.top),
        coordBottomDiff: Math.abs(a.coord.bottom - b.coord.bottom),
        coordMaxHeight: Math.max(a.coord.height, b.coord.height),
        poolTitle: document.querySelector('.leve-pool-box .relation-group-title')?.textContent?.replace(/\s+/g, ' ').trim(),
        poolUsesRelationRows: pool.classList.contains('relation-rows') && pool.classList.contains('relation-grid-2'),
        poolCols: poolStyle.gridTemplateColumns.split(' ').length,
        poolItemCount: poolItems.length,
        poolAllLinkableFlat: poolItems.every(el =>
          el.classList.contains('relation-row-linkable')
          && getComputedStyle(el).borderRadius === '0px'
          && Boolean(el.querySelector('a.relation-row-link')),
        ),
        turninUnified: Boolean(
          turninList?.classList.contains('relation-rows')
          && turninRow?.classList.contains('relation-row')
          && turninRow?.classList.contains('relation-row-linkable')
          && turninRow?.querySelector('a.relation-row-link')
          && turninRow?.querySelector('.relation-meta .relation-qty'),
        ),
      };
    });
    expect(metrics.cardTopDiff, `${label} NPC cards top`).toBeLessThanOrEqual(1);
    expect(metrics.cardHeightDiff, `${label} NPC cards height`).toBeLessThanOrEqual(1);
    expect(metrics.roleTopDiff, `${label} role row top`).toBeLessThanOrEqual(1);
    expect(metrics.entityTopDiff, `${label} entity row top`).toBeLessThanOrEqual(1);
    expect(metrics.linkTopDiff, `${label} NPC link top`).toBeLessThanOrEqual(1);
    expect(metrics.linkBottomDiff, `${label} NPC link bottom`).toBeLessThanOrEqual(1);
    expect(metrics.coordTopDiff, `${label} coord row top`).toBeLessThanOrEqual(1);
    expect(metrics.coordBottomDiff, `${label} coord row bottom`).toBeLessThanOrEqual(1);
    expect(metrics.coordMaxHeight, `${label} coord single-line height`).toBeLessThanOrEqual(28);
    expect(metrics.poolTitle, `${label} middle-dot pool title`).toMatch(/^完整奖励池 · \d+ 项$/);
    expect(metrics.poolUsesRelationRows, `${label} unified reward pool frame`).toBe(true);
    expect(metrics.poolCols, `${label} 2-col desktop reward pool`).toBe(2);
    expect(metrics.poolItemCount, `${label} reward pool items`).toBeGreaterThanOrEqual(2);
    expect(metrics.poolAllLinkableFlat, `${label} flat stretched-link reward rows`).toBe(true);
    expect(metrics.turninUnified, `${label} unified stretched-link turn-in row`).toBe(true);
  };

  await verifyLeveDetailLayout('leves/1635.html');

  // Clicking the right edge (meta area) of the turn-in row triggers the stretched link to the item page
  const turninRow = page.locator('.leve-turnin-row').first();
  await turninRow.scrollIntoViewIfNeeded();
  const turninBox = await turninRow.boundingBox();
  await turninRow.click({ position: { x: Math.round(turninBox.width) - 16, y: Math.round(turninBox.height / 2) } });
  await expect(page).toHaveURL(/\/items\/36115\.html$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/leves\/1635\.html$/);

  // Verify Tuliyollal leve #1694 (玛利哈利 《图莱尤拉理符发行人》 vs 坡纳梅) alignment & stretched-link reward row
  await page.goto('leves/1694.html');
  await expect(page.locator('.leve-npc-card').nth(0)).toContainText('玛利哈利');
  await expect(page.locator('.leve-npc-card').nth(1)).toContainText('坡纳梅');
  await verifyLeveDetailLayout('leves/1694.html');
  const rewardRow = page.locator('.leve-reward-pool .leve-reward-item').first();
  await rewardRow.scrollIntoViewIfNeeded();
  const rewardBox = await rewardRow.boundingBox();
  await rewardRow.click({ position: { x: Math.round(rewardBox.width) - 16, y: Math.round(rewardBox.height / 2) } });
  await expect(page).toHaveURL(/\/items\/\d+\.html$/);
  await page.goto('leves/1635.html');

  // Open map dialog on issuer NPC button -> both issuer & turn-in pins exist on the same map
  await page.locator('.leve-npc-card [data-map-trigger]').first().click();
  await expect(page.locator('.map-dialog[open]')).toBeVisible();
  await page.locator('.map-close-btn').click();
  await expect(page.locator('.map-dialog[open]')).toHaveCount(0);

  // 4. Cross-link: Leve #1635 -> Issuer NPC #1037263 格里格 -> 相关理符 section -> Item #36115 -> Leve #1635
  await page.locator('.leve-npc-link', { hasText: '格里格' }).click();
  await expect(page).toHaveURL(/\/npcs\/1037263\.html$/);
  await expect(page.locator('.npc-subtitle')).toContainText('理符');
  await expect(page.locator('#相关理符')).toBeVisible();
  await expect(page.locator('.npc-section a[href$="/leves/1635.html"]')).toContainText('制作委托：提高品质用的炼金药');

  await page.goto('items/36115.html');
  const useLeveLink = page.locator('db-relation-panel[data-direction="use"][data-kind="leve"] a[href$="/leves/1635.html"]');
  await expect(useLeveLink).toBeVisible();
  await useLeveLink.click();
  await expect(page).toHaveURL(/\/leves\/1635\.html$/);

  // 5. Large-scale 3.0 gold frame (#911) and GC company silver-blue frame (#794)
  await page.goto('leves/911.html');
  await expect(page.locator('.leve-plate-frame')).toHaveAttribute('src', /\/80002\.webp$/);
  await expect(page.locator('.leve-eyebrow')).toContainText('限额 ×10');

  await page.goto('leves/794.html');
  await expect(page.locator('.leve-plate-frame')).toHaveAttribute('src', /\/80003\.webp$/);
  await expect(page.locator('.leve-objective-box')).toContainText('脏乱黑豺');
  await expect(page.locator('.leve-dynamic-rewards')).toContainText('军票');

  // 6. Ctrl+K global lookup includes 理符 group with leve quest icon
  await page.locator('#lookup-query').fill('提高品质用的炼金药');
  await expect(page.locator('#lookup-results')).toContainText('理符 ·');
  const lookupLeveLink = page.locator('#lookup-results a[href$="/leves/1635.html"]');
  await expect(lookupLeveLink).toBeVisible();
  await expect(lookupLeveLink.locator('.lookup-quest-icon img')).toHaveAttribute('src', /quest-icons\/leve\.png$/);

  // 7. Mobile 390x844 zero horizontal overflow on 5-tab nav, /leves/ catalog (default & hub/filtered) & /leves/1635.html detail
  await page.setViewportSize({ width: 390, height: 844 });
  let mobileToolbarHeightP1 = null;
  for (const url of [
    'leves/index.html',
    'leves/index.html?page=4',
    'leves/index.html?tab=craft&type=11&group=hub&sort=gil-desc',
    'leves/1635.html',
    'leves/1694.html',
    'leves/911.html',
    'leves/794.html',
    'npcs/1037263.html',
  ]) {
    await page.goto(url);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${url} should have 0px horizontal overflow at 390px`).toBeLessThanOrEqual(0);
    if (url === 'leves/index.html') {
      await expect(page.locator('#leve-catalog .leve-pager-bar')).toBeVisible();
      mobileToolbarHeightP1 = await page.locator('#leve-catalog .leve-results-toolbar').evaluate(el => el.getBoundingClientRect().height);
    }
    if (url === 'leves/index.html?page=4') {
      await expect(page.locator('#leve-catalog .leve-pager-bar')).toBeVisible();
      const mobilePager = await page.evaluate(() => {
        const tb = document.querySelector('#leve-catalog .leve-results-toolbar').getBoundingClientRect();
        const pb = document.querySelector('#leve-catalog .leve-pager-bar').getBoundingClientRect();
        return { toolbarHeight: tb.height, toolbarBottom: tb.bottom, pagerTop: pb.top };
      });
      expect(Math.abs(mobilePager.toolbarHeight - mobileToolbarHeightP1), 'mobile toolbar height must not change on page 4').toBeLessThanOrEqual(1);
      expect(mobilePager.pagerTop, 'mobile pager bar must stay below toolbar without overlap').toBeGreaterThanOrEqual(mobilePager.toolbarBottom - 1);
    }
  }
  expect(errors).toEqual([]);
});

test('leve tarot plate applies damped 3D mouse tilt, resets on leave, and honors reduced motion', async ({ page }) => {
  test.skip(!HAS_V9_LEVES, 'v9 standalone leves schema not present in current SQLite fixture');
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('leves/1694.html');

  const plate = page.locator('.leve-plate');
  const canvas = page.locator('.leve-plate-canvas');
  await expect(plate).toBeVisible();
  await expect(plate).toHaveAttribute('data-tilt-bound', 'true');

  const readTilt = () => page.evaluate(() => {
    const p = document.querySelector('.leve-plate');
    const c = document.querySelector('.leve-plate-canvas');
    return {
      rx: parseFloat(p.style.getPropertyValue('--tilt-rx') || '0'),
      ry: parseFloat(p.style.getPropertyValue('--tilt-ry') || '0'),
      glareX: parseFloat(p.style.getPropertyValue('--tilt-glare-x') || '50'),
      glareY: parseFloat(p.style.getPropertyValue('--tilt-glare-y') || '34'),
      active: parseFloat(p.style.getPropertyValue('--tilt-active') || '0'),
      tilting: p.dataset.tilting ?? null,
      transformStyle: getComputedStyle(c).transformStyle,
      transform: getComputedStyle(c).transform,
    };
  });

  const box = await plate.boundingBox();
  expect(box).not.toBeNull();

  // 1. Move pointer to top-left corner -> tilts (+rx, -ry) with preserve-3d active
  await page.mouse.move(box.x + 12, box.y + 12);
  await expect.poll(async () => (await readTilt()).active).toBeGreaterThan(0.85);
  await expect.poll(async () => (await readTilt()).rx).toBeGreaterThan(6);
  const tl = await readTilt();
  expect(tl.ry).toBeLessThan(-6);
  expect(tl.glareX).toBeLessThan(30);
  expect(tl.glareY).toBeLessThan(30);
  expect(tl.transformStyle).toBe('preserve-3d');
  expect(tl.transform).toMatch(/^matrix3d\(/);

  // 2. Move pointer to bottom-right corner -> tilts (-rx, +ry) and shifts glare to bottom-right
  await page.mouse.move(box.x + box.width - 12, box.y + box.height - 12);
  await expect.poll(async () => (await readTilt()).rx).toBeLessThan(-6);
  await expect.poll(async () => (await readTilt()).ry).toBeGreaterThan(6);
  const br = await readTilt();
  expect(br.glareX).toBeGreaterThan(70);
  expect(br.glareY).toBeGreaterThan(70);

  // 3. Move pointer outside plate -> damps smoothly back to 0deg and stops rAF loop
  await page.mouse.move(box.x + box.width + 120, box.y + 40);
  await expect.poll(async () => (await readTilt()).tilting, { timeout: 3000 }).toBeNull();
  const rest = await readTilt();
  expect(Math.abs(rest.rx)).toBeLessThanOrEqual(0.02);
  expect(Math.abs(rest.ry)).toBeLessThanOrEqual(0.02);
  expect(rest.active).toBeLessThanOrEqual(0.01);

  // 4. prefers-reduced-motion: reduce keeps plate completely flat on hover
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.mouse.move(box.x + 16, box.y + 16);
  await page.waitForTimeout(180);
  const reduced = await readTilt();
  expect(reduced.rx).toBe(0);
  expect(reduced.ry).toBe(0);
  expect(reduced.active).toBe(0);
  expect(reduced.transform).toBe('none');

  // 5. Mobile 390x844 has zero horizontal overflow and flat plate
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('leves/1694.html');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const mobileRest = await readTilt();
  expect(mobileRest.rx).toBe(0);
  expect(mobileRest.ry).toBe(0);
  expect(mobileRest.active).toBe(0);

  expect(errors).toEqual([]);
});

test('ClientRouter soft navigation preserves SPA epoch across catalog Back/Forward round trips', async ({ page }) => {
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  await page.route('**/_analytics/tracker.js', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
  await page.route('https://cdn.icexiv.top/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) }));

  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('items/index.html');
  await expect(page.locator('#catalog-name')).toBeVisible();
  await expect(page.locator('#next')).toBeEnabled();

  await page.evaluate(() => { window.__spaEpoch = 'epoch-catalog-nav'; });

  // 1) Intra-route pagination via pushAppState (page 1 -> page 2)
  await page.locator('#next').click();
  await expect(page).toHaveURL(/\/items\/index\.html\?.*page=2/);
  await expect(page.locator('#catalog .item-grid a[href*="items/"]').first()).toBeVisible();

  // 2) Cross-route soft navigation into item detail
  const firstCard = page.locator('#catalog .item-grid a[href*="items/"]').first();
  const targetHref = await firstCard.getAttribute('href');
  const itemIdMatch = targetHref?.match(/items\/(\d+)\.html/);
  expect(itemIdMatch).not.toBeNull();
  const targetId = itemIdMatch[1];
  await firstCard.click();
  await expect(page).toHaveURL(new RegExp(`/items/${targetId}\\.html`));
  expect(await page.evaluate(() => ({
    epoch: window.__spaEpoch,
    hasJs: document.documentElement.classList.contains('js'),
  }))).toEqual({ epoch: 'epoch-catalog-nav', hasJs: true });

  // 3) Cross-route Back -> returns to page 2 without full reload
  await page.goBack();
  await expect(page).toHaveURL(/\/items\/index\.html\?.*page=2/);
  expect(await page.evaluate(() => window.__spaEpoch)).toBe('epoch-catalog-nav');

  // 4) Intra-route Back -> handled in-place by router-history guard before ClientRouter (page 2 -> page 1)
  await page.goBack();
  await expect(page).toHaveURL(/\/items\/index\.html$/);
  expect(await page.evaluate(() => window.__spaEpoch)).toBe('epoch-catalog-nav');

  // 5) Intra-route Forward -> restores page 2 in-place
  await page.goForward();
  await expect(page).toHaveURL(/\/items\/index\.html\?.*page=2/);
  expect(await page.evaluate(() => window.__spaEpoch)).toBe('epoch-catalog-nav');

  // 6) Cross-route Forward -> soft-navigates back to detail page
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`/items/${targetId}\\.html`));
  expect(await page.evaluate(() => window.__spaEpoch)).toBe('epoch-catalog-nav');

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('ClientRouter multi-route round trips keep map-dialog, Ctrl+K, ChangelogDialog healthy with zero listener leaks', async ({ page }) => {
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  await page.route('**/_analytics/tracker.js', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
  await page.route('https://cdn.icexiv.top/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) }));

  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('items/index.html');
  await expect(page.locator('#catalog-name')).toBeVisible();
  await page.evaluate(() => { window.__spaEpoch = 'epoch-multi-route'; });

  // Perform 2 full multi-section soft-navigation loops via left rail
  for (let round = 0; round < 2; round++) {
    await page.locator('nav.primary-nav a[title="任务星图与目录"]').click();
    await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');

    await page.locator('nav.primary-nav a[title="理符图鉴"]').click();
    await expect(page.locator('#leve-catalog')).toBeVisible();

    await page.locator('nav.primary-nav a[title="NPC 图鉴"]').click();
    await expect(page.locator('#npc-catalog')).toBeVisible();

    await page.locator('nav.primary-nav a[title="情感动作图鉴"]').click();
    await expect(page.locator('#emote-catalog')).toBeVisible();

    await page.locator('nav.primary-nav a[title="物品图鉴"]').click();
    await expect(page.locator('#catalog-name')).toBeVisible();
  }

  const domHealth = await page.evaluate(() => ({
    epoch: window.__spaEpoch,
    hasJs: document.documentElement.classList.contains('js'),
    parkCount: document.querySelectorAll('#icexiv-viewport-park').length,
    portraitTipCount: document.querySelectorAll('#portrait-tip').length,
  }));
  expect(domHealth.epoch).toBe('epoch-multi-route');
  expect(domHealth.hasJs).toBe(true);
  expect(domHealth.parkCount).toBe(1);
  expect(domHealth.portraitTipCount).toBeLessThanOrEqual(1);

  // Verify ChangelogDialog still opens & closes cleanly once after multiple swaps
  const changelogTrigger = page.locator('[data-changelog-trigger]');
  await expect(changelogTrigger).toBeVisible();
  await changelogTrigger.click();
  await expect(page.locator('#changelog-dialog')).toHaveJSProperty('open', true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#changelog-dialog')).toHaveJSProperty('open', false);

  // Verify Ctrl+K lookup works after multiple swaps and soft-navigates to an NPC with map coordinates
  await page.keyboard.press('Control+k');
  await expect(page.locator('#lookup-query')).toBeFocused();
  await page.locator('#lookup-query').fill('1000100');
  const npcResult = page.locator('#lookup-results a[href*="npcs/1000100.html"]').first();
  await expect(npcResult).toBeVisible();
  await npcResult.click();
  await expect(page).toHaveURL(/\/npcs\/1000100\.html/);
  expect(await page.evaluate(() => window.__spaEpoch)).toBe('epoch-multi-route');

  // Open map-dialog, close, soft-navigate away and back, then reopen to verify re-attachment
  const mapBtn = page.locator('.map-coord-btn').first();
  await expect(mapBtn).toBeVisible();
  await mapBtn.click();
  await expect(page.locator('dialog.map-dialog')).toHaveJSProperty('open', true);
  await expect(page.locator('dialog.map-dialog')).toHaveJSProperty('isConnected', true);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.map-dialog')).toHaveJSProperty('open', false);

  // Soft-nav to quests and back to verify cached map-dialog reattaches to the new document.body
  await page.locator('nav.primary-nav a[title="任务星图与目录"]').click();
  await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');
  await page.goBack();
  await expect(page).toHaveURL(/\/npcs\/1000100\.html/);
  await page.locator('.map-coord-btn').first().click();
  await expect(page.locator('dialog.map-dialog')).toHaveJSProperty('open', true);
  await expect(page.locator('dialog.map-dialog')).toHaveJSProperty('isConnected', true);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.map-dialog')).toHaveJSProperty('open', false);

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
