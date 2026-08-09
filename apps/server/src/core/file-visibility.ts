import { hasPermission } from './auth.js';
import type { DB } from './db.js';
import type { AuthUser } from './types.js';

/**
 * Visibility of the Files module's private folders. Deliberately shared between
 * the module, which injects the filter into every read query, and the WebSocket
 * channel, which uses it so private items aren't announced to people without
 * access. The tables come from core migrations, so the filter lives in core.
 *
 * `gates`   = private folders the user has no access to: not the owner, and not
 *             shared with them by user or by role.
 * `blocked` = those folders and their whole subtree — privacy inherits
 *             downwards, so a file deep inside a private folder stays hidden.
 *
 * Anyone with files:manage (or '*') sees everything: an empty filter, behaving
 * exactly as before this feature existed.
 */
export interface Visibility {
  /** `WITH RECURSIVE …` prefix to place before the SELECT (defines `blocked`). */
  cte: string;
  /** ` AND f.id NOT IN (…)` clause to append to the WHERE (alias `f` required). */
  clause: string;
  /** CTE parameters — these always precede the query's own parameters. */
  params: unknown[];
}

export function fileVisibility(user: AuthUser): Visibility {
  if (hasPermission(user, 'files:manage')) return { cte: '', clause: '', params: [] };
  const cte = `WITH RECURSIVE gates(id) AS (
      SELECT id FROM files WHERE private = 1
        AND (owner_id IS NULL OR owner_id != ?)
        AND id NOT IN (SELECT file_id FROM file_shares WHERE user_id = ?)
        AND id NOT IN (SELECT file_id FROM file_shares WHERE role_id = ?)
    ),
    blocked(id) AS (
      SELECT id FROM gates
      UNION ALL
      SELECT f.id FROM files f JOIN blocked b ON f.parent_id = b.id
    ) `;
  return {
    cte,
    clause: ' AND f.id NOT IN (SELECT id FROM blocked)',
    params: [user.id, user.id, user.roleId],
  };
}

/**
 * Is a given item visible to the user? Uses the same `blocked` CTE: the id is
 * visible when it isn't blocked. `== null` rather than `!== undefined` because
 * the sidecar's bun:sqlite returns null and better-sqlite3 undefined when
 * .get() finds no row.
 */
export function canSeeFile(db: DB, user: AuthUser, id: string): boolean {
  if (hasPermission(user, 'files:manage')) return true;
  const vis = fileVisibility(user);
  return db.prepare(`${vis.cte}SELECT 1 FROM blocked WHERE id = ?`).get(...vis.params, id) == null;
}
