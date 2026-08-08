import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requirePermission } from '../auth.js';
import { effectiveMdnsName, writeMdnsName } from '../mdns.js';
import { HTTPS_PORT, isHttpsEnabled, writeHttpsEnabled } from '../tls.js';
import { isWebEnabled, writeWebEnabled } from '../web.js';

/**
 * Definições do servidor/máquina (chave/valor na tabela `settings`, já criada
 * por 0006_settings.sql — sem migração nova). Como o teto de disco
 * (core/routes/storage.ts), são do dono da máquina: pedem o tier de admin
 * (storage:manage), que hoje só o admin tem pelo seu '*'.
 */

// Rótulo mDNS: 1–63 chars, [a-z0-9-], sem hífen nas bordas. Mesma regra que o
// sanitizeName aplica — aqui recusa-se em vez de limpar, para o utilizador ver
// que o nome não serve.
const MDNS_NAME = z
  .string()
  .regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, 'Use só letras minúsculas, números e hífens.');

export function registerSettingsRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.put(
    '/settings/mdns',
    {
      schema: {
        tags: ['meta'],
        summary: 'Set the name this server is announced as on the LAN (mDNS)',
        // name null/vazio → volta ao default (hostname da máquina).
        body: z.object({ name: MDNS_NAME.nullable() }),
      },
      preHandler: requirePermission('storage:manage'),
    },
    async (req) => {
      writeMdnsName(app.db, req.body.name);
      app.mdns.current?.announce();
      app.audit(req, 'settings.mdns', 'settings', 'mdns.name', { name: req.body.name });
      return { name: effectiveMdnsName(app.db) };
    },
  );

  r.put(
    '/settings/https',
    {
      schema: {
        tags: ['meta'],
        summary: 'Enable/disable the local HTTPS terminator (for apps that require it)',
        body: z.object({ enabled: z.boolean() }),
      },
      preHandler: requirePermission('storage:manage'),
    },
    async (req) => {
      writeHttpsEnabled(app.db, req.body.enabled);
      // Liga/desliga ao vivo. `refresh` só existe no servidor a sério (main.ts);
      // num teste é undefined → só persiste a setting, sem abrir sockets TLS.
      await app.https.refresh?.();
      app.audit(req, 'settings.https', 'settings', 'https.enabled', { enabled: req.body.enabled });
      return { enabled: isHttpsEnabled(app.db), port: HTTPS_PORT };
    },
  );

  r.put(
    '/settings/web',
    {
      schema: {
        tags: ['meta'],
        summary: 'Enable/disable serving the app to web browsers',
        body: z.object({ enabled: z.boolean() }),
      },
      preHandler: requirePermission('storage:manage'),
    },
    async (req) => {
      writeWebEnabled(app.db, req.body.enabled);
      // Sem refresh nem reinício: o handler lê a setting a cada pedido (ver
      // core/web.ts) e o servidor já escuta onde tem de escutar.
      app.audit(req, 'settings.web', 'settings', 'web.enabled', { enabled: req.body.enabled });
      return { enabled: isWebEnabled(app.db) };
    },
  );
}
