import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, relative, resolve } from 'node:path';

/** Vite cannot infer the inputs of Python/Notist. Refresh their projections
 * before restarting dev SSR so routes, the chunk cache and fragments agree. */
export function watchSiteInputs() {
  return {
    name: 'db-prepared-inputs',
    hooks: {
      'astro:config:setup': ({ command }) => {
        if (command !== 'dev') return;
        const outputs = ['cdn/data/icexiv.sqlite', 'content/.data/prepared.json', 'content/.data/documents.json', 'static/generated'];
        if (outputs.some(path => !existsSync(path))) {
          throw new Error('缺少站点生成产物，请先运行 bun run site:prepare（或 just prepare）。');
        }
      },
      'astro:server:setup': ({ server, logger }) => {
        // Notist's chapter links are relative to files. Astro dev also accepts
        // directory-style URLs, one level too deep for those links.
        server.middlewares.use('/docs', (req, res, next) => {
          const url = new URL(req.url, 'http://localhost');
          if (!['GET', 'HEAD'].includes(req.method) || url.pathname === '/' || !url.pathname.endsWith('/')) return next();
          res.writeHead(302, { Location: `../${basename(url.pathname)}${url.search}` });
          res.end();
        });
        let timer, rebuildData = false;
        server.watcher.add(['content/docs', 'cdn/data', 'sources/reference.json', 'Notist.toml', 'scripts']
          .map(path => resolve(path)));
        server.watcher.on('all', (event, path) => {
          if (!['add', 'change', 'unlink'].includes(event)) return;
          const file = relative(process.cwd(), path).replaceAll('\\', '/');
          const data = /^(cdn\/data\/(?:manifest\.json|icexiv\.sqlite)|sources\/reference\.json|scripts\/(?:prepare|export_loader|quest_data)\.py|scripts\/categories\.json)$/.test(file);
          const docs = /^(content\/docs\/|scripts\/document-templates\/|Notist\.toml$|scripts\/(?:prepare_documents|item_preview_flow)\.py$|cdn\/data\/icexiv\.sqlite$)/.test(file);
          if (!data && !docs) return;
          rebuildData ||= data;
          clearTimeout(timer);
          timer = setTimeout(async () => {
            const refresh = rebuildData;
            rebuildData = false;
            try {
              if (refresh) {
                execFileSync('python3', ['scripts/items.py', 'prepare'], { stdio: 'inherit' });
              }
              execFileSync('python3', ['scripts/prepare_documents.py'], { stdio: 'inherit' });
              await server.restart();
            } catch (error) {
              logger.error(String(error));
              server.ws.send({ type: 'error', err: { message: String(error), stack: '' } });
            }
          }, 150);
        });
        server.httpServer?.once('close', () => clearTimeout(timer));
      },
    },
  };
}
