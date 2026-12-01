import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Opt-in on a host with a GPU, a compatible same-origin SDK and a real VFS.
// Replay the CDN bytes locally; exercise the actual worker/WASM and loadScene.
test('a combined-slot robe loads a real scene from B+Tree bytes', async ({ page }) => {
  test.setTimeout(90000);
  const root = resolve(process.env.GAME_ASSETS_DIR || 'game-assets');
  expect(existsSync(resolve(root, 'manifest.json')), 'local game-assets/manifest.json').toBe(true);
  const reads = new Set();
  await page.route('https://cdn.icexiv.top/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const headers = { 'Access-Control-Allow-Origin': '*' };
    const file = resolve(root, '.' + path);
    if (!/^\/(manifest\.json|(?:icons|index|blobs)\/[a-z0-9./]+)$/.test(path) || path.includes('..') || !existsSync(file)) {
      return route.fulfill({ status: 404, headers, body: 'missing asset' });
    }
    reads.add(path.split('/')[1]);
    await route.fulfill({ path: file, headers, contentType: path.endsWith('.json') ? 'application/json' : path.endsWith('.webp') ? 'image/webp' : 'application/octet-stream' });
  });
  await page.addInitScript(() => {
    document.addEventListener('scenechange', e => {
      if (e.target.localName === 'icexiv-viewport') document.body.dataset.sceneReady = 'yes';
    }, true);
  });
  await page.goto('items/708.html');
  await page.getByRole('button', { name: '查看 3D 模型' }).click();
  const outcome = await page.waitForFunction(() => document.body.dataset.sceneReady
    || document.querySelector('#item-preview > [role=status]')?.textContent.trim(), undefined, { timeout: 65000 });
  expect(await outcome.jsonValue()).toBe('yes');
  for (const kind of ['manifest.json', 'index', 'blobs']) expect(reads.has(kind)).toBe(true);
});
