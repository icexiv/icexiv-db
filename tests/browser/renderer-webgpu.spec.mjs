import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Real GPU/Vulkan WebGPU release gate.
// Exercises the actual worker/WASM pipeline, WebGPU shader compilation,
// render pipelines, and canvas output pixels on representative item types.
const STUDIO_BG = [0x25, 0x2c, 0x31];

const WEBGPU_CASES = [
  { route: 'items/30690.html', id: 30690, label: '寄叶五三式强袭军装（防具）', minNonBgRatio: 0.03 },
  { route: 'items/2900.html', id: 2900, label: '腾龙战盔（面罩）', minNonBgRatio: 0.02 },
  { route: 'items/43569.html', id: 43569, label: '小小海牛（毛绒）', minNonBgRatio: 0.02 },
  { route: 'items/47470.html', id: 47470, label: '兽牧手斧（武器）', minNonBgRatio: 0.015 },
  { route: 'items/708.html', id: 708, label: '过期草布僧袍（连体防具）', minNonBgRatio: 0.03 },
  { route: 'items/6003.html', id: 6003, label: '宠物（companion）', minNonBgRatio: 0.02 },
  { route: 'items/10074.html', id: 10074, label: '迷你阿尔菲诺（宠物）', minNonBgRatio: 0.02 },
  { route: 'npcs/1000100.html', id: 1000100, label: '缪恩（NPC 成人人形）', buttonName: '查看 3D 外观', minNonBgRatio: 0.02 },
  { route: 'npcs/1003054.html', id: 1003054, label: '阿莉塞（腰挂书本）', buttonName: '查看 3D 外观', minNonBgRatio: 0.02 },
  { route: 'npcs/1007684.html', id: 1007684, label: '阿莉塞（NPC BodyType 4 少年骨骼）', buttonName: '查看 3D 外观', minNonBgRatio: 0.02 },
  { route: 'npcs/1000063.html', id: 1000063, label: '邮差莫古力（NPC 亚人 d1013）', buttonName: '查看 3D 外观', minNonBgRatio: 0.02 },
];

// Headless Chromium on Vulkan can omit the OffscreenCanvas layer from CDP
// screenshots. Sample the actual presented canvas, including its alpha channel.
async function analyzeViewport(canvas) {
  return canvas.evaluate((source, bg) => {
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = 'rgb(' + bg.join(' ') + ')';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0);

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
    let brightness = 0;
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
      brightness += luma;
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
      brightness,
      nonBgRatio: total > 0 ? nonBgCount / total : 0,
      lumaSpan: Math.round(maxLuma - minLuma),
    };
  }, STUDIO_BG);
}

async function verifyVisor(shell, viewport, changed) {
  await viewport.evaluate(vp => {
    vp.addEventListener('scenechange', () => { vp.dataset.reloaded = 'yes'; });
  });
  const visor = shell.getByRole('button', {name: '切换面罩'});
  await visor.click();
  await expect(visor).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(changed).toBe(true);
  await expect(viewport).not.toHaveAttribute('data-reloaded', 'yes');
}

async function verifyAppearance(page, shell, viewport, changed) {
  const choose = (label, value) => shell.getByLabel(label, {exact: true}).selectOption(value);
  await expect(shell.getByText('切换面罩')).toBeHidden();
  await choose('湿身', '1');
  await expect.poll(changed).toBe(true);
  await choose('湿身', '0');
  await expect.poll(changed).toBe(false);
  await choose('战斗状态', 'frozen');
  await expect.poll(changed).toBe(true);
  await choose('战斗状态', '');
  await expect.poll(changed).toBe(false);
  await page.setViewportSize({width: 390, height: 844});
  const overflow = () => shell.locator('aside.inspector').evaluate(panel =>
    document.documentElement.scrollWidth > innerWidth || panel.scrollWidth > panel.clientWidth);
  expect(await overflow()).toBe(false);
  await shell.locator('[data-insp-tab=space]').click();
  await choose('输出', 'gameSqrtUnorm');
  await expect(shell.getByRole('slider', {name: 'Gamma'})).toHaveValue('50');
  await choose('环境反射', 'retailStudio');
  await expect(shell.getByLabel('环境反射')).toBeEnabled();
  const probe = await viewport.evaluate(vp => vp.getSceneEnvironment().probe.mode);
  expect(probe).toBe('retailStudio');
  await expect(shell.getByLabel('环境反射')).toHaveValue('retailStudio');
  await expect(shell.locator('.load-pill')).toBeHidden();
  await choose('画质', 'medium');
  await expect(shell.getByLabel('抗锯齿', {exact: true})).toHaveValue('1');
  await expect(shell.getByLabel('抗锯齿', {exact: true}).locator('option[value="4"]')).toBeDisabled();
  await choose('环境遮蔽', 'gtao');
  await choose('抗锯齿', 'taa');
  await expect.poll(() => viewport.evaluate(async vp => (await vp.getDiagnostics()).gpu))
    .toMatchObject({effectiveTier: 'medium', effectiveSamples: 1});
  expect(await viewport.evaluate(vp => vp.frameOptions)).toMatchObject({
    wetness: 0, qualityTier: 'medium', outputColorMode: 'gameSqrtUnorm', gammaSlider: 50, aoMode: 'gtao',
  });
  expect(await overflow()).toBe(false);
  await choose('画质', 'auto');
  await expect.poll(() => viewport.evaluate(async vp => (await vp.getDiagnostics()).gpu))
    .toMatchObject({effectiveTier: 'high', effectiveSamples: 1});
  await choose('环境遮蔽', 'ssao');
  await choose('抗锯齿', '4');
  await shell.locator('.inspector-toggle').click();
  expect(await overflow()).toBe(false);
  await expect.poll(() => viewport.evaluate(async vp => (await vp.getDiagnostics()).gpu.effectiveSamples)).toBe(4);
  await expect(shell.locator('.notice')).toBeHidden();
}

