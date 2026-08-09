import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.js';
import { EMBEDDED_WEB } from './web-embedded.js';

/**
 * Browser access: serves the app's UI over HTTP so Pocketme can be opened in a
 * regular browser, not only in the desktop window.
 *
 * Opt-in and off by default — only the static bundle is served without a
 * session; the API keeps its usual login, token and RBAC. No new port is
 * opened: the sidecar already listens on 0.0.0.0.
 *
 * The setting is read per request rather than at startup, so the toggle takes
 * effect immediately without a restart (Fastify routes must be registered
 * before listen, so the route always exists and the handler decides).
 */

const WEB_ENABLED_KEY = 'web.enabled';

export function isWebEnabled(db: DB): boolean {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(WEB_ENABLED_KEY) as
    | { value: string }
    | undefined
    | null;
  return row?.value === 'on';
}

export function writeWebEnabled(db: DB, on: boolean): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(WEB_ENABLED_KEY, on ? 'on' : 'off');
}

/** Web bundle folder in development; absent in the compiled binary (see assetFor). */
const WEB_DIR = path.join(process.cwd(), '..', 'web', 'dist');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/**
 * Reads a bundle file, or null if it doesn't exist.
 *
 * Two sources, for the same reason migrations have two (see loadMigrations in
 * db.ts): on disk when running from the repo, so a web rebuild is enough to see
 * the change; the generated embedded bundle in the compiled sidecar, which has
 * no folder to read from. Disk wins when present.
 */
function assetFor(rel: string): Buffer | null {
  try {
    const full = path.join(WEB_DIR, rel);
    // Defence in depth: normalizeRel already sanitised the path, but only serve
    // files that really land inside the bundle folder.
    if (!full.startsWith(WEB_DIR)) return null;
    return fs.readFileSync(full);
  } catch {
    const embedded = EMBEDDED_WEB[rel];
    return embedded != null ? Buffer.from(embedded, 'base64') : null;
  }
}

/**
 * URL path to bundle path. Returns null for anything trying to escape the
 * folder, so only paths that exist inside the bundle are ever served.
 */
function normalizeRel(urlPath: string): string | null {
  const clean = decodeURIComponent(urlPath.split('?')[0] ?? '');
  if (clean.includes('\0')) return null;
  const rel = path.posix.normalize(clean).replace(/^\/+/, '');
  if (rel === '' || rel === '.') return 'index.html';
  if (rel.startsWith('..')) return null;
  return rel;
}

/**
 * Registers the web client. Uses setNotFoundHandler rather than a `/*` route so
 * it can only ever answer what no real route claimed, and can never shadow the
 * API as routes get added.
 *
 * An unknown path still returns the usual JSON 404 for an API client, and only
 * a browser navigation gets index.html — how a SPA with client-side routes
 * works.
 */
export function registerWebClient(app: FastifyInstance): void {
  app.setNotFoundHandler((req: FastifyRequest, reply: FastifyReply) => {
    const notFound = (): FastifyReply =>
      reply.code(404).send({ message: `Route ${req.method}:${req.url} not found`, error: 'Not Found', statusCode: 404 });

    if (!isWebEnabled(app.db) || req.method !== 'GET') return notFound();

    const rel = normalizeRel(req.url);
    if (rel == null) return notFound();

    const body = assetFor(rel);
    if (body) {
      const type = TYPES[path.extname(rel).toLowerCase()] ?? 'application/octet-stream';
      // Vite assets carry a content hash, so they can be cached forever; never
      // index.html, or an update would leave the browser on the old version.
      const cache = rel === 'index.html' ? 'no-cache' : 'public, max-age=31536000, immutable';
      return reply.header('content-type', type).header('cache-control', cache).send(body);
    }

    // No file: only a browser navigation gets index.html (a SPA route resolved
    // client-side). An API request, or a missing asset, keeps its 404 so an
    // error never arrives disguised as a page.
    const accept = String(req.headers.accept ?? '');
    if (!accept.includes('text/html') || path.extname(rel) !== '') return notFound();

    const index = assetFor('index.html');
    if (!index) return notFound();
    return reply.header('content-type', TYPES['.html']!).header('cache-control', 'no-cache').send(index);
  });
}
