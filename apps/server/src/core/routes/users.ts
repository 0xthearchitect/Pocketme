import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  clearFailedLogins,
  createUser,
  findUserByUsername,
  listRoles,
  requirePermission,
  roleExists,
  setPassword,
} from '../auth.js';
import { now } from '../db.js';

/**
 * O papel valida-se contra a tabela `roles`, não contra um enum no schema: a
 * lista de papéis é extensível por overlays (ADR-0002), e um enum fixo aqui
 * recusaria os papéis que o Business cria na sua migração.
 */
const roleName = z.string().min(1).max(64);

export function registerUserRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/roles',
    {
      schema: { tags: ['users'], summary: 'Existing roles' },
      preHandler: requirePermission('users:read'),
    },
    async () => listRoles(app.db),
  );

  r.get(
    '/users',
    {
      schema: {
        tags: ['users'],
        summary: 'List users',
        querystring: z.object({ include_inactive: z.coerce.boolean().default(false) }),
      },
      preHandler: requirePermission('users:read'),
    },
    async (req) => {
      const where = req.query.include_inactive ? '1=1' : 'u.deleted_at IS NULL';
      return app.db
        .prepare(
          `SELECT u.id, u.username, u.display_name, u.avatar_color, u.avatar_image, r.name AS role,
                  u.created_at, (u.deleted_at IS NULL) AS active
           FROM users u JOIN roles r ON r.id = u.role_id
           WHERE ${where} ORDER BY u.username`,
        )
        .all();
    },
  );

  r.post(
    '/users',
    {
      schema: {
        tags: ['users'],
        summary: 'Create user (admin)',
        body: z.object({
          username: z.string().min(3).max(64).regex(/^[a-z0-9_.-]+$/i),
          password: z.string().min(8).max(256),
          display_name: z.string().min(1).max(128).optional(),
          role: roleName,
        }),
      },
      preHandler: requirePermission('users:manage'),
    },
    async (req, reply) => {
      const { username, password, display_name, role } = req.body;
      if (findUserByUsername(app.db, username)) {
        return reply.code(409).send({ error: 'Username already exists' });
      }
      if (!roleExists(app.db, role)) return reply.code(400).send({ error: 'Invalid role' });
      const id = await createUser(app.db, {
        username,
        password,
        displayName: display_name ?? username,
        role,
      });
      app.audit(req, 'user.create', 'user', id, { username, role });
      return reply.code(201).send({ id, username, role });
    },
  );

  r.patch(
    '/users/:id',
    {
      schema: {
        tags: ['users'],
        summary: 'Update user (role, name, activate/deactivate)',
        params: z.object({ id: z.string() }),
        body: z.object({
          display_name: z.string().min(1).max(128).optional(),
          role: roleName.optional(),
          active: z.boolean().optional(),
        }),
      },
      preHandler: requirePermission('users:manage'),
    },
    async (req, reply) => {
      const { id } = req.params;
      const user = app.db
        .prepare('SELECT id, display_name, role_id FROM users WHERE id = ?')
        .get(id) as { id: string; display_name: string; role_id: string } | undefined;
      if (!user) return reply.code(404).send({ error: 'User not found' });
      // Evita que um admin se tranque a si próprio fora (desativar/despromover a si).
      if (id === req.user!.id && (req.body.active === false || req.body.role !== undefined)) {
        return reply.code(400).send({ error: "You can't change your own role/status here" });
      }
      const b = req.body;
      let roleId = user.role_id;
      if (b.role) {
        const role = app.db.prepare('SELECT id FROM roles WHERE name = ?').get(b.role) as
          | { id: string }
          | undefined;
        if (!role) return reply.code(400).send({ error: 'Invalid role' });
        roleId = role.id;
      }
      app.db
        .prepare(
          `UPDATE users SET display_name = ?, role_id = ?,
             deleted_at = CASE WHEN ? IS NULL THEN deleted_at WHEN ? THEN NULL ELSE ? END,
             updated_at = ?
           WHERE id = ?`,
        )
        .run(
          b.display_name ?? user.display_name,
          roleId,
          b.active === undefined ? null : 1,
          b.active ? 1 : 0,
          now(),
          now(),
          id,
        );
      if (b.active === false) {
        // Sessões do desativado deixam de valer.
        app.db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now(), id);
      }
      app.audit(req, 'user.update', 'user', id, b);
      return { ok: true };
    },
  );

  r.post(
    '/users/:id/password',
    {
      schema: {
        tags: ['users'],
        summary: 'Reset a user\'s password (admin)',
        params: z.object({ id: z.string() }),
        body: z.object({ password: z.string().min(8).max(256) }),
      },
      preHandler: requirePermission('users:manage'),
    },
    async (req, reply) => {
      const user = app.db.prepare('SELECT id FROM users WHERE id = ?').get(req.params.id);
      if (!user) return reply.code(404).send({ error: 'User not found' });
      await setPassword(app.db, req.params.id, req.body.password);
      app.db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now(), req.params.id);
      // Um reset por admin é também a saída de um lockout: destranca a conta.
      clearFailedLogins(app.db, req.params.id);
      app.audit(req, 'user.password_reset', 'user', req.params.id);
      return { ok: true };
    },
  );
}
