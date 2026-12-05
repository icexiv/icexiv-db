import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Opt-in on a host with a GPU, a compatible same-origin SDK and a real VFS.
// Replay the CDN bytes locally; exercise the actual worker/WASM and loadScene.
test('a combined-slot robe loads a real scene from B+Tree bytes', async ({ page }) => {
  test.setTimeout(90000);
  const root = resolve(process.env.GAME_ASSETS_DIR || 'cdn/assets');
  expect(existsSync(resolve(root, 'manifest.json')), 'local cdn/assets/manifest.json').toBe(true);
  const reads = new Set();
  await page.route('https://cdn.icexiv.top/assets/**', async route => {
    const rawPath = new URL(route.request().url()).pathname;
    const path = rawPath.replace(/^\/assets/, '');
    const headers = { 'Access-Control-Allow-Origin': '*' };
    const file = resolve(root, '.' + path);
    if (!/^\/(manifest\.json|(?:icons|index|blobs)\/[a-z0-9./]+)$/.test(path) || path.includes('..') || !existsSync(file)) {
      return route.fulfill({ status: 404, headers, body: 'missing asset' });
    }
    reads.add(path.split('/')[1]);
    await route.fulfill({ path: file, headers, contentType: path.endsWith('.json') ? 'application/json' : path.endsWith('.webp') ? 'image/webp' : 'application/octet-stream' });
  });
  await page.goto('items/708.html');
  const launch = page.getByRole('button', { name: '查看 3D 模型' });
  await expect(launch).toBeVisible();
  await page.evaluate(() => {
    const host = document.querySelector('#item-preview');
    const observer = new MutationObserver(() => {
      const shell = host.querySelector('icexiv-preview-shell');
      if (!shell) return;
      observer.disconnect();
      shell.shadowRoot.addEventListener('scenechange', e => {
        if (e.target.localName === 'icexiv-viewport') document.body.dataset.sceneReady = 'yes';
      });
    });
    observer.observe(host, { childList: true });
  });
  await launch.click();
  const outcome = await page.waitForFunction(() => document.body.dataset.sceneReady
    || document.querySelector('icexiv-preview-shell')?.shadowRoot.querySelector('.notice:not([hidden]) .notice-text')?.textContent.trim()
    || document.querySelector('#item-preview > [role=status]')?.textContent.trim(), undefined, { timeout: 65000 });
  expect(await outcome.jsonValue()).toBe('yes');
  for (const kind of ['manifest.json', 'index', 'blobs']) expect(reads.has(kind)).toBe(true);
});
