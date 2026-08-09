import type { DB } from './db.js';

/**
 * Usage limits — a ceiling per key, resolved the same way access is:
 *
 *     user override ?? role value ?? default in code
 *
 * Stored in the `limits` table (scope_type 'role'|'user'). A row with a NULL
 * value is an *explicit* "no limit" at that level and stops resolution, unlike
 * no row at all, which falls through to the next level. A final null is
 * unlimited.
 *
 * The global disk quota (core/storage.ts) is a different thing: that one is the
 * machine's ceiling, these are per person/role and tighter.
 */

export type LimitKind = 'bytes' | 'count' | 'rate';

export interface LimitMeta {
  key: string;
  module: 'files' | 'chat' | 'auth';
  kind: LimitKind;
  label: string;
  /** Default when nothing is configured. null = unlimited. */
  default: number | null;
}

export const CORE_LIMITS: LimitMeta[] = [
  {
    key: 'files.quota_bytes',
    module: 'files',
    kind: 'bytes',
    label: 'Disk quota per user',
    default: null,
  },
  {
    key: 'files.max_file_bytes',
    module: 'files',
    kind: 'bytes',
    label: 'Maximum size per file',
    default: null,
  },
  {
    key: 'chat.rate_per_min',
    module: 'chat',
    kind: 'rate',
    label: 'Messages per minute',
    default: null,
  },
  {
    // The schema's absolute cap still applies as a sanity check; this is the
    // configurable limit and must never exceed it.
    key: 'chat.max_message_bytes',
    module: 'chat',
    kind: 'bytes',
    label: 'Maximum message size',
    default: 10_000,
  },
  {
    // Cap on active sessions per user. Signing in on a new device revokes the
    // oldest sessions above the cap (see enforceSessionCap). null = no cap.
    key: 'auth.max_sessions',
    module: 'auth',
    kind: 'count',
    label: 'Maximum active devices',
    default: null,
  },
  {
    // Downloads per minute per user (sliding window, like the chat rate).
    // Applies to authenticated downloads, not the public share-link route.
    key: 'files.download_rate_per_min',
    module: 'files',
    kind: 'rate',
    label: 'Downloads per minute',
    default: null,
  },
];

const DEFAULTS = new Map(CORE_LIMITS.map((l) => [l.key, l.default] as const));

export const limitKeys = (): Set<string> => new Set(CORE_LIMITS.map((l) => l.key));

/**
 * Reads one level's limit. `undefined` = no row, so fall through; `null` = a row
 * meaning "no limit"; a number = the ceiling.
 *
 * `row == null` rather than `!== undefined` because bun:sqlite returns null and
 * better-sqlite3 undefined when .get() matches nothing.
 */
function readScope(
  db: DB,
  scopeType: 'role' | 'user',
  scopeId: string,
  key: string,
): number | null | undefined {
  const row = db
    .prepare('SELECT value FROM limits WHERE scope_type = ? AND scope_id = ? AND key = ?')
    .get(scopeType, scopeId, key) as { value: number | null } | undefined | null;
  if (row == null) return undefined;
  return row.value == null ? null : Number(row.value);
}

/** The effective limit of a key for a user. null = unlimited. */
export function resolveLimit(
  db: DB,
  userId: string,
  roleId: string,
  key: string,
): number | null {
  const u = readScope(db, 'user', userId, key);
  if (u !== undefined) return u;
  const r = readScope(db, 'role', roleId, key);
  if (r !== undefined) return r;
  return DEFAULTS.get(key) ?? null;
}

/** A scope's configured values as a key->value map (existing rows only). */
export function scopeLimits(db: DB, scopeType: 'role' | 'user', scopeId: string): Record<string, number | null> {
  const rows = db
    .prepare('SELECT key, value FROM limits WHERE scope_type = ? AND scope_id = ?')
    .all(scopeType, scopeId) as { key: string; value: number | null }[];
  const out: Record<string, number | null> = {};
  for (const row of rows) out[row.key] = row.value == null ? null : Number(row.value);
  return out;
}

/**
 * Replaces *all* of a scope's limits with the ones given (PUT semantics): keys
 * present take their value, and any key absent is deleted, so it goes back to
 * inheriting from the next level.
 */
export function replaceScopeLimits(
  db: DB,
  scopeType: 'role' | 'user',
  scopeId: string,
  values: Record<string, number | null>,
): void {
  const insert = db.prepare(
    'INSERT INTO limits (scope_type, scope_id, key, value) VALUES (?, ?, ?, ?)',
  );
  db.transaction(() => {
    db.prepare('DELETE FROM limits WHERE scope_type = ? AND scope_id = ?').run(scopeType, scopeId);
    for (const [key, value] of Object.entries(values)) insert.run(scopeType, scopeId, key, value);
  })();
}
