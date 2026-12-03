import { defineConfig } from 'astro/config';
import { execFileSync } from 'node:child_process';
import { cpSync, createReadStream } from 'node:fs';
import { resolve } from 'node:path';
import { watchSiteInputs } from './scripts/watch-site.mjs';

const targets = {
  local: '/',
  pages: '/icexiv-db/',
  domestic: '/',
};
const target = process.env.SITE_TARGET || 'local';
if (!Object.hasOwn(targets, target)) throw Error(`Unknown SITE_TARGET: ${target}`);
// A publication never implicitly points at a local SqPack export merely
// because the developer building it has game-assets/ on disk.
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

export default defineConfig({
  output: 'static',
  site: 'https://db.icexiv.top',
  base: targets[target],
  publicDir: './static',
  outDir: `./dist/${target}`,
  build: { format: 'preserve', concurrency: 1, inlineStylesheets: 'never' },
  vite: {
    server: { watch: { ignored: ['game-assets', 'target', 'dist', 'notist-output', 'content/.data', 'static/generated']
      .map(dir => resolve(dir) + '/**') } },
    define: {
      __MEDIA_BASES__: JSON.stringify(media),
      __PREVIEW_SDK__: JSON.stringify(previewSdk),
      __DOMESTIC__: JSON.stringify(target === 'domestic'),
      __PREVIEW_REPORT__: JSON.stringify(target !== 'pages'),
      __REVISION__: JSON.stringify(revision()),
    },
    build: { assetsInlineLimit: 0 },
  },
  integrations: [watchSiteInputs(), ...(target === 'domestic' ? [{
    name: 'domestic-public-files',
    hooks: {
      'astro:server:setup': ({ server }) => {
        server.middlewares.use((req, res, next) => {
          const path = req.url?.split('?')[0];
          if (!['/_analytics/tracker.js', '/police-beian.png'].includes(path)) return next();
          res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'image/png');
          createReadStream(new URL(`./ops/cn${path}`, import.meta.url)).on('error', next).pipe(res);
        });
      },
      'astro:build:done': ({ dir }) => cpSync(new URL('./ops/cn/', import.meta.url), dir, { recursive: true }),
    },
  }] : [])],
});
