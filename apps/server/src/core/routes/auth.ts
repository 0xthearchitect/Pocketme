import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  clearFailedLogins,
  countUsers,
  createSession,
  createUser,
  enforceSessionCap,
  findUserByUsername,
  lockoutRemainingMs,
  recordFailedLogin,
  requirePermission,
  revokeSession,
  setPassword,
  verifyPassword,
} from '../auth.js';
import { resolveLimit } from '../limits.js';
import { now } from '../db.js';

const credentialsSchema = z.object({
  username: z.string().min(3).max(64).regex(/^[a-z0-9_.-]+$/i),
  password: z.string().min(8).max(256),
  display_name: z.string().min(1).max(128).optional(),
  device_name: z.string().max(128).optional(),
});

/**
 * Avatar photo as a data URI. The client crops and resizes before sending, so
 * what arrives is always small; the cap exists to stop the field becoming file
 * storage by another route. Only formats the webview renders without plugins.
 */
const AVATAR_MAX_CHARS = 512 * 1024;
const avatarImageSchema = z
  .string()
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/, 'Invalid image')
  .max(AVATAR_MAX_CHARS, 'Image too large');

export function registerAuthRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  // Bootstrap: only works while no user exists. The first registration creates
  // the instance's administrator.
  r.post(
    '/auth/register',
    {
      schema: {
        tags: ['auth'],
        summary: 'Bootstrap the first administrator',
        body: credentialsSchema,
      },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      if (countUsers(app.db) > 0) {
        return reply.code(403).send({
          error: 'Instance already initialized; ask an administrator to create the account at /users',
        });
      }
      const { username, password, display_name } = req.body;
      const userId = await createUser(app.db, {
        username,
        password,
        displayName: display_name ?? username,
        role: 'admin',
      });
      app.audit(req, 'user.register', 'user', userId, { username, role: 'admin' });
      return reply.code(201).send({ id: userId, username, role: 'admin' });
    },
  );

  r.post(
    '/auth/login',
    {
      schema: { tags: ['auth'], summary: 'Login with a per-device session', body: credentialsSchema },
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const { username, password, device_name } = req.body;
      const user = findUserByUsername(app.db, username);

      // Account locked by repeated failures: refuse before touching the password.
      if (user) {
        const remainingMs = lockoutRemainingMs(user);
        if (remainingMs > 0) {
          app.audit(req, 'user.login_locked', 'user', user.id, { username });
          return reply.code(429).send({
            error: 'Account temporarily locked after repeated failed logins',
            retry_after_seconds: Math.ceil(remainingMs / 1000),
          });
        }
      }

      const ok = user ? await verifyPassword(user.password_hash, password) : false;

      if (!ok) {
        if (user) {
          const { failedCount, lockedUntil } = recordFailedLogin(app.db, user.id);
          app.audit(req, 'user.login_failed', 'user', user.id, {
            username,
            failed_count: failedCount,
            locked: lockedUntil != null,
          });
        } else {
          app.audit(req, 'user.login_failed', 'user', undefined, { username });
        }
        return reply.code(401).send({ error: 'Invalid credentials' });
      }

      // ok === true is only reachable with a real account (the dummy never passes).
      const account = user!;
      clearFailedLogins(app.db, account.id);
      const session = createSession(
        app.db,
        account.id,
        device_name ?? 'unknown',
        app.config.sessionTtlHours,
      );
      // Device cap: revokes the oldest sessions above the limit, always letting
      // the one just created through.
      enforceSessionCap(
        app.db,
        account.id,
        resolveLimit(app.db, account.id, account.role_id, 'auth.max_sessions'),
      );
      app.audit(req, 'user.login', 'user', account.id, { session_id: session.sessionId });
      return {
        token: session.token,
        expires_at: session.expiresAt,
        user: {
          id: account.id,
          username: account.username,
          display_name: account.display_name,
          role: account.role_name,
        },
      };
    },
  );

  r.get(
    '/auth/me',
    { schema: { tags: ['auth'], summary: 'Current session' }, preHandler: requirePermission() },
    async (req) => {
      const u = req.user!;
      const row = app.db
        .prepare('SELECT avatar_color, avatar_image FROM users WHERE id = ?')
        .get(u.id) as { avatar_color: string | null; avatar_image: string | null } | undefined;
      return {
        id: u.id,
        username: u.username,
        display_name: u.displayName,
        avatar_color: row?.avatar_color ?? null,
        avatar_image: row?.avatar_image ?? null,
        role: u.role,
        // So the client knows which session is its own: revoking it signs you
        // out, and that has to be visible before it happens.
        session_id: u.sessionId,
        permissions: [...u.permissions].sort(),
      };
    },
  );

  r.patch(
    '/auth/me',
    {
      schema: {
        tags: ['auth'],
        summary: 'Update your own profile',
        body: z.object({
          display_name: z.string().min(1).max(128).optional(),
          avatar_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
          /** null removes the photo, reverting to initials over the colour. */
          avatar_image: avatarImageSchema.nullable().optional(),
        }),
      },
      preHandler: requirePermission(),
    },
    async (req) => {
      const b = req.body;
      const current = app.db
        .prepare('SELECT display_name, avatar_color, avatar_image FROM users WHERE id = ?')
        .get(req.user!.id) as {
        display_name: string;
        avatar_color: string | null;
        avatar_image: string | null;
      };
      app.db
        .prepare(
          `UPDATE users SET display_name = ?, avatar_color = ?, avatar_image = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          b.display_name ?? current.display_name,
          b.avatar_color === undefined ? current.avatar_color : b.avatar_color,
          b.avatar_image === undefined ? current.avatar_image : b.avatar_image,
          now(),
          req.user!.id,
        );
      app.audit(req, 'profile.update', 'user', req.user!.id);
      return { ok: true };
    },
  );

  r.post(
    '/auth/password',
    {
      schema: {
        tags: ['auth'],
        summary: 'Change your own password',
        body: z.object({
          current_password: z.string().min(1).max(256),
          new_password: z.string().min(8).max(256),
        }),
      },
      preHandler: requirePermission(),
    },
    async (req, reply) => {
      const row = app.db
        .prepare('SELECT password_hash FROM users WHERE id = ?')
        .get(req.user!.id) as { password_hash: string };
      if (!(await verifyPassword(row.password_hash, req.body.current_password))) {
        return reply.code(403).send({ error: 'Current password is incorrect' });
      }
      await setPassword(app.db, req.user!.id, req.body.new_password);
      // Changing your own password signs out the other devices but keeps this
      // one — what anyone changing a password under suspicion expects.
      app.db
        .prepare(
          'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL',
        )
        .run(now(), req.user!.id, req.user!.sessionId);
      app.audit(req, 'profile.password_change', 'user', req.user!.id);
      return { ok: true };
    },
  );

  r.post(
    '/auth/logout',
    { schema: { tags: ['auth'], summary: 'Revoke the current session' }, preHandler: requirePermission() },
    async (req) => {
      revokeSession(app.db, req.user!.sessionId, req.user!.id);
      app.audit(req, 'session.revoke', 'session', req.user!.sessionId);
      return { ok: true };
    },
  );

  r.get(
    '/auth/sessions',
    { schema: { tags: ['auth'], summary: 'The user\'s sessions' }, preHandler: requirePermission() },
    async (req) => {
      return app.db
        .prepare(
          `SELECT id, device_name, created_at, last_used_at, expires_at, revoked_at
           FROM sessions WHERE user_id = ? ORDER BY created_at DESC`,
        )
        .all(req.user!.id);
    },
  );

  r.delete(
    '/auth/sessions/:id',
    {
      schema: {
        tags: ['auth'],
        summary: 'Revoke a session (by device)',
        params: z.object({ id: z.string() }),
      },
      preHandler: requirePermission(),
    },
    async (req, reply) => {
      const ok = revokeSession(app.db, req.params.id, req.user!.id);
      if (!ok) return reply.code(404).send({ error: 'Session not found' });
      app.audit(req, 'session.revoke', 'session', req.params.id);
      return { ok: true };
    },
  );
}
