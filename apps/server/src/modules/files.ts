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
 * Files: the storage centre. One table, with files and folders in the same tree
 * via parent_id, and a Trash by soft-delete like the rest of the core.
 */

const RECENT_LIMIT = 50;
const LARGE_FILE_BYTES = 100 * 1024 * 1024;

const COLUMNS =
  'id, parent_id, kind, name, mime, size, disk_name, owner_id, private, favorite, created_at, updated_at, deleted_at';

/** For listing and search only: joins the owner's name so the properties panel
 * doesn't show a raw uuid. Internal reads use COLUMNS and skip the join. */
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

// `!= null`, not `!== undefined`: better-sqlite3 returns undefined when .get()
// finds no row, while the sidecar's bun:sqlite returns null. A lone
// `!== undefined` was always true there, so every "already exists" check
// passed — creating or restoring any folder always 409'd.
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

/** Each folder's aggregate size: the sum of files in its whole subtree, not
 * just direct children. A recursive CTE enumerates (root, descendant) pairs and
 * sums per root, so a deep file counts towards all of its ancestors. */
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

/** Fills in `size` for folders in a listing (files are left alone), so the size
 * column doesn't read as empty for a folder with contents. */
function withFolderSizes<T extends Sized>(db: DB, rows: T[]): T[] {
  const folderIds = rows.filter((row) => row.kind === 'folder').map((row) => row.id);
  const sizes = folderSizes(db, folderIds);
  for (const row of rows) {
    if (row.kind === 'folder') row.size = sizes.get(row.id) ?? 0;
  }
  return rows;
}

/** Like Finder or Explorer: an upload colliding with an existing name gains
 * " (1)", " (2)" and so on rather than being refused — unlike creating or
 * renaming a folder, where the name was chosen deliberately and a 409 fits. */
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

/** Trashing a folder takes its contents with it, or restoring would leave
 * children behind: still alive but unreachable by browsing. */
function cascadeTrash(db: DB, id: string, ts: string): void {
  const children = db.prepare('SELECT id FROM files WHERE parent_id = ? AND deleted_at IS NULL').all(id) as {
    id: string;
  }[];
  for (const child of children) {
    db.prepare('UPDATE files SET deleted_at = ? WHERE id = ?').run(ts, child.id);
    cascadeTrash(db, child.id, ts);
  }
}

/** Only restores what was trashed at the same moment (same deleted_at), so it
 * never resurrects something that was already in the Trash on its own. */
function cascadeRestore(db: DB, id: string, ts: string): void {
  const children = db.prepare('SELECT id FROM files WHERE parent_id = ? AND deleted_at = ?').all(id, ts) as {
    id: string;
  }[];
  for (const child of children) {
    db.prepare('UPDATE files SET deleted_at = NULL WHERE id = ?').run(child.id);
    cascadeRestore(db, child.id, ts);
  }
}

/** Purging descends the whole tree: without it children would stay in the Trash
 * forever with no way to remove them. Children first, always — foreign keys
 * refuse to delete a parent that still has children pointing at it. */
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

/** Enumerates the files (not folders) in a folder's whole subtree, with the
 * relative path each should take inside the zip. The root folder becomes the
 * first segment, so the archive always opens into a single top folder rather
 * than scattering its contents. */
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

/** Serves the bytes with Range support (resumable downloads, video/PDF seeking). */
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

/** Lists a real directory (the "Services" view): folders first, then by name. */
/** Recursive sum of a folder's contents — like dataSize()/dirSize() in
 *  core/system.ts, but local (not worth sharing for something this
 *  small). Used only for the displayed size; failures silently become 0. */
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

