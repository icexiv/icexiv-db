// Dev-only Vite middleware for `POST /_report/renderer` during `bun run dev`.
// Never bundled into production builds (`astro:server:setup` runs only in dev).

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';

export const MAX_REPORT_BODY_BYTES = 6 * 1024 * 1024;
export const MAX_IMAGES_PER_REPORT = 3;
export const MAX_IMAGE_BYTES = 1_500_000;

const CATEGORY_LABELS = {
  model: '模型/骨骼',
  dye: '染色/材质',
  vfx: '特效/粒子',
  animation: '动作/姿态',
  performance: '性能/兼容',
  feature: '功能建议',
  other: '其他问题',
};

const MIME_EXT = {
  'image/webp': 'webp',
  'image/png': 'png',
  'image/jpeg': 'jpg',
};

function hasValidImageMagic(buf, mime) {
  if (mime === 'image/png') {
    return buf.length >= 8
      && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
      && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  }
  if (mime === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return buf.length >= 12
      && buf.subarray(0, 4).toString('ascii') === 'RIFF'
      && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

export function validateReportSubmission(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, status: 400, error: '无效的上报数据结构' };
  }
  const category = CATEGORY_LABELS[payload.category] ? payload.category : 'other';
  const itemTitle = String(payload.itemTitle ?? '').trim().slice(0, 120);
  const description = String(payload.description ?? '').trim().slice(0, 2000);
  const report = payload.report && typeof payload.report === 'object' ? payload.report : null;
  const rawImages = Array.isArray(payload.images) ? payload.images : [];

  if (rawImages.length > MAX_IMAGES_PER_REPORT) {
    return { ok: false, status: 400, error: `最多允许附带 ${MAX_IMAGES_PER_REPORT} 张图片` };
  }

  const decodedImages = [];
  for (let i = 0; i < rawImages.length; i++) {
    const img = rawImages[i];
    const mime = img?.mime;
    if (!MIME_EXT[mime]) {
      return { ok: false, status: 400, error: `附图 ${i + 1} 格式不受支持（仅支持 WebP/PNG/JPEG）` };
    }
    if (typeof img.dataBase64 !== 'string' || !img.dataBase64.length) {
      return { ok: false, status: 400, error: `附图 ${i + 1} 缺少图片内容` };
    }
    const buf = Buffer.from(img.dataBase64, 'base64');
    if (!buf.byteLength) {
      return { ok: false, status: 400, error: `附图 ${i + 1} 内容为空` };
    }
    if (buf.byteLength > MAX_IMAGE_BYTES) {
      return { ok: false, status: 400, error: `附图 ${i + 1} 体积超出限制` };
    }
    if (!hasValidImageMagic(buf, mime)) {
      return { ok: false, status: 400, error: `附图 ${i + 1} 文件头与声明格式不匹配` };
    }
    decodedImages.push({ mime, ext: MIME_EXT[mime], bytes: buf });
  }

  const hasError = Boolean(report?.error && String(report.error).trim());
  if (!description && !hasError && decodedImages.length === 0) {
    return { ok: false, status: 400, error: '请简要描述遇到的问题或附上一张截图后再上报' };
  }

  return {
    ok: true,
    normalized: {
      category,
      categoryLabel: CATEGORY_LABELS[category],
      itemTitle,
      description,
      report,
    },
    decodedImages,
  };
}

