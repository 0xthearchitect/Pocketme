import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { newId, now, type DB } from './db.js';
import type { AuthUser } from './types.js';

export const hashPassword = (password: string): Promise<string> => argonHash(password);
export const verifyPassword = (hash: string, password: string): Promise<boolean> =>
  argonVerify(hash, password).catch(() => false);

const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  role_id: string;
  role_name: string;
  failed_login_count: number;
  locked_until: string | null;
}

export function findUserByUsername(db: DB, username: string): UserRow | undefined {
  return db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.password_hash, u.role_id, r.name AS role_name,
              u.failed_login_count, u.locked_until
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.username = ? AND u.deleted_at IS NULL`,
    )
    .get(username) as UserRow | undefined;
}

// ── Per-account lockout (anti brute force) ──────────────────────────────────
// Fastify's rate limit on /auth/login is per IP, which an attacker rotating IPs
// slips under. This counts failures per account and, past the threshold, locks
// it for a time that doubles with each extra failure, up to a ceiling.
const LOCKOUT_THRESHOLD = 5; // consecutive failures before locking
const LOCKOUT_BASE_MS = 60_000; // 1 min on the first lock
const LOCKOUT_MAX_MS = 30 * 60_000; // 30 min ceiling

/** Milliseconds until the account unlocks, or 0 if it isn't locked. */
export function lockoutRemainingMs(user: Pick<UserRow, 'locked_until'>): number {
  if (!user.locked_until) return 0;
  const remaining = new Date(user.locked_until).getTime() - Date.now();
  return remaining > 0 ? remaining : 0;
}

/**
 * Records a failed login. On reaching the threshold, locks the account for
 * base·2^(extra failures) up to the ceiling. Returns the new state for auditing.
 */
export function recordFailedLogin(
  db: DB,
  userId: string,
): { failedCount: number; lockedUntil: string | null } {
  const row = db.prepare('SELECT failed_login_count FROM users WHERE id = ?').get(userId) as {
    failed_login_count: number;
  };
  const failedCount = row.failed_login_count + 1;
  let lockedUntil: string | null = null;
  if (failedCount >= LOCKOUT_THRESHOLD) {
    const ms = Math.min(LOCKOUT_BASE_MS * 2 ** (failedCount - LOCKOUT_THRESHOLD), LOCKOUT_MAX_MS);
    lockedUntil = new Date(Date.now() + ms).toISOString();
  }
  db.prepare('UPDATE users SET failed_login_count = ?, locked_until = ? WHERE id = ?').run(
    failedCount,
    lockedUntil,
    userId,
  );
  return { failedCount, lockedUntil };
}

/** Successful login (or an admin password reset): clears the counter and unlocks. */
export function clearFailedLogins(db: DB, userId: string): void {
  db.prepare('UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = ?').run(userId);
}

/**
 * Applies the device cap (auth.max_sessions): keeps the `max` most recent active
 * sessions and revokes the rest. Called after creating the new session, so the
 * one that just signed in is never the one revoked. null/< 1 means no cap.
 */
export function enforceSessionCap(db: DB, userId: string, max: number | null): void {
  if (max == null || max < 1) return;
  const active = db
    .prepare(
      `SELECT id FROM sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
       ORDER BY created_at DESC`,
    )
    .all(userId, now()) as { id: string }[];
  for (const s of active.slice(max)) {
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(now(), s.id);
  }
}

export function countUsers(db: DB): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL').get() as {
    n: number;
  };
  return row.n;
}

/**
 * A user's effective permissions: their role's base, adjusted by personal
 * overrides — role ∪ grants \ denies.
 *
 * One exception protects the super-admin: anyone holding '*' keeps it whatever
 * the overrides say, so a deny can never lock the admin out. `userId` is
 * optional for callers that only want the role's base.
 */
export function loadPermissions(db: DB, roleId: string, userId?: string): Set<string> {
  const rows = db
    .prepare('SELECT permission FROM role_permissions WHERE role_id = ?')
    .all(roleId) as { permission: string }[];
  const perms = new Set(rows.map((r) => r.permission));
  if (!userId || perms.has('*')) return perms;

  const overrides = db
    .prepare('SELECT permission, effect FROM user_permissions WHERE user_id = ?')
    .all(userId) as { permission: string; effect: 'grant' | 'deny' }[];
  for (const o of overrides) {
    if (o.effect === 'grant') perms.add(o.permission);
    else perms.delete(o.permission);
  }
  return perms;
}

export async function createUser(
  db: DB,
  input: { username: string; displayName: string; password: string; role: string },
): Promise<string> {
  const role = db.prepare('SELECT id FROM roles WHERE name = ?').get(input.role) as
    | { id: string }
    | undefined;
  if (!role) throw new Error(`Unknown role: ${input.role}`);
  const id = newId();
  const passwordHash = await hashPassword(input.password);
  db.prepare(
    `INSERT INTO users (id, username, display_name, password_hash, role_id)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(id, input.username, input.displayName, passwordHash, role.id);
  return id;
}

