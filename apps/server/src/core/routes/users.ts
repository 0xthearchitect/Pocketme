import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { createUser, findUserByUsername, requirePermission } from '../auth.js';

export function registerUserRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/users',
    {
      schema: { tags: ['users'], summary: 'Listar utilizadores' },
      preHandler: requirePermission('users:read'),
    },
    async () => {
      return app.db
        .prepare(
          `SELECT u.id, u.username, u.display_name, r.name AS role, u.created_at
           FROM users u JOIN roles r ON r.id = u.role_id
           WHERE u.deleted_at IS NULL ORDER BY u.username`,
        )
        .all();
    },
  );

  r.post(
    '/users',
    {
      schema: {
        tags: ['users'],
        summary: 'Criar utilizador (admin)',
        body: z.object({
          username: z.string().min(3).max(64).regex(/^[a-z0-9_.-]+$/i),
          password: z.string().min(8).max(256),
          display_name: z.string().min(1).max(128).optional(),
          role: z.enum(['admin', 'manager', 'member', 'cashier']),
        }),
      },
      preHandler: requirePermission('users:manage'),
    },
    async (req, reply) => {
      const { username, password, display_name, role } = req.body;
      if (findUserByUsername(app.db, username)) {
        return reply.code(409).send({ error: 'Username já existe' });
      }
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
}
