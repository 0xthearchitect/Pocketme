import path from 'node:path';
import { buildApp } from './app.js';
import { loadConfig } from './core/config.js';
import { startLlmnr } from './core/llmnr.js';
import { startMdns } from './core/mdns.js';
import { HTTPS_PORT, ensureLocalCert, isHttpsEnabled, startTlsTerminator } from './core/tls.js';

const config = loadConfig();
const app = await buildApp(config);

// Resolução por nome na LAN — só aqui, no servidor a sério: buildApp() (que os
// testes usam) nunca abre sockets UDP. Ambos best-effort, não bloqueiam o
// arranque. mDNS: <nome>.local (Apple/telemóvel/Linux+Avahi). LLMNR: nome
// simples (Windows nativo). Juntos cobrem cada SO pela sua via nativa.
app.mdns.current = startMdns(app);
const llmnr = startLlmnr(app);

// HTTPS opcional (para apps como o Vaultwarden): só aqui, no servidor a sério.
// `refresh` lê a setting https.enabled e (re)arranca/para o terminador TLS —
// o PUT /settings/https chama-o para ligar/desligar ao vivo. Em buildApp (testes)
// esta closure não existe, por isso nenhum teste abre um socket TLS.
app.https.refresh = async () => {
  if (isHttpsEnabled(app.db)) {
    if (!app.https.current) {
      const { cert, key } = await ensureLocalCert(path.dirname(app.config.dbPath));
      app.https.current = startTlsTerminator({
        cert,
        key,
        listenPort: HTTPS_PORT,
        targetPort: config.port,
        log: app.log,
      });
    }
  } else {
    app.https.current?.close();
    app.https.current = null;
  }
};
await app.https.refresh();

app.addHook('onClose', async () => {
  app.mdns.current?.stop();
  llmnr.stop();
  app.https.current?.close();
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
