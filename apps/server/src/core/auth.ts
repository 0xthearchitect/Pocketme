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

// ── Lockout por conta (anti-força-bruta) ────────────────────────────────────
// O rate-limit do Fastify no /auth/login é por IP; um atacante que rode IPs
// passa por baixo dele. Isto conta falhas por conta e, ao cruzar o limiar,
// tranca-a por um tempo que dobra a cada falha extra (backoff), até um teto.
const LOCKOUT_THRESHOLD = 5; // falhas consecutivas antes de trancar
const LOCKOUT_BASE_MS = 60_000; // 1 min na primeira tranca
const LOCKOUT_MAX_MS = 30 * 60_000; // teto de 30 min

/** ms que faltam até a conta destrancar, ou 0 se não está trancada. */
export function lockoutRemainingMs(user: Pick<UserRow, 'locked_until'>): number {
  if (!user.locked_until) return 0;
  const remaining = new Date(user.locked_until).getTime() - Date.now();
  return remaining > 0 ? remaining : 0;
}

/**
 * Regista uma falha de login. Ao atingir o limiar, tranca a conta por
 * base·2^(falhas extra) até ao teto. Devolve o novo estado para auditar.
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

/** Login com sucesso (ou reset de password por admin): zera o contador e destranca. */
export function clearFailedLogins(db: DB, userId: string): void {
  db.prepare('UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = ?').run(userId);
}

/**
 * Aplica o teto de dispositivos (limite auth.max_sessions): mantém as `max`
 * sessões ativas mais recentes e revoga as mais antigas. Chama-se DEPOIS de
 * criar a nova sessão, por isso a que acabou de entrar (a mais recente) nunca é
 * a revogada. `max` null/< 1 = sem teto (um 0 não tranca ninguém à saída — seria
 * revogar a própria sessão recém-criada e deixar o utilizador com um token morto).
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
 * As permissões efetivas de um utilizador: a base do seu papel, ajustada pelos
 * overrides pessoais (secção de Segurança). O efetivo é
 *
 *     permissões(papel) ∪ grants(user) \ denies(user)
 *
 * com uma exceção que protege o super-admin: quem tem '*' fica com '*' aconteça
 * o que acontecer — um deny nunca tranca o admin fora, e como '*' satisfaz
 * qualquer verificação (hasPermission), tirar-lhe uma permissão concreta seria
 * inócuo na mesma. `userId` é opcional para os chamadores que só querem a base
 * do papel (nenhum hoje, mas mantém a função reutilizável).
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
 * Os papéis que existem. Quem manda é a tabela, não uma lista no código: o
 * núcleo traz admin/moderator/member (migrações 0001 e 0007) e um overlay
 * acrescenta os seus na sua própria migração — o Business tem caixa e gestor
 * de stock, que o core não conhece nem precisa de conhecer (ADR-0002).
 */
export function listRoles(db: DB): string[] {
  const rows = db.prepare('SELECT name FROM roles ORDER BY name').all() as { name: string }[];
  return rows.map((row) => row.name);
}

// `!= null` (não `!== undefined`): o better-sqlite3 devolve undefined quando
// uma .get() não encontra linha, mas o bun:sqlite do binário sidecar devolve
// null — um `!== undefined` isolado ficava sempre true nesse driver, e esta
// função dizia que qualquer papel existia, sempre.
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

/** Guard por endpoint: exige autenticação e a permissão indicada (RBAC). */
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
