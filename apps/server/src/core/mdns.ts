import os from 'node:os';
import makeMdns from 'multicast-dns';
import type { FastifyInstance } from 'fastify';
import type { DB } from './db.js';
import { localInterfaces } from './system.js';

/**
 * mDNS announcement: makes the server answer to `<name>.local` on the LAN, so
 * it can be reached by name instead of a raw IP.
 *
 * It lives in the server rather than the desktop's Rust because the name is a
 * runtime setting the server already owns, and the responder re-reads it on
 * every query. Started only from main.ts, never from buildApp(), so tests never
 * open UDP sockets.
 *
 * Best-effort: if the socket won't bind (Avahi holds UDP 5353 on Linux, or
 * multicast is blocked) it logs a warning and degrades to a no-op.
 */

const MDNS_NAME_KEY = 'mdns.name';

/** Reduces text to a valid mDNS label: lowercase, `[a-z0-9-]` only, no leading
 * or trailing hyphen. `''` when nothing usable is left. */
export function sanitizeName(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** The effective name the server announces: the `mdns.name` setting, else the
 * sanitised machine hostname, else 'pocketme'. Single source of truth, used by
 * both the responder and /system. */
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
  /** Re-announces the current name (gratuitous response), on name change. */
  announce(): void;
  stop(): void;
}

const NOOP: MdnsHandle = { announce() {}, stop() {} };

export function startMdns(app: FastifyInstance): MdnsHandle {
  const db = app.db;
  const port = app.config.port;

  /** The LAN IPv4 to answer with (first non-internal). null when there's only
   * loopback, in which case there is nothing useful to announce. */
  const address = (): string | null => localInterfaces()[0]?.address ?? null;

  try {
    // `interface` pins the socket to the LAN NIC instead of letting
    // multicast-dns pick. This decides it on multi-NIC machines (Windows with
    // WSL/Hyper-V adapters, or this server with Docker bridges), where the
    // default sent announcements out of a NIC nobody could hear.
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
        // 'ANY' (QTYPE 255) isn't in dns-packet's type union but does arrive on
        // the wire, hence the string compare. Only our own name — <hostname>.local
        // belongs to Avahi and we don't step on it.
        const type = q.type as string;
        if ((type === 'A' || type === 'ANY') && q.name.toLowerCase() === target) {
          const answers = answersFor(target);
          if (answers.length) mdns.respond({ answers });
        }
      }
    });

    mdns.on('error', (err) => {
      app.log.warn({ err }, 'mDNS: socket error — name announcement unavailable');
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

    // Initial announcement, so LAN caches learn about us without a query first.
    announce();
    app.log.info(`mDNS: announcing ${effectiveMdnsName(db)}.local -> :${port}`);

    return {
      announce,
      stop() {
        try {
          mdns.destroy();
        } catch {
          /* already closed */
        }
      },
    };
  } catch (err) {
    app.log.warn({ err }, 'mDNS: did not start (UDP 5353 may be taken) — continuing without name announcement');
    return NOOP;
  }
}