/** Walks a real directory and collects every file with its zip-relative path.
 *  Mirrors collectFolderFiles() but over the filesystem instead of the table,
 *  for downloading a service folder as a zip. */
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
    return []; // folder doesn't exist yet (container never started) -> empty
  }
  const out: { name: string; kind: 'file' | 'folder'; size: number; modified: string }[] = [];
  for (const d of entries) {
    const full = path.join(dir, d.name);
    try {
      const st = fs.statSync(full);
      out.push({
        name: d.name,
        kind: d.isDirectory() ? 'folder' : 'file',
        // Folders: recursive sum of contents, as elsewhere in Files; without
        // it every folder would show an empty size even when full.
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

/** Reads a text field from the multipart body — the fields that
 *  arrive before the file land in `parts.fields`. Ignores arrays (a repeated
 *  field) and non-text parts. */
const fieldValue = (fields: import('@fastify/multipart').MultipartFields, name: string): string | undefined => {
  const f = fields[name];
  if (!f || Array.isArray(f) || f.type !== 'field') return undefined;
  return typeof f.value === 'string' ? f.value : undefined;
};

// Prazos aceites para um link de quick-share, em horas: 1h / 1 dia / 7 dias /
// Validated in the POST route as a union of literals; the UI offers only these.

/** Base URL of a public quick-share, from the point of view of someone *on the
 * network* rather than the owner: the owner reaches the server on loopback, so
 * their session's host is no use to anyone else. Uses the LAN IP rather than the
 * `.local` name, because a share link is opened in whatever browser the
 * recipient has and `.local` doesn't resolve on Windows. The port is always
 * explicit, since a browser would otherwise assume 80. */
function shareBaseUrl(config: Config): string {
  const ip = localInterfaces()[0]?.address ?? '127.0.0.1';
  return `http://${ip}:${config.port}`;
}

/** Serves a download for a row in the files table — a file (streamed, with
 * Range) or a folder (zipped in memory) — and publishes the download event.
 * Shared by the authenticated route and the public share-link one; the only
 * difference is who downloaded it. */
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

    // Streaming upload: the multipart body flows from socket to disk in chunks,
    // never holding the whole file in memory. That's what allows no per-file
    // cap (only the disk quota stops it) without risking OOM — a multi-GB file
    // uses kilobytes of RAM.
    //
    // throwFileSizeLimit:false means busboy *truncates* on hitting the byte cap
    // and sets `part.file.truncated` instead of throwing, so the handler can
    // unlink the partial file and return 413 (per-file cap) or 507 (quota),
    // depending on which bound was binding.
    await app.register(multipart, { throwFileSizeLimit: false });

    /** Streaming routes (download/preview): an <img>, <iframe> or <a> can't send
     * an Authorization header, so these accept the token in the query — the same
     * trick the WebSocket route uses. */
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
        // Private-folder filter: someone with only files:read never sees — or
        // learns of — private items that aren't theirs or shared with them.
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
        // 404 rather than an empty list when the parent is a private folder
        // without access, so its existence isn't even confirmed.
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
        // Counts only what the user can see, or the number itself would reveal
        // that hidden items exist. The byte quota is global and unaffected.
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
        // and what's left of the personal quota. Either may be null (unlimited),
        // in which case only the global disk quota stops it. The personal quota
        // is a snapshot of what this owner already uses.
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
        // `fileSize` is always explicit (Infinity = no cap): omitting it makes
        // @fastify/multipart fall back to Fastify's global 1 MB bodyLimit and
        // silently truncate anything larger.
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
          data.file.resume(); // drain the body so the connection doesn't hang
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

        // Per-user downloads/min cap. Authenticated route only; the public
        // share link doesn't come through here.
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

        // Only folders can be private: privacy inherits downwards, and a loose
        // file has no subtree to govern.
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

    /** Candidates for the share picker: active users and roles. It lives here,
     * gated on files:read, because the users and roles endpoints require
     * users:read, which a folder owner doesn't have. Returns only the minimum
     * needed to draw the chips. */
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

        // Tell the parties the sharing changed — visibility-filtered like every
        // other event, so the folder's existence doesn't leak.
        app.events.publish({
          type: 'files.item.updated',
          permission: 'files:read',
          data: { id: row.id, parent_id: row.parent_id, name: row.name },
          visibilityItemId: row.id,
        });
        return { ok: true, users: userIds.length, roles: roleIds.length };
      },
    );

    // ── Quick Share: a public link to download without signing in ───────────
    //
    // The owner generates a token that *is* the access capability for this item:
    // whoever holds the link downloads it through the public route, with no
    // session. Managing the link requires the same permission as renaming or
    // deleting, and the link deliberately ignores the folder's privacy flag,
    // since that is exactly what the owner created it for.

    /** An item's active (unexpired) link, if any. */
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
        // Sharing a folder only makes sense with content; the zip would be empty.
        if (row.kind === 'folder' && collectFolderFiles(app.db, row.id, row.name).length === 0) {
          return reply.code(400).send({ error: 'Folder is empty' });
        }

        const token = randomBytes(32).toString('base64url');
        const expiresAt = new Date(Date.now() + req.body.ttl_hours * 3600_000).toISOString();
        // An item has at most one link at a time: a new one revokes the old.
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

    // The public route, with no auth preHandler: the token in the URL is the
    // only credential. Registered on `app` rather than the typed instance, so
    // it's obvious it inherits no RBAC barrier.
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

      // No canSeeFile here: the token grants access even to a private folder.
      // with downloaded_by null, so the *owner* gets the download notification.
      return serveDownload(app, reply, row, req.headers.range, { id: null, name: 'Link partilhado' });
    });

    // ── "Services" view: each service's shared folder ────────────────────────
    //
    // Backed pelo sistema de ficheiros real (data/services/<id>, a mesma pasta
    // mounted into the service's container, *not* the files table. It's a
    // browser over that folder: dropping a file here drops it inside the app.
    // No Trash and no per-user sharing (those belong to the Files tree) — it's a
    // service-level shared folder, visible to anyone with files:read.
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

        // Same event as a normal download. No visibilityItemId (there's no row
        // in the files table, and it's already gated on files:read) and a null owner
        // and a shared folder has no single owner), so only the completion fires.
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
        // The new name stays in the same folder (a rename, not a move).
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
          // `path` is the item to move, relative to the share root; `dir` is the
          // destination (empty = root). The item's name is unchanged.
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
        // Cycle guard: don't move a folder into itself or one of its subfolders
        // sua. Compara os caminhos resolvidos.
        if (fs.statSync(source).isDirectory() && (destDir === source || destDir.startsWith(source + path.sep))) {
          return reply.code(400).send({ error: "Can't move a folder into itself" });
        }
        const dest = safeJoin(destDir, path.basename(source));
        if (!dest) return reply.code(400).send({ error: 'Invalid path' });
        if (path.dirname(source) === destDir) return { ok: true }; // already there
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

        // The shared folder isn't tracked in the files table, so only the
        // por ficheiro se aplica aqui (a quota de disco global continua no
        // preHandler). null = ilimitado.
        const maxFile = resolveLimit(app.db, req.user!.id, req.user!.roleId, 'files.max_file_bytes');
        // fileSize always explicit (Infinity = no cap) — see the note on the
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

        // owner_id is whoever uploaded, which is what stops the client
        // auto-notificar (o mesmo truque do /files/upload normal), mesmo sem
        // a real "owner" for this file, since it's a shared folder.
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
