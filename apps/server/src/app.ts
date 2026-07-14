import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { registerAudit } from './core/audit.js';
import { registerAuthHook } from './core/auth.js';
import type { Config } from './core/config.js';
import { openDb, type DB } from './core/db.js';
import { isModuleActive, type AtlasModule } from './core/modules.js';
import { registerAuthRoutes } from './core/routes/auth.js';
import { registerMetaRoutes } from './core/routes/meta.js';
import { registerUserRoutes } from './core/routes/users.js';
import { chatModule } from './modules/chat.js';
import { customersModule } from './modules/customers.js';
import { productsModule } from './modules/products.js';
import { salesModule } from './modules/sales.js';
import { tasksModule } from './modules/tasks.js';
import { wikiModule } from './modules/wiki.js';
import './core/types.js';

const ALL_MODULES: AtlasModule[] = [
  wikiModule,
  tasksModule,
  chatModule,
  productsModule,
  customersModule,
  salesModule,
];

export async function buildApp(config: Config, db?: DB): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: config.logLevel },
    trustProxy: false,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.decorate('config', config);
  app.decorate('db', db ?? openDb(config.dbPath));
  app.addHook('onClose', async () => {
    app.db.close();
  });

  if (config.rateLimit) {
    await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  }

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Atlas API',
        description: 'Sistema Operativo Empresarial para PMEs — offline-first, modular, IA local',
        version: '0.1.0',
      },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  registerAudit(app);
  registerAuthHook(app);

  const active = ALL_MODULES.filter((m) => isModuleActive(m.manifest, config.edition));
  app.decorate('activeModules', active.map((m) => m.manifest));

  registerMetaRoutes(app);
  registerAuthRoutes(app);
  registerUserRoutes(app);
  for (const mod of active) {
    await mod.register(app);
  }

  return app;
}