export function formatLocalIssueMarkdown(normalized, savedImages = []) {
  const { categoryLabel, itemTitle, description, report } = normalized;
  const spec = report?.itemSpec ?? {};
  const entityId = spec.itemId ?? spec.npcId ?? '';
  const suffix = entityId ? ` (#${entityId})` : '';
  const title = `[${categoryLabel}] ${itemTitle || '3D 预览渲染问题'}${suffix}`;

  const envSummary = report?.environment?.summary || '未知环境';
  const gpuName = report?.renderer?.gpu?.adapter?.name || report?.environment?.webgpu?.adapter?.name || '未知 GPU';
  const pageUrl = report?.pageUrl || '';
  const loadedCount = report?.files?.loadedCount ?? 0;
  const absentCount = report?.files?.absent?.length ?? 0;
  const logs = Array.isArray(report?.renderer?.logs) ? report.renderer.logs : [];

  const lines = [
    `## 问题描述`,
    '',
    description || '（未填写文字描述）',
    '',
  ];

  if (savedImages.length > 0) {
    lines.push('## 附图（本地保存）', '');
    for (const img of savedImages) {
      lines.push(`- \`${img.relPath}\` (${img.mime}, ${img.bytes} B)`);
    }
    lines.push('');
  }

  lines.push(
    '## 诊断摘要',
    '',
    `- **分类**：${categoryLabel}`,
    `- **目标**：${itemTitle || '未知'}${suffix}`,
    ...(pageUrl ? [`- **页面**：${pageUrl}`] : []),
    `- **环境**：${envSummary}`,
    `- **GPU**：${gpuName}`,
    `- **资源加载**：已加载 ${loadedCount} 个文件${absentCount > 0 ? `，缺失探测 ${absentCount} 项` : ''}`,
    ...(report?.error ? [`- **错误**：\`${String(report.error)}\``] : []),
    '',
  );

  if (logs.length > 0) {
    lines.push('<details>', `<summary>渲染日志（最近 ${Math.min(logs.length, 30)} 条）</summary>`, '', '```text');
    for (const entry of logs.slice(-30)) {
      lines.push(`[${entry.source ?? 'log'}][${entry.level ?? 'info'}] ${entry.message ?? ''}`);
    }
    lines.push('```', '</details>', '');
  }

  if (report) {
    lines.push(
      '<details>',
      '<summary>完整诊断 JSON</summary>',
      '',
      '```json',
      JSON.stringify(report, null, 2),
      '```',
      '</details>',
      '',
    );
  }

  return { title, body: lines.join('\n') };
}

export function buildPrefillIssueUrl({ repo = 'icexiv/icexiv-db', title, body, labels = 'renderer-report' }) {
  const maxBodyLen = 4000;
  const safeBody = body.length > maxBodyLen
    ? `${body.slice(0, maxBodyLen)}\n\n<!-- 诊断内容较长，完整 Markdown 已保存在本地 .reports/ 目录 -->`
    : body;
  const params = new URLSearchParams({ title, body: safeBody });
  if (labels) params.set('labels', labels);
  return `https://github.com/${repo}/issues/new?${params.toString()}`;
}

function slugPart(normalized) {
  const spec = normalized.report?.itemSpec;
  const id = spec?.itemId ?? spec?.npcId;
  if (id) return String(id).replace(/[^0-9a-zA-Z_-]/g, '');
  const clean = normalized.category.replace(/[^a-z0-9_-]/gi, '');
  return clean || 'report';
}

function formatStamp(date) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function saveLocalReport(validated, {
  rootDir = process.cwd(),
  reportsDirName = '.reports',
  repo = 'icexiv/icexiv-db',
  now = new Date(),
} = {}) {
  const stamp = formatStamp(now);
  const rand = Math.random().toString(36).slice(2, 6);
  const reportId = `${stamp}-${slugPart(validated.normalized)}-${rand}`;
  const relDir = posix.join(reportsDirName, reportId);
  const absDir = join(rootDir, reportsDirName, reportId);
  mkdirSync(absDir, { recursive: true });

  const savedImages = validated.decodedImages.map((img, idx) => {
    const filename = `image-${idx + 1}.${img.ext}`;
    writeFileSync(join(absDir, filename), img.bytes);
    return {
      filename,
      relPath: posix.join(relDir, filename),
      mime: img.mime,
      bytes: img.bytes.byteLength,
    };
  });

  const { title, body } = formatLocalIssueMarkdown(validated.normalized, savedImages);
  const markdownPath = posix.join(relDir, 'issue.md');
  const jsonPath = posix.join(relDir, 'report.json');

  writeFileSync(join(absDir, 'issue.md'), `# ${title}\n\n${body}`, 'utf8');
  writeFileSync(
    join(absDir, 'report.json'),
    JSON.stringify({
      reportId,
      savedAt: now.toISOString(),
      title,
      category: validated.normalized.category,
      itemTitle: validated.normalized.itemTitle,
      description: validated.normalized.description,
      images: savedImages,
      report: validated.normalized.report,
    }, null, 2),
    'utf8',
  );

  return {
    ok: true,
    mode: 'local',
    reportId,
    savedDir: relDir,
    markdownPath,
    jsonPath,
    imageCount: savedImages.length,
    title,
    markdown: `# ${title}\n\n${body}`,
    prefillIssueUrl: buildPrefillIssueUrl({ repo, title, body }),
  };
}

