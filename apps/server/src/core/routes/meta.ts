import os from 'node:os';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { countUsers, requirePermission } from '../auth.js';
import { effectiveMdnsName } from '../mdns.js';
import { HTTPS_PORT, isHttpsEnabled } from '../tls.js';
import { localInterfaces, processCpuUsage, type SystemInfo } from '../system.js';
import { isWebEnabled } from '../web.js';

/** CPU sampling window: short enough not to drag the request out, long enough
    that the sample isn't noise. */
const CPU_SAMPLE_MS = 150;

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
    { schema: { tags: ['meta'], summary: 'Active modules' }, preHandler: requirePermission() },
    async () => app.activeModules,
  );

  r.get(
    '/system',
    {
      schema: { tags: ['meta'], summary: 'Machine and server telemetry' },
      preHandler: requirePermission('dashboard:read'),
    },
    async (): Promise<SystemInfo> => {
      const cpus = os.cpus();
      // Same source as the quota (core/storage.ts): when a ceiling is set, the
      // dashboard measures against it rather than the whole disk — otherwise
      // usage would still read against the full disk after the owner lowered
      // the ceiling, and the two views would contradict each other.
      const disk = app.storage.status();
      return {
        cpu: {
          usage: await processCpuUsage(CPU_SAMPLE_MS),
          cores: cpus.length,
          model: cpus[0]?.model.trim() ?? 'unknown',
        },
        memory: { used: process.memoryUsage().rss, total: os.totalmem() },
        storage: disk.disk === null ? null : { used: disk.used, total: disk.limit ?? disk.disk },
        network: {
          hostname: os.hostname(),
          mdnsName: effectiveMdnsName(app.db),
          interfaces: localInterfaces(),
          httpsEnabled: isHttpsEnabled(app.db),
          httpsPort: HTTPS_PORT,
          webEnabled: isWebEnabled(app.db),
        },
        server: {
          edition: app.config.edition,
          uptime: Math.round(process.uptime()),
          address: `${app.config.host}:${app.config.port}`,
          modules: app.activeModules.map((manifest) => manifest.name),
          online: app.presence.online().length,
          platform: `${os.type()} ${os.release()}`,
        },
      };
    },
  );

  r.get(
    '/presence',
    {
      schema: { tags: ['meta'], summary: 'Online users' },
      preHandler: requirePermission('chat:read'),
    },
    async () => ({ online: app.presence.online() }),
  );

  r.get(
    '/audit',
    {
      schema: {
        tags: ['meta'],
        summary: 'Query the audit log',
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(500).default(100),
          action: z.string().optional(),
          user_id: z.string().optional(),
          // Pagination cursor: entries with id < before (the older ones).
          before: z.coerce.number().int().positive().optional(),
        }),
      },
      preHandler: requirePermission('audit:read'),
    },
    async (req) => {
      const { limit, action, user_id, before } = req.query;
      const where: string[] = [];
      const params: unknown[] = [];
      if (action) {
        where.push('a.action = ?');
        params.push(action);
      }
      if (user_id) {
        where.push('a.user_id = ?');
        params.push(user_id);
      }
      if (before !== undefined) {
        where.push('a.id < ?');
        params.push(before);
      }
      // Join the author: a bare user id means nothing to someone reading the
      // log. LEFT because an entry may have no author (system actions) or the
      // user may since have been deleted.
      const sql = `SELECT a.id, a.ts, a.user_id, u.display_name AS user_name, a.action,
                          a.entity, a.entity_id, a.details, a.ip
                   FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
                   ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                   ORDER BY a.id DESC LIMIT ?`;
      return app.db.prepare(sql).all(...params, limit);
    },
  );
}
