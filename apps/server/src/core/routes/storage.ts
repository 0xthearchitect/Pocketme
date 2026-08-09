import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requirePermission } from '../auth.js';
import type { StorageStatus } from '../storage.js';

/**
 * The disk quota (core/storage.ts) exposed to settings.
 *
 * A machine setting, not an account one: the disk belongs to whoever hosts the
 * server, so it takes its own permission. The dashboard already shows usage to
 * anyone with dashboard:read; changing the ceiling is another matter.
 */

/**
 * Minimum ceiling. An empty DB with its WAL already weighs a few MB, and a
 * ceiling below that would report the app full on first boot.
 */
const MIN_LIMIT = 64 * 1024 * 1024;

export function registerStorageRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/storage',
    {
      schema: { tags: ['meta'], summary: 'Used space and configured limit' },
      preHandler: requirePermission('storage:read'),
    },
    async (): Promise<StorageStatus> => app.storage.status(),
  );

  r.put(
    '/storage',
    {
      schema: {
        tags: ['meta'],
        summary: 'Set the disk limit (null = unlimited)',
        body: z.object({ limit: z.number().int().min(MIN_LIMIT).nullable() }),
      },
      preHandler: requirePermission('storage:manage'),
    },
    async (req): Promise<StorageStatus> => {
      // A ceiling below current usage is legitimate: it means "stop growing",
      // and the app stays full until space is freed or the ceiling is raised.
      app.storage.setLimit(req.body.limit);
      app.audit(req, 'storage.limit', 'settings', 'storage.limit_bytes', { limit: req.body.limit });
      return app.storage.status();
    },
  );
}
