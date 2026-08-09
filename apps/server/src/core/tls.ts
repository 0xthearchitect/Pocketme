import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import type { FastifyBaseLogger } from 'fastify';
import type { DB } from './db.js';

/**
 * Optional HTTPS for Services apps that require it (some web apps refuse http
 * URLs, and the Web Crypto API only runs in a secure context).
 *
 * The main sidecar stays on http; when the owner enables HTTPS in Settings, a
 * TLS->TCP terminator starts on loopback, decrypts TLS and pipes the raw stream
 * to the local http port — carrying HTTP and WebSocket upgrades transparently,
 * without parsing. `https://127.0.0.1` counts as a secure context even with a
 * self-signed certificate. Started only from main.ts, never buildApp(), so tests
 * never open TLS sockets.
 */

/** Fixed TLS terminator port (loopback). Stable, since apps bake it into URLs. */
export const HTTPS_PORT = 8723;

const HTTPS_ENABLED_KEY = 'https.enabled';

export function isHttpsEnabled(db: DB): boolean {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(HTTPS_ENABLED_KEY) as
    | { value: string }
    | undefined
    | null;
  return row?.value === 'on';
}

export function writeHttpsEnabled(db: DB, on: boolean): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(HTTPS_ENABLED_KEY, on ? 'on' : 'off');
}

export interface TlsHandle {
  close(): void;
}

/** Local CA name, used as the nickname in the browser's trust store. Kept
 *  stable so the untrust command can find it again. */
export const LOCAL_CA_NAME = 'Pocketme Local CA';

/** Path to the local CA certificate (the one the user trusts in the browser). */
export function localCaPath(dataDir: string): string {
  return path.join(dataDir, 'tls', 'ca.pem');
}

/**
 * Local CA + leaf pair, persisted under `<dataDir>/tls`. Idempotent: re-reads an
 * existing leaf or generates both. Rather than a bare self-signed cert we make a
 * local CA that signs a leaf for loopback, so the browser can be made to trust
 * it in one click. The terminator serves the fullchain. node-forge is imported
 * dynamically, only when HTTPS is actually enabled.
 */
export async function ensureLocalCert(dataDir: string): Promise<{ cert: string; key: string }> {
  const dir = path.join(dataDir, 'tls');
  const certPath = path.join(dir, 'cert.pem'); // fullchain (leaf + CA)
  const keyPath = path.join(dir, 'key.pem'); // leaf key
  try {
    const cert = fs.readFileSync(certPath, 'utf8');
    const key = fs.readFileSync(keyPath, 'utf8');
    if (cert && key) return { cert, key };
  } catch {
    /* doesn't exist yet — generated below */
  }
  const forge = (await import('node-forge')).default;
  const { leaf, leafKey, ca } = generateCaAndLeaf(forge);
  const fullchain = leaf + ca;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'ca.pem'), ca);
  fs.writeFileSync(certPath, fullchain);
  fs.writeFileSync(keyPath, leafKey);
  return { cert: fullchain, key: leafKey };
}

function generateCaAndLeaf(forge: typeof import('node-forge')): {
  leaf: string;
  leafKey: string;
  ca: string;
} {
  const pki = forge.pki;
  const now = Date.now();
  const notBefore = new Date(now - 24 * 3600 * 1000); // yesterday, for clock skew
  const notAfter = new Date(now + 3650 * 24 * 3600 * 1000);
  const caAttrs = [{ name: 'commonName', value: LOCAL_CA_NAME }];

  // The CA (basicConstraints CA:TRUE) — this is what the user trusts.
  const caKeys = pki.rsa.generateKeyPair(2048);
  const caCert = pki.createCertificate();
  caCert.publicKey = caKeys.publicKey;
  caCert.serialNumber = '01';
  caCert.validity.notBefore = notBefore;
  caCert.validity.notAfter = notAfter;
  caCert.setSubject(caAttrs);
  caCert.setIssuer(caAttrs);
  caCert.setExtensions([
    { name: 'basicConstraints', cA: true, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
  ]);
  caCert.sign(caKeys.privateKey, forge.md.sha256.create());

  // Leaf for 127.0.0.1 + localhost, signed by the CA.
  const leafKeys = pki.rsa.generateKeyPair(2048);
  const leafCert = pki.createCertificate();
  leafCert.publicKey = leafKeys.publicKey;
  leafCert.serialNumber = '02';
  leafCert.validity.notBefore = notBefore;
  leafCert.validity.notAfter = notAfter;
  leafCert.setSubject([{ name: 'commonName', value: '127.0.0.1' }]);
  leafCert.setIssuer(caAttrs);
  leafCert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    {
      name: 'subjectAltName',
      altNames: [
        { type: 7, ip: '127.0.0.1' }, // IP
        { type: 2, value: 'localhost' }, // DNS
      ],
    },
  ]);
  leafCert.sign(caKeys.privateKey, forge.md.sha256.create());

  return {
    leaf: pki.certificateToPem(leafCert),
    leafKey: pki.privateKeyToPem(leafKeys.privateKey),
    ca: pki.certificateToPem(caCert),
  };
}

/**
 * TLS->TCP terminator: accepts TLS on loopback and pipes each decrypted stream
 * to the local http port both ways. Best-effort — if the port is taken it
 * returns an inert handle rather than bringing the server down.
 */
export function startTlsTerminator(opts: {
  cert: string;
  key: string;
  listenPort: number;
  targetPort: number;
  log?: FastifyBaseLogger;
}): TlsHandle {
  const { cert, key, listenPort, targetPort, log } = opts;
  try {
    const server = tls.createServer({ cert, key }, (client) => {
      const upstream = net.connect(targetPort, '127.0.0.1');
      const teardown = (): void => {
        client.destroy();
        upstream.destroy();
      };
      client.on('error', teardown);
      upstream.on('error', teardown);
      client.pipe(upstream);
      upstream.pipe(client);
    });
    server.on('error', (err) => log?.error?.({ err }, 'tls: terminator failed'));
    server.listen(listenPort, '127.0.0.1');
    log?.info?.(`HTTPS: TLS terminator listening on https://127.0.0.1:${listenPort} -> :${targetPort}`);
    return {
      close() {
        try {
          server.close();
        } catch {
          /* already closed */
        }
      },
    };
  } catch (err) {
    log?.error?.({ err }, 'tls: could not start the terminator');
    return { close() {} };
  }
}
