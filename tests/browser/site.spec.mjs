import { test, expect } from '@playwright/test';

// The static site should work without a game CDN or third-party diagram service.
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
    await page.goto('items/4639.html');
    await expect(page.locator('.buff-fields')).toContainText('HQ');
    await page.goto('quests/65537.html');
    await expect(page.locator('.quest-graph-fallback')).toContainText('欢迎来到森林之都');
    await page.locator('.quest-graph-head a').click();
    await expect(page.locator('#q65537')).toHaveText('招募冒险者');
  });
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

test('quest graph and recipe shards resolve under the same mount', async ({ page, baseURL }) => {
  await page.goto('quests/page/2.html');
  await expect(page.locator('.results-toolbar #quest-catalog-status')).toContainText('第 2 /');
  await page.goto('quests/65537.html');
  const next = page.locator('.quest-node[href$="/65575.html"]').first();
  await expect(next).toHaveAttribute('href', new URL('quests/65575.html', baseURL).pathname);
  await next.click();
  await expect(page.locator('#quest-detail h1')).toHaveText('欢迎来到森林之都');
  await page.goto('items/1602.html');
  const panel = page.locator('db-recipe-panel[data-mode="ingredients"]');
  await panel.scrollIntoViewIfNeeded();
  await expect(panel.locator('section[id^="recipe-"]').first()).toBeVisible();
  await expect(panel.locator('a').first()).toHaveAttribute('href', new RegExp(new URL('items/', baseURL).pathname + '\\d+\\.html'));
});

test('editorial document includes static text and registers its own diagram element', async ({ page }) => {
  await page.goto('docs/renderer.html');
  await expect(page.locator('.docs-reader h1')).toHaveText('从物品到渲染资源');
  await expect.poll(() => page.locator('[notist-source]').first().evaluate(el => !!customElements.get(el.localName))).toBe(true);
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