test.describe('real WebGPU rendering gate', () => {
  for (const item of WEBGPU_CASES) {
    test(`#${item.id} ${item.label} renders real non-background pixels with 0 WebGPU errors`, async ({ page }) => {
      test.setTimeout(90000);
      const root = resolve(process.env.GAME_ASSETS_DIR || 'cdn/assets');
      const useLocalAssets = existsSync(resolve(root, 'manifest.json'));

      const pageErrors = [];
      const consoleErrors = [];
      page.on('pageerror', err => pageErrors.push(err?.message ?? String(err)));
      page.on('console', msg => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });

      // The production reverse proxy serves this script outside the SSR bundle.
      await page.route('**/_analytics/tracker.js', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
      const reads = new Set();
      if (useLocalAssets) {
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
      } else {
        page.on('response', res => {
          if (res.url().startsWith('https://cdn.icexiv.top/assets/') && res.ok()) {
            const path = new URL(res.url()).pathname.replace(/^\/assets\//, '');
            reads.add(path.split('/')[0]);
          }
        });
      }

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

      const adapterInfo = await page.evaluate(async () => {
        const adapter = await navigator.gpu.requestAdapter({powerPreference: 'high-performance'});
        const {vendor, architecture, isFallbackAdapter} = adapter.info;
        return {vendor, architecture, isFallbackAdapter};
      });
      console.log('[webgpu] adapterInfo', adapterInfo);
      expect(adapterInfo.isFallbackAdapter).toBe(false);
      const canvas = shell.locator('icexiv-viewport canvas');
      await expect(canvas).toBeVisible();
      if (item.id === 1000063) {
        const viewport = shell.locator('icexiv-viewport');
        const camera = () => viewport.evaluate(vp => vp.getCamera());
        const initial = await camera();
        await viewport.evaluate(vp => vp.setCamera({pan: [0, 0], zoom: 1}));
        await canvas.press('Home');
        await expect.poll(camera).toEqual(initial);
        await page.waitForTimeout(300);
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      }
      const stats = await analyzeViewport(canvas);
      console.log(`[webgpu] #${item.id} ${item.label}: ${(stats.nonBgRatio * 100).toFixed(2)}% non-bg (${stats.nonBgCount}/${stats.total}), lumaSpan=${stats.lumaSpan}`);

      expect(stats.nonBgRatio, `3D canvas for #${item.id} must render real model pixels, not blank #252c31`).toBeGreaterThanOrEqual(item.minNonBgRatio);
      expect(stats.lumaSpan, `3D canvas for #${item.id} should have real shading contrast`).toBeGreaterThan(24);
      const changed = async () => (await analyzeViewport(canvas)).brightness !== stats.brightness;
      const viewport = shell.locator('icexiv-viewport');
      if (item.id === 2900) await verifyVisor(shell, viewport, changed);
      if (item.id === 30690) await verifyAppearance(page, shell, viewport, changed);

      const diag = await viewport.evaluate(vp => vp.getDiagnostics());
      expect(diag, 'viewport diagnostics available').not.toBeNull();
      expect(diag.deviceLoss ?? null, 'no WebGPU device loss').toBeNull();
      expect(diag.gpu?.uncapturedErrors, `uncaptured WebGPU errors for #${item.id}`).toEqual([]);
      expect(diag.gpu?.panics ?? [], `WASM panics for #${item.id}`).toEqual([]);

      expect(pageErrors, `pageerror for #${item.id}`).toEqual([]);
      expect(consoleErrors, `console.error for #${item.id}`).toEqual([]);
      for (const kind of ['manifest.json', 'index', 'blobs']) expect(reads.has(kind)).toBe(true);
    });
  }
});

test.describe('real WebGPU wardrobe phase 1 gate', () => {
  async function setupAssetsRoute(page) {
    const root = resolve(process.env.GAME_ASSETS_DIR || 'cdn/assets');
    const useLocalAssets = existsSync(resolve(root, 'manifest.json'));
    await page.route('**/_analytics/tracker.js', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
    if (useLocalAssets) {
      await page.route('https://cdn.icexiv.top/assets/**', async route => {
        const rawPath = new URL(route.request().url()).pathname;
        const path = rawPath.replace(/^\/assets/, '');
        const headers = { 'Access-Control-Allow-Origin': '*' };
        const file = resolve(root, '.' + path);
        if (!/^\/(manifest\.json|(?:icons|index|blobs)\/[a-z0-9./]+)$/.test(path) || path.includes('..') || !existsSync(file)) {
          return route.fulfill({ status: 404, headers, body: 'missing asset' });
        }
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
    }
  }

  async function waitNextScene(page, actionFn, timeout = 65000) {
    const before = await page.evaluate(() => Number(document.body.dataset.sceneCount || '0'));
    await actionFn();
    await page.waitForFunction(prev => Number(document.body.dataset.sceneCount || '0') > prev, before, { timeout });
    await page.waitForTimeout(600);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  }

  async function openPreviewAndWatch(page, routePath) {
    await page.goto(routePath);
    const launch = page.getByRole('button', { name: '查看 3D 模型' });
    await expect(launch).toBeVisible();
    await page.evaluate(() => {
      document.body.dataset.sceneCount = '0';
      const host = document.querySelector('#item-preview');
      const observer = new MutationObserver(() => {
        const shell = host.querySelector('icexiv-preview-shell');
        if (!shell) return;
        observer.disconnect();
        shell.shadowRoot.addEventListener('scenechange', e => {
          if (e.target.localName === 'icexiv-viewport') {
            document.body.dataset.sceneCount = String(Number(document.body.dataset.sceneCount || '0') + 1);
          }
        });
      });
      observer.observe(host, { childList: true });
    });
    await waitNextScene(page, () => launch.click());
    return page.locator('icexiv-preview-shell');
  }

  async function assertCleanGpu(shell, pageErrors, consoleErrors, label) {
    const viewport = shell.locator('icexiv-viewport');
    const diag = await viewport.evaluate(vp => vp.getDiagnostics());
    expect(diag, `${label}: diagnostics`).not.toBeNull();
    expect(diag.deviceLoss ?? null, `${label}: deviceLoss`).toBeNull();
    expect(diag.gpu?.uncapturedErrors ?? [], `${label}: uncapturedErrors`).toEqual([]);
    expect(diag.gpu?.panics ?? [], `${label}: panics`).toEqual([]);
    expect(pageErrors, `${label}: pageErrors`).toEqual([]);
    expect(consoleErrors, `${label}: consoleErrors`).toEqual([]);
    return diag;
  }

  const verifyDir = process.env.WARDROBE_VERIFY_DIR ? resolve(process.env.WARDROBE_VERIFY_DIR) : null;
  function saveArtifact(name, bufOrText) {
    if (!verifyDir) return;
    mkdirSync(verifyDir, { recursive: true });
    writeFileSync(resolve(verifyDir, name), bufOrText);
  }

  test('#30690 full 5-piece set + #30685 swap + per-slot dye + back cam + transparent PNG + mobile zero overflow', async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupAssetsRoute(page);
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', err => pageErrors.push(err?.message ?? String(err)));
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

    const shell = await openPreviewAndWatch(page, 'items/30690.html');
    const canvas = shell.locator('icexiv-viewport canvas');
    const viewport = shell.locator('icexiv-viewport');

    // Switch to full 5-piece set
    const setBtn = shell.locator('.mode-seg [data-mode="set"]');
    await expect(setBtn).toHaveText('整套 (5)');
    await waitNextScene(page, () => setBtn.click());
    const setStats = await analyzeViewport(canvas);
    expect(setStats.nonBgRatio).toBeGreaterThanOrEqual(0.03);
    expect(setStats.lumaSpan).toBeGreaterThan(24);
    if (verifyDir) {
      await shell.screenshot({ path: resolve(verifyDir, 'desktop-30690-set.png') });
      const rawPng = await viewport.evaluate(async vp => {
        const blob = await vp.captureScreenshot({ type: 'image/png' });
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      });
      saveArtifact('canvas-30690-set.png', Buffer.from(rawPng));
    }

    // Swap #30690 -> #30685 (same-model color variant)
    const swapBtn = shell.locator('.wd-cand[data-cand-id="30685"]');
    await expect(swapBtn).toBeVisible();
    await waitNextScene(page, () => swapBtn.click());
    await expect(shell.locator('.wd-active-name')).toHaveText('寄叶五三式制敌军装');
    const swapStats = await analyzeViewport(canvas);
    expect(swapStats.nonBgRatio).toBeGreaterThanOrEqual(0.03);

    // Per-slot dye on body only (v0.7.0 hot-stain updates in place without emitting scenechange)
    const sceneCountBeforeDye = await page.evaluate(() => Number(document.body.dataset.sceneCount || '0'));
    const swatch = shell.locator('.swatch-grid .swatch:not(.original)').nth(2);
    await swatch.click();
    await expect.poll(async () => (await analyzeViewport(canvas)).brightness, { timeout: 15000 }).not.toBe(swapStats.brightness);
    const dyedStats = await analyzeViewport(canvas);
    expect(dyedStats.nonBgRatio).toBeGreaterThanOrEqual(0.03);
    expect(await page.evaluate(() => Number(document.body.dataset.sceneCount || '0'))).toBe(sceneCountBeforeDye);

    // Back camera preset
    await shell.locator('.cam-hud [data-preset="back"]').click();
    await page.waitForTimeout(300);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const backStats = await analyzeViewport(canvas);
    expect(backStats.nonBgRatio).toBeGreaterThanOrEqual(0.03);
    expect(backStats.brightness).not.toBe(dyedStats.brightness);

    // Transparent PNG export proof (verify PNG magic bytes + transparent corner pixels)
    const transProof = await viewport.evaluate(async vp => {
      const blob = await vp.captureScreenshot({ type: 'image/png', background: 'transparent' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const bmp = await createImageBitmap(blob);
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const px = ctx.getImageData(0, 0, c.width, c.height).data;
      let transparentPx = 0;
      let opaquePx = 0;
      for (let i = 3; i < px.length; i += 4) {
        if (px[i] === 0) transparentPx++;
        else if (px[i] > 200) opaquePx++;
      }
      return {
        bytes: Array.from(bytes),
        magicPng: bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47,
        width: bmp.width,
        height: bmp.height,
        transparentPx,
        opaquePx,
      };
    });
    expect(transProof.magicPng).toBe(true);
    expect(transProof.transparentPx).toBeGreaterThan(1000);
    expect(transProof.opaquePx).toBeGreaterThan(1000);
    if (verifyDir) {
      saveArtifact('canvas-30690-back-transparent.png', Buffer.from(transProof.bytes));
    }

    // Mobile 390x844 layout & zero overflow check (verify dynamic resize + genuine mobile viewport render)
    await page.setViewportSize({ width: 390, height: 844 });
    await shell.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const mobileOverflow = await shell.evaluate(el => {
      const insp = el.shadowRoot.querySelector('aside.inspector');
      return {
        doc: document.documentElement.scrollWidth > window.innerWidth,
        insp: insp.scrollWidth > insp.clientWidth,
      };
    });
    expect(mobileOverflow).toEqual({ doc: false, insp: false });

    // Open fresh 390x844 mobile page so Chromium Vulkan allocates native mobile surface without resize artifacts
    const mobilePage = await page.context().newPage();
    await mobilePage.setViewportSize({ width: 390, height: 844 });
    await setupAssetsRoute(mobilePage);
    const mobilePageErrors = [];
    const mobileConsoleErrors = [];
    mobilePage.on('pageerror', err => mobilePageErrors.push(err?.message ?? String(err)));
    mobilePage.on('console', msg => { if (msg.type() === 'error') mobileConsoleErrors.push(msg.text()); });

    const mobileShell = await openPreviewAndWatch(mobilePage, 'items/30690.html');
    await expect(mobileShell.locator('.mode-seg [data-mode="set"]')).toHaveText('整套 (5)');
    await waitNextScene(mobilePage, () => mobileShell.locator('.mode-seg [data-mode="set"]').click());
    await mobileShell.scrollIntoViewIfNeeded();
    await mobilePage.waitForTimeout(300);
    await mobilePage.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

    const mobileCanvas = mobileShell.locator('icexiv-viewport canvas');
    const mobileViewport = mobileShell.locator('icexiv-viewport');
    const mobileCanvasStats = await analyzeViewport(mobileCanvas);
    expect(mobileCanvasStats.nonBgRatio).toBeGreaterThanOrEqual(0.03);
    expect(mobileCanvasStats.lumaSpan).toBeGreaterThan(24);

    // Assert every mobile region is visible, non-zero height, and inside viewport/inspector bounds
    await expect(mobileShell.locator('.mobile-slot-strip')).toBeVisible();
    await expect(mobileShell.locator('.wd-grid')).toBeHidden();
    await expect(mobileShell.locator('.wd-active-name')).toBeVisible();
    await expect(mobileShell.locator('.wd-cand[data-cand-id="30685"]')).toBeVisible();
    await expect(mobileShell.locator('.swatch-grid').first()).toBeVisible();
    const mobileCheck = await mobileShell.evaluate(el => {
      const sr = el.shadowRoot;
      const stage = sr.querySelector('.stage').getBoundingClientRect();
      const vp = sr.querySelector('icexiv-viewport').getBoundingClientRect();
      const insp = sr.querySelector('aside.inspector');
      const inspRect = insp.getBoundingClientRect();
      const activeRect = sr.querySelector('.wd-active-name').getBoundingClientRect();
      const candRect = sr.querySelector('.wd-cand[data-cand-id="30685"]').getBoundingClientRect();
      const swatchRect = sr.querySelector('.swatch-grid').getBoundingClientRect();
      const camBtns = [...sr.querySelectorAll('.cam-hud button')]
        .filter(b => getComputedStyle(b).display !== 'none' && !b.hidden)
        .map(b => ({ text: b.innerText.trim(), h: b.getBoundingClientRect().height }));
      return {
        docOverflow: document.documentElement.scrollWidth > window.innerWidth,
        inspOverflow: insp.scrollWidth > insp.clientWidth,
        stageHeight: Math.round(stage.height),
        vpHeight: Math.round(vp.height),
        camBtns,
        activeH: activeRect.height,
        candH: candRect.height,
        swatchH: swatchRect.height,
        activeVisibleInInsp: activeRect.top >= inspRect.top && activeRect.bottom <= inspRect.bottom,
        candVisibleInInsp: candRect.top >= inspRect.top && candRect.bottom <= inspRect.bottom,
      };
    });
    expect(mobileCheck.docOverflow).toBe(false);
    expect(mobileCheck.inspOverflow).toBe(false);
    expect(Math.abs(mobileCheck.stageHeight - mobileCheck.vpHeight)).toBeLessThanOrEqual(1);
    expect(mobileCheck.camBtns.map(b => b.text)).toEqual(['全身', '头', '背', '↺']);
    for (const b of mobileCheck.camBtns) expect(b.h).toBeGreaterThan(0);
    expect(mobileCheck.activeH).toBeGreaterThan(0);
    expect(mobileCheck.candH).toBeGreaterThan(0);
    expect(mobileCheck.swatchH).toBeGreaterThan(0);
    expect(mobileCheck.activeVisibleInInsp).toBe(true);
    expect(mobileCheck.candVisibleInInsp).toBe(true);

    if (verifyDir) {
      await mobileShell.screenshot({ path: resolve(verifyDir, 'mobile-30690-set.png') });
      const mobileRawPng = await mobileViewport.evaluate(async vp => {
        const blob = await vp.captureScreenshot({ type: 'image/png' });
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      });
      saveArtifact('canvas-30690-mobile.png', Buffer.from(mobileRawPng));
      saveArtifact('readback-30690.json', JSON.stringify({
        setStats,
        swapStats,
        dyedStats,
        backStats,
        mobileCanvasStats,
        mobileCheck,
        transparentPng: {
          width: transProof.width,
          height: transProof.height,
          transparentPx: transProof.transparentPx,
          opaquePx: transProof.opaquePx,
        },
        mobileOverflow,
      }, null, 2));
    }

    await assertCleanGpu(mobileShell, mobilePageErrors, mobileConsoleErrors, '#30690 mobile wardrobe');
    await mobilePage.close();
    await assertCleanGpu(shell, pageErrors, consoleErrors, '#30690 wardrobe');
  });

  test('#2900 gap-fills #3223 5-piece set + swaps #8406 dual-dye + /visor works', async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupAssetsRoute(page);
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', err => pageErrors.push(err?.message ?? String(err)));
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

    const shell = await openPreviewAndWatch(page, 'items/2900.html');
    const canvas = shell.locator('icexiv-viewport canvas');
    const viewport = shell.locator('icexiv-viewport');

    await expect(shell.locator('.mode-seg [data-mode="set"]')).toHaveText('整套 (5)');
    await waitNextScene(page, () => shell.locator('.mode-seg [data-mode="set"]').click());
    await expect(shell.locator('.wd-slot[data-slot="body"]')).toHaveAttribute('aria-label', /腾龙战铠/);
    const setStats = await analyzeViewport(canvas);
    expect(setStats.nonBgRatio).toBeGreaterThanOrEqual(0.03);

    // Swap head to dual-dye #8406 改良型腾龙战盔
    const dualBtn = shell.locator('.wd-cand[data-cand-id="8406"]');
    await expect(dualBtn).toContainText('可双染');
    await waitNextScene(page, () => dualBtn.click());
    await expect(shell.locator('.dye-slot')).toHaveCount(2);

    // Visor toggle still works after swapping to #8406
    const beforeVisor = await analyzeViewport(canvas);
    await shell.locator('[data-insp-tab="model"]').click();
    const visorBtn = shell.getByRole('button', { name: '切换面罩' });
    await expect(visorBtn).toBeVisible();
    await visorBtn.click();
    await expect(visorBtn).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(300);
    const afterVisor = await analyzeViewport(canvas);
    expect(afterVisor.brightness).not.toBe(beforeVisor.brightness);

    if (verifyDir) {
      await shell.screenshot({ path: resolve(verifyDir, 'desktop-2900-set-8406.png') });
      const rawPng = await viewport.evaluate(async vp => {
        const blob = await vp.captureScreenshot({ type: 'image/png' });
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      });
      saveArtifact('canvas-2900-set-8406.png', Buffer.from(rawPng));
      saveArtifact('readback-2900.json', JSON.stringify({ setStats, beforeVisor, afterVisor }, null, 2));
    }

    await assertCleanGpu(shell, pageErrors, consoleErrors, '#2900 wardrobe');
  });

  test('#42773 weapon series switches to another job weapon with drawn pose', async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupAssetsRoute(page);
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', err => pageErrors.push(err?.message ?? String(err)));
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

    const shell = await openPreviewAndWatch(page, 'items/42773.html');
    const canvas = shell.locator('icexiv-viewport canvas');
    const viewport = shell.locator('icexiv-viewport');

    await waitNextScene(page, () => shell.locator('.mode-seg [data-mode="tryon"]').click());
    await expect(shell.locator('[data-insp-tab="wardrobe"]')).toHaveAttribute('aria-selected', 'true');
    const swordStats = await analyzeViewport(canvas);
    expect(swordStats.nonBgRatio).toBeGreaterThanOrEqual(0.02);

    // Weapon page has no armor set: "整套穿上" button must be hidden
    await expect(shell.locator('[data-wardrobe-action="wear-set"]')).toHaveCount(0);

    // Switch to another job weapon in the same series (#42775 艳翼巨斧)
    const axeBtn = shell.locator('.wd-cand[data-cand-id="42775"]');
    await expect(axeBtn).toBeVisible();
    await waitNextScene(page, () => axeBtn.click());
    await expect(shell.locator('.wd-active-name')).toHaveText('艳翼巨斧');
    await expect(shell.locator('.pose-hud [data-stance="drawn"]')).toHaveAttribute('aria-pressed', 'true');
    const axeStats = await analyzeViewport(canvas);
    expect(axeStats.nonBgRatio).toBeGreaterThanOrEqual(0.02);
    expect(axeStats.brightness).not.toBe(swordStats.brightness);

    if (verifyDir) {
      await shell.screenshot({ path: resolve(verifyDir, 'desktop-42773-to-42775.png') });
      const rawPng = await viewport.evaluate(async vp => {
        const blob = await vp.captureScreenshot({ type: 'image/png' });
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      });
      saveArtifact('canvas-42775-drawn.png', Buffer.from(rawPng));
      saveArtifact('readback-42773.json', JSON.stringify({ swordStats, axeStats }, null, 2));
    }

    await assertCleanGpu(shell, pageErrors, consoleErrors, '#42773 weapon series');
  });

  test('#44650 4-piece winter set equips cleanly with empty hands slot', async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupAssetsRoute(page);
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', err => pageErrors.push(err?.message ?? String(err)));
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

    const shell = await openPreviewAndWatch(page, 'items/44650.html');
    const canvas = shell.locator('icexiv-viewport canvas');
    const viewport = shell.locator('icexiv-viewport');

    await expect(shell.locator('.mode-seg [data-mode="set"]')).toHaveText('整套 (4)');
    await waitNextScene(page, () => shell.locator('.mode-seg [data-mode="set"]').click());
    await expect(shell.locator('.wd-slot[data-slot="hands"]')).toHaveAttribute('aria-label', /空/);
    const setStats = await analyzeViewport(canvas);
    expect(setStats.nonBgRatio).toBeGreaterThanOrEqual(0.03);
    expect(setStats.lumaSpan).toBeGreaterThan(24);

    if (verifyDir) {
      await shell.screenshot({ path: resolve(verifyDir, 'desktop-44650-set.png') });
      const rawPng = await viewport.evaluate(async vp => {
        const blob = await vp.captureScreenshot({ type: 'image/png' });
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      });
      saveArtifact('canvas-44650-set.png', Buffer.from(rawPng));
      saveArtifact('readback-44650.json', JSON.stringify({ setStats }, null, 2));
    }

    await assertCleanGpu(shell, pageErrors, consoleErrors, '#44650 winter set');
  });
});

test.describe('singleton WebGPU cross-page soft navigation gate', () => {
  test('Item A -> Quest Workspace park -> Item B -> NPC -> Emote reuses one WASM/WebGPU singleton across all stations', async ({ page }) => {
    test.setTimeout(180000);
    await page.setViewportSize({ width: 1280, height: 800 });

    const root = resolve(process.env.GAME_ASSETS_DIR || 'cdn/assets');
    const useLocalAssets = existsSync(resolve(root, 'manifest.json'));
    const shotsDir = process.env.SINGLETON_SHOTS_DIR || '';
    if (shotsDir) mkdirSync(shotsDir, { recursive: true });

    const pageErrors = [];
    const consoleErrors = [];
    let wasmInitCount = 0;
    let station1WasmInitCount = 0;
    page.on('pageerror', err => pageErrors.push(err?.message ?? String(err)));
    page.on('console', msg => {
      const text = msg.text();
      if (msg.type() === 'error') consoleErrors.push(text);
      if (text.includes('[icexiv-worker] init WASM:')) wasmInitCount++;
    });

    await page.route('**/_analytics/tracker.js', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
    if (useLocalAssets) {
      await page.route('https://cdn.icexiv.top/assets/**', async route => {
        const rawPath = new URL(route.request().url()).pathname;
        const rel = rawPath.replace(/^\/assets/, '');
        const headers = { 'Access-Control-Allow-Origin': '*' };
        const file = resolve(root, '.' + rel);
        if (!/^\/(manifest\.json|(?:icons|index|blobs)\/[a-z0-9./]+)$/.test(rel) || rel.includes('..') || !existsSync(file)) {
          return route.fulfill({ status: 404, headers, body: 'missing asset' });
        }
        await route.fulfill({
          path: file,
          headers,
          contentType: rel.endsWith('.json') ? 'application/json' : rel.endsWith('.webp') ? 'image/webp' : 'application/octet-stream',
        });
      });
    }

    const waitAndVerifyStation = async (label, buttonName, minNonBgRatio, { isFirst = false } = {}) => {
      const launch = page.getByRole('button', { name: buttonName });
      await expect(launch).toBeVisible();

      if (isFirst) {
        await page.evaluate(() => {
          window.__stationReady = false;
          const host = document.querySelector('#item-preview');
          const observer = new MutationObserver(() => {
            const shell = host?.querySelector('icexiv-preview-shell');
            if (!shell?.shadowRoot) return;
            observer.disconnect();
            shell.shadowRoot.addEventListener('scenechange', e => {
              if (e.target.localName === 'icexiv-viewport') window.__stationReady = true;
            }, { once: true });
          });
          if (host) observer.observe(host, { childList: true });
        });
      } else {
        await page.evaluate(() => {
          window.__stationReady = false;
          window.__vp0?.addEventListener('scenechange', () => { window.__stationReady = true; }, { once: true });
        });
      }

      await launch.click();
      await page.waitForFunction(() => window.__stationReady === true
        || Boolean(document.querySelector('icexiv-preview-shell')?.shadowRoot?.querySelector('.notice:not([hidden]) .notice-text')?.textContent?.trim()),
        undefined, { timeout: 65000 });
      expect(await page.evaluate(() => window.__stationReady)).toBe(true);

      await page.waitForTimeout(800);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

      const shell = page.locator('icexiv-preview-shell');
      await expect(shell.locator('.load-pill')).toBeHidden();
      await expect(shell.locator('.gpu-error-banner')).toBeHidden();

      const identity = await page.evaluate(first => {
        const vp = document.querySelector('icexiv-preview-shell')?.shadowRoot?.querySelector('icexiv-viewport') ?? null;
        if (first) window.__vp0 = vp;
        return {
          hasVp: Boolean(vp),
          sameInstance: first ? Boolean(vp) : Object.is(window.__vp0, vp),
          hidden: vp?.hidden ?? null,
          epoch: window.__spaEpoch,
        };
      }, isFirst);
      expect(identity.hasVp, `${label}: viewport exists`).toBe(true);
      expect(identity.sameInstance, `${label}: Object.is(vp0, currentVp)`).toBe(true);
      expect(identity.hidden, `${label}: viewport visible`).toBe(false);
      expect(identity.epoch, `${label}: SPA epoch unchanged`).toBe('webgpu-singleton');

      const canvas = shell.locator('icexiv-viewport canvas');
      await expect(canvas).toBeVisible();
      const stats = await analyzeViewport(canvas);
      console.log(`[singleton-webgpu] ${label}`, { wasmInitCount, nonBgRatio: Number(stats.nonBgRatio.toFixed(4)), lumaSpan: stats.lumaSpan });
      expect(stats.nonBgRatio, `${label}: nonBgRatio`).toBeGreaterThanOrEqual(minNonBgRatio);
      expect(stats.lumaSpan, `${label}: lumaSpan`).toBeGreaterThan(24);

      const diag = await shell.locator('icexiv-viewport').evaluate(vp => vp.getDiagnostics());
      const viewportWasmInits = (diag.logs ?? []).filter(entry => String(entry?.message ?? '').includes('[icexiv-worker] init WASM:')).length;
      expect(diag.keepAlive, `${label}: v0.7.0 native keepAlive`).toBe(true);
      expect(diag.deviceLoss, `${label}: deviceLoss`).toBeNull();
      expect(diag.gpu?.uncapturedErrors ?? [], `${label}: uncapturedErrors`).toEqual([]);
      expect(diag.panics ?? [], `${label}: panics`).toEqual([]);
      expect(viewportWasmInits, `${label}: viewport worker init WASM strictly 1`).toBe(1);
      if (isFirst) {
        expect(wasmInitCount, `${label}: initial console WASM inits (probe + viewport worker)`).toBeLessThanOrEqual(2);
        station1WasmInitCount = wasmInitCount;
      } else {
        expect(wasmInitCount, `${label}: zero additional WASM inits after Station 1`).toBe(station1WasmInitCount);
      }
      return { shell, stats, diag, viewportWasmInits };
    };

    const softNavViaLookup = async (queryText, hrefPart) => {
      const input = page.locator('#lookup-query');
      await input.click();
      await input.fill(queryText);
      const link = page.locator(`#lookup-results a[href*="${hrefPart}"]`).first();
      await expect(link).toBeVisible({ timeout: 15000 });
      await link.click();
    };

    // Station 1: Item A (#30690)
    await page.goto('items/30690.html');
    await page.evaluate(() => { window.__spaEpoch = 'webgpu-singleton'; });
    await waitAndVerifyStation('Station 1 Item #30690', '查看 3D 模型', 0.03, { isFirst: true });

    // Station 2: Soft-navigate to Quest Workspace -> viewport parks hidden + paused
    await page.locator('nav.primary-nav a[title="任务星图与目录"]').click();
    await expect(page).toHaveURL(/\/quests\/index\.html/);
    await expect(page.locator('#quest-workspace')).toHaveAttribute('data-ready', 'true');
    await page.waitForTimeout(500);
    const parked = await page.evaluate(() => {
      const vp = document.querySelector('#icexiv-viewport-park icexiv-viewport');
      return {
        epoch: window.__spaEpoch,
        parkedInHost: Boolean(vp),
        sameInstance: Object.is(window.__vp0, vp),
        hidden: vp?.hidden ?? null,
        paused: vp?.paused ?? null,
        shellCount: document.querySelectorAll('icexiv-preview-shell').length,
      };
    });
    console.log('[singleton-webgpu] Station 2 Quest Workspace park', { wasmInitCount, ...parked });
    expect(parked).toEqual({
      epoch: 'webgpu-singleton',
      parkedInHost: true,
      sameInstance: true,
      hidden: true,
      paused: true,
      shellCount: 0,
    });
    expect(wasmInitCount).toBe(station1WasmInitCount);
    if (shotsDir) {
      await page.screenshot({ path: resolve(shotsDir, '01-parked-quest-workspace.png') });
    }

    // Station 3: Soft-navigate to Item B (#47470 兽牧手斧)
    await softNavViaLookup('47470', 'items/47470.html');
    await expect(page).toHaveURL(/\/items\/47470\.html/);
    await expect(page.locator('h1')).toContainText('兽牧手斧');
    await waitAndVerifyStation('Station 3 Item #47470', '查看 3D 模型', 0.015);

    // Station 4: Soft-navigate to NPC (#1000100 缪恩)
    await softNavViaLookup('1000100', 'npcs/1000100.html');
    await expect(page).toHaveURL(/\/npcs\/1000100\.html/);
    await expect(page.locator('h1')).toContainText('缪恩');
    const npcStation = await waitAndVerifyStation('Station 4 NPC #1000100', '查看 3D 外观', 0.02);
    if (shotsDir) {
      const rawPng = await npcStation.shell.locator('icexiv-viewport').evaluate(async vp => {
        const blob = await vp.captureScreenshot({ type: 'image/png' });
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      });
      writeFileSync(resolve(shotsDir, '02-reused-singleton-npc-1000100.png'), Buffer.from(rawPng));
    }

    // Station 5: Soft-navigate to Emote (#50 坐下)
    await softNavViaLookup('/sit', 'emotes/50.html');
    await expect(page).toHaveURL(/\/emotes\/50\.html/);
    await expect(page.locator('h1')).toContainText('坐下');
    await waitAndVerifyStation('Station 5 Emote #50', '查看动作', 0.015);

    expect(wasmInitCount).toBe(station1WasmInitCount);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('v0.7.0 incremental hot-stain, single-slot hot-swap, head+facewear co-equip, and dual rings (rir+ril)', async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1280, height: 800 });

    const root = resolve(process.env.GAME_ASSETS_DIR || 'cdn/assets');
    const useLocalAssets = existsSync(resolve(root, 'manifest.json'));
    const pageErrors = [];
    const consoleErrors = [];
    const hotLogs = [];
    page.on('pageerror', err => pageErrors.push(err?.message ?? String(err)));
    page.on('console', msg => {
      const text = msg.text();
      if (msg.type() === 'error') consoleErrors.push(text);
      if (text.includes('[icexiv-preview] hot-')) hotLogs.push(text);
    });

    await page.route('**/_analytics/tracker.js', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
    if (useLocalAssets) {
      await page.route('https://cdn.icexiv.top/assets/**', async route => {
        const rawPath = new URL(route.request().url()).pathname;
        const rel = rawPath.replace(/^\/assets/, '');
        const headers = { 'Access-Control-Allow-Origin': '*' };
        const file = resolve(root, '.' + rel);
        if (!/^\/(manifest\.json|(?:icons|index|blobs)\/[a-z0-9./]+)$/.test(rel) || rel.includes('..') || !existsSync(file)) {
          return route.fulfill({ status: 404, headers, body: 'missing asset' });
        }
        await route.fulfill({
          path: file,
          headers,
          contentType: rel.endsWith('.json') ? 'application/json' : rel.endsWith('.webp') ? 'image/webp' : 'application/octet-stream',
        });
      });
    }

    await page.goto('items/30690.html');
    await page.getByRole('button', { name: '查看 3D 模型' }).click();
    const shell = page.locator('icexiv-preview-shell');
    await expect(shell.locator('.mode-seg [data-mode="set"]')).toBeVisible({ timeout: 65000 });
    await shell.locator('.mode-seg [data-mode="set"]').click();
    await expect(shell.locator('.load-pill')).toBeHidden({ timeout: 65000 });
    await page.waitForTimeout(600);

    // Spy on viewport.loadScene, setEquipmentStain, and setActorEquipmentSlot
    await shell.locator('icexiv-viewport').evaluate(vp => {
      window.__v07Spy = { loadScene: 0, stain: [], slot: [] };
      const origLoad = vp.loadScene.bind(vp);
      vp.loadScene = (...args) => { window.__v07Spy.loadScene++; return origLoad(...args); };
      const origStain = vp.setEquipmentStain.bind(vp);
      vp.setEquipmentStain = (...args) => { window.__v07Spy.stain.push(args); return origStain(...args); };
      const origSlot = vp.setActorEquipmentSlot.bind(vp);
      vp.setActorEquipmentSlot = (e, s, p, opts) => {
        window.__v07Spy.slot.push({ entity: e, slot: s, cat: p?.equipSlotCategory ?? null, variant: p?.slotVariant ?? null });
        return origSlot(e, s, p, opts);
      };
    });

    // 1) Hot-swap body to #30685 via setActorEquipmentSlot('wearer', 'top', ...) with 0 loadScene fallback
    const variantBtn = shell.locator('.wd-cand[data-cand-id="30685"]');
    await expect(variantBtn).toBeVisible();
    await variantBtn.click();
    await expect.poll(() => hotLogs.some(l => l.includes('hot-slot incremental=true slot=body->top')), { timeout: 20000 }).toBe(true);

    // 2) Hot-stain body via setEquipmentStain('wearer', 'top', ...) with 0 loadScene fallback
    await shell.locator('.swatch-grid .swatch:not(.original)').first().click();
    await expect.poll(() => hotLogs.some(l => l.includes('hot-stain incremental=true slots=body')), { timeout: 15000 }).toBe(true);

    // 3) Co-equip independent 7.0 facewear (#44260 金边墨镜) alongside helmet (#44650 冬季护耳帽)
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('icexiv:try-on-item', { detail: { itemId: 44650 } }));
    });
    await expect.poll(() => hotLogs.some(l => l.includes('hot-slot incremental=true slot=head->met')), { timeout: 20000 }).toBe(true);

    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('icexiv:try-on-item', { detail: { itemId: 44260 } }));
    });
    await expect.poll(() => hotLogs.some(l => l.includes('hot-slot incremental=true slot=facewear->facewear')), { timeout: 20000 }).toBe(true);

    // 4) Equip dual rings (#51186 -> rir, #50969 -> ril) incrementally (gracefully skipping _ril.mdl if not yet in VFS)
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('icexiv:try-on-item', { detail: { itemId: 51186 } }));
    });
    await expect.poll(() => hotLogs.some(l => l.includes('hot-slot incremental=true slot=rir->rir')), { timeout: 20000 }).toBe(true);

    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('icexiv:try-on-item', { detail: { itemId: 50969 } }));
    });
    await expect.poll(
      () => hotLogs.some(l => l.includes('slot=ril->ril')),
      { timeout: 20000 },
    ).toBe(true);

    // Verify 0 loadScene fallbacks and 3x2 accessory grid + co-equipped state
    const spy = await page.evaluate(() => window.__v07Spy);
    expect(spy.loadScene, '0 full loadScene fallbacks during hot-swap & hot-stain').toBe(0);
    expect(spy.stain.length).toBeGreaterThanOrEqual(1);
    const rilWasRendered = hotLogs.some(l => l.includes('hot-slot incremental=true slot=ril->ril'));
    expect(spy.slot.map(s => s.slot)).toEqual(
      rilWasRendered ? ['top', 'met', 'facewear', 'rir', 'ril'] : ['top', 'met', 'facewear', 'rir'],
    );

    await expect(shell.locator('.wd-acc-row .wd-slot')).toHaveCount(6);
    await expect(shell.locator('.wd-slot[data-slot="head"]')).toHaveAttribute('aria-label', /冬季护耳帽/);
    await expect(shell.locator('.wd-slot[data-slot="facewear"]')).toHaveAttribute('aria-label', /金边墨镜/);
    await expect(shell.locator('.wd-slot[data-slot="rir"]')).toHaveAttribute('aria-label', /改良型宫廷爱人咏咒指环/);
    await expect(shell.locator('.wd-slot[data-slot="ril"]')).toHaveAttribute('aria-label', /前魔导咏咒指环/);

    await page.waitForTimeout(500);
    const canvas = shell.locator('icexiv-viewport canvas');
    const stats = await analyzeViewport(canvas);
    expect(stats.nonBgRatio).toBeGreaterThanOrEqual(0.03);
    expect(stats.lumaSpan).toBeGreaterThan(24);

    const v07ShotsDir = process.env.V070_SHOTS_DIR || '';
    if (v07ShotsDir) {
      mkdirSync(v07ShotsDir, { recursive: true });
      await shell.screenshot({ path: resolve(v07ShotsDir, '01-desktop-3x2-head-facewear-dual-rings.png') });
      await shell.locator('.cam-hud [data-preset="head"]').click();
      await page.waitForTimeout(500);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const headPng = await shell.locator('icexiv-viewport').evaluate(async vp => {
        const blob = await vp.captureScreenshot({ type: 'image/png' });
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      });
      writeFileSync(resolve(v07ShotsDir, '02-head-plus-facewear-closeup.png'), Buffer.from(headPng));
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(400);
      await shell.screenshot({ path: resolve(v07ShotsDir, '03-mobile-390x844-wardrobe.png') });
      const mobOverflow = await shell.evaluate(el => ({
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        inspOverflow: el.shadowRoot.querySelector('aside.inspector').scrollWidth - el.shadowRoot.querySelector('aside.inspector').clientWidth,
      }));
      expect(mobOverflow.docOverflow).toBeLessThanOrEqual(0);
      expect(mobOverflow.inspOverflow).toBeLessThanOrEqual(0);
    }

    const diag = await shell.locator('icexiv-viewport').evaluate(vp => vp.getDiagnostics());
    expect(diag.keepAlive).toBe(true);
    expect(diag.deviceLoss).toBeNull();
    expect(diag.gpu?.uncapturedErrors ?? []).toEqual([]);
    expect(diag.gpu?.panics ?? []).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
