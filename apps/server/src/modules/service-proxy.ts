import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import WebSocket from 'ws';
import { hasPermission, resolveToken } from '../core/auth.js';

/**
 * Authenticated reverse-proxy for the Services module's apps.
 *
 * The problem it solves: a container publishing a port on 0.0.0.0 let anyone on
 * the LAN who knew IP:port into the app without ever passing Pocketme's login.
 * Containers are now bound to loopback, unreachable from outside the machine,
 * and this is the only way in — behind the same RBAC as everything else.
 *
 * Sub-path contract: the app runs at its own root but generates links prefixed
 * with this sub-path, so the proxy *strips* the prefix before forwarding. Some
 * apps instead mount their routes under the sub-path — see keepPrefix.
 *
 * Authentication without a header: "Open" launches the app in the system
 * browser, which has no Pocketme session and sends no Authorization. So the
 * first request carries `?token=`, which is exchanged for a path-scoped
 * httpOnly cookie before redirecting to clean the URL; everything after
 * authenticates by cookie.
 */

const PREFIX = '/services';

/** Hop-by-hop headers (RFC 7230): never forwarded between hops. */
const HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

const cookieName = (id: string): string => `pm_svc_${id}`;

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    if (k) out[k] = part.slice(eq + 1).trim();
  }
  return out;
}

export interface ServiceProxyDeps {
  /** An instance's loopback port, or null when it isn't forwardable (no
   *  Docker, no container, or an unknown id). */
  targetPort: (id: string) => number | null;
  /**
   * Whether the `/services/:id/app` prefix should be *kept* on the forwarded
   * path instead of stripped. Stripping is the base contract: the app serves at
   * its root and merely generates prefixed links. But some apps genuinely mount
   * their routes under the sub-path when handed the full path, and stripping
   * makes those 404 on `/`. See `proxyKeepsPrefix` in the catalogue.
   */
  keepPrefix?: (id: string) => boolean;
}

/**
 * Registers the proxy in its own encapsulated plugin, so the raw content-type
 * parser — which lets the body pass through as a stream instead of being parsed
 * as JSON — applies only here and doesn't leak into the normal routes.
 */
