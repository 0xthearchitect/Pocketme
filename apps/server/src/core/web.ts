import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.js';
import { EMBEDDED_WEB } from './web-embedded.js';

/**
 * Acesso pelo browser: servir a UI da app por HTTP, para se poder abrir o
 * Pocketme num browser (do telemóvel, do portátil, de outra máquina da LAN) em
 * vez de só na janela do desktop.
 *
 * Isto é **opt-in e desligado por omissão** — o Pocketme é desktop-first de
 * propósito, e ligar isto muda a postura da instalação. Quando ligado, a única
 * coisa que passa a ser servida sem sessão é o bundle estático (HTML/JS/CSS): a
 * API continua exatamente com as mesmas defesas de sempre (login argon2, token
 * Bearer, RBAC por rota). Não abre porta nenhuma nova — o sidecar já escuta em
 * 0.0.0.0 (ver src-tauri/src/lib.rs), o que faltava era haver alguma coisa para
 * o browser buscar na raiz.
 *
 * A setting lê-se A CADA PEDIDO, não no arranque: assim o interruptor faz
 * efeito na hora, sem reiniciar o servidor (as rotas do Fastify têm de estar
 * registadas antes do listen, por isso registam-se sempre e é o handler que
 * decide). Desligado → 404, como se nunca tivesse existido.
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

/** Pasta do bundle da web em desenvolvimento (`npm run dev` a partir do repo).
 *  No binário compilado não existe — ver assetFor. */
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
 * Bytes de um ficheiro do bundle, ou null se não existir.
 *
 * Duas fontes, pela mesma razão que as migrações têm duas (ver loadMigrations
 * em db.ts): a correr sob Node a partir do repo, lê-se o `apps/web/dist` do
 * disco, para bastar um `npm run build -w @pocketme/web` para ver a mudança; o
 * sidecar compilado não tem disco nenhum onde procurar e cai no bundle embebido
 * que o `embed-web.mjs` gerou. O disco manda quando existe.
 */
function assetFor(rel: string): Buffer | null {
  try {
    const full = path.join(WEB_DIR, rel);
    // Defesa em profundidade: o caminho já vem normalizado por normalizeRel,
    // mas o ficheiro só se serve se mesmo cair dentro da pasta do bundle.
    if (!full.startsWith(WEB_DIR)) return null;
    return fs.readFileSync(full);
  } catch {
    const embedded = EMBEDDED_WEB[rel];
    return embedded != null ? Buffer.from(embedded, 'base64') : null;
  }
}

/**
 * Caminho do URL → caminho dentro do bundle. Devolve null a qualquer tentativa
 * de sair da pasta (`..`, barras a mais, bytes nulos) — o único caminho servido
 * é um que exista mesmo dentro do bundle.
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
 * Regista o cliente web. **Só apanha o que mais nenhuma rota apanhou**: usa o
 * setNotFoundHandler em vez de uma rota `/*`, para não haver hipótese de
 * sombrear a API — se um caminho tem rota (`/auth/login`, `/files/…`), é essa
 * que responde, hoje e amanhã, sem esta camada ter de saber quais são.
 *
 * O 404 de um caminho desconhecido continua a ser JSON para um cliente de API
 * (o que o resto do código espera) e passa a ser o index.html só para uma
 * navegação de browser — é assim que uma SPA com rotas no URL funciona.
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
      // Os assets do Vite trazem hash no nome (index-XXXX.js) — imutáveis, dá
      // para cachear para sempre. O index.html nunca, senão ficava-se preso a
      // uma versão antiga da app depois de uma atualização.
      const cache = rel === 'index.html' ? 'no-cache' : 'public, max-age=31536000, immutable';
      return reply.header('content-type', type).header('cache-control', cache).send(body);
    }

    // Sem ficheiro: só uma navegação de browser leva o index.html (rota da SPA
    // resolvida no cliente). Um pedido de API — ou de um asset que não existe —
    // continua a levar o 404 de sempre, para um erro não passar por página.
    const accept = String(req.headers.accept ?? '');
    if (!accept.includes('text/html') || path.extname(rel) !== '') return notFound();

    const index = assetFor('index.html');
    if (!index) return notFound();
    return reply.header('content-type', TYPES['.html']!).header('cache-control', 'no-cache').send(index);
  });
}
