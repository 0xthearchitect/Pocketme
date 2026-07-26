import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import multipart from '@fastify/multipart';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { hasPermission, requirePermission, resolveToken } from '../core/auth.js';
import type { Config } from '../core/config.js';
import { newId, now, type DB } from '../core/db.js';
import { canSeeFile, fileVisibility } from '../core/file-visibility.js';
import { resolveLimit } from '../core/limits.js';
import { allow } from '../core/ratelimit.js';
import type { AtlasModule } from '../core/modules.js';
import { localInterfaces } from '../core/system.js';
import type { AuthUser } from '../core/types.js';
import { buildZip } from '../core/zip.js';
import { listServiceShares, resolveServiceShare } from './services.js';

/**
 * Files: o centro de armazenamento (docs/xx). Uma tabela só, ficheiros e
 * pastas na mesma árvore (parent_id), Trash por soft-delete como o resto do
 * core — ver migrations/0008_files.sql para o porquê de cada decisão.
 */

const RECENT_LIMIT = 50;
const LARGE_FILE_BYTES = 100 * 1024 * 1024;

const COLUMNS =
  'id, parent_id, kind, name, mime, size, disk_name, owner_id, private, favorite, created_at, updated_at, deleted_at';

/** Só para listar/procurar: junta o nome de quem é dono, para a sidebar de
 * propriedades não mostrar um uuid. As leituras internas (dono, ciclos,
 * colisão de nome) usam COLUMNS — não precisam do join. */
const LIST_COLUMNS = `
  f.id, f.parent_id, f.kind, f.name, f.mime, f.size, f.owner_id, u.display_name AS owner_name,
  f.private, f.favorite, f.created_at, f.updated_at, f.deleted_at
`;
const LIST_FROM = 'FROM files f LEFT JOIN users u ON u.id = f.owner_id';

interface FileRow {
  id: string;
  parent_id: string | null;
  kind: 'file' | 'folder';
  name: string;
  mime: string | null;
  size: number;
  disk_name: string | null;
  owner_id: string | null;
  private: number;
  favorite: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

const canModify = (user: AuthUser, row: { owner_id: string | null }): boolean =>
  hasPermission(user, 'files:manage') ||
  (hasPermission(user, 'files:write') && row.owner_id === user.id);

function filesRoot(dbPath: string): string {
  if (dbPath === ':memory:') {
    throw new Error('Files needs a file-backed database (a real dbPath), not :memory:');
  }
  return path.join(path.dirname(dbPath), 'files');
}

// `!= null`, não `!== undefined`: o better-sqlite3 (Node) devolve undefined
// quando uma .get() não encontra linha, mas o bun:sqlite do binário sidecar
// devolve null para o mesmo caso — um `!== undefined` isolado dava sempre
// true nesse driver, e toda a verificação de "já existe" ficava sempre
// positiva (reproduzido: criar/restaurar qualquer pasta dava sempre 409).
function parentExists(db: DB, id: string): boolean {
  return db.prepare(`SELECT 1 FROM files WHERE id = ? AND kind = 'folder' AND deleted_at IS NULL`).get(id) != null;
}

function nameTaken(db: DB, parentId: string | null, name: string, excludeId?: string): boolean {
  const row = excludeId
    ? db
        .prepare('SELECT 1 FROM files WHERE parent_id IS ? AND name = ? AND deleted_at IS NULL AND id != ?')
        .get(parentId, name, excludeId)
    : db.prepare('SELECT 1 FROM files WHERE parent_id IS ? AND name = ? AND deleted_at IS NULL').get(parentId, name);
  return row != null;
}

interface Sized {
  id: string;
  kind: 'file' | 'folder';
  size: number;
}

/** Tamanho agregado de cada pasta: a soma dos ficheiros em toda a subárvore
 * abaixo dela, não só os filhos diretos. Uma CTE recursiva enumera (raiz,
 * descendente) para as pastas dadas e soma o tamanho dos ficheiros por raiz —
 * um ficheiro em profundidade conta para todos os seus antepassados. */
function folderSizes(db: DB, ids: string[]): Map<string, number> {
  if (ids.length === 0) return new Map();
  const placeholders = ids.map(() => '?').join(',');
  const rows = db
    .prepare(
      `WITH RECURSIVE sub(root, id) AS (
         SELECT id, id FROM files WHERE id IN (${placeholders})
         UNION ALL
         SELECT sub.root, f.id FROM files f JOIN sub ON f.parent_id = sub.id WHERE f.deleted_at IS NULL
       )
       SELECT sub.root AS root, COALESCE(SUM(f.size), 0) AS total
       FROM sub JOIN files f ON f.id = sub.id AND f.kind = 'file' AND f.deleted_at IS NULL
       GROUP BY sub.root`,
    )
    .all(...ids) as { root: string; total: number }[];
  const map = new Map<string, number>();
  for (const row of rows) map.set(row.root, row.total);
  return map;
}

/** Preenche o `size` das pastas de uma listagem (ficheiros ficam como estão),
 * para a coluna de tamanho não mostrar sempre "—" numa pasta com conteúdo. */
function withFolderSizes<T extends Sized>(db: DB, rows: T[]): T[] {
  const folderIds = rows.filter((row) => row.kind === 'folder').map((row) => row.id);
  const sizes = folderSizes(db, folderIds);
  for (const row of rows) {
    if (row.kind === 'folder') row.size = sizes.get(row.id) ?? 0;
  }
  return rows;
}

/** Como o Finder/Explorer: um upload que colide com um nome existente ganha
 * " (1)", " (2)", ... em vez de recusar — ao contrário de criar pasta/renomear,
 * onde o nome foi escolhido de propósito e um 409 faz mais sentido. */
function uniqueName(db: DB, parentId: string | null, name: string): string {
  if (!nameTaken(db, parentId, name)) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot) : '';
  const base = dot > 0 ? name.slice(0, dot) : name;
  for (let n = 1; ; n++) {
    const candidate = `${base} (${n})${ext}`;
    if (!nameTaken(db, parentId, candidate)) return candidate;
  }
}

function wouldCreateCycle(db: DB, folderId: string, newParentId: string): boolean {
  let current: string | null = newParentId;
  while (current !== null) {
    if (current === folderId) return true;
    const parent = db.prepare('SELECT parent_id FROM files WHERE id = ?').get(current) as
      | { parent_id: string | null }
      | undefined;
    current = parent ? parent.parent_id : null;
  }
  return false;
}

/** Trashar uma pasta arrasta o que está lá dentro — senão o restore da pasta
 * deixava filhos por resolver, ainda vivos mas inalcançáveis a navegar. */
