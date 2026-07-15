import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { countUsers, requirePermission } from '../auth.js';

export function registerMetaRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get('/health', { schema: { tags: ['meta'], summary: 'Health check' } }, async () => ({
    status: 'ok',
    edition: app.config.edition,
    initialized: countUsers(app.db) > 0,
    time: new Date().toISOString(),
  }));

  r.get(
    '/modules',
    { schema: { tags: ['meta'], summary: 'Módulos ativos' }, preHandler: requirePermission() },
    async () => app.activeModules,
  );

  r.get(
    '/presence',
    {
      schema: { tags: ['meta'], summary: 'Utilizadores online' },
      preHandler: requirePermission('chat:read'),
    },
    async () => ({ online: app.presence.online() }),
  );

  r.get(
    '/audit',
    {
      schema: {
        tags: ['meta'],
        summary: 'Consultar auditoria',
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(500).default(100),
          action: z.string().optional(),
          user_id: z.string().optional(),
        }),
      },
      preHandler: requirePermission('audit:read'),
    },
    async (req) => {
      const { limit, action, user_id } = req.query;
      const where: string[] = [];
      const params: unknown[] = [];
      if (action) {
        where.push('action = ?');
        params.push(action);
      }
      if (user_id) {
        where.push('user_id = ?');
        params.push(user_id);
      }
      const sql = `SELECT id, ts, user_id, action, entity, entity_id, details, ip FROM audit_log
                   ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                   ORDER BY id DESC LIMIT ?`;
      return app.db.prepare(sql).all(...params, limit);
    },
  );
}
