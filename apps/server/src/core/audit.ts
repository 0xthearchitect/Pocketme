import type { FastifyInstance, FastifyRequest } from 'fastify';

/** Decorates the app with the immutable audit log. */
export function registerAudit(app: FastifyInstance): void {
  const insert = app.db.prepare(
    `INSERT INTO audit_log (user_id, action, entity, entity_id, details, ip)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  app.decorate(
    'audit',
    (req: FastifyRequest, action: string, entity?: string, entityId?: string, details?: unknown) => {
      insert.run(
        req.user?.id ?? null,
        action,
        entity ?? null,
        entityId ?? null,
        details === undefined ? null : JSON.stringify(details),
        req.ip,
      );
    },
  );
}
