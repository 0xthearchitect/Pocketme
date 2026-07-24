import { buildApp } from './app.js';
import { loadConfig } from './core/config.js';
import { startLlmnr } from './core/llmnr.js';
import { startMdns } from './core/mdns.js';

const config = loadConfig();
const app = await buildApp(config);

// Resolução por nome na LAN — só aqui, no servidor a sério: buildApp() (que os
// testes usam) nunca abre sockets UDP. Ambos best-effort, não bloqueiam o
// arranque. mDNS: <nome>.local (Apple/telemóvel/Linux+Avahi). LLMNR: nome
// simples (Windows nativo). Juntos cobrem cada SO pela sua via nativa.
app.mdns.current = startMdns(app);
const llmnr = startLlmnr(app);
app.addHook('onClose', async () => {
  app.mdns.current?.stop();
  llmnr.stop();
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
