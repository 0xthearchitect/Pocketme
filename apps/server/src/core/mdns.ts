import os from 'node:os';
import makeMdns from 'multicast-dns';
import type { FastifyInstance } from 'fastify';
import type { DB } from './db.js';
import { localInterfaces } from './system.js';

/**
 * Anúncio mDNS: faz o servidor responder por `<nome>.local` na LAN, para se
 * ligar a ele por um nome em vez de um IP cru (login e acesso a serviços).
 *
 * Vive no servidor, não no Rust do desktop: o nome é uma definição em runtime
 * (tabela `settings`) que o servidor já possui, e o respondedor relê-a a cada
 * query — sem plumbing web→Rust nem IPC. Arranca só em main.ts (o servidor a
 * sério), nunca em buildApp() — assim os testes não abrem sockets UDP.
 *
 * É best-effort: se o socket não liga (o Avahi ocupa a UDP 5353 em Linux, ou o
 * multicast está bloqueado), regista um aviso e degrada para no-op — o login
 * por IP e o painel de endereços nas Definições continuam a funcionar.
 */

const MDNS_NAME_KEY = 'mdns.name';

/** Reduz um texto a um rótulo mDNS válido: minúsculas, só `[a-z0-9-]`, sem
 * hífen nas bordas. `''` quando não sobra nada aproveitável. */
export function sanitizeName(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** O nome efetivo por onde o servidor se anuncia: a definição `mdns.name`,
 * senão o hostname da máquina sanitizado, senão 'pocketme'. É a fonte única —
 * usada pelo respondedor e pelo /system. */
export function effectiveMdnsName(db: DB): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(MDNS_NAME_KEY) as
    | { value: string }
    | undefined;
  const configured = row ? sanitizeName(row.value) : '';
  return configured || sanitizeName(os.hostname()) || 'pocketme';
}

export function writeMdnsName(db: DB, name: string | null): void {
  if (name === null || name === '') {
    db.prepare('DELETE FROM settings WHERE key = ?').run(MDNS_NAME_KEY);
    return;
  }
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(MDNS_NAME_KEY, name);
}

export interface MdnsHandle {
  /** Reanuncia o nome atual (resposta gratuita) — chamado quando o nome muda. */
  announce(): void;
  stop(): void;
}

const NOOP: MdnsHandle = { announce() {}, stop() {} };

export function startMdns(app: FastifyInstance): MdnsHandle {
  const db = app.db;
  const port = app.config.port;

  /** O IPv4 da LAN por onde responder (o primeiro não-interno). null se só há
   * loopback — nesse caso não há nada de útil a anunciar. */
  const address = (): string | null => localInterfaces()[0]?.address ?? null;

  try {
    // `interface` fixa o socket à placa da LAN, em vez de deixar o multicast-dns
    // escolher por omissão. É determinante em máquinas multi-placa (Windows com
    // adaptadores virtuais de WSL/Hyper-V, ou este servidor com pontes Docker):
    // por omissão o anúncio saía por uma NIC que não é a da LAN e nunca chegava
    // aos outros dispositivos. Ligado a este IP, sai pela interface certa.
    const bindIp = address();
    const mdns = bindIp ? makeMdns({ interface: bindIp }) : makeMdns();

    const answersFor = (name: string): { name: string; type: 'A'; ttl: number; data: string }[] => {
      const ip = address();
      if (!ip) return [];
      return [{ name, type: 'A', ttl: 120, data: ip }];
    };

    mdns.on('query', (query) => {
      const target = `${effectiveMdnsName(db)}.local`;
      for (const q of query.questions ?? []) {
        // 'ANY' (QTYPE 255) não está na união de tipos do dns-packet, mas chega
        // no fio — daí comparar como string. Só o NOSSO nome: <hostname>.local
        // é do Avahi, não lhe pisamos os pés.
        const type = q.type as string;
        if ((type === 'A' || type === 'ANY') && q.name.toLowerCase() === target) {
          const answers = answersFor(target);
          if (answers.length) mdns.respond({ answers });
        }
      }
    });

    mdns.on('error', (err) => {
      app.log.warn({ err }, 'mDNS: erro no socket — anúncio por nome indisponível');
    });

    const announce = (): void => {
      const answers = answersFor(`${effectiveMdnsName(db)}.local`);
      if (answers.length) {
        try {
          mdns.respond({ answers });
        } catch {
          /* best-effort */
        }
      }
    };

    // Anúncio inicial, para as caches da LAN saberem de nós sem esperar por uma query.
    announce();
    app.log.info(`mDNS: a anunciar ${effectiveMdnsName(db)}.local → :${port}`);

    return {
      announce,
      stop() {
        try {
          mdns.destroy();
        } catch {
          /* já fechado */
        }
      },
    };
  } catch (err) {
    app.log.warn({ err }, 'mDNS: não arrancou (a UDP 5353 pode estar ocupada) — a seguir sem anúncio por nome');
    return NOOP;
  }
}