export function resolveGithubToken({ env = process.env, execSyncFn = execFileSync } = {}) {
  const fromEnv = env.GITHUB_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  try {
    const out = execSyncFn('gh', ['auth', 'token'], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(Object.assign(new Error('上报诊断数据体积超出限制'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks));
      }
    });
    req.on('error', err => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

async function tryProxyUpstream(rawBody, upstreamUrl, fetcher) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const resp = await fetcher(upstreamUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: rawBody,
      signal: controller.signal,
    });
    const text = await resp.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { reached: true, status: resp.status, json, text };
  } catch {
    return { reached: false };
  } finally {
    clearTimeout(timer);
  }
}

export function createDevReportHandler({
  rootDir = process.cwd(),
  env = process.env,
  fetcher = globalThis.fetch,
  execSyncFn = execFileSync,
  log = msg => console.info(msg),
} = {}) {
  return async function devReportHandler(req, res, next) {
    const urlPath = req.url?.split('?')[0];
    if (urlPath !== '/_report/renderer') return next();

    if (req.method !== 'POST') {
      return sendJson(res, 405, { error: 'Method Not Allowed' });
    }
    const ctype = String(req.headers['content-type'] ?? '').toLowerCase();
    if (!ctype.startsWith('application/json')) {
      return sendJson(res, 415, { error: 'Expected application/json' });
    }

    let rawBody;
    try {
      rawBody = await readRequestBody(req, MAX_REPORT_BODY_BYTES);
    } catch (err) {
      return sendJson(res, err?.status === 413 ? 413 : 400, {
        error: err?.message || '读取请求失败',
      });
    }

    const mode = (env.DEV_REPORT_MODE || 'auto').toLowerCase();
    const explicitUpstream = env.DEV_REPORT_UPSTREAM?.trim();
    const repo = env.DEV_REPORT_REPO?.trim() || 'icexiv/icexiv-db';

    // 1. Explicit upstream or auto-detect local `issue-reporter` on 127.0.0.1:18182
    if (explicitUpstream || mode === 'proxy' || mode === 'auto') {
      const targetUrl = explicitUpstream || 'http://127.0.0.1:18182/_report/renderer';
      const proxied = await tryProxyUpstream(rawBody, targetUrl, fetcher);
      if (proxied.reached) {
        return sendJson(
          res,
          proxied.status,
          proxied.json ?? { error: proxied.text || `上游服务返回 HTTP ${proxied.status}` },
        );
      }
      if (explicitUpstream || mode === 'proxy') {
        return sendJson(res, 502, {
          error: `无法连接本地上报上游 ${targetUrl}，请检查服务是否已启动`,
        });
      }
    }

    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return sendJson(res, 400, { error: '无效的 JSON 格式' });
    }

    const validated = validateReportSubmission(payload);
    if (!validated.ok) {
      return sendJson(res, validated.status, { error: validated.error });
    }

    // 2. Opt-in direct GitHub Issue submission (`DEV_REPORT_MODE=github`)
    if (mode === 'github') {
      const token = resolveGithubToken({ env, execSyncFn });
      if (!token) {
        return sendJson(res, 503, {
          error: 'DEV_REPORT_MODE=github 需要配置 GITHUB_TOKEN 或完成 gh auth login',
        });
      }
      const { title, body } = formatLocalIssueMarkdown(validated.normalized, []);
      try {
        const ghResp = await fetcher(`https://api.github.com/repos/${repo}/issues`, {
          method: 'POST',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'User-Agent': 'icexiv-db-dev-report',
          },
          body: JSON.stringify({ title, body, labels: ['renderer-report'] }),
        });
        const ghBody = await ghResp.json().catch(() => null);
        if (!ghResp.ok) {
          return sendJson(res, 502, {
            error: ghBody?.message || `GitHub API 返回 HTTP ${ghResp.status}`,
          });
        }
        return sendJson(res, 201, {
          ok: true,
          mode: 'github',
          issueNumber: ghBody.number,
          issueUrl: ghBody.html_url,
        });
      } catch (err) {
        return sendJson(res, 502, { error: `提交至 GitHub 失败：${err?.message ?? err}` });
      }
    }

    // 3. Default local dev archive mode (`.reports/<id>/`)
    const saved = saveLocalReport(validated, { rootDir, repo });
    log(`[dev-report] Saved renderer report -> ${saved.savedDir} (${saved.imageCount} image(s))`);
    return sendJson(res, 201, saved);
  };
}

export function devReportMiddleware(options = {}) {
  return {
    name: 'dev-renderer-report',
    hooks: {
      'astro:server:setup': ({ server }) => {
        server.middlewares.use(createDevReportHandler(options));
      },
    },
  };
}
