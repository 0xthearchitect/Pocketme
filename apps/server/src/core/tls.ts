import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import type { FastifyBaseLogger } from 'fastify';
import type { DB } from './db.js';

/**
 * HTTPS opcional para apps do módulo Services que o exigem (ex.: Vaultwarden — o
 * SDK do Bitwarden recusa URLs http e a Web Crypto API só corre em contexto
 * seguro). O sidecar principal continua em http (0.0.0.0:8722); quando o dono
 * liga o HTTPS nas Definições, arranca-se um **terminador TLS→TCP** em
 * 127.0.0.1:8723 (só loopback) que decifra o TLS e faz pipe do stream cru para o
 * http local — carrega HTTP e upgrades WebSocket de forma transparente, sem
 * parsing. `https://127.0.0.1` é contexto seguro mesmo com certificado
 * auto-assinado (exceção de localhost), por isso o web vault funciona quando
 * aberto numa janela da app que confia no certificado (ver o comando
 * open_secure_window no desktop). Só o main.ts arranca isto — nunca buildApp()
 * (os testes jamais abrem sockets TLS), tal como o mDNS/LLMNR.
 */

/** Porta fixa do terminador TLS (loopback). Estável para o DOMAIN das apps. */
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

/** Nome da CA local — usado no nickname da store de confiança (ver o comando
 *  trust_local_ca no desktop). Mantém-se estável para o untrust encontrar. */
export const LOCAL_CA_NAME = 'Pocketme Local CA';

/** Caminho do certificado da CA local (o que o utilizador confia no browser). */
export function localCaPath(dataDir: string): string {
  return path.join(dataDir, 'tls', 'ca.pem');
}

/**
 * Par CA + leaf local, persistido em `<dataDir>/tls`. Idempotente: relê o leaf
 * existente ou gera tudo de novo. Ao contrário de um auto-assinado cru, geramos
 * uma **CA local** (`ca.pem`) que assina um leaf para 127.0.0.1/localhost — assim
 * o browser confia com UM só clique (confia na CA; ver trust_local_ca). O
 * terminador serve a fullchain (leaf + CA). `node-forge` (JS puro) é importado
 * dinamicamente, só quando o HTTPS é mesmo ligado.
 */
export async function ensureLocalCert(dataDir: string): Promise<{ cert: string; key: string }> {
  const dir = path.join(dataDir, 'tls');
  const certPath = path.join(dir, 'cert.pem'); // fullchain (leaf + CA)
  const keyPath = path.join(dir, 'key.pem'); // chave do leaf
  try {
    const cert = fs.readFileSync(certPath, 'utf8');
    const key = fs.readFileSync(keyPath, 'utf8');
    if (cert && key) return { cert, key };
  } catch {
    /* não existe ainda — gerar abaixo */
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
  const notBefore = new Date(now - 24 * 3600 * 1000); // ontem — folga de relógio
  const notAfter = new Date(now + 3650 * 24 * 3600 * 1000);
  const caAttrs = [{ name: 'commonName', value: LOCAL_CA_NAME }];

  // CA (basicConstraints CA:TRUE) — é nela que o utilizador confia.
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

  // Leaf p/ 127.0.0.1 + localhost, assinado pela CA.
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
 * Terminador TLS→TCP: aceita TLS em 127.0.0.1:listenPort e, por ligação, liga o
 * stream decifrado ao http local (127.0.0.1:targetPort) nos dois sentidos.
 * Best-effort — se a porta estiver ocupada, no-op (devolve um handle inerte), no
 * estilo de core/mdns.ts. Nunca deve derrubar o servidor.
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
    server.on('error', (err) => log?.error?.({ err }, 'tls: terminador falhou'));
    server.listen(listenPort, '127.0.0.1');
    log?.info?.(`HTTPS: terminador TLS a escutar em https://127.0.0.1:${listenPort} → :${targetPort}`);
    return {
      close() {
        try {
          server.close();
        } catch {
          /* já fechado */
        }
      },
    };
  } catch (err) {
    log?.error?.({ err }, 'tls: não foi possível arrancar o terminador');
    return { close() {} };
  }
}
