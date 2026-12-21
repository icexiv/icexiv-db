import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Real GPU/Vulkan WebGPU release gate.
// Exercises the actual worker/WASM pipeline, WebGPU shader compilation,
// render pipelines, and compositor output pixels on representative item types.
const STUDIO_BG = [0x25, 0x2c, 0x31];

const WEBGPU_CASES = [
  { route: 'items/30690.html', id: 30690, label: '寄叶五三式强袭军装（防具）', minNonBgRatio: 0.03 },
  { route: 'items/47470.html', id: 47470, label: '兽牧手斧（武器）', minNonBgRatio: 0.015 },
  { route: 'items/708.html', id: 708, label: '过期草布僧袍（连体防具）', minNonBgRatio: 0.03 },
  { route: 'items/6003.html', id: 6003, label: '宠物（companion）', minNonBgRatio: 0.02 },
  { route: 'items/10074.html', id: 10074, label: '迷你阿尔菲诺（宠物）', minNonBgRatio: 0.02 },
  { route: 'npcs/1000100.html', id: 1000100, label: '缪恩（NPC 成人人形）', buttonName: '查看 3D 外观', minNonBgRatio: 0.02 },
  { route: 'npcs/1003054.html', id: 1003054, label: '阿莉塞（腰挂书本）', buttonName: '查看 3D 外观', minNonBgRatio: 0.02 },
  { route: 'npcs/1007684.html', id: 1007684, label: '阿莉塞（NPC BodyType 4 少年骨骼）', buttonName: '查看 3D 外观', minNonBgRatio: 0.02 },
  { route: 'npcs/1000063.html', id: 1000063, label: '邮差莫古力（NPC 亚人 d1013）', buttonName: '查看 3D 外观', minNonBgRatio: 0.02 },
];

async function analyzeViewportCanvasPng(page, pngBuffer) {
  const b64 = pngBuffer.toString('base64');
  return page.evaluate(async ({ base64, bg }) => {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    bmp.close();

    // Crop core viewport region, excluding bottom camera HUD / hint bar and outer edges.
    const x0 = Math.floor(canvas.width * 0.08);
    const x1 = Math.ceil(canvas.width * 0.92);
    const y0 = Math.floor(canvas.height * 0.06);
    const y1 = Math.max(y0 + 1, Math.min(canvas.height - 64, Math.ceil(canvas.height * 0.82)));
    const w = Math.max(1, x1 - x0);
    const h = Math.max(1, y1 - y0);
    const { data } = ctx.getImageData(x0, y0, w, h);

    // Measure pixels clearly distinct from the studio gray background (#252c31).
    let nonBgCount = 0;
    let total = 0;
    let minLuma = 255;
    let maxLuma = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const dr = Math.abs(r - bg[0]);
      const dg = Math.abs(g - bg[1]);
      const db = Math.abs(b - bg[2]);
      const maxDiff = Math.max(dr, dg, db);
      const dist = Math.hypot(dr, dg, db);
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (luma < minLuma) minLuma = luma;
      if (luma > maxLuma) maxLuma = luma;
      if (maxDiff > 16 && dist > 22) nonBgCount++;
      total++;
    }
    return {
      width: canvas.width,
      height: canvas.height,
      crop: { x0, y0, w, h },
      total,
      nonBgCount,
      nonBgRatio: total > 0 ? nonBgCount / total : 0,
      lumaSpan: Math.round(maxLuma - minLuma),
    };
  }, { base64: b64, bg: STUDIO_BG });
}

