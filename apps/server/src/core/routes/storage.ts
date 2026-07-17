import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requirePermission } from '../auth.js';
import type { StorageStatus } from '../storage.js';

/**
 * A quota de disco (core/storage.ts) exposta às definições.
 *
 * É uma definição da máquina, não da conta: quem manda no disco é quem aloja o
 * servidor, por isso pede permissões próprias — que hoje só o admin tem, pelo
 * seu '*'. O dashboard já mostra o espaço usado a quem tem dashboard:read;
 * mexer no teto é outra conversa.
 */

/**
 * Teto mínimo. A BD vazia com o WAL já pesa alguns MB, e um teto abaixo disso
 * punha a app cheia logo no primeiro arranque — não é um limite, é um tijolo.
 */
const MIN_LIMIT = 64 * 1024 * 1024;

export function registerStorageRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/storage',
    {
      schema: { tags: ['meta'], summary: 'Espaço usado e teto definido' },
      preHandler: requirePermission('storage:read'),
    },
    async (): Promise<StorageStatus> => app.storage.status(),
  );

  r.put(
    '/storage',
    {
      schema: {
        tags: ['meta'],
        summary: 'Definir o teto de disco (null = sem limite)',
        body: z.object({ limit: z.number().int().min(MIN_LIMIT).nullable() }),
      },
      preHandler: requirePermission('storage:manage'),
    },
    async (req): Promise<StorageStatus> => {
      // Um teto abaixo do que já está ocupado é legítimo: quer dizer "para de
      // crescer", e a app fica cheia até o dono libertar espaço ou o subir.
      app.storage.setLimit(req.body.limit);
      app.audit(req, 'storage.limit', 'settings', 'storage.limit_bytes', { limit: req.body.limit });
      return app.storage.status();
    },
  );
}
