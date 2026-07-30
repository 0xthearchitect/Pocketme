import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import WebSocket from 'ws';
import { hasPermission, resolveToken } from '../core/auth.js';

/**
 * Reverse-proxy autenticado para as apps do módulo Services.
 *
 * O problema que resolve: um container publica uma porta no host e, ligado a
 * 0.0.0.0, qualquer um na LAN que saiba IP:porta entrava na app sem nunca
 * passar pelo login do Pocketme. Agora o container fica preso ao loopback
 * (127.0.0.1, ver docker.ts/runContainer) — inalcançável de fora da máquina — e
 * o ÚNICO caminho até ele é por aqui: `/<prefixo>/services/:id/app/*`, atrás do
 * mesmo RBAC do resto do servidor (exige services:read).
 *
 * Contrato de sub-path (validado com Forgejo): a app corre no seu próprio root
 * mas gera links prefixados com este sub-path (via ROOT_URL, ver services.ts) —
 * por isso o proxy REMOVE o prefixo antes de reencaminhar. O browser pede
 * `/services/<id>/app/assets/x.css`, nós reencaminhamos `/assets/x.css` para
 * `http://127.0.0.1:<hostPort>/`.
 *
 * Autenticação sem header: o "Open" abre a app no browser do sistema, que não
 * tem a sessão do Pocketme nem manda Authorization. Por isso o primeiro pedido
 * traz `?token=` (o mesmo truque do /ws e dos downloads do Files); trocamo-lo
 * por um cookie httpOnly com o âmbito deste caminho e redirecionamos para tirar
 * o token do URL. Os pedidos seguintes (CSS/JS/imagens) autenticam-se pelo
 * cookie.
 */

const PREFIX = '/services';

/** Cabeçalhos hop-by-hop (RFC 7230): não se reencaminham entre saltos. */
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
  /** A porta de loopback de uma instância, ou null se não for reencaminhável
   *  (sem Docker, sem container, ou id desconhecido). */
  targetPort: (id: string) => number | null;
  /**
   * Se o prefixo `/services/:id/app` deve ser MANTIDO no caminho reenviado ao
   * upstream (em vez de removido, o comportamento por omissão). O contrato-base
   * é remover: a app serve no seu root e só gera links prefixados (Forgejo via
   * ROOT_URL, Roundcube via REQUEST_PATH). Mas algumas apps montam mesmo as
   * rotas DEBAIXO do sub-path quando lhes damos o caminho completo (Vaultwarden
   * com DOMAIN a incluir o sub-path) — a essas o strip dava 404, porque não têm
   * rota em `/`. Devolve true para essas. Ver `proxyKeepsPrefix` no catálogo.
   */
  keepPrefix?: (id: string) => boolean;
}

/**
 * Regista o proxy num contexto encapsulado (plugin próprio), para o parser de
 * content-type "cru" — que deixa o corpo passar como stream em vez de o tentar
 * interpretar como JSON — valer só aqui e não contaminar as rotas normais.
 */
