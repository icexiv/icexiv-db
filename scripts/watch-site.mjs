import { execFileSync } from 'node:child_process';
import { relative, resolve } from 'node:path';

/** Vite cannot infer the inputs of Python/Notist. Refresh their projections
 * before restarting dev SSR so routes, the chunk cache and fragments agree. */
export function watchSiteInputs() {
  return {
    name: 'db-prepared-inputs',
    hooks: {
      'astro:server:setup': ({ server, logger }) => {
        let timer, rebuildData = false;
        server.watcher.add(['content/docs', 'data', 'sources/reference.json', 'Notist.toml', 'scripts']
          .map(path => resolve(path)));
        server.watcher.on('all', (event, path) => {
          if (!['add', 'change', 'unlink'].includes(event)) return;
          const file = relative(process.cwd(), path).replaceAll('\\', '/');
          const data = /^(data\/.*\.json|sources\/reference\.json|scripts\/(?:prepare|export_loader|recipe_data|quest_data)\.py|scripts\/categories\.json)$/.test(file);
          const docs = /^(content\/docs\/|scripts\/document-templates\/|Notist\.toml$|scripts\/prepare_documents\.py$)/.test(file);
          if (!data && !docs) return;
          rebuildData ||= data;
          clearTimeout(timer);
          timer = setTimeout(async () => {
            const refresh = rebuildData;
            rebuildData = false;
            try {
              if (refresh) execFileSync('python3', ['scripts/items.py', 'prepare'], { stdio: 'inherit' });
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
