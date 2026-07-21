import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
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

      const target = `http://127.0.0.1:${port}/${wildcard}${search}`;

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

    const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
    // Duas rotas: a raiz da app (`/app`) e tudo por baixo (`/app/*`).
    scope.route({ method: [...methods], url: `${PREFIX}/:id/app`, handler });
    scope.route({ method: [...methods], url: `${PREFIX}/:id/app/*`, handler });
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