export function registerServiceProxy(app: FastifyInstance, deps: ServiceProxyDeps): void {
  void app.register(async (scope) => {
    // Every request body must reach the upstream intact. Any parser that reads
    // it — Fastify's built-in JSON, the Files module's multipart — consumes the
    // stream and forwarding fails. removeAll clears the inherited parsers, and
    // the `*` catch-all takes everything without reading it, leaving the body
    // to be streamed.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', (_req, payload, done) => done(null, payload));

    const handler = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const id = (req.params as { id: string }).id;

      // Authenticate first, before even looking at the target: an unauthenticated
      // stranger always gets 401 and never learns which services exist.
      // Token na query (primeiro acesso) ou cookie (pedidos seguintes).
      const q = (req.query as { token?: string }).token;
      const cookies = parseCookies(req.headers.cookie);
      const token = (typeof q === 'string' && q) || cookies[cookieName(id)] || null;
      // req.user is already resolved from the Bearer token by the global hook;
      // in the query or cookie is the path for clients that can't send an
      // browser do sistema que o "Open" abre).
      const user = req.user ?? (token ? resolveToken(app.db, token) : null);
      if (!user || !hasPermission(user, 'services:read')) {
        reply.header('content-type', 'text/html; charset=utf-8');
        return reply
          .code(401)
          .send(
            '<!doctype html><meta charset="utf-8"><title>Sign in required</title>' +
              '<body style="font:15px system-ui;padding:2rem;color:#333">' +
              '<h1>Sign in required</h1><p>Open this app from the Pocketme Services section.</p>',
          );
      }

      const port = deps.targetPort(id);
      if (port == null) {
        return reply.code(404).send({ error: 'Service not available' });
      }

      const wildcard = (req.params as Record<string, string>)['*'] ?? '';
      const search = stripToken(req.raw.url ?? '');

      // Token came in the URL: swap it for a scoped cookie and clean the URL.
      // Only meaningful on a navigation GET; a POST goes straight through.
      if (typeof q === 'string' && q) {
        reply.header(
          'set-cookie',
          `${cookieName(id)}=${token}; Path=${PREFIX}/${id}/app; HttpOnly; SameSite=Lax`,
        );
        if (req.method === 'GET') {
          return reply.redirect(`${PREFIX}/${id}/app/${wildcard}${search}`, 302);
        }
      }

      const prefix = deps.keepPrefix?.(id) ? `${PREFIX.slice(1)}/${id}/app/` : '';
      const target = `http://127.0.0.1:${port}/${prefix}${wildcard}${search}`;

      // Headers: everything except host, hop-by-hop ones and our auth cookie,
      // which is none of the upstream app's business.
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        const lk = k.toLowerCase();
        if (lk === 'host' || HOP.has(lk) || v === undefined) continue;
        if (lk === 'cookie') {
          const forwarded = stripAuthCookie(String(v), cookieName(id));
          if (forwarded) headers[k] = forwarded;
          continue;
        }
        headers[k] = Array.isArray(v) ? v.join(', ') : String(v);
      }
      headers['x-forwarded-host'] = String(req.headers.host ?? '');
      headers['x-forwarded-proto'] = 'http';
      headers['x-forwarded-for'] = req.ip;

      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const init: RequestInit = { method: req.method, headers, redirect: 'manual' };
      if (hasBody) {
        init.body = Readable.toWeb(req.raw) as ReadableStream;
        // `duplex: 'half'` is required for a streamed body but isn't in the DOM
        // lib's types yet, hence the cast.
        (init as RequestInit & { duplex: 'half' }).duplex = 'half';
      }
      let upstream: Response;
      try {
        upstream = await fetch(target, init);
      } catch (err) {
        app.log.error({ err, id, target }, 'service-proxy: upstream unreachable');
        return reply.code(502).send({ error: 'The app is not responding' });
      }

      // A partir daqui tomamos conta do socket cru: hijack para transmitir a
      // response through untouched, bypassing Fastify's serialisation.
      reply.hijack();
      const raw = reply.raw;
      const out: Record<string, string | string[]> = {};
      upstream.headers.forEach((value, key) => {
        const lk = key.toLowerCase();
        if (HOP.has(lk) || lk === 'set-cookie') return;
        // fetch() already decompressed the body while reading it, but the
        // upstream's content-encoding/content-length still describe the
        // compressed version. Forwarding them misleads the browser, which then
        // tries to decompress already-plain bytes and breaks JS and CSS. Both are
        // dropped: the body
        // segue em claro e em chunked.
        if (lk === 'content-encoding' || lk === 'content-length') return;
        out[key] = value;
      });
      const setCookies = upstream.headers.getSetCookie?.() ?? [];
      if (setCookies.length) out['set-cookie'] = setCookies;
      raw.writeHead(upstream.status, out);
      if (upstream.body) {
        Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream).pipe(raw);
      } else {
        raw.end();
      }
    };

    /**
     * WebSocket bridge. Without it the proxy spoke only HTTP and an upgrade
     * request died: @fastify/websocket accepted it and closed it immediately.
     * Here it completes the client-side handshake and hands us an open socket;
     * we open a second WebSocket to the upstream on loopback and join the two.
     *
     * Unlike a raw byte-for-byte TCP proxy, the connection is re-originated:
     * each hop is its own WebSocket, so subprotocols and permessage-deflate are
     * negotiated per side rather than passed through. Enough for the apps we
     * carry; end-to-end subprotocol negotiation would be added here.
     */
    const wsHandler = (client: WebSocket, req: FastifyRequest): void => {
      const id = (req.params as { id: string }).id;

      // Same authentication as the HTTP path: token in the query on first
      // access, or the scoped cookie, which the browser sends on the WS
      // handshake just as it would on a plain GET. No Bearer here.
      const q = (req.query as { token?: string }).token;
      const cookies = parseCookies(req.headers.cookie);
      const token = (typeof q === 'string' && q) || cookies[cookieName(id)] || null;
      const user = req.user ?? (token ? resolveToken(app.db, token) : null);
      if (!user || !hasPermission(user, 'services:read')) {
        client.close(4401, 'Sign in required');
        return;
      }

      const port = deps.targetPort(id);
      if (port == null) {
        client.close(4404, 'Service not available');
        return;
      }

      const wildcard = (req.params as Record<string, string>)['*'] ?? '';
      const search = stripToken(req.raw.url ?? '');
      const prefix = deps.keepPrefix?.(id) ? `${PREFIX.slice(1)}/${id}/app/` : '';
      const target = `ws://127.0.0.1:${port}/${prefix}${wildcard}${search}`;

      // Headers forwarded to the upstream handshake, on the same criteria as
      // HTTP (fora host/hop-by-hop e o nosso cookie de auth). Os sec-websocket-*
      // are set by the `ws` library itself, so we don't pass them on.
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        const lk = k.toLowerCase();
        if (lk === 'host' || HOP.has(lk) || lk.startsWith('sec-websocket-') || v === undefined) continue;
        if (lk === 'cookie') {
          const forwarded = stripAuthCookie(String(v), cookieName(id));
          if (forwarded) headers[k] = forwarded;
          continue;
        }
        headers[k] = Array.isArray(v) ? v.join(', ') : String(v);
      }
      headers['x-forwarded-host'] = String(req.headers.host ?? '');
      headers['x-forwarded-proto'] = 'http';
      headers['x-forwarded-for'] = req.ip;

      const upstream = new WebSocket(target, { headers });

      // Mensagens do cliente antes de o upstream abrir ficam em fila — enviar
      // num ws antes do 'open' rebenta.
      const pending: Array<{ data: WebSocket.RawData; binary: boolean }> = [];
      let upstreamOpen = false;
      client.on('message', (data, isBinary) => {
        if (upstreamOpen) upstream.send(data, { binary: isBinary });
        else pending.push({ data, binary: isBinary });
      });
      upstream.on('open', () => {
        upstreamOpen = true;
        for (const m of pending) upstream.send(m.data, { binary: m.binary });
        pending.length = 0;
      });
      upstream.on('message', (data, isBinary) => {
        if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
      });

      // Close is propagated both ways. Codes outside the range the protocol
      // allows to be re-sent become a normal 1000.
      const relayCode = (code: number): number =>
        code >= 1000 && code !== 1005 && code !== 1006 && code <= 4999 ? code : 1000;
      client.on('close', (code, reason) => upstream.close(relayCode(code), reason));
      upstream.on('close', (code, reason) => {
        if (client.readyState === WebSocket.OPEN) client.close(relayCode(code), reason);
      });
      const teardown = (): void => {
        try { upstream.terminate(); } catch { /* already closed */ }
        try { client.terminate(); } catch { /* already closed */ }
      };
      client.on('error', teardown);
      upstream.on('error', (err) => {
        app.log.error({ err, id, target }, 'service-proxy: upstream WS unreachable');
        teardown();
      });
    };

    // GET is registered apart from the other methods because @fastify/websocket
    // only accepts a `wsHandler` on a GET route: an upgrade goes to wsHandler, a
    // plain GET to the HTTP handler. Two route families: the app's root and
    // everything beneath it.
    const otherMethods = ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
    scope.route({ method: 'GET', url: `${PREFIX}/:id/app`, handler, wsHandler });
    scope.route({ method: 'GET', url: `${PREFIX}/:id/app/*`, handler, wsHandler });
    scope.route({ method: [...otherMethods], url: `${PREFIX}/:id/app`, handler });
    scope.route({ method: [...otherMethods], url: `${PREFIX}/:id/app/*`, handler });
  });
}

/** Strips the `token` parameter from the raw URL's query, keeping the rest. */
function stripToken(rawUrl: string): string {
  const qi = rawUrl.indexOf('?');
  if (qi < 0) return '';
  const params = new URLSearchParams(rawUrl.slice(qi + 1));
  params.delete('token');
  const rest = params.toString();
  return rest ? `?${rest}` : '';
}

/** Removes Pocketme's auth cookie from the Cookie header before forwarding —
 *  the app doesn't need it and shouldn't see it. */
function stripAuthCookie(header: string, name: string): string {
  return header
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p && !p.startsWith(`${name}=`))
    .join('; ');
}
