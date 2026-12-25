import node from '@astrojs/node';
import { defineConfig } from 'astro/config';
import { execFileSync } from 'node:child_process';
import { cpSync, createReadStream, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { devReportMiddleware } from './scripts/dev-report.mjs';
import { watchSiteInputs } from './scripts/watch-site.mjs';

const targets = new Set(['local', 'domestic']);
const target = process.env.SITE_TARGET || 'local';
if (!targets.has(target)) throw Error(`Unknown SITE_TARGET: ${target}`);

// A publication never implicitly points at a local SqPack export merely
// because the developer building it has cdn/assets/ on disk.
const mediaEnv = { ...process.env };
if (target !== 'local' && !mediaEnv.GAME_ASSETS_SOURCE && !mediaEnv.GAME_ASSET_CDN_ROOT) mediaEnv.GAME_ASSETS_SOURCE = 'disabled';
const { bases: media, previewSdk } = JSON.parse(execFileSync('python3', ['scripts/media.py', 'config'], { encoding: 'utf8', env: mediaEnv }));
if (target !== 'local' && Object.values(media).some(base => base && /^http:/.test(base))) {
  throw Error('Local game media cannot be published; set GAME_ASSETS_SOURCE=prod or disabled.');
}

function revision() {
  try {
    const [commit, subject, date] = execFileSync('git', ['log', '-1', '--format=%h%x00%s%x00%cI'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\0');
    return { commit, title: `${subject} (${commit}) · ${date.slice(0, 16).replace('T', ' ')}` };
  } catch {
    const commit = process.env.GITHUB_SHA?.slice(0, 7);
    return commit ? { commit, title: `提交 ${commit}` } : null;
  }
}

const registrationIcon = new URL('./ops/cn/police-beian.png', import.meta.url);
const outDir = resolve(`./dist/${target}`);

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  site: 'https://db.icexiv.top',
  base: '/',
  prefetch: false,
  publicDir: './static',
  outDir: `./dist/${target}`,
  build: { format: 'preserve', inlineStylesheets: 'never' },
  vite: {
    server: {
      watch: {
        ignored: ['cdn/assets', 'target', 'dist', 'notist-output', 'content/.data', 'static/generated']
          .map(dir => resolve(dir) + '/**'),
      },
    },
    define: {
      __MEDIA_BASES__: JSON.stringify(media),
      __PREVIEW_SDK__: JSON.stringify(previewSdk),
      __DOMESTIC__: JSON.stringify(target === 'domestic'),
      __PREVIEW_REPORT__: JSON.stringify(true),
      __REVISION__: JSON.stringify(revision()),
    },
    build: { assetsInlineLimit: 0 },
  },
  integrations: [
    watchSiteInputs(),
    devReportMiddleware(),
    {
      name: 'self-contained-ssr-build',
      hooks: {
        'astro:config:setup': ({ command, updateConfig }) => {
          // Vite 8's dev module runner cannot evaluate every CommonJS dependency
          // when noExternal is forced, so only bundle SSR deps for production builds
          // where the deployed tarball ships without node_modules.
          updateConfig({ vite: { ssr: { noExternal: command === 'build' ? true : [] } } });
        },
      },
    },
    {
      name: 'bundle-site-data',
      hooks: {
        'astro:build:done': () => {
          const dataDir = resolve(outDir, 'data');
          mkdirSync(dataDir, { recursive: true });
          cpSync(resolve('cdn/data/icexiv.sqlite'), resolve(dataDir, 'icexiv.sqlite'));
          cpSync(resolve('content/.data/prepared.json'), resolve(dataDir, 'prepared.json'));
          cpSync(resolve('content/.data/documents.json'), resolve(dataDir, 'documents.json'));
        },
      },
    },
    ...(target === 'domestic' ? [{
      name: 'domestic-public-files',
      hooks: {
        'astro:server:setup': ({ server }) => {
          server.middlewares.use((req, res, next) => {
            const path = req.url?.split('?')[0];
            if (path !== '/police-beian.png') return next();
            res.setHeader('Content-Type', 'image/png');
            createReadStream(registrationIcon).on('error', next).pipe(res);
          });
        },
        'astro:build:done': ({ dir }) => {
          cpSync(registrationIcon, new URL('police-beian.png', dir));
        },
      },
    }] : []),
  ],
});
