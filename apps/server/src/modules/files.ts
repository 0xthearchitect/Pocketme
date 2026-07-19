import fs from 'node:fs';
import path from 'node:path';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { hasPermission, requirePermission, resolveToken } from '../core/auth.js';
import { newId, now, type DB } from '../core/db.js';
import { resolveLimit } from '../core/limits.js';
import type { AtlasModule } from '../core/modules.js';
import type { AuthUser } from '../core/types.js';
import { buildZip } from '../core/zip.js';

/**
 * Files: o centro de armazenamento (docs/xx). Uma tabela só, ficheiros e
 * pastas na mesma árvore (parent_id), Trash por soft-delete como o resto do
 * core — ver migrations/0008_files.sql para o porquê de cada decisão.
 */

/** Teto por ficheiro, independente da quota de disco (core/storage.ts). Também
 * é o que limita o "ultrapassar a quota" de um upload em curso: a verificação
 * de quota é um instantâneo antes do upload começar e não sabe o tamanho que
 * vem a caminho, por isso o estrago máximo fica limitado a este valor. */
export const MAX_UPLOAD_BYTES = 512 * 1024 * 1024;

const RECENT_LIMIT = 50;
const LARGE_FILE_BYTES = 100 * 1024 * 1024;

const COLUMNS =
  'id, parent_id, kind, name, mime, size, disk_name, owner_id, favorite, created_at, updated_at, deleted_at';

/** Só para listar/procurar: junta o nome de quem é dono, para a sidebar de
 * propriedades não mostrar um uuid. As leituras internas (dono, ciclos,
 * colisão de nome) usam COLUMNS — não precisam do join. */