function cascadeTrash(db: DB, id: string, ts: string): void {
  const children = db.prepare('SELECT id FROM files WHERE parent_id = ? AND deleted_at IS NULL').all(id) as {
    id: string;
  }[];
  for (const child of children) {
    db.prepare('UPDATE files SET deleted_at = ? WHERE id = ?').run(ts, child.id);
    cascadeTrash(db, child.id, ts);
  }
}

/** Só restaura quem foi trashado no mesmo momento (mesmo deleted_at) — não
 * ressuscita algo que já estava no Lixo por conta própria antes disso. */
function cascadeRestore(db: DB, id: string, ts: string): void {
  const children = db.prepare('SELECT id FROM files WHERE parent_id = ? AND deleted_at = ?').all(id, ts) as {
    id: string;
  }[];
  for (const child of children) {
    db.prepare('UPDATE files SET deleted_at = NULL WHERE id = ?').run(child.id);
    cascadeRestore(db, child.id, ts);
  }
}

/** Apagar definitivamente desce a árvore toda: sem isto os filhos ficavam
 * presos no Lixo para sempre, sem forma de os apagar. Filhos primeiro, sempre
 * — foreign_keys=ON (core/db.ts) recusa apagar um pai com filhos a apontar
 * para ele. */
function purgeSubtree(db: DB, dir: string, id: string): void {
  const children = db.prepare('SELECT id FROM files WHERE parent_id = ?').all(id) as { id: string }[];
  for (const child of children) {
    purgeSubtree(db, dir, child.id);
  }
  const row = db.prepare('SELECT kind, disk_name FROM files WHERE id = ?').get(id) as
    | { kind: string; disk_name: string | null }
    | undefined;
  if (row?.kind === 'file' && row.disk_name) {
    fs.rmSync(path.join(dir, row.disk_name), { force: true });
  }
  db.prepare('DELETE FROM files WHERE id = ?').run(id);
}

/** Enumera os ficheiros (não pastas) de toda a subárvore de uma pasta, com o
 * caminho relativo que cada um deve ocupar dentro do .zip — a pasta raiz
 * entra como primeiro segmento, para o zip abrir sempre numa única pasta de
 * topo em vez de espalhar tudo solto. */
function collectFolderFiles(db: DB, rootId: string, rootName: string): { relPath: string; diskName: string }[] {
  const result: { relPath: string; diskName: string }[] = [];
  const walk = (id: string, prefix: string): void => {
    const children = db
      .prepare(`SELECT id, kind, name, disk_name FROM files WHERE parent_id = ? AND deleted_at IS NULL ORDER BY kind DESC, name`)
      .all(id) as { id: string; kind: 'file' | 'folder'; name: string; disk_name: string | null }[];
    for (const child of children) {
      const relPath = `${prefix}${child.name}`;
      if (child.kind === 'folder') {
        walk(child.id, `${relPath}/`);
      } else if (child.disk_name) {
        result.push({ relPath, diskName: child.disk_name });
      }
    }
  };
  walk(rootId, `${rootName}/`);
  return result;
}

