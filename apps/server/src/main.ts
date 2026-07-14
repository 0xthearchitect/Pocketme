import { buildApp } from './app.js';
import { loadConfig } from './core/config.js';

const config = loadConfig();
const app = await buildApp(config);

try {
  await app.listen({ host: config.host, port: config.port });
  app.log.info(`Atlas Server (${config.edition}) — OpenAPI em http://${config.host}:${config.port}/docs`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
