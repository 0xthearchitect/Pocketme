import { buildApp } from './app.js';
import { loadConfig } from './core/config.js';
import { startMdns } from './core/mdns.js';

const config = loadConfig();
const app = await buildApp(config);

// Anúncio mDNS (<nome>.local na LAN) — só aqui, no servidor a sério: buildApp()
// (que os testes usam) nunca abre sockets UDP. Best-effort, não bloqueia o arranque.
app.mdns.current = startMdns(app);
app.addHook('onClose', async () => {
  app.mdns.current?.stop();
});

// Modo sidecar: termina quando o processo pai (app desktop) morre, mesmo
// que este não consiga fazer o kill (crash, SIGKILL, SIGTERM sem handler).
const parentPid = Number(process.env.POCKETME_PARENT_PID);
if (parentPid) {
  setInterval(() => {
    try {
      process.kill(parentPid, 0);
    } catch {
      app.log.info(`processo pai ${parentPid} terminou — a desligar sidecar`);
      process.exit(0);
    }
  }, 3000).unref();
}

try {
  await app.listen({ host: config.host, port: config.port });
  app.log.info(`Pocketme Server (${config.edition}) — OpenAPI em http://${config.host}:${config.port}/docs`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