function contentDisposition(disposition: 'inline' | 'attachment', name: string): string {
  const safe = name.replace(/"/g, '');
  return `${disposition}; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** Serve os bytes com suporte a Range (retomar downloads, scrubbing de vídeo/PDF). */
function sendFile(
  reply: import('fastify').FastifyReply,
  filePath: string,
  mime: string | null,
  disposition: 'inline' | 'attachment',
  name: string,
  range: string | undefined,
): unknown {
  const stat = fs.statSync(filePath);
  reply.header('accept-ranges', 'bytes');
  reply.header('content-type', mime ?? 'application/octet-stream');
  reply.header('content-disposition', contentDisposition(disposition, name));

  const match = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
  if (match) {
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Number(match[2]) : stat.size - 1;
    if (start <= end && end < stat.size) {
      reply.code(206);
      reply.header('content-range', `bytes ${start}-${end}/${stat.size}`);
      reply.header('content-length', String(end - start + 1));
      return reply.send(fs.createReadStream(filePath, { start, end }));
    }
  }
  reply.header('content-length', String(stat.size));
  return reply.send(fs.createReadStream(filePath));
}

/**
 * Junta um caminho relativo a uma raiz e garante que NÃO escapa dela — a defesa
 * contra path traversal (`../../etc/passwd`, caminhos absolutos). path.resolve
 * colapsa os `..`; depois exige-se que o resultado seja a raiz ou fique dentro
 * dela. Devolve null se escapa. Usado em todas as rotas da view "Services".
 */
function safeJoin(root: string, rel: string): string | null {
  const target = path.resolve(root, rel);
  const base = path.resolve(root);
  if (target === base || target.startsWith(base + path.sep)) return target;
  return null;
}

/** Lista uma pasta real (a view "Services"): pastas primeiro, depois por nome. */
/** Soma recursiva do conteúdo de uma pasta — como dataSize()/dirSize() em
 *  core/system.ts, mas local (não vale a pena partilhar por uma função tão
 *  pequena). Usada só para o tamanho apresentado; falhas silenciam para 0. */
function folderSize(dir: string): number {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const d of entries) {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) total += folderSize(full);
    else {
      try {
        total += fs.statSync(full).size;
      } catch {
        /* corrida: sumiu entre o readdir e o stat — ignora */
      }
    }
  }
  return total;
}

/** Percorre uma pasta real e junta todos os ficheiros (com o caminho relativo
 *  para o .zip). Espelha collectFolderFiles(), mas para o filesystem em vez da
 *  tabela `files` — usado no download de uma pasta de serviço em .zip. */
function collectDirFiles(dir: string, prefix: string): { relPath: string; absPath: string }[] {
  const out: { relPath: string; absPath: string }[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d of entries) {
    const abs = path.join(dir, d.name);
    const rel = prefix ? `${prefix}/${d.name}` : d.name;
    if (d.isDirectory()) out.push(...collectDirFiles(abs, rel));
    else out.push({ relPath: rel, absPath: abs });
  }
  return out;
}

function serviceEntries(dir: string): { name: string; kind: 'file' | 'folder'; size: number; modified: string }[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return []; // pasta ainda não existe (container nunca arrancou) → vazia
  }
  const out: { name: string; kind: 'file' | 'folder'; size: number; modified: string }[] = [];
  for (const d of entries) {
    const full = path.join(dir, d.name);
    try {
      const st = fs.statSync(full);
      out.push({
        name: d.name,
        kind: d.isDirectory() ? 'folder' : 'file',
        // Pastas: soma recursiva do conteúdo (como o resto do Files) — sem
        // isto toda a pasta mostrava sempre "—", mesmo cheia lá dentro.
        size: d.isDirectory() ? folderSize(full) : st.size,
        modified: st.mtime.toISOString(),
      });
    } catch {
      /* corrida: o ficheiro sumiu entre o readdir e o stat — ignora */
    }
  }
  out.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1));
  return out;
}

/** Lê um campo de texto do multipart (@fastify/multipart) — os campos que
 *  chegam antes do ficheiro ficam em `parts.fields`. Ignora arrays (campo
 *  repetido) e partes que não sejam de texto. */
const fieldValue = (fields: import('@fastify/multipart').MultipartFields, name: string): string | undefined => {
  const f = fields[name];
  if (!f || Array.isArray(f) || f.type !== 'field') return undefined;
  return typeof f.value === 'string' ? f.value : undefined;
};

// Prazos aceites para um link de quick-share, em horas: 1h / 1 dia / 7 dias /
// 30 dias — validados na rota POST (z.union de literais). O UI só oferece estes.

/** Base do URL público de um quick-share, do ponto de vista de quem está NA
 * rede — não do dono. O dono chega ao servidor por 127.0.0.1:8722, logo o host
 * da sessão dele não serve para ninguém. Usamos o IP da LAN (o primeiro
 * não-interno; localInterfaces já filtra pontes Docker/VM), NÃO o nome
 * `<x>.local`: um link abre-se num browser qualquer de quem recebe, e o `.local`
 * não resolve em browsers de Windows (esse resolve o nome simples via LLMNR, não
 * mDNS). O IP é o único host que funciona em todos os browsers da LAN. A porta é
 * sempre explícita — um browser vai à 80 se não a vir. */
function shareBaseUrl(config: Config): string {
  const ip = localInterfaces()[0]?.address ?? '127.0.0.1';
  return `http://${ip}:${config.port}`;
}

/** Serve o download de uma linha da tabela `files` — ficheiro (stream com Range)
 * ou pasta (zip em memória) —, publicando o evento files.file.downloaded. É o
 * corpo partilhado por /files/:id/download (autenticado) e /s/:token/download
 * (público, por link): a única diferença é quem descarregou. */
function serveDownload(
  app: FastifyInstance,
  reply: FastifyReply,
  row: FileRow,
  range: string | undefined,
  downloadedBy: { id: string | null; name: string },
): unknown {
  const publishDownloaded = (): void =>
    app.events.publish({
      type: 'files.file.downloaded',
      permission: 'files:read',
      data: {
        id: row.id,
        name: row.name,
        owner_id: row.owner_id,
        downloaded_by: downloadedBy.id,
        downloaded_by_name: downloadedBy.name,
      },
      visibilityItemId: row.id,
    });

  if (row.kind === 'folder') {
    const entries = collectFolderFiles(app.db, row.id, row.name);
    if (entries.length === 0) return reply.code(400).send({ error: 'Folder is empty' });
    const dir = filesRoot(app.config.dbPath);
    const zip = buildZip(entries.map((e) => ({ path: e.relPath, data: fs.readFileSync(path.join(dir, e.diskName)) })));
    publishDownloaded();
    reply.header('content-type', 'application/zip');
    reply.header('content-disposition', contentDisposition('attachment', `${row.name}.zip`));
    reply.header('content-length', String(zip.length));
    return reply.send(zip);
  }

  if (!row.disk_name) return reply.code(404).send({ error: 'File not found' });
  publishDownloaded();
  const dest = path.join(filesRoot(app.config.dbPath), row.disk_name);
  return sendFile(reply, dest, row.mime, 'attachment', row.name, range);
}

export const filesModule: AtlasModule = {
  manifest: {
    name: 'files',
    edition: 'personal',
    description: 'The storage center: files and folders for every app',
    permissions: ['files:read', 'files:write', 'files:manage'],
  },
  async register(app) {
    const r = app.withTypeProvider<ZodTypeProvider>();

    // Upload por streaming: o corpo multipart flui do socket para o disco em
    // pedaços (`part.file.pipe`), sem nunca ter o ficheiro inteiro em memória.
    // É o que permite não ter teto por ficheiro (só a quota de disco trava) sem
    // arriscar OOM — um ficheiro de vários GB usa uns KB de RAM, não vários GB.
    //
    // Foi o busboy/@fastify/multipart que, no sidecar `bun --compile`, chegou a
    // travar o processo inteiro num upload real; a bisecção apontou à camada de
    // leitura de corpo do node:http do Bun, não a este código, e no Bun 1.3.14
    // já não reproduz (bug corrigido a montante — ver CLAUDE.md). Daí voltar ao
    // streaming, a via correta que o bug tinha afastado.
    //
    // throwFileSizeLimit:false → ao bater no teto de bytes o busboy TRUNCA e põe
    // `part.file.truncated`, em vez de atirar um erro; assim apagamos o parcial
    // e devolvemos 413 (teto por ficheiro) ou 507 (quota) conforme o que bateu.
    await app.register(multipart, { throwFileSizeLimit: false });

    /** Rotas de streaming (download/preview): <img>/<iframe>/<a> não conseguem
     * mandar Authorization, por isso aceitam o token na query — o mesmo truque
     * do /ws (core/routes/ws.ts). */
    const readAuth = async (
      req: import('fastify').FastifyRequest,
      reply: import('fastify').FastifyReply,
    ): Promise<void> => {
      if (!req.user) {
        const token = (req.query as { token?: string }).token;
        req.user = token ? resolveToken(app.db, token) : null;
      }
      if (!req.user) {
        reply.code(401).send({ error: 'Authentication required' });
        return;
      }
      if (!hasPermission(req.user, 'files:read')) {
        reply.code(403).send({ error: 'Missing permission: files:read' });
      }
    };

    r.get(
      '/files',
      {
        schema: {
          tags: ['files'],
          summary: 'List a folder, or a view (Recent/Favorites/Large/Trash)',
          querystring: z.object({
            parent_id: z.string().optional(),
            view: z.enum(['recent', 'favorites', 'large', 'trash']).optional(),
          }),
        },
        preHandler: requirePermission('files:read'),
      },
      async (req, reply) => {
        const { parent_id, view } = req.query;
        // Filtro de pastas privadas: quem só tem files:read não vê (nem sabe que
        // existem) os itens privados que não são seus nem lhe foram partilhados.
        const vis = fileVisibility(req.user!);
        if (view === 'recent') {
          return app.db
            .prepare(
              `${vis.cte}SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE f.kind = 'file' AND f.deleted_at IS NULL${vis.clause} ORDER BY f.updated_at DESC LIMIT ${RECENT_LIMIT}`,
            )
            .all(...vis.params);
        }
        if (view === 'favorites') {
          return withFolderSizes(
            app.db,
            app.db
              .prepare(
                `${vis.cte}SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE f.favorite = 1 AND f.deleted_at IS NULL${vis.clause} ORDER BY f.name`,
              )
              .all(...vis.params) as Sized[],
          );
        }
        if (view === 'large') {
          return app.db
            .prepare(
              `${vis.cte}SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE f.kind = 'file' AND f.deleted_at IS NULL AND f.size >= ?${vis.clause} ORDER BY f.size DESC LIMIT ${RECENT_LIMIT}`,
            )
            .all(...vis.params, LARGE_FILE_BYTES);
        }
        if (view === 'trash') {
          return withFolderSizes(
            app.db,
            app.db
              .prepare(
                `${vis.cte}SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE f.deleted_at IS NOT NULL${vis.clause} ORDER BY f.updated_at DESC`,
              )
              .all(...vis.params) as Sized[],
          );
        }
        const parentId = parent_id ?? null;
        if (parentId !== null && !parentExists(app.db, parentId)) {
          return reply.code(404).send({ error: 'Folder not found' });
        }
        // 404 (não lista vazia) quando o pai é uma pasta privada sem acesso — não
        // confirma sequer que existe.
        if (parentId !== null && !canSeeFile(app.db, req.user!, parentId)) {
          return reply.code(404).send({ error: 'Folder not found' });
        }
        return withFolderSizes(
          app.db,
          app.db
            .prepare(
              `${vis.cte}SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE f.parent_id IS ? AND f.deleted_at IS NULL${vis.clause} ORDER BY f.kind DESC, f.name`,
            )
            .all(...vis.params, parentId) as Sized[],
        );
      },
    );

    r.get(
      '/files/search',
      {
        schema: {
          tags: ['files'],
          summary: 'Search by name, across the whole tree',
          querystring: z.object({ q: z.string().min(1) }),
        },
        preHandler: requirePermission('files:read'),
      },
      async (req) => {
        const escaped = req.query.q.replace(/[%_\\]/g, (c) => `\\${c}`);
        const vis = fileVisibility(req.user!);
        return withFolderSizes(
          app.db,
          app.db
            .prepare(
              `${vis.cte}SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE f.deleted_at IS NULL AND f.name LIKE ? ESCAPE '\\'${vis.clause} ORDER BY f.name LIMIT 100`,
            )
            .all(...vis.params, `%${escaped}%`) as Sized[],
        );
      },
    );

    r.get(
      '/files/storage',
      {
        schema: { tags: ['files'], summary: 'Used space, and how many files/folders exist' },
        preHandler: requirePermission('files:read'),
      },
      async (req) => {
        const status = app.storage.status();
        // Contagens só do que o utilizador vê — senão o número denunciava que
        // existem itens escondidos. (A quota em bytes é global; fica igual.)
        const vis = fileVisibility(req.user!);
        const fileCount = (
          app.db
            .prepare(`${vis.cte}SELECT COUNT(*) AS n FROM files f WHERE f.kind = 'file' AND f.deleted_at IS NULL${vis.clause}`)
            .get(...vis.params) as { n: number }
        ).n;
        const folderCount = (
          app.db
            .prepare(`${vis.cte}SELECT COUNT(*) AS n FROM files f WHERE f.kind = 'folder' AND f.deleted_at IS NULL${vis.clause}`)
            .get(...vis.params) as { n: number }
        ).n;
        return { ...status, fileCount, folderCount };
      },
    );

    r.post(
      '/files/folders',
      {
        schema: {
          tags: ['files'],
          summary: 'Create folder',
          body: z.object({ name: z.string().min(1).max(255), parent_id: z.string().nullable().optional() }),
        },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const parentId = req.body.parent_id ?? null;
        if (parentId !== null && (!parentExists(app.db, parentId) || !canSeeFile(app.db, req.user!, parentId))) {
          return reply.code(404).send({ error: 'Destination folder not found' });
        }
        if (nameTaken(app.db, parentId, req.body.name)) {
          return reply.code(409).send({ error: 'An item with that name already exists there' });
        }
        const id = newId();
        app.db
          .prepare(`INSERT INTO files (id, parent_id, kind, name, owner_id) VALUES (?, ?, 'folder', ?, ?)`)
          .run(id, parentId, req.body.name, req.user!.id);
        const data = { id, parent_id: parentId, name: req.body.name };
        app.events.publish({ type: 'files.folder.created', permission: 'files:read', data, visibilityItemId: id });
        return reply.code(201).send(data);
      },
    );

    r.post(
      '/files/upload',
      {
        schema: { tags: ['files'], summary: 'Upload a file (multipart/form-data: file, parent_id optional)' },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        // Teto de bytes deste upload = o menor entre o limite por-ficheiro e o
        // que resta da quota pessoal. Ambos podem ser null (ilimitado) — nesse
        // caso só a quota de disco global (o preHandler 507 em core/storage.ts)
        // trava. A quota pessoal é um instantâneo do já ocupado por este dono.
        const maxFile = resolveLimit(app.db, req.user!.id, req.user!.roleId, 'files.max_file_bytes');
        const quota = resolveLimit(app.db, req.user!.id, req.user!.roleId, 'files.quota_bytes');
        let remaining = Infinity;
        if (quota !== null) {
          const used = (
            app.db
              .prepare(
                "SELECT COALESCE(SUM(size), 0) AS n FROM files WHERE owner_id = ? AND kind = 'file' AND deleted_at IS NULL",
              )
              .get(req.user!.id) as { n: number }
          ).n;
          remaining = quota - used;
          if (remaining <= 0) return reply.code(507).send({ error: 'Your personal storage quota is full.' });
        }
        // `fileSize` é SEMPRE explícito (Infinity = sem teto): omiti-lo faria o
        // @fastify/multipart cair no bodyLimit global do Fastify (1 MB) e truncar
        // tudo o que passasse disso.
        const cap = Math.min(maxFile ?? Infinity, remaining);

        let data: import('@fastify/multipart').MultipartFile | undefined;
        try {
          data = await req.file({ limits: { fileSize: cap } });
        } catch (err) {
          if ((err as { code?: string }).code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') {
            return reply.code(400).send({ error: 'Expected multipart/form-data' });
          }
          throw err;
        }
        if (!data) return reply.code(400).send({ error: 'No file provided' });

        const parentId = fieldValue(data.fields, 'parent_id') ?? null;
        if (parentId !== null && (!parentExists(app.db, parentId) || !canSeeFile(app.db, req.user!, parentId))) {
          data.file.resume(); // drena o corpo para a ligação não pendurar
          return reply.code(404).send({ error: 'Destination folder not found' });
        }

        const dir = filesRoot(app.config.dbPath);
        fs.mkdirSync(dir, { recursive: true });
        const diskName = newId();
        const dest = path.join(dir, diskName);

        // Streaming socket→disco. Se o teto for ultrapassado o busboy trunca
        // (throwFileSizeLimit:false) e marca `truncated` — apagamos o parcial e
        // distinguimos 413 (teto por ficheiro) de 507 (quota) pelo que bateu.
        await pipeline(data.file, fs.createWriteStream(dest));
        if (data.file.truncated) {
          await fs.promises.unlink(dest).catch(() => {});
          const byFile = maxFile !== null && maxFile <= remaining;
          return reply
            .code(byFile ? 413 : 507)
            .send({ error: byFile ? 'File exceeds the maximum allowed size.' : 'Your personal storage quota is full.' });
        }
        const size = fs.statSync(dest).size;

        const name = uniqueName(app.db, parentId, data.filename || 'file');
        const id = newId();
        app.db
          .prepare(
            `INSERT INTO files (id, parent_id, kind, name, mime, size, disk_name, owner_id)
             VALUES (?, ?, 'file', ?, ?, ?, ?, ?)`,
          )
          .run(id, parentId, name, data.mimetype || null, size, diskName, req.user!.id);

        const created = { id, parent_id: parentId, name, mime: data.mimetype || null, size, owner_id: req.user!.id };
        app.events.publish({ type: 'files.file.created', permission: 'files:read', data: created, visibilityItemId: id });
        return reply.code(201).send(created);
      },
    );

    r.get(
      '/files/:id/download',
      {
        schema: {
          tags: ['files'],
          summary: 'Download (?token= for <a>/<iframe>). A folder downloads zipped',
          params: z.object({ id: z.string() }),
        },
        preHandler: readAuth,
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as
          | FileRow
          | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found' });
        if (!canSeeFile(app.db, req.user!, row.id)) return reply.code(404).send({ error: 'File not found' });

        // Teto de downloads/min por utilizador (secção de Segurança). Só na via
        // autenticada — o quick-share público (/s/:token) não passa por aqui.
        const rate = resolveLimit(app.db, req.user!.id, req.user!.roleId, 'files.download_rate_per_min');
        if (rate !== null && !allow(`files-dl:${req.user!.id}`, rate, 60_000)) {
          return reply.code(429).send({ error: 'Too many downloads. Slow down a moment.' });
        }

        return serveDownload(app, reply, row, req.headers.range, {
          id: req.user!.id,
          name: req.user!.displayName,
        });
      },
    );

    r.get(
      '/files/:id/preview',
      {
        schema: { tags: ['files'], summary: 'Preview (?token= for <img>/<iframe>)', params: z.object({ id: z.string() }) },
        preHandler: readAuth,
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as
          | FileRow
          | undefined;
        if (!row || row.kind !== 'file' || !row.disk_name) return reply.code(404).send({ error: 'File not found' });
        if (!canSeeFile(app.db, req.user!, row.id)) return reply.code(404).send({ error: 'File not found' });
        const dest = path.join(filesRoot(app.config.dbPath), row.disk_name);
        return sendFile(reply, dest, row.mime, 'inline', row.name, req.headers.range);
      },
    );

    r.patch(
      '/files/:id',
      {
        schema: {
          tags: ['files'],
          summary: 'Rename, move or mark as favorite',
          params: z.object({ id: z.string() }),
          body: z.object({
            name: z.string().min(1).max(255).optional(),
            parent_id: z.string().nullable().optional(),
            favorite: z.boolean().optional(),
            private: z.boolean().optional(),
          }),
        },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as
          | FileRow
          | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found' });
        if (!canSeeFile(app.db, req.user!, row.id)) return reply.code(404).send({ error: 'File not found' });
        if (!canModify(req.user!, row)) return reply.code(403).send({ error: "You can't modify someone else's file" });

        // Só pastas podem ser privadas — a privacidade herda para dentro, e um
        // ficheiro solto não tem subárvore para governar.
        if (req.body.private !== undefined && row.kind !== 'folder') {
          return reply.code(400).send({ error: 'Only folders can be made private' });
        }

        const renaming = req.body.name !== undefined;
        const moving = req.body.parent_id !== undefined;
        const nextName = req.body.name ?? row.name;
        const nextParentId = req.body.parent_id !== undefined ? req.body.parent_id : row.parent_id;

        if (renaming || moving) {
          if (nextParentId !== null) {
            if (!parentExists(app.db, nextParentId) || !canSeeFile(app.db, req.user!, nextParentId)) {
              return reply.code(404).send({ error: 'Destination folder not found' });
            }
            if (row.kind === 'folder' && wouldCreateCycle(app.db, row.id, nextParentId)) {
              return reply.code(400).send({ error: "Can't move a folder into itself or one of its own subfolders" });
            }
          }
          if (nameTaken(app.db, nextParentId, nextName, row.id)) {
            return reply.code(409).send({ error: 'An item with that name already exists there' });
          }
        }

        const favorite = req.body.favorite !== undefined ? (req.body.favorite ? 1 : 0) : row.favorite;
        const priv = req.body.private !== undefined ? (req.body.private ? 1 : 0) : row.private;
        app.db
          .prepare('UPDATE files SET name = ?, parent_id = ?, favorite = ?, private = ?, updated_at = ? WHERE id = ?')
          .run(nextName, nextParentId, favorite, priv, now(), row.id);

        const updated = { id: row.id, parent_id: nextParentId, name: nextName, favorite: favorite === 1, private: priv === 1 };
        app.events.publish({ type: 'files.item.updated', permission: 'files:read', data: updated, visibilityItemId: row.id });
        return updated;
      },
    );

    r.delete(
      '/files/:id',
      {
        schema: { tags: ['files'], summary: 'Move to Trash', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as
          | FileRow
          | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found' });
        if (!canSeeFile(app.db, req.user!, row.id)) return reply.code(404).send({ error: 'File not found' });
        if (!canModify(req.user!, row)) return reply.code(403).send({ error: "You can't delete someone else's file" });

        const ts = now();
        app.db.prepare('UPDATE files SET deleted_at = ? WHERE id = ?').run(ts, row.id);
        cascadeTrash(app.db, row.id, ts);
        app.events.publish({
          type: 'files.item.deleted',
          permission: 'files:read',
          data: { id: row.id, parent_id: row.parent_id },
          visibilityItemId: row.id,
        });
        return { ok: true };
      },
    );

    r.post(
      '/files/:id/restore',
      {
        schema: { tags: ['files'], summary: 'Restore from Trash', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NOT NULL`).get(req.params.id) as
          | FileRow
          | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found in Trash' });
        if (!canSeeFile(app.db, req.user!, row.id)) return reply.code(404).send({ error: 'File not found in Trash' });
        if (!canModify(req.user!, row)) return reply.code(403).send({ error: "You can't restore someone else's file" });
        if (nameTaken(app.db, row.parent_id, row.name, row.id)) {
          return reply.code(409).send({ error: 'An item with that name already exists there' });
        }

        app.db.prepare('UPDATE files SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(now(), row.id);
        cascadeRestore(app.db, row.id, row.deleted_at as string);
        app.events.publish({
          type: 'files.item.restored',
          permission: 'files:read',
          data: { id: row.id, parent_id: row.parent_id, name: row.name },
          visibilityItemId: row.id,
        });
        return { ok: true };
      },
    );

    r.delete(
      '/files/:id/permanent',
      {
        schema: { tags: ['files'], summary: 'Delete permanently (must be in Trash)', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ?`).get(req.params.id) as FileRow | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found' });
        if (!row.deleted_at) return reply.code(409).send({ error: 'Move to Trash before deleting permanently' });
        if (!canSeeFile(app.db, req.user!, row.id)) return reply.code(404).send({ error: 'File not found' });
        if (!canModify(req.user!, row)) return reply.code(403).send({ error: "You can't delete someone else's file" });

        purgeSubtree(app.db, filesRoot(app.config.dbPath), row.id);
        app.events.publish({
          type: 'files.item.purged',
          permission: 'files:read',
          data: { id: row.id, parent_id: row.parent_id },
        });
        return { ok: true };
      },
    );

    /** Candidatos para o seletor de partilha: todos os utilizadores ativos e
     * papéis. Vive aqui (gated files:read) porque GET /users e GET /roles
     * exigem users:read — que o dono de uma pasta (files:write) não tem. Devolve
     * só o mínimo para desenhar as fichas, sem username/estado/papel do user. */
    r.get(
      '/files/share-candidates',
      {
        schema: { tags: ['files'], summary: 'Users and roles to share a private folder with' },
        preHandler: requirePermission('files:read'),
      },
      async () => {
        const users = app.db
          .prepare(
            `SELECT id, display_name, avatar_color, avatar_image FROM users WHERE deleted_at IS NULL ORDER BY display_name`,
          )
          .all();
        const roles = app.db.prepare(`SELECT id, name FROM roles ORDER BY name`).all();
        return { users, roles };
      },
    );

    r.get(
      '/files/:id/shares',
      {
        schema: {
          tags: ['files'],
          summary: 'Who a private folder is shared with',
          params: z.object({ id: z.string() }),
        },
        preHandler: requirePermission('files:read'),
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ?`).get(req.params.id) as FileRow | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found' });
        if (!canModify(req.user!, row)) return reply.code(403).send({ error: "You can't manage this item's sharing" });

        const users = app.db
          .prepare(
            `SELECT u.id, u.display_name FROM file_shares s JOIN users u ON u.id = s.user_id
             WHERE s.file_id = ? AND s.user_id IS NOT NULL ORDER BY u.display_name`,
          )
          .all(row.id);
        const roles = app.db
          .prepare(
            `SELECT r.id, r.name FROM file_shares s JOIN roles r ON r.id = s.role_id
             WHERE s.file_id = ? AND s.role_id IS NOT NULL ORDER BY r.name`,
          )
          .all(row.id);
        return { private: row.private === 1, users, roles };
      },
    );

    r.put(
      '/files/:id/shares',
      {
        schema: {
          tags: ['files'],
          summary: 'Set the share list (replaces the set)',
          params: z.object({ id: z.string() }),
          body: z.object({ user_ids: z.array(z.string()).default([]), role_ids: z.array(z.string()).default([]) }),
        },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ?`).get(req.params.id) as FileRow | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found' });
        if (!canModify(req.user!, row)) return reply.code(403).send({ error: "You can't manage this item's sharing" });

        const userIds = [...new Set(req.body.user_ids)];
        const roleIds = [...new Set(req.body.role_ids)];
        for (const uid of userIds) {
          const ok = app.db.prepare('SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL').get(uid) != null;
          if (!ok) return reply.code(400).send({ error: `Unknown user: ${uid}` });
        }
        for (const rid of roleIds) {
          const ok = app.db.prepare('SELECT 1 FROM roles WHERE id = ?').get(rid) != null;
          if (!ok) return reply.code(400).send({ error: `Unknown role: ${rid}` });
        }

        const replace = app.db.transaction(() => {
          app.db.prepare('DELETE FROM file_shares WHERE file_id = ?').run(row.id);
          const insUser = app.db.prepare('INSERT INTO file_shares (file_id, user_id) VALUES (?, ?)');
          const insRole = app.db.prepare('INSERT INTO file_shares (file_id, role_id) VALUES (?, ?)');
          for (const uid of userIds) insUser.run(row.id, uid);
          for (const rid of roleIds) insRole.run(row.id, rid);
        });
        replace();

        // Aviso aos envolvidos que a partilha mudou — filtrado por visibilidade
        // como os restantes eventos, para não vazar a existência da pasta.
        app.events.publish({
          type: 'files.item.updated',
          permission: 'files:read',
          data: { id: row.id, parent_id: row.parent_id, name: row.name },
          visibilityItemId: row.id,
        });
        return { ok: true, users: userIds.length, roles: roleIds.length };
      },
    );

    // ── Quick Share: link público para descarregar sem login ────────────────
    //
    // O dono gera um token que É a capacidade de acesso a ESTE item: quem tiver
    // o link descarrega-o pela rota pública GET /s/:token/download, sem sessão.
    // Gerir o link exige canModify (dono com files:write, ou files:manage) — a
    // mesma barreira de renomear/apagar. O link ignora de propósito a
    // privacidade da pasta: foi para isso que o dono o criou.

    /** O link ativo (não expirado) de um item, se existir. */
    const activeLink = (fileId: string): { token: string; expires_at: string } | undefined =>
      app.db
        .prepare('SELECT token, expires_at FROM file_share_links WHERE file_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1')
        .get(fileId, now()) as { token: string; expires_at: string } | undefined;

    r.get(
      '/files/:id/quick-share',
      {
        schema: {
          tags: ['files'],
          summary: 'The active public download link for an item, if any',
          params: z.object({ id: z.string() }),
        },
        preHandler: requirePermission('files:share'),
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as
          | FileRow
          | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found' });
        if (!canModify(req.user!, row)) return reply.code(403).send({ error: "You can't share this item" });
        const link = activeLink(row.id);
        if (!link) return { token: null };
        return { token: link.token, url: `${shareBaseUrl(app.config)}/s/${link.token}/download`, expires_at: link.expires_at };
      },
    );

    r.post(
      '/files/:id/quick-share',
      {
        schema: {
          tags: ['files'],
          summary: 'Create (replacing any previous) a public download link',
          params: z.object({ id: z.string() }),
          body: z.object({ ttl_hours: z.union([z.literal(1), z.literal(24), z.literal(168), z.literal(720)]) }),
        },
        preHandler: requirePermission('files:share'),
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as
          | FileRow
          | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found' });
        if (!canModify(req.user!, row)) return reply.code(403).send({ error: "You can't share this item" });
        // Uma pasta só faz sentido partilhar se tem conteúdo (o zip seria vazio).
        if (row.kind === 'folder' && collectFolderFiles(app.db, row.id, row.name).length === 0) {
          return reply.code(400).send({ error: 'Folder is empty' });
        }

        const token = randomBytes(32).toString('base64url');
        const expiresAt = new Date(Date.now() + req.body.ttl_hours * 3600_000).toISOString();
        // Um item tem no máximo um link de cada vez: gerar um novo revoga o anterior.
        const replace = app.db.transaction(() => {
          app.db.prepare('DELETE FROM file_share_links WHERE file_id = ?').run(row.id);
          app.db
            .prepare('INSERT INTO file_share_links (token, file_id, created_by, expires_at) VALUES (?, ?, ?, ?)')
            .run(token, row.id, req.user!.id, expiresAt);
        });
        replace();
        return reply.code(201).send({ token, url: `${shareBaseUrl(app.config)}/s/${token}/download`, expires_at: expiresAt });
      },
    );

    r.delete(
      '/files/:id/quick-share',
      {
        schema: { tags: ['files'], summary: 'Revoke the public download link(s) for an item', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('files:share'),
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as
          | FileRow
          | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found' });
        if (!canModify(req.user!, row)) return reply.code(403).send({ error: "You can't share this item" });
        app.db.prepare('DELETE FROM file_share_links WHERE file_id = ?').run(row.id);
        return { ok: true };
      },
    );

    // A rota PÚBLICA, sem preHandler de auth: o token na URL é a única
    // credencial. Registada em `app` (não em `r`) — não precisa do type-provider
    // Zod, e fica claro que não herda nenhuma barreira de RBAC.
    app.get<{ Params: { token: string } }>('/s/:token/download', async (req, reply) => {
      const link = app.db.prepare('SELECT file_id, expires_at FROM file_share_links WHERE token = ?').get(req.params.token) as
        | { file_id: string; expires_at: string }
        | undefined;
      if (!link) return reply.code(404).send({ error: 'Link not found' });
      if (link.expires_at <= now()) return reply.code(410).send({ error: 'This link has expired' });

      const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NULL`).get(link.file_id) as
        | FileRow
        | undefined;
      if (!row) return reply.code(404).send({ error: 'File not found' });

      // Sem canSeeFile: o token dá acesso mesmo a pasta privada. O evento vai
      // com downloaded_by null → o DONO recebe a notificação de download.
      return serveDownload(app, reply, row, req.headers.range, { id: null, name: 'Link partilhado' });
    });

    // ── View "Services": a pasta partilhada de cada serviço ──────────────────
    //
    // Backed pelo sistema de ficheiros real (data/services/<id>, a mesma pasta
    // montada no container do serviço), NÃO pela tabela `files`. É um browser
    // dessa pasta: pôr um ficheiro aqui é pô-lo dentro da app, e vice-versa.
    // Não tem Trash nem partilha por utilizador (isso é da árvore do Files) —
    // é uma pasta partilhada ao nível do serviço, visível a quem tem files:read.
    // Todos os caminhos passam por safeJoin (defesa contra path traversal).

    r.get(
      '/files/services',
      { schema: { tags: ['files'], summary: 'Services with a shared Files folder' }, preHandler: requirePermission('files:read') },
      async () => listServiceShares(app.db, app.config.dbPath).map((s) => ({ id: s.id, name: s.name, slug: s.slug })),
    );

    r.get(
      '/files/services/:id',
      {
        schema: {
          tags: ['files'],
          summary: 'List a service\'s shared folder',
          params: z.object({ id: z.string() }),
          querystring: z.object({ path: z.string().default('') }),
        },
        preHandler: requirePermission('files:read'),
      },
      async (req, reply) => {
        const share = resolveServiceShare(app.db, app.config.dbPath, req.params.id);
        if (!share) return reply.code(404).send({ error: 'Service share not found' });
        const target = safeJoin(share.dir, req.query.path);
        if (!target) return reply.code(400).send({ error: 'Invalid path' });
        return {
          service: { id: share.id, name: share.name, slug: share.slug },
          path: req.query.path,
          entries: serviceEntries(target),
        };
      },
    );

    r.get(
      '/files/services/:id/download',
      {
        schema: {
          tags: ['files'],
          summary: 'Download a file from a service\'s shared folder (?token= for <a>)',
          params: z.object({ id: z.string() }),
          querystring: z.object({ path: z.string(), token: z.string().optional() }),
        },
        preHandler: readAuth,
      },
      async (req, reply) => {
        const share = resolveServiceShare(app.db, app.config.dbPath, req.params.id);
        if (!share) return reply.code(404).send({ error: 'Service share not found' });
        const target = safeJoin(share.dir, req.query.path);
        if (!target || !fs.existsSync(target)) return reply.code(404).send({ error: 'Not found' });
        const stat = fs.statSync(target);

        // Evento igual ao download normal. Sem visibilityItemId (não há linha na
        // tabela `files`; já gated por files:read) e owner_id null (a pasta
        // partilhada não tem dono único) → só o "Download complete" dispara.
        const publishDownloaded = (name: string): void => {
          app.events.publish({
            type: 'files.file.downloaded',
            permission: 'files:read',
            data: {
              id: `${share.id}:${req.query.path}`,
              name,
              owner_id: null,
              downloaded_by: req.user!.id,
              downloaded_by_name: req.user!.displayName,
            },
          });
        };

        // Uma pasta desce compactada em .zip, como no explorador normal.
        if (stat.isDirectory()) {
          const files = collectDirFiles(target, '');
          if (files.length === 0) return reply.code(400).send({ error: 'Folder is empty' });
          const zip = buildZip(files.map((f) => ({ path: f.relPath, data: fs.readFileSync(f.absPath) })));
          const name = path.basename(target);
          publishDownloaded(`${name}.zip`);
          reply.header('content-type', 'application/zip');
          reply.header('content-disposition', contentDisposition('attachment', `${name}.zip`));
          reply.header('content-length', String(zip.length));
          return reply.send(zip);
        }

        publishDownloaded(path.basename(target));
        return sendFile(reply, target, null, 'attachment', path.basename(target), req.headers.range);
      },
    );

    r.post(
      '/files/services/:id/folder',
      {
        schema: {
          tags: ['files'],
          summary: 'Create a folder in a service\'s shared folder',
          params: z.object({ id: z.string() }),
          body: z.object({ path: z.string().default(''), name: z.string().min(1).max(255) }),
        },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const share = resolveServiceShare(app.db, app.config.dbPath, req.params.id);
        if (!share) return reply.code(404).send({ error: 'Service share not found' });
        const name = req.body.name.trim();
        if (!name || name.includes('/') || name.includes('\\') || name === '.' || name === '..') {
          return reply.code(400).send({ error: 'Invalid folder name' });
        }
        const parent = safeJoin(share.dir, req.body.path);
        const target = parent && safeJoin(parent, name);
        if (!target) return reply.code(400).send({ error: 'Invalid path' });
        fs.mkdirSync(target, { recursive: true });
        return reply.code(201).send({ ok: true, name });
      },
    );

    r.patch(
      '/files/services/:id/rename',
      {
        schema: {
          tags: ['files'],
          summary: 'Rename a file/folder in a service\'s shared folder',
          params: z.object({ id: z.string() }),
          body: z.object({ path: z.string().min(1), name: z.string().min(1).max(255) }),
        },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const share = resolveServiceShare(app.db, app.config.dbPath, req.params.id);
        if (!share) return reply.code(404).send({ error: 'Service share not found' });
        const name = req.body.name.trim();
        if (!name || name.includes('/') || name.includes('\\') || name === '.' || name === '..') {
          return reply.code(400).send({ error: 'Invalid name' });
        }
        const source = safeJoin(share.dir, req.body.path);
        if (!source || source === path.resolve(share.dir) || !fs.existsSync(source)) {
          return reply.code(404).send({ error: 'Not found' });
        }
        // O novo nome fica na MESMA pasta do original (renomear, não mover).
        const dest = safeJoin(path.dirname(source), name);
        if (!dest) return reply.code(400).send({ error: 'Invalid name' });
        if (fs.existsSync(dest)) return reply.code(409).send({ error: 'A file with that name already exists' });
        fs.renameSync(source, dest);
        return { ok: true, name };
      },
    );

    r.patch(
      '/files/services/:id/move',
      {
        schema: {
          tags: ['files'],
          summary: 'Move a file/folder into another folder in a service\'s shared folder',
          params: z.object({ id: z.string() }),
          // `path` = item a mover (relativo à raiz da partilha); `dir` = pasta
          // destino (vazio = raiz). O nome do item mantém-se.
          body: z.object({ path: z.string().min(1), dir: z.string().default('') }),
        },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const share = resolveServiceShare(app.db, app.config.dbPath, req.params.id);
        if (!share) return reply.code(404).send({ error: 'Service share not found' });
        const source = safeJoin(share.dir, req.body.path);
        if (!source || source === path.resolve(share.dir) || !fs.existsSync(source)) {
          return reply.code(404).send({ error: 'Not found' });
        }
        const destDir = safeJoin(share.dir, req.body.dir);
        if (!destDir || (fs.existsSync(destDir) && !fs.statSync(destDir).isDirectory())) {
          return reply.code(400).send({ error: 'Destination folder not found' });
        }
        // Ciclo: não mover uma pasta para dentro de si mesma ou de uma subpasta
        // sua. Compara os caminhos resolvidos.
        if (fs.statSync(source).isDirectory() && (destDir === source || destDir.startsWith(source + path.sep))) {
          return reply.code(400).send({ error: "Can't move a folder into itself" });
        }
        const dest = safeJoin(destDir, path.basename(source));
        if (!dest) return reply.code(400).send({ error: 'Invalid path' });
        if (path.dirname(source) === destDir) return { ok: true }; // já lá está
        if (fs.existsSync(dest)) return reply.code(409).send({ error: 'An item with that name already exists there' });
        fs.mkdirSync(destDir, { recursive: true });
        fs.renameSync(source, dest);
        return { ok: true };
      },
    );

    r.post(
      '/files/services/:id/upload',
      {
        schema: { tags: ['files'], summary: 'Upload a file into a service\'s shared folder (multipart: file, path optional)', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const share = resolveServiceShare(app.db, app.config.dbPath, req.params.id);
        if (!share) return reply.code(404).send({ error: 'Service share not found' });

        // A pasta partilhada não é seguida na tabela `files`, por isso só o teto
        // por ficheiro se aplica aqui (a quota de disco global continua no
        // preHandler). null = ilimitado.
        const maxFile = resolveLimit(app.db, req.user!.id, req.user!.roleId, 'files.max_file_bytes');
        // fileSize sempre explícito (Infinity = sem teto) — ver a nota no
        // /files/upload: omiti-lo cairia no bodyLimit de 1 MB do Fastify.
        const cap = maxFile ?? Infinity;

        let data: import('@fastify/multipart').MultipartFile | undefined;
        try {
          data = await req.file({ limits: { fileSize: cap } });
        } catch (err) {
          if ((err as { code?: string }).code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') {
            return reply.code(400).send({ error: 'Expected multipart/form-data' });
          }
          throw err;
        }
        if (!data) return reply.code(400).send({ error: 'No file provided' });

        const subPath = fieldValue(data.fields, 'path') ?? '';
        const parent = safeJoin(share.dir, subPath);
        const target = parent && safeJoin(parent, path.basename(data.filename || 'file'));
        if (!parent || !target) {
          data.file.resume();
          return reply.code(400).send({ error: 'Invalid path' });
        }

        fs.mkdirSync(parent, { recursive: true });
        await pipeline(data.file, fs.createWriteStream(target));
        if (data.file.truncated) {
          await fs.promises.unlink(target).catch(() => {});
          return reply.code(413).send({ error: 'File exceeds the maximum allowed size.' });
        }
        const size = fs.statSync(target).size;

        // owner_id = quem fez o upload: é o que faz useAtlasSession não se
        // auto-notificar (o mesmo truque do /files/upload normal), mesmo sem
        // um "dono" a sério para este ficheiro (é uma pasta partilhada).
        app.events.publish({
          type: 'files.file.created',
          permission: 'files:read',
          data: { id: `${share.id}:${subPath}`, name: path.basename(target), owner_id: req.user!.id },
        });
        return reply.code(201).send({ name: path.basename(target), size });
      },
    );

    r.delete(
      '/files/services/:id',
      {
        schema: {
          tags: ['files'],
          summary: 'Delete a file/folder from a service\'s shared folder',
          params: z.object({ id: z.string() }),
          querystring: z.object({ path: z.string().min(1) }),
        },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const share = resolveServiceShare(app.db, app.config.dbPath, req.params.id);
        if (!share) return reply.code(404).send({ error: 'Service share not found' });
        const target = safeJoin(share.dir, req.query.path);
        if (!target || target === path.resolve(share.dir)) {
          return reply.code(400).send({ error: 'Invalid path' });
        }
        if (!fs.existsSync(target)) return reply.code(404).send({ error: 'Not found' });
        fs.rmSync(target, { recursive: true, force: true });
        return reply.code(204).send();
      },
    );
  },
};