/**
 * The roles that exist. The table is the source of truth, not a list in code:
 * the core seeds admin/moderator/member and an overlay adds its own in its own
 * migration, which the core neither knows nor needs to know (ADR-0002).
 */
export function listRoles(db: DB): string[] {
  const rows = db.prepare('SELECT name FROM roles ORDER BY name').all() as { name: string }[];
  return rows.map((row) => row.name);
}

// `!= null`, not `!== undefined`: better-sqlite3 returns undefined when .get()
// finds no row, but the sidecar's bun:sqlite returns null — a lone
// `!== undefined` was always true there, so every role appeared to exist.
export const roleExists = (db: DB, name: string): boolean =>
  db.prepare('SELECT 1 FROM roles WHERE name = ?').get(name) != null;

export async function setPassword(db: DB, userId: string, password: string): Promise<void> {
  const hash = await hashPassword(password);
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hash,
    now(),
    userId,
  );
}

export function createSession(
  db: DB,
  userId: string,
  deviceName: string,
  ttlHours: number,
): { token: string; sessionId: string; expiresAt: string } {
  const token = randomBytes(32).toString('base64url');
  const sessionId = newId();
  const expiresAt = new Date(Date.now() + ttlHours * 3600_000).toISOString();
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, device_name, expires_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(sessionId, userId, hashToken(token), deviceName, expiresAt);
  return { token, sessionId, expiresAt };
}

export function revokeSession(db: DB, sessionId: string, userId: string): boolean {
  const result = db
    .prepare(
      `UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
    )
    .run(now(), sessionId, userId);
  return result.changes > 0;
}

export function resolveToken(db: DB, token: string): AuthUser | null {
  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.expires_at, u.id, u.username, u.display_name, u.role_id, r.name AS role_name
       FROM sessions s
       JOIN users u ON u.id = s.user_id AND u.deleted_at IS NULL
       JOIN roles r ON r.id = u.role_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL`,
    )
    .get(hashToken(token)) as
    | {
        session_id: string;
        expires_at: string;
        id: string;
        username: string;
        display_name: string;
        role_id: string;
        role_name: string;
      }
    | undefined;
  if (!row) return null;
  if (row.expires_at <= now()) return null;
  db.prepare('UPDATE sessions SET last_used_at = ? WHERE id = ?').run(now(), row.session_id);
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role_name,
    roleId: row.role_id,
    permissions: loadPermissions(db, row.role_id, row.id),
    sessionId: row.session_id,
  };
}

/** Hook global: resolve o Bearer token, se existir, e popula request.user. */
export function registerAuthHook(app: FastifyInstance): void {
  app.decorateRequest('user', null);
  app.addHook('onRequest', async (req: FastifyRequest) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) return;
    req.user = resolveToken(app.db, header.slice('Bearer '.length));
  });
}

export function hasPermission(user: AuthUser, permission: string): boolean {
  return user.permissions.has('*') || user.permissions.has(permission);
}

/** Per-endpoint guard: requires authentication and the given permission (RBAC). */
export function requirePermission(permission?: string) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!req.user) {
      return reply.code(401).send({ error: 'Authentication required' });
    }
    if (permission && !hasPermission(req.user, permission)) {
      return reply.code(403).send({ error: `Missing permission: ${permission}` });
    }
  };
}
