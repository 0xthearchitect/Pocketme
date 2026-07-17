import os from 'node:os';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { countUsers, requirePermission } from '../auth.js';
import { localInterfaces, processCpuUsage, type SystemInfo } from '../system.js';

/** Janela de medição do CPU: curta para o pedido não arrastar, longa que chegue
    para a amostra não ser ruído. */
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
    { schema: { tags: ['meta'], summary: 'Módulos ativos' }, preHandler: requirePermission() },
    async () => app.activeModules,
  );

  r.get(
    '/system',
    {
      schema: { tags: ['meta'], summary: 'Telemetria da máquina e do servidor' },
      preHandler: requirePermission('dashboard:read'),
    },
    async (): Promise<SystemInfo> => {
      const cpus = os.cpus();
      // A mesma fonte da quota (core/storage.ts): com um teto definido, o
      // dashboard mede-se contra ele, não contra o disco inteiro — senão
      // "14 MB of 792 GB" continuava a aparecer depois de o dono baixar o
      // teto para 23 GB nas definições, e as duas vistas contradiziam-se.
      const disk = app.storage.status();
      return {
        cpu: {
          usage: await processCpuUsage(CPU_SAMPLE_MS),
          cores: cpus.length,
          model: cpus[0]?.model.trim() ?? 'desconhecido',
        },
        memory: { used: process.memoryUsage().rss, total: os.totalmem() },
        storage: disk.disk === null ? null : { used: disk.used, total: disk.limit ?? disk.disk },
        network: { hostname: os.hostname(), interfaces: localInterfaces() },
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
