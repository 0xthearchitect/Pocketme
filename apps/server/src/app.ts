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

// Módulos do núcleo open-source (Pocketme). Os módulos business são
// injetados por um overlay (repo pocketwork) via opts.extraModules —
// nunca importados aqui, para o core não conter código proprietário.
const CORE_MODULES: AtlasModule[] = [chatModule, filesModule, servicesModule];

export interface BuildOptions {
  /** Base de dados já aberta (ex.: testes com :memory:). */
  db?: DB;
  /** Módulos adicionais injetados por um overlay (ex.: business). */
  extraModules?: AtlasModule[];
  /** Migrações adicionais do overlay, aplicadas depois das do core. */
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
  // Holder do anúncio mDNS: null nos testes/buildApp; main.ts preenche-o com o
  // respondedor a sério (só o servidor real abre sockets UDP).
  app.decorate('mdns', { current: null });
  app.decorate('https', { current: null });
  registerPresence(app);
  app.addHook('onClose', async () => {
    app.db.close();
  });

  if (config.rateLimit) {
    await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  }

  // Tokens Bearer (não cookies) — CORS aberto é aceitável no servidor local.
  //
  // `methods` tem de ser explícito: o default do @fastify/cors é só
  // GET,HEAD,POST, e o preflight passaria a recusar PATCH/PUT/DELETE — todas as
  // escritas do cliente desktop, que fala de tauri://localhost para cá.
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
  // Antes das rotas: o travão da quota é um hook, e um hook só apanha as rotas
  // registadas depois dele.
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

  // Cliente web (acesso pelo browser), sempre por último: apanha só o que mais
  // nenhuma rota apanhou, para não haver hipótese de sombrear a API. Desligado
  // por omissão — ver core/web.ts.
  registerWebClient(app);

  return app;
}