test.describe('real WebGPU rendering gate', () => {
  for (const item of WEBGPU_CASES) {
    test(`#${item.id} ${item.label} renders real non-background pixels with 0 WebGPU errors`, async ({ page }) => {
      test.setTimeout(90000);
      const root = resolve(process.env.GAME_ASSETS_DIR || 'cdn/assets');
      expect(existsSync(resolve(root, 'manifest.json')), 'local cdn/assets/manifest.json').toBe(true);

      const pageErrors = [];
      const consoleErrors = [];
      page.on('pageerror', err => pageErrors.push(err?.message ?? String(err)));
      page.on('console', msg => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });

      // The production reverse proxy serves this script outside the SSR bundle.
      await page.route('**/_analytics/tracker.js', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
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
        await route.fulfill({
          path: file,
          headers,
          contentType: path.endsWith('.json')
            ? 'application/json'
            : path.endsWith('.webp')
              ? 'image/webp'
              : 'application/octet-stream',
        });
      });

      await page.goto(item.route);
      const launch = page.getByRole('button', { name: item.buttonName ?? '查看 3D 模型' });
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

      // Allow WebGPU swapchain frames and asynchronous Dawn validation callbacks to settle.
      await page.waitForTimeout(1000);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

      const shell = page.locator('icexiv-preview-shell');
      await expect(shell.locator('.load-pill')).toBeHidden();
      if (!item.allowNotice) await expect(shell.locator('.notice')).toBeHidden();
      await expect(shell.locator('.gpu-error-banner')).toBeHidden();

      if (item.id === 1003054 || item.id === 1007684) {
        const viewport = shell.locator('icexiv-viewport');
        const playback = () => viewport.evaluate(vp => ({
          transport: vp.sceneControls.transport,
          record: vp.sceneControls.animations['weapon:main']?.record,
          duration: vp.duration,
        }));
        const idle = { transport: 'wearer', record: 'cbnw_id0', duration: 6 };
        expect(await playback()).toEqual(idle);
        if (item.id === 1003054) {
          await viewport.evaluate(vp => vp.pause());
          const slider = shell.getByRole('slider', { name: '时间进度' });
          await slider.scrollIntoViewIfNeeded();
          const box = await slider.boundingBox();
          await page.mouse.move(box.x + box.width / 4, box.y + box.height / 2);
          await page.mouse.down();
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
          await page.mouse.up();
          expect(await viewport.evaluate(vp => vp.currentTime)).toBeCloseTo(3, 1);
          await viewport.evaluate(vp => vp.play());
          await expect.poll(() => viewport.evaluate(vp => vp.currentTime)).toBeGreaterThan(3.1);
          await shell.locator('[data-stance=drawn]').click();
          await expect.poll(playback, { timeout: 15000 }).toMatchObject({ transport: 'wearer', record: 'cbbw_id0' });
          expect((await playback()).duration).toBeGreaterThan(1);
          await shell.locator('[data-stance=stowed]').click();
          await expect.poll(playback, { timeout: 15000 }).toEqual(idle);
        }
      }

      const diag = await page.evaluate(async () => {
        const vp = document.querySelector('icexiv-preview-shell')?.shadowRoot?.querySelector('icexiv-viewport');
        return vp?.getDiagnostics?.() ?? null;
      });
      expect(diag, 'viewport diagnostics available').not.toBeNull();
      expect(diag.deviceLoss ?? null, 'no WebGPU device loss').toBeNull();
      expect(diag.gpu?.uncapturedErrors, `uncaptured WebGPU errors for #${item.id}`).toEqual([]);
      expect(diag.gpu?.panics ?? [], `WASM panics for #${item.id}`).toEqual([]);

      const canvas = shell.locator('icexiv-viewport canvas');
      await expect(canvas).toBeVisible();
      if (item.id === 1000063) {
        const viewport = shell.locator('icexiv-viewport');
        const camera = () => viewport.evaluate(vp => vp.getCamera());
        const initial = await camera();
        await viewport.evaluate(vp => vp.setCamera({pan: [0, 0], zoom: 1}));
        await canvas.press('Home');
        await expect.poll(camera).toEqual(initial);
      }
      const png = await canvas.screenshot({ type: 'png' });
      const stats = await analyzeViewportCanvasPng(page, png);
      console.log(`[webgpu] #${item.id} ${item.label}: ${(stats.nonBgRatio * 100).toFixed(2)}% non-bg (${stats.nonBgCount}/${stats.total}), lumaSpan=${stats.lumaSpan}`);

      expect(stats.nonBgRatio, `3D canvas for #${item.id} must render real model pixels, not blank #252c31`).toBeGreaterThanOrEqual(item.minNonBgRatio);
      expect(stats.lumaSpan, `3D canvas for #${item.id} should have real shading contrast`).toBeGreaterThan(24);
      expect(pageErrors, `pageerror for #${item.id}`).toEqual([]);
      expect(consoleErrors, `console.error for #${item.id}`).toEqual([]);
      for (const kind of ['manifest.json', 'index', 'blobs']) expect(reads.has(kind)).toBe(true);
    });
  }
});
