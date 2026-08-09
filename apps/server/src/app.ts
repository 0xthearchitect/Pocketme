import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { registerAudit } from './core/audit.js';
import { registerAuthHook } from './core/auth.js';
import type { Config } from './core/config.js';
import { openDb, type DB, type EmbeddedMigration } from './core/db.js';
import { EventBus } from './core/events.js';
import { isModuleActive, type AtlasModule } from './core/modules.js';
import { registerPresence } from './core/presence.js';
import { registerStorage } from './core/storage.js';
import { registerAuthRoutes } from './core/routes/auth.js';
import { registerWsRoute } from './core/routes/ws.js';
import { registerMetaRoutes } from './core/routes/meta.js';
import { registerSecurityRoutes } from './core/routes/security.js';
import { registerSettingsRoutes } from './core/routes/settings.js';
import { registerStorageRoutes } from './core/routes/storage.js';
import { registerUserRoutes } from './core/routes/users.js';
import { registerWebClient } from './core/web.js';
import { chatModule } from './modules/chat.js';
import { filesModule } from './modules/files.js';
import { servicesModule } from './modules/services.js';
import './core/types.js';

// Open-source core modules. Business modules are injected by an overlay through
// opts.extraModules and never imported here, so the core holds no proprietary
// code.
const CORE_MODULES: AtlasModule[] = [chatModule, filesModule, servicesModule];

export interface BuildOptions {
  /** An already-open database (e.g. tests using :memory:). */
  db?: DB;
  /** Extra modules injected by an overlay. */
  extraModules?: AtlasModule[];
  /** Extra overlay migrations, applied after the core's. */
  extraMigrations?: EmbeddedMigration[];
}

export async function buildApp(config: Config, options: BuildOptions = {}): Promise<FastifyInstance> {
  const { db, extraModules = [], extraMigrations = [] } = options;
  const app = Fastify({
    logger: { level: config.logLevel },
    trustProxy: false,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.decorate('config', config);
  app.decorate('db', db ?? (await openDb(config.dbPath, extraMigrations)));
  app.decorate('events', new EventBus());
  // mDNS announcement holder: null in tests/buildApp; main.ts fills it with the
  // real responder, since only the real server opens UDP sockets.
  app.decorate('mdns', { current: null });
  app.decorate('https', { current: null });
  registerPresence(app);
  app.addHook('onClose', async () => {
    app.db.close();
  });

  if (config.rateLimit) {
    await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  }

  // Bearer tokens, not cookies, so an open CORS policy is acceptable here.
  //
  // `methods` has to be explicit: @fastify/cors defaults to GET,HEAD,POST, and
  // preflight would then reject PATCH/PUT/DELETE — every write the desktop
  // client makes, since it talks to us from a different origin.
  await app.register(cors, {
    origin: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  await app.register(websocket);

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Pocketme API',
        description: 'Business Operating System for SMEs — offline-first, modular, local AI',
        version: '0.1.0',
      },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  registerAudit(app);
  registerAuthHook(app);
  // Before the routes: the quota brake is a hook, and a hook only catches the
  // routes registered after it.
  registerStorage(app);

  const active = [...CORE_MODULES, ...extraModules].filter((m) =>
    isModuleActive(m.manifest, config.edition),
  );
  app.decorate('activeModules', active.map((m) => m.manifest));

  registerMetaRoutes(app);
  registerAuthRoutes(app);
  registerStorageRoutes(app);
  registerSettingsRoutes(app);
  registerUserRoutes(app);
  registerSecurityRoutes(app);
  registerWsRoute(app);
  for (const mod of active) {
    await mod.register(app);
  }

  // Web client (browser access), always last: it only catches what no other
  // route claimed, so it can't shadow the API. Off by default — see core/web.ts.
  registerWebClient(app);

  return app;
}