export function registerServiceProxy(app: FastifyInstance, deps: ServiceProxyDeps): void {
  void app.register(async (scope) => {
    // O corpo de QUALQUER pedido tem de chegar intacto ao upstream. Um parser
    // que o leia (o JSON embutido do Fastify, o multipart do módulo Files, …)
    // consome o stream e o reencaminhamento falha — reproduzido: um POST de
    // JSON pelo proxy dava 502 no sidecar Bun (o wizard do Jellyfin), enquanto
    // o urlencoded passava por cair no catch-all. removeAll limpa os herdados;
    // o catch-all `*` fica com tudo, sem ler nada, deixando o corpo para stream.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', (_req, payload, done) => done(null, payload));

    const handler = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const id = (req.params as { id: string }).id;

      // Autenticação primeiro (antes de sequer olhar para o alvo): um estranho
      // não autenticado leva sempre 401 e nunca descobre que serviços existem.
      // Token na query (primeiro acesso) ou cookie (pedidos seguintes).
      const q = (req.query as { token?: string }).token;
      const cookies = parseCookies(req.headers.cookie);
      const token = (typeof q === 'string' && q) || cookies[cookieName(id)] || null;
      // req.user já vem resolvido do Bearer (hook global), como no /ws — o token
      // na query/cookie é o caminho de quem não pode mandar Authorization (o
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

      // Token veio no URL: troca-o por um cookie de âmbito e limpa o URL (só faz
      // sentido num GET de navegação; num POST segue direto).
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

      // Cabeçalhos: tudo menos host, hop-by-hop e o nosso cookie de auth (a app
      // upstream não tem nada que ver com ele).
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
        // `duplex: 'half'` é obrigatório para um corpo em stream (Node/undici),
        // mas ainda não está nos tipos do DOM lib — daí o cast.
        (init as RequestInit & { duplex: 'half' }).duplex = 'half';
      }
      let upstream: Response;
      try {
        upstream = await fetch(target, init);
      } catch (err) {
        app.log.error({ err, id, target }, 'service-proxy: upstream inalcançável');
        return reply.code(502).send({ error: 'The app is not responding' });
      }

      // A partir daqui tomamos conta do socket cru: hijack para transmitir a
      // resposta tal e qual, sem a serialização do Fastify.
      reply.hijack();
      const raw = reply.raw;
      const out: Record<string, string | string[]> = {};
      upstream.headers.forEach((value, key) => {
        const lk = key.toLowerCase();
        if (HOP.has(lk) || lk === 'set-cookie') return;
        // `fetch()` já descomprimiu o corpo ao lê-lo (gzip/br/deflate), mas o
        // upstream mandou content-encoding/content-length a descrever a versão
        // comprimida. Reencaminhá-los enganava o browser (tentava descomprimir
        // o que já vem em claro → JS/CSS a falhar). Deixa cair ambos: o corpo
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
     * Ponte WebSocket. Sem isto o proxy só falava HTTP e um pedido de upgrade
     * (o Jellyfin abre um `/socket` para estado em tempo real) morria — o
     * `@fastify/websocket` aceitava-o e fechava-o logo. Aqui ele completa o
     * handshake do lado do cliente e entrega-nos um socket já aberto; nós
     * abrimos um WebSocket para o upstream em loopback e ligamos os dois.
     *
     * Ao contrário de um proxy cru (TCP byte-a-byte), a ligação é RE-originada:
     * cada salto é um WebSocket próprio, por isso subprotocolos e
     * permessage-deflate negoceiam-se em cada ponta pela lib `ws`, não se
     * repassam tal e qual. Chega para o JSON simples do Jellyfin; o dia em que
     * uma app precise de negociar um subprotocolo específico ponta-a-ponta, é
     * aqui que se acrescenta.
     */
    const wsHandler = (client: WebSocket, req: FastifyRequest): void => {
      const id = (req.params as { id: string }).id;

      // Mesma autenticação do caminho HTTP: token na query (primeiro acesso) ou
      // cookie de âmbito — o browser envia-o no handshake do WS tal como num GET
      // normal para o mesmo caminho. Sem Bearer (o browser não o manda no WS).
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

      // Cabeçalhos repassados ao handshake do upstream: os mesmos critérios do
      // HTTP (fora host/hop-by-hop e o nosso cookie de auth). Os sec-websocket-*
      // são postos pela própria lib `ws` — não lhos damos nós.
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

      // Fecho propagado nos dois sentidos. Códigos fora da gama que o protocolo
      // deixa reenviar (1005 sem código, 1006 anormal) viram 1000 normal.
      const relayCode = (code: number): number =>
        code >= 1000 && code !== 1005 && code !== 1006 && code <= 4999 ? code : 1000;
      client.on('close', (code, reason) => upstream.close(relayCode(code), reason));
      upstream.on('close', (code, reason) => {
        if (client.readyState === WebSocket.OPEN) client.close(relayCode(code), reason);
      });
      const teardown = (): void => {
        try { upstream.terminate(); } catch { /* já fechado */ }
        try { client.terminate(); } catch { /* já fechado */ }
      };
      client.on('error', teardown);
      upstream.on('error', (err) => {
        app.log.error({ err, id, target }, 'service-proxy: upstream WS inalcançável');
        teardown();
      });
    };

    // O GET vai à parte dos outros métodos porque o @fastify/websocket só aceita
    // `wsHandler` numa rota GET: um upgrade WebSocket para o caminho é entregue
    // ao wsHandler, um GET normal ao handler HTTP. O HEAD é auto-exposto a par
    // do GET. Duas famílias de rota: a raiz da app (`/app`) e tudo por baixo.
    const otherMethods = ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
    scope.route({ method: 'GET', url: `${PREFIX}/:id/app`, handler, wsHandler });
    scope.route({ method: 'GET', url: `${PREFIX}/:id/app/*`, handler, wsHandler });
    scope.route({ method: [...otherMethods], url: `${PREFIX}/:id/app`, handler });
    scope.route({ method: [...otherMethods], url: `${PREFIX}/:id/app/*`, handler });
  });
}

/** Remove o parâmetro `token` da query string do URL cru, preservando o resto. */
function stripToken(rawUrl: string): string {
  const qi = rawUrl.indexOf('?');
  if (qi < 0) return '';
  const params = new URLSearchParams(rawUrl.slice(qi + 1));
  params.delete('token');
  const rest = params.toString();
  return rest ? `?${rest}` : '';
}

/** Tira o cookie de auth do Pocketme do cabeçalho Cookie antes de o mandar
 *  para a app — ela não precisa dele e não o deve ver. */
function stripAuthCookie(header: string, name: string): string {
  return header
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p && !p.startsWith(`${name}=`))
    .join('; ');
}
