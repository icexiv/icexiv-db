import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface SqliteStatement {
  get<T = Record<string, unknown>>(...params: unknown[]): T | undefined;
  all<T = Record<string, unknown>>(...params: unknown[]): T[];
}

export interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  close(): void;
}

type RawStatement = {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
};

type RawDatabase = {
  prepare(sql: string): RawStatement;
  close(): void;
};

const req = createRequire(import.meta.url);

function findInBundleData(name: string): string | null {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const candidate = resolve(dir, 'data', name);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

export function resolveDataFile(name: string): string {
  if (name === 'icexiv.sqlite' && process.env.ICEXIV_DB_PATH) return resolve(process.env.ICEXIV_DB_PATH);
  if (process.env.ICEXIV_DATA_DIR) return resolve(process.env.ICEXIV_DATA_DIR, name);
  if (name === 'icexiv.sqlite') {
    const localDb = resolve('cdn/data/icexiv.sqlite');
    if (existsSync(localDb)) return localDb;
  } else {
    const local = resolve('content/.data', name);
    if (existsSync(local)) return local;
  }
  const bundled = findInBundleData(name);
  if (bundled) return bundled;
  throw new Error(`Cannot locate ${name}; run bun run site:prepare or set ICEXIV_DATA_DIR.`);
}

export function resolveDbPath(): string {
  return resolveDataFile('icexiv.sqlite');
}

export function openReadonlySqlite(filePath: string): SqliteDatabase {
  let raw: RawDatabase;
  if (typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') {
    const { Database } = req('bun:sqlite') as {
      Database: new (path: string, opts: { readonly: boolean }) => RawDatabase;
    };
    raw = new Database(filePath, { readonly: true });
  } else {
    const { DatabaseSync } = req('node:sqlite') as {
      DatabaseSync: new (path: string, opts: { readOnly: boolean }) => RawDatabase;
    };
    raw = new DatabaseSync(filePath, { readOnly: true });
  }
  return {
    prepare(sql: string): SqliteStatement {
      const stmt = raw.prepare(sql);
      return {
        get<T = Record<string, unknown>>(...params: unknown[]): T | undefined {
          const row = stmt.get(...params);
          return (row ?? undefined) as T | undefined;
        },
        all<T = Record<string, unknown>>(...params: unknown[]): T[] {
          return stmt.all(...params) as T[];
        },
      };
    },
    close() {
      raw.close();
    },
  };
}
