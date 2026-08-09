import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requirePermission } from '../auth.js';
import { effectiveMdnsName, writeMdnsName } from '../mdns.js';
import { HTTPS_PORT, isHttpsEnabled, writeHttpsEnabled } from '../tls.js';
import { isWebEnabled, writeWebEnabled } from '../web.js';

/**
 * Server/machine settings (key/value in the `settings` table). Like the disk
 * ceiling, these belong to whoever hosts the machine, so they require the admin
 * tier (storage:manage).
 */

// mDNS label: 1-63 chars, [a-z0-9-], no leading or trailing hyphen. Same rule
// sanitizeName applies, but here it rejects rather than cleans, so the user can
// see the name won't do.
const MDNS_NAME = z
  .string()
  .regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, 'Use lowercase letters, numbers and hyphens only.');

export function registerSettingsRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.put(
    '/settings/mdns',
    {
      schema: {
        tags: ['meta'],
        summary: 'Set the name this server is announced as on the LAN (mDNS)',
        // A null or empty name reverts to the default (the machine's hostname).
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
      // Toggles live. `refresh` only exists in the real server (main.ts); in a
      // test it's undefined, so the setting persists without opening TLS sockets.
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
      // No refresh or restart needed: the handler reads the setting per request
      // (see core/web.ts) and the server already listens where it must.
      app.audit(req, 'settings.web', 'settings', 'web.enabled', { enabled: req.body.enabled });
      return { enabled: isWebEnabled(app.db) };
    },
  );
}
