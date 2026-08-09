import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMBEDDED_MIGRATIONS, type EmbeddedMigration } from './migrations-embedded.js';

export type { EmbeddedMigration };

/**
 * Minimal database interface, satisfied by two drivers:
 * - better-sqlite3 under Node (dev, tests, the standalone server);
 * - bun:sqlite in the compiled sidecar binary, where better-sqlite3
 *   doesn't work there (it aborts silently when opening the DB).
 */
export interface Stmt {
  run(...params: unknown[]): { changes: number };
  get(...params: unknown[]): any;
  all(...params: unknown[]): any[];
}

export interface DB {
  exec(sql: string): void;
  prepare(sql: string): Stmt;
  transaction<T extends (...args: any[]) => any>(fn: T): T;
  close(): void;
}

const MIGRATIONS_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'migrations',
);

export async function openDb(dbPath: string, extraMigrations: EmbeddedMigration[] = []): Promise<DB> {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  let db: DB;
  if (process.versions.bun) {
    // Dynamic import with a computed name so tsc/node never resolve 'bun:sqlite'.
    const mod = await import(/* @vite-ignore */ 'bun' + ':sqlite');
    db = new mod.Database(dbPath) as DB;
  } else {
    const mod = await import('better-sqlite3');
    db = new mod.default(dbPath) as unknown as DB;
  }
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db, MIGRATIONS_DIR, extraMigrations);
  return db;
}

function loadMigrations(dir: string): { version: string; sql: string }[] {
  try {
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .map((file) => ({
        version: file.replace(/\.sql$/, ''),
        sql: fs.readFileSync(path.join(dir, file), 'utf8'),
      }));
  } catch {
    // Compiled binary: the folder doesn't exist; use the embedded migrations.
    return EMBEDDED_MIGRATIONS;
  }
}

export function migrate(
  db: DB,
  dir: string = MIGRATIONS_DIR,
  extraMigrations: EmbeddedMigration[] = [],
): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       version TEXT PRIMARY KEY,
       applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     )`,
  );
  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as { version: string }[]).map(
      (r) => r.version,
    ),
  );
  // Core migrations first; overlays append their own after.
  for (const { version, sql } of [...loadMigrations(dir), ...extraMigrations]) {
    if (applied.has(version)) continue;
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(version);
    })();
  }
}

export const now = (): string => new Date().toISOString();
export const newId = (): string => crypto.randomUUID();