const LIST_COLUMNS = `
  f.id, f.parent_id, f.kind, f.name, f.mime, f.size, f.owner_id, u.display_name AS owner_name,
  f.favorite, f.created_at, f.updated_at, f.deleted_at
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
    throw new Error('Files precisa de uma base de dados em ficheiro (dbPath real), não :memory:');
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

const MULTIPART_TYPE = /^multipart\/form-data/;

const stringField = (form: FormData, name: string): string | undefined => {
  const v = form.get(name);
  return typeof v === 'string' ? v : undefined;
};

export const filesModule: AtlasModule = {
  manifest: {
    name: 'files',
    edition: 'personal',
    description: 'O centro de armazenamento: ficheiros e pastas de todas as apps',
    permissions: ['files:read', 'files:write', 'files:manage'],
  },
  register(app) {
    const r = app.withTypeProvider<ZodTypeProvider>();

    // @fastify/multipart (busboy) foi tentado aqui primeiro: no binário
    // sidecar compilado (bun --compile), um upload a sério (via curl, não
    // fabricado em memória) trava o processo inteiro — CPU a 100%, e nenhum
    // outro pedido volta a ser sequer aceite depois. Trocar o parser
    // incremental do busboy por isto (guardar o corpo em bruto e interpretar
    // de uma vez com a FormData/Request nativas, que o Node 18+ e o Bun
    // implementam os dois de raiz) não resolveu — o mesmo travamento
    // reproduz-se na mesma, de forma não determinística. Fica por resolver:
    // ver a nota "upload trava o sidecar Bun" deixada para a próxima sessão.
    app.addContentTypeParser(MULTIPART_TYPE, { parseAs: 'buffer', bodyLimit: MAX_UPLOAD_BYTES }, (_req, body, done) => {
      done(null, body);
    });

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
          summary: 'Listar uma pasta, ou uma vista (Recent/Favorites/Large/Trash)',
          querystring: z.object({
            parent_id: z.string().optional(),
            view: z.enum(['recent', 'favorites', 'large', 'trash']).optional(),
          }),
        },
        preHandler: requirePermission('files:read'),
      },
      async (req, reply) => {
        const { parent_id, view } = req.query;
        if (view === 'recent') {
          return app.db
            .prepare(
              `SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE f.kind = 'file' AND f.deleted_at IS NULL ORDER BY f.updated_at DESC LIMIT ${RECENT_LIMIT}`,
            )
            .all();
        }
        if (view === 'favorites') {
          return withFolderSizes(
            app.db,
            app.db
              .prepare(`SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE f.favorite = 1 AND f.deleted_at IS NULL ORDER BY f.name`)
              .all() as Sized[],
          );
        }
        if (view === 'large') {
          return app.db
            .prepare(
              `SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE f.kind = 'file' AND f.deleted_at IS NULL AND f.size >= ? ORDER BY f.size DESC LIMIT ${RECENT_LIMIT}`,
            )
            .all(LARGE_FILE_BYTES);
        }
        if (view === 'trash') {
          return withFolderSizes(
            app.db,
            app.db
              .prepare(`SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE f.deleted_at IS NOT NULL ORDER BY f.updated_at DESC`)
              .all() as Sized[],
          );
        }
        const parentId = parent_id ?? null;
        if (parentId !== null && !parentExists(app.db, parentId)) {
          return reply.code(404).send({ error: 'Folder not found' });
        }
        return withFolderSizes(
          app.db,
          app.db
            .prepare(
              `SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE f.parent_id IS ? AND f.deleted_at IS NULL ORDER BY f.kind DESC, f.name`,
            )
            .all(parentId) as Sized[],
        );
      },
    );

    r.get(
      '/files/search',
      {
        schema: {
          tags: ['files'],
          summary: 'Procurar por nome, em toda a árvore',
          querystring: z.object({ q: z.string().min(1) }),
        },
        preHandler: requirePermission('files:read'),
      },
      async (req) => {
        const escaped = req.query.q.replace(/[%_\\]/g, (c) => `\\${c}`);
        return withFolderSizes(
          app.db,
          app.db
            .prepare(
              `SELECT ${LIST_COLUMNS} ${LIST_FROM} WHERE f.deleted_at IS NULL AND f.name LIKE ? ESCAPE '\\' ORDER BY f.name LIMIT 100`,
            )
            .all(`%${escaped}%`) as Sized[],
        );
      },
    );

    r.get(
      '/files/storage',
      {
        schema: { tags: ['files'], summary: 'Espaço usado, e quantos ficheiros/pastas existem' },
        preHandler: requirePermission('files:read'),
      },
      async () => {
        const status = app.storage.status();
        const fileCount = (
          app.db.prepare(`SELECT COUNT(*) AS n FROM files WHERE kind = 'file' AND deleted_at IS NULL`).get() as {
            n: number;
          }
        ).n;
        const folderCount = (
          app.db.prepare(`SELECT COUNT(*) AS n FROM files WHERE kind = 'folder' AND deleted_at IS NULL`).get() as {
            n: number;
          }
        ).n;
        return { ...status, fileCount, folderCount };
      },
    );

    r.post(
      '/files/folders',
      {
        schema: {
          tags: ['files'],
          summary: 'Criar pasta',
          body: z.object({ name: z.string().min(1).max(255), parent_id: z.string().nullable().optional() }),
        },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const parentId = req.body.parent_id ?? null;
        if (parentId !== null && !parentExists(app.db, parentId)) {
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
        app.events.publish({ type: 'files.folder.created', permission: 'files:read', data });
        return reply.code(201).send(data);
      },
    );

    r.post(
      '/files/upload',
      {
        schema: { tags: ['files'], summary: 'Enviar um ficheiro (multipart/form-data: file, parent_id opcional)' },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const contentType = req.headers['content-type'];
        if (!contentType || !MULTIPART_TYPE.test(contentType) || !Buffer.isBuffer(req.body)) {
          return reply.code(400).send({ error: 'Expected multipart/form-data' });
        }
        const form = await new Request('http://upload', {
          method: 'POST',
          headers: { 'content-type': contentType },
          body: req.body,
        }).formData();

        const file = form.get('file');
        if (!(file instanceof File)) return reply.code(400).send({ error: 'No file provided' });

        const parentId = stringField(form, 'parent_id') ?? null;
        if (parentId !== null && !parentExists(app.db, parentId)) {
          return reply.code(404).send({ error: 'Destination folder not found' });
        }

        const bytes = Buffer.from(await file.arrayBuffer());

        // Limites por utilizador (secção de Segurança), verificados antes de
        // gravar no disco: teto por ficheiro (413) e quota pessoal acumulada
        // (507, como a quota global da máquina). A quota é um instantâneo do já
        // ocupado por este dono — não bloqueia uploads concorrentes ao byte.
        const maxFile = resolveLimit(app.db, req.user!.id, req.user!.roleId, 'files.max_file_bytes');
        if (maxFile !== null && bytes.length > maxFile) {
          return reply.code(413).send({ error: 'File exceeds the maximum allowed size.' });
        }
        const quota = resolveLimit(app.db, req.user!.id, req.user!.roleId, 'files.quota_bytes');
        if (quota !== null) {
          const used = (
            app.db
              .prepare(
                "SELECT COALESCE(SUM(size), 0) AS n FROM files WHERE owner_id = ? AND kind = 'file' AND deleted_at IS NULL",
              )
              .get(req.user!.id) as { n: number }
          ).n;
          if (used + bytes.length > quota) {
            return reply.code(507).send({ error: 'Your personal storage quota is full.' });
          }
        }

        const dir = filesRoot(app.config.dbPath);
        fs.mkdirSync(dir, { recursive: true });
        const diskName = newId();
        const dest = path.join(dir, diskName);
        fs.writeFileSync(dest, bytes);

        const name = uniqueName(app.db, parentId, file.name);
        const id = newId();
        app.db
          .prepare(
            `INSERT INTO files (id, parent_id, kind, name, mime, size, disk_name, owner_id)
             VALUES (?, ?, 'file', ?, ?, ?, ?, ?)`,
          )
          .run(id, parentId, name, file.type || null, bytes.length, diskName, req.user!.id);

        const created = { id, parent_id: parentId, name, mime: file.type || null, size: bytes.length, owner_id: req.user!.id };
        app.events.publish({ type: 'files.file.created', permission: 'files:read', data: created });
        return reply.code(201).send(created);
      },
    );

    r.get(
      '/files/:id/download',
      {
        schema: {
          tags: ['files'],
          summary: 'Descarregar (?token= para <a>/<iframe>). Uma pasta desce compactada em .zip',
          params: z.object({ id: z.string() }),
        },
        preHandler: readAuth,
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as
          | FileRow
          | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found' });

        if (row.kind === 'folder') {
          const entries = collectFolderFiles(app.db, row.id, row.name);
          if (entries.length === 0) return reply.code(400).send({ error: 'Folder is empty' });
          const dir = filesRoot(app.config.dbPath);
          const zip = buildZip(entries.map((e) => ({ path: e.relPath, data: fs.readFileSync(path.join(dir, e.diskName)) })));
          app.events.publish({
            type: 'files.file.downloaded',
            permission: 'files:read',
            data: {
              id: row.id,
              name: row.name,
              owner_id: row.owner_id,
              downloaded_by: req.user!.id,
              downloaded_by_name: req.user!.displayName,
            },
          });
          reply.header('content-type', 'application/zip');
          reply.header('content-disposition', contentDisposition('attachment', `${row.name}.zip`));
          reply.header('content-length', String(zip.length));
          return reply.send(zip);
        }

        if (!row.disk_name) return reply.code(404).send({ error: 'File not found' });
        app.events.publish({
          type: 'files.file.downloaded',
          permission: 'files:read',
          data: {
            id: row.id,
            name: row.name,
            owner_id: row.owner_id,
            downloaded_by: req.user!.id,
            downloaded_by_name: req.user!.displayName,
          },
        });
        const dest = path.join(filesRoot(app.config.dbPath), row.disk_name);
        return sendFile(reply, dest, row.mime, 'attachment', row.name, req.headers.range);
      },
    );

    r.get(
      '/files/:id/preview',
      {
        schema: { tags: ['files'], summary: 'Pré-visualizar (?token= para <img>/<iframe>)', params: z.object({ id: z.string() }) },
        preHandler: readAuth,
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as
          | FileRow
          | undefined;
        if (!row || row.kind !== 'file' || !row.disk_name) return reply.code(404).send({ error: 'File not found' });
        const dest = path.join(filesRoot(app.config.dbPath), row.disk_name);
        return sendFile(reply, dest, row.mime, 'inline', row.name, req.headers.range);
      },
    );

    r.patch(
      '/files/:id',
      {
        schema: {
          tags: ['files'],
          summary: 'Renomear, mover ou marcar como favorito',
          params: z.object({ id: z.string() }),
          body: z.object({
            name: z.string().min(1).max(255).optional(),
            parent_id: z.string().nullable().optional(),
            favorite: z.boolean().optional(),
          }),
        },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as
          | FileRow
          | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found' });
        if (!canModify(req.user!, row)) return reply.code(403).send({ error: "You can't modify someone else's file" });

        const renaming = req.body.name !== undefined;
        const moving = req.body.parent_id !== undefined;
        const nextName = req.body.name ?? row.name;
        const nextParentId = req.body.parent_id !== undefined ? req.body.parent_id : row.parent_id;

        if (renaming || moving) {
          if (nextParentId !== null) {
            if (!parentExists(app.db, nextParentId)) {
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
        app.db
          .prepare('UPDATE files SET name = ?, parent_id = ?, favorite = ?, updated_at = ? WHERE id = ?')
          .run(nextName, nextParentId, favorite, now(), row.id);

        const updated = { id: row.id, parent_id: nextParentId, name: nextName, favorite: favorite === 1 };
        app.events.publish({ type: 'files.item.updated', permission: 'files:read', data: updated });
        return updated;
      },
    );

    r.delete(
      '/files/:id',
      {
        schema: { tags: ['files'], summary: 'Mover para o Lixo', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as
          | FileRow
          | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found' });
        if (!canModify(req.user!, row)) return reply.code(403).send({ error: "You can't delete someone else's file" });

        const ts = now();
        app.db.prepare('UPDATE files SET deleted_at = ? WHERE id = ?').run(ts, row.id);
        cascadeTrash(app.db, row.id, ts);
        app.events.publish({
          type: 'files.item.deleted',
          permission: 'files:read',
          data: { id: row.id, parent_id: row.parent_id },
        });
        return { ok: true };
      },
    );

    r.post(
      '/files/:id/restore',
      {
        schema: { tags: ['files'], summary: 'Restaurar do Lixo', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ? AND deleted_at IS NOT NULL`).get(req.params.id) as
          | FileRow
          | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found in Trash' });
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
        });
        return { ok: true };
      },
    );

    r.delete(
      '/files/:id/permanent',
      {
        schema: { tags: ['files'], summary: 'Apagar definitivamente (tem de estar no Lixo)', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('files:write'),
      },
      async (req, reply) => {
        const row = app.db.prepare(`SELECT ${COLUMNS} FROM files WHERE id = ?`).get(req.params.id) as FileRow | undefined;
        if (!row) return reply.code(404).send({ error: 'File not found' });
        if (!row.deleted_at) return reply.code(409).send({ error: 'Move to Trash before deleting permanently' });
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
  },
};
