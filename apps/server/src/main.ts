import path from 'node:path';
import { buildApp } from './app.js';
import { loadConfig } from './core/config.js';
import { startLlmnr } from './core/llmnr.js';
import { startMdns } from './core/mdns.js';
import { HTTPS_PORT, ensureLocalCert, isHttpsEnabled, startTlsTerminator } from './core/tls.js';

const config = loadConfig();
const app = await buildApp(config);

// LAN name resolution — only here, in the real server: buildApp(), which tests
// use, never opens UDP sockets. Both are best-effort and don't block startup.
// mDNS covers <name>.local (Apple/mobile/Linux+Avahi), LLMNR the plain name
// (native to Windows), so each OS resolves in the protocol it already speaks.
app.mdns.current = startMdns(app);
const llmnr = startLlmnr(app);

// Optional HTTPS for apps that require it — only here, in the real server.
// `refresh` reads the https.enabled setting and starts or stops the TLS
// terminator; PUT /settings/https calls it to toggle live. This closure doesn't
// exist under buildApp, so no test ever opens a TLS socket.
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

// Sidecar mode: exit when the parent process (the desktop app) dies, even if it
// couldn't kill us itself (crash, SIGKILL, SIGTERM without a handler).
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
