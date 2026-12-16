const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const VALID_WEBP_B64 = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]).toString('base64');

function invokeMiddleware(handler, { method = 'POST', url = '/_report/renderer', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.headers = { 'content-type': 'application/json', ...headers };

    let nextCalled = false;
    const resHeaders = {};
    const res = {
      statusCode: 200,
      setHeader(k, v) { resHeaders[k.toLowerCase()] = v; },
      end(chunk) {
        const text = chunk ? String(chunk) : '';
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ nextCalled, status: res.statusCode, headers: resHeaders, text, json });
      },
    };

    const done = handler(req, res, () => {
      nextCalled = true;
      resolve({ nextCalled, status: null, headers: resHeaders, text: '', json: null });
    });
    if (done && typeof done.catch === 'function') done.catch(reject);

    queueMicrotask(() => {
      if (body) req.emit('data', Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8'));
      req.emit('end');
    });
  });
}

test('validateReportSubmission enforces required fields, image limits, and magic bytes', async () => {
  const { validateReportSubmission } = await import('../scripts/dev-report.mjs');

  assert.equal(validateReportSubmission(null).ok, false);
  assert.equal(validateReportSubmission({ category: 'model', description: '' }).ok, false);

  // Forged PNG header rejected
  const badMagic = validateReportSubmission({
    category: 'model',
    description: 'bad image',
    images: [{ mime: 'image/png', dataBase64: Buffer.from('not-a-png').toString('base64') }],
  });
  assert.equal(badMagic.ok, false);
  assert.match(badMagic.error, /格式不匹配/);

  // >3 images rejected
  const tooMany = validateReportSubmission({
    category: 'model',
    description: 'too many',
    images: [1, 2, 3, 4].map(() => ({ mime: 'image/webp', dataBase64: VALID_WEBP_B64 })),
  });
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.error, /最多允许/);

  // Valid submission with image passes
  const ok = validateReportSubmission({
    category: 'animation',
    itemTitle: '邮差莫古力',
    description: '本地开发测试上报',
    images: [{ mime: 'image/webp', dataBase64: VALID_WEBP_B64 }],
    report: { itemSpec: { kind: 'npc', npcId: 1000063 } },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.decodedImages.length, 1);
  assert.equal(ok.decodedImages[0].ext, 'webp');
});

test('devReportMiddleware saves local archive with relative paths, decoded images, and prefill GitHub URL', async () => {
  const { createDevReportHandler } = await import('../scripts/dev-report.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'icexiv-dev-report-'));
  try {
    const logs = [];
    const handler = createDevReportHandler({
      rootDir: tmpDir,
      env: { DEV_REPORT_MODE: 'local' },
      log: msg => logs.push(msg),
    });

    // Non-matching path passes through to next()
    const pass = await invokeMiddleware(handler, { method: 'GET', url: '/items/708.html' });
    assert.equal(pass.nextCalled, true);

    // Wrong method rejected
    const badMethod = await invokeMiddleware(handler, { method: 'GET', url: '/_report/renderer' });
    assert.equal(badMethod.status, 405);

    // Valid POST saves files into .reports/<id>/
    const payload = {
      category: 'model',
      itemTitle: '黑咒魔术服',
      description: '移动端上报弹窗测试',
      images: [{ mime: 'image/webp', dataBase64: VALID_WEBP_B64 }],
      report: {
        itemSpec: { kind: 'equipment', itemId: 11825 },
        environment: { summary: 'Chrome 135 · Linux' },
        files: { loadedCount: 12, absent: [] },
        renderer: { logs: [{ source: 'worker', level: 'info', message: 'ready' }] },
      },
    };
    const res = await invokeMiddleware(handler, { body: JSON.stringify(payload) });
    assert.equal(res.status, 201);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.mode, 'local');
    assert.equal(res.json.imageCount, 1);
    // Relative path only — never leaks host temp directory path
    assert.match(res.json.savedDir, /^\.reports\/\d{8}-\d{6}-11825-[a-z0-9]+$/);
    assert.ok(!res.json.savedDir.includes(tmpDir));
    assert.match(res.json.prefillIssueUrl, /^https:\/\/github\.com\/icexiv\/icexiv-db\/issues\/new\?/);
    assert.match(res.json.markdown, /移动端上报弹窗测试/);

    // Verify files exist on disk
    const savedAbs = path.join(tmpDir, res.json.savedDir);
    assert.ok(fs.existsSync(path.join(savedAbs, 'report.json')));
    assert.ok(fs.existsSync(path.join(savedAbs, 'issue.md')));
    assert.ok(fs.existsSync(path.join(savedAbs, 'image-1.webp')));
    assert.equal(logs.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('devReportMiddleware proxies to upstream when available and supports opt-in github mode', async () => {
  const { createDevReportHandler } = await import('../scripts/dev-report.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'icexiv-dev-report-gh-'));
  try {
    // 1. Proxy mode forwards to local issue-reporter
    let proxiedTo = null;
    const proxyHandler = createDevReportHandler({
      rootDir: tmpDir,
      env: { DEV_REPORT_MODE: 'auto' },
      fetcher: async (url, init) => {
        proxiedTo = url;
        assert.equal(init.method, 'POST');
        return {
          ok: true,
          status: 201,
          text: async () => JSON.stringify({ ok: true, issueNumber: 42, issueUrl: 'https://github.com/icexiv/icexiv-db/issues/42' }),
        };
      },
    });
    const proxyRes = await invokeMiddleware(proxyHandler, {
      body: JSON.stringify({ category: 'other', description: 'via proxy' }),
    });
    assert.equal(proxiedTo, 'http://127.0.0.1:18182/_report/renderer');
    assert.equal(proxyRes.status, 201);
    assert.equal(proxyRes.json.issueNumber, 42);

    // 2. Opt-in github mode posts to GitHub Issues API
    let ghCall = null;
    const ghHandler = createDevReportHandler({
      rootDir: tmpDir,
      env: { DEV_REPORT_MODE: 'github', GITHUB_TOKEN: 'test-token', DEV_REPORT_REPO: 'icexiv/icexiv-db' },
      fetcher: async (url, init) => {
        ghCall = { url, headers: init.headers, body: JSON.parse(init.body) };
        return {
          ok: true,
          status: 201,
          json: async () => ({ number: 99, html_url: 'https://github.com/icexiv/icexiv-db/issues/99' }),
        };
      },
    });
    const ghRes = await invokeMiddleware(ghHandler, {
      body: JSON.stringify({ category: 'vfx', itemTitle: '圣辉飞翼', description: '直连 GitHub 测试' }),
    });
    assert.equal(ghRes.status, 201);
    assert.equal(ghRes.json.mode, 'github');
    assert.equal(ghRes.json.issueNumber, 99);
    assert.equal(ghCall.url, 'https://api.github.com/repos/icexiv/icexiv-db/issues');
    assert.equal(ghCall.headers.Authorization, 'Bearer test-token');
    assert.match(ghCall.body.title, /\[特效\/粒子\] 圣辉飞翼/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
