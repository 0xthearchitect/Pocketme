import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  countUsers,
  createSession,
  createUser,
  findUserByUsername,
  requirePermission,
  revokeSession,
  setPassword,
  verifyPassword,
} from '../auth.js';
import { now } from '../db.js';

const credentialsSchema = z.object({
  username: z.string().min(3).max(64).regex(/^[a-z0-9_.-]+$/i),
  password: z.string().min(8).max(256),
  display_name: z.string().min(1).max(128).optional(),
  device_name: z.string().max(128).optional(),
});

export function registerAuthRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  // Bootstrap: só funciona enquanto não existir nenhum utilizador.
  // O primeiro registo cria o administrador da instância.
  r.post(
    '/auth/register',
    {
      schema: {
        tags: ['auth'],
        summary: 'Bootstrap do primeiro administrador',
        body: credentialsSchema,
      },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      if (countUsers(app.db) > 0) {
        return reply.code(403).send({
          error: 'Instância já inicializada; peça a um administrador para criar a conta em /users',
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
      schema: { tags: ['auth'], summary: 'Login com sessão por dispositivo', body: credentialsSchema },
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const { username, password, device_name } = req.body;
      const user = findUserByUsername(app.db, username);
      const ok = user && (await verifyPassword(user.password_hash, password));
      if (!ok) {
        app.audit(req, 'user.login_failed', 'user', undefined, { username });
        return reply.code(401).send({ error: 'Credenciais inválidas' });
      }
      const session = createSession(
        app.db,
        user.id,
        device_name ?? 'desconhecido',
        app.config.sessionTtlHours,
      );
      app.audit(req, 'user.login', 'user', user.id, { session_id: session.sessionId });
      return {
        token: session.token,
        expires_at: session.expiresAt,
        user: { id: user.id, username: user.username, display_name: user.display_name, role: user.role_name },
      };
    },
  );

  r.get(
    '/auth/me',
    { schema: { tags: ['auth'], summary: 'Sessão atual' }, preHandler: requirePermission() },
    async (req) => {
      const u = req.user!;
      const row = app.db.prepare('SELECT avatar_color FROM users WHERE id = ?').get(u.id) as
        | { avatar_color: string | null }
        | undefined;
      return {
        id: u.id,
        username: u.username,
        display_name: u.displayName,
        avatar_color: row?.avatar_color ?? null,
        role: u.role,
        permissions: [...u.permissions].sort(),
      };
    },
  );

  r.patch(
    '/auth/me',
    {
      schema: {
        tags: ['auth'],
        summary: 'Atualizar o próprio perfil',
        body: z.object({
          display_name: z.string().min(1).max(128).optional(),
          avatar_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
        }),
      },
      preHandler: requirePermission(),
    },
    async (req) => {
      const b = req.body;
      const current = app.db
        .prepare('SELECT display_name, avatar_color FROM users WHERE id = ?')
        .get(req.user!.id) as { display_name: string; avatar_color: string | null };
      app.db
        .prepare('UPDATE users SET display_name = ?, avatar_color = ?, updated_at = ? WHERE id = ?')
        .run(
          b.display_name ?? current.display_name,
          b.avatar_color === undefined ? current.avatar_color : b.avatar_color,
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
        summary: 'Mudar a própria password',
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
        return reply.code(403).send({ error: 'Password atual incorreta' });
      }
      await setPassword(app.db, req.user!.id, req.body.new_password);
      app.audit(req, 'profile.password_change', 'user', req.user!.id);
      return { ok: true };
    },
  );

  r.post(
    '/auth/logout',
    { schema: { tags: ['auth'], summary: 'Revogar a sessão atual' }, preHandler: requirePermission() },
    async (req) => {
      revokeSession(app.db, req.user!.sessionId, req.user!.id);
      app.audit(req, 'session.revoke', 'session', req.user!.sessionId);
      return { ok: true };
    },
  );

  r.get(
    '/auth/sessions',
    { schema: { tags: ['auth'], summary: 'Sessões do utilizador' }, preHandler: requirePermission() },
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
        summary: 'Revogar uma sessão (por dispositivo)',
        params: z.object({ id: z.string() }),
      },
      preHandler: requirePermission(),
    },
    async (req, reply) => {
      const ok = revokeSession(app.db, req.params.id, req.user!.id);
      if (!ok) return reply.code(404).send({ error: 'Sessão não encontrada' });
      app.audit(req, 'session.revoke', 'session', req.params.id);
      return { ok: true };
    },
  );
}
