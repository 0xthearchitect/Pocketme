import type { FastifyInstance } from 'fastify';
import { now, type DB } from './db.js';
import { dataSize, diskTotal } from './system.js';

/**
 * Disk quota: how much of the computer Pocketme may take up.
 *
 * Pocketme runs on its user's own machine, and an app that grows without a
 * ceiling in someone else's folder is rude. The quota is the ceiling the owner
 * picks, and the server refuses writes once it's reached.
 *
 * This is a budget, not a security boundary: measurement is cached with a TTL
 * and SQLite grows in pages, so usage overshoots the ceiling by a small margin
 * before the brake engages. What matters is that growth can't run away unnoticed.
 */

const LIMIT_KEY = 'storage.limit_bytes';

/** The methods that make data grow. See EXEMPT, and note DELETE is absent. */
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH']);

/**
 * Routes that keep writing while the quota is full, because they are the way
 * out of it: /storage raises the ceiling and /auth is how you get in to reach
 * it. Without this the limit would lock you out of undoing it.
 *
 * Matches the raw request URL and so ends at `/`, `?` or end of string:
 * `/storage` and `/storage?x=1` are the same route, `/storageroom` is not.
 */
const EXEMPT = /^\/(auth|storage)([/?]|$)/;

/** Measuring the data folder walks all of it; doing that per write is absurd. */
const USAGE_TTL_MS = 2000;

export interface StorageStatus {
  /** Bytes Pocketme's data takes on disk. */
  used: number;
  /** Chosen ceiling, in bytes. null = no limit, the default. */
  limit: number | null;
  /** Size of the disk the data lives on; null if unreadable. */
  disk: number | null;
  /** true once the server is refusing writes. */
  full: boolean;
}

export interface StorageTracker {
  status(): StorageStatus;
  /** null removes the ceiling. */
  setLimit(bytes: number | null): void;
}

function readLimit(db: DB): number | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(LIMIT_KEY) as
    | { value: string }
    | undefined;
  if (!row) return null;
  const bytes = Number(row.value);
  // A hand-corrupted value in the DB must not become an absurd ceiling: no
  // limit is the safe default, failing towards the app still working.
  return Number.isFinite(bytes) && bytes > 0 ? bytes : null;
}

function writeLimit(db: DB, bytes: number | null): void {
  if (bytes === null) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(LIMIT_KEY);
    return;
  }
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(LIMIT_KEY, String(Math.floor(bytes)), now());
}

/**
 * Decorates the app with the quota tracker and installs the write brake.
 *
 * The brake is a global preHandler hook: it runs after the onRequest that
 * resolves the token and before the route handler, so unauthenticated writes
 * fall through to the route's own requirePermission — a 401 is more useful than
 * a 507 to someone who never got in.
 */
export function registerStorage(app: FastifyInstance): void {
  const { dbPath } = app.config;
  let cachedUsed = 0;
  let measuredAt = 0;

  const used = (): number => {
    const at = Date.now();
    if (at - measuredAt >= USAGE_TTL_MS) {
      cachedUsed = dataSize(dbPath);
      measuredAt = at;
    }
    return cachedUsed;
  };

  const tracker: StorageTracker = {
    status() {
      const limit = readLimit(app.db);
      const bytes = used();
      return {
        used: bytes,
        limit,
        disk: diskTotal(dbPath),
        full: limit !== null && bytes >= limit,
      };
    },
    setLimit(bytes) {
      writeLimit(app.db, bytes);
    },
  };
  app.decorate('storage', tracker);

  app.addHook('preHandler', async (req, reply) => {
    // DELETE is deliberately excluded: refusing deletions when full would be
    // the opposite of what the person needs to do.
    if (!WRITE_METHODS.has(req.method)) return;
    if (!req.user) return;
    if (EXEMPT.test(req.url)) return;
    if (!tracker.status().full) return;
    return reply
      .code(507)
      .send({ error: 'Storage limit reached. Raise the limit in Settings to continue.' });
  });
}
