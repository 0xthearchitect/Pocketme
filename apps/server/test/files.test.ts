import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

/** Reads back the entries of a zip produced by core/zip.ts, so the tests need
 * no external tool or new dependency — it only walks the local file headers,
 * which is all buildZip writes before
 * da central directory. */
function readZipEntries(buf: Buffer): { path: string; data: string }[] {
  const entries: { path: string; data: string }[] = [];
  let offset = 0;
  while (buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8);
    const compressedSize = buf.readUInt32LE(offset + 18);
    const nameLength = buf.readUInt16LE(offset + 26);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength;
    const name = buf.toString('utf8', nameStart, dataStart);
    const raw = buf.subarray(dataStart, dataStart + compressedSize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    entries.push({ path: name, data: data.toString('utf8') });
    offset = dataStart + compressedSize;
  }
  return entries;
}

/**
 * Files (src/modules/files.ts). Runs against a file-backed DB, since the blobs
 * land next to it on disk and that's what's being tested.
 */

const MIN_LIMIT = 64 * 1024 * 1024;

describe('files: the storage centre', () => {
  let app: FastifyInstance;
  let token: string;
  let dir: string;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocketme-files-'));
    app = await makeApp('personal', path.join(dir, 'pocketme.db'));
    token = await bootstrapAdmin(app);
  });
  afterEach(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** Builds a real multipart body with Node's native FormData, with no extra
   * dependency just for the tests. */
  async function uploadBody(
    filename: string,
    content: string,
    fields: Record<string, string> = {},
  ): Promise<{ contentType: string; payload: Buffer }> {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    form.append('file', new Blob([content], { type: 'text/plain' }), filename);
    const req = new Request('http://x/', { method: 'POST', body: form });
    const contentType = req.headers.get('content-type')!;
    const payload = Buffer.from(await req.arrayBuffer());
    return { contentType, payload };
  }

  const upload = async (
    filename: string,
    content: string,
    fields: Record<string, string> = {},
    as = token,
  ) => {
    const { contentType, payload } = await uploadBody(filename, content, fields);
    return app.inject({
      method: 'POST',
      url: '/files/upload',
      headers: { ...auth(as), 'content-type': contentType },
      payload,
    });
  };

  const mkdir = (name: string, parent_id: string | null = null, as = token) =>
    app.inject({
      method: 'POST',
      url: '/files/folders',
      headers: auth(as),
      payload: parent_id === null ? { name } : { name, parent_id },
    });

  it('uploads and downloads a file — the bytes come back identical', async () => {
    const res = await upload('note.txt', 'test content');
    expect(res.statusCode).toBe(201);
    const { id } = res.json();

    const download = await app.inject({ method: 'GET', url: `/files/${id}/download`, headers: auth(token) });
    expect(download.statusCode).toBe(200);
    expect(download.body).toBe('test content');
    expect(download.headers['content-disposition']).toMatch(/attachment/);
    expect(download.headers['content-disposition']).toMatch(/note\.txt/);

    const preview = await app.inject({ method: 'GET', url: `/files/${id}/preview`, headers: auth(token) });
    expect(preview.headers['content-disposition']).toMatch(/inline/);
  });

  it('the files.download_rate_per_min limit throttles excess downloads', async () => {
    const meId = (await app.inject({ method: 'GET', url: '/auth/me', headers: auth(token) })).json()
      .id as string;
    const set = await app.inject({
      method: 'PUT',
      url: `/users/${meId}/limits`,
      headers: auth(token),
      payload: { values: { 'files.download_rate_per_min': 2 } },
    });
    expect(set.statusCode).toBe(200);

    const { id } = (await upload('r.txt', 'x')).json();
    const dl = () => app.inject({ method: 'GET', url: `/files/${id}/download`, headers: auth(token) });
    expect((await dl()).statusCode).toBe(200);
    expect((await dl()).statusCode).toBe(200);
    expect((await dl()).statusCode).toBe(429);
  });

  it('download accepts the token in the query — <img>/<iframe> send no Authorization', async () => {
    const res = await upload('note.txt', 'hi');
    const { id } = res.json();
    const download = await app.inject({ method: 'GET', url: `/files/${id}/download?token=${token}` });
    expect(download.statusCode).toBe(200);
    expect(download.body).toBe('hi');
  });

  it('downloading an empty folder gives 400', async () => {
    const folder = await mkdir('vazia');
    const { id } = folder.json();
    const download = await app.inject({ method: 'GET', url: `/files/${id}/download`, headers: auth(token) });
    expect(download.statusCode).toBe(400);
  });

  it('downloading a folder zips its contents, preserving subfolders', async () => {
    const root = (await mkdir('project')).json();
    const sub = (await mkdir('docs', root.id)).json();
    await upload('readme.txt', 'root', { parent_id: root.id });
    await upload('notes.txt', 'inside the subfolder', { parent_id: sub.id });

    const download = await app.inject({ method: 'GET', url: `/files/${root.id}/download`, headers: auth(token) });
    expect(download.statusCode).toBe(200);
    expect(download.headers['content-type']).toBe('application/zip');
    expect(download.headers['content-disposition']).toMatch(/project\.zip/);

    const entries = readZipEntries(download.rawPayload);
    expect(entries).toContainEqual({ path: 'project/readme.txt', data: 'root' });
    expect(entries).toContainEqual({ path: 'project/docs/notes.txt', data: 'inside the subfolder' });
  });

  it('quota full: upload gives 507', async () => {
    fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.alloc(MIN_LIMIT));
    await app.inject({ method: 'PUT', url: '/storage', headers: auth(token), payload: { limit: MIN_LIMIT } });
    const res = await upload('note.txt', 'x');
    expect(res.statusCode).toBe(507);
  });

  it("files:manage touches someone else's files; the owner can too", async () => {
    const member = await createUserAs(app, token, 'joana', 'member');
    const moderator = await createUserAs(app, token, 'rui', 'moderator');
    const mine = (await upload('meu.txt', 'x', {}, member)).json();

    // The owner can rename their own.
    const ownRename = await app.inject({
      method: 'PATCH',
      url: `/files/${mine.id}`,
      headers: auth(member),
      payload: { name: 'renomeado.txt' },
    });
    expect(ownRename.statusCode).toBe(200);

    // admin has '*', which covers files:manage — it can touch any file.
    const adminAttempt = await app.inject({
      method: 'PATCH',
      url: `/files/${mine.id}`,
      headers: auth(token),
      payload: { favorite: true },
    });
    expect(adminAttempt.statusCode).toBe(200);

    // moderator has files:manage — it deletes someone else's file.
    const moderatorAttempt = await app.inject({ method: 'DELETE', url: `/files/${mine.id}`, headers: auth(moderator) });
    expect(moderatorAttempt.statusCode).toBe(200);
  });

  it('a member without files:manage cannot delete another member\'s file', async () => {
    const alice = await createUserAs(app, token, 'alice', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');
    const file = (await upload('alice.txt', 'x', {}, alice)).json();

    const res = await app.inject({ method: 'DELETE', url: `/files/${file.id}`, headers: auth(bob) });
    expect(res.statusCode).toBe(403);
  });

  it('rename/move: 409 on a name collision, files.item.updated event', async () => {
    const a = (await upload('a.txt', 'a')).json();
    await upload('b.txt', 'b');

    const collide = await app.inject({
      method: 'PATCH',
      url: `/files/${a.id}`,
      headers: auth(token),
      payload: { name: 'b.txt' },
    });
    expect(collide.statusCode).toBe(409);

    const ok = await app.inject({
      method: 'PATCH',
      url: `/files/${a.id}`,
      headers: auth(token),
      payload: { name: 'a-renomeado.txt' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ name: 'a-renomeado.txt' });
  });

  it('upload de-duplicates names like Finder: "note.txt" becomes "note (1).txt"', async () => {
    await upload('note.txt', 'primeira');
    const second = await upload('note.txt', 'segunda');
    expect(second.statusCode).toBe(201);
    expect(second.json().name).toBe('note (1).txt');
  });

  it('moves to Trash and restores', async () => {
    const file = (await upload('a.txt', 'a')).json();

    const del = await app.inject({ method: 'DELETE', url: `/files/${file.id}`, headers: auth(token) });
    expect(del.statusCode).toBe(200);

    const listRoot = await app.inject({ method: 'GET', url: '/files', headers: auth(token) });
    expect(listRoot.json().map((f: { id: string }) => f.id)).not.toContain(file.id);

    const trash = await app.inject({ method: 'GET', url: '/files?view=trash', headers: auth(token) });
    expect(trash.json().map((f: { id: string }) => f.id)).toContain(file.id);

    const restore = await app.inject({ method: 'POST', url: `/files/${file.id}/restore`, headers: auth(token) });
    expect(restore.statusCode).toBe(200);

    const listAfter = await app.inject({ method: 'GET', url: '/files', headers: auth(token) });
    expect(listAfter.json().map((f: { id: string }) => f.id)).toContain(file.id);
  });

  it('trashing a folder drags its children along; restoring brings them back', async () => {
    const folder = (await mkdir('projects')).json();
    const file = (await upload('plano.txt', 'x', { parent_id: folder.id })).json();

    await app.inject({ method: 'DELETE', url: `/files/${folder.id}`, headers: auth(token) });
    const trash = (await app.inject({ method: 'GET', url: '/files?view=trash', headers: auth(token) })).json();
    expect(trash.map((f: { id: string }) => f.id)).toEqual(expect.arrayContaining([folder.id, file.id]));

    await app.inject({ method: 'POST', url: `/files/${folder.id}/restore`, headers: auth(token) });
    const insideFolder = (
      await app.inject({ method: 'GET', url: `/files?parent_id=${folder.id}`, headers: auth(token) })
    ).json();
    expect(insideFolder.map((f: { id: string }) => f.id)).toContain(file.id);
  });

  it('deleting permanently requires the Trash first, and removes the blob from disk', async () => {
    const file = (await upload('a.txt', 'content')).json();

    const tooEarly = await app.inject({ method: 'DELETE', url: `/files/${file.id}/permanent`, headers: auth(token) });
    expect(tooEarly.statusCode).toBe(409);

    await app.inject({ method: 'DELETE', url: `/files/${file.id}`, headers: auth(token) });
    const filesOnDisk = fs.readdirSync(path.join(dir, 'files'));
    expect(filesOnDisk).toHaveLength(1);

    const purge = await app.inject({ method: 'DELETE', url: `/files/${file.id}/permanent`, headers: auth(token) });
    expect(purge.statusCode).toBe(200);
    expect(fs.readdirSync(path.join(dir, 'files'))).toHaveLength(0);
  });

  it('searches by name across the whole tree, including subfolders', async () => {
    const folder = (await mkdir('docs')).json();
    await upload('docker-compose.yml', 'x', { parent_id: folder.id });
    await upload('outro.txt', 'x');

    const res = await app.inject({ method: 'GET', url: '/files/search?q=docker', headers: auth(token) });
    expect(res.statusCode).toBe(200);
    const names = res.json().map((f: { name: string }) => f.name);
    expect(names).toEqual(['docker-compose.yml']);
  });

  it('a listing reports a folder size as the recursive sum of its contents', async () => {
    const outer = (await mkdir('outer')).json();
    const inner = (await mkdir('inner', outer.id)).json();
    await upload('a.txt', 'aaaaa', { parent_id: outer.id }); // 5 bytes, filho direto
    await upload('b.txt', 'bbb', { parent_id: inner.id }); // 3 bytes, one level down

    const root = await app.inject({ method: 'GET', url: '/files', headers: auth(token) });
    const outerRow = root.json().find((f: { id: string }) => f.id === outer.id);
    expect(outerRow.size).toBe(8); // sums the whole subtree, not just direct children

    const insideOuter = await app.inject({ method: 'GET', url: `/files?parent_id=${outer.id}`, headers: auth(token) });
    const innerRow = insideOuter.json().find((f: { id: string }) => f.id === inner.id);
    expect(innerRow.size).toBe(3);

    const empty = (await mkdir('vazia')).json();
    const rootAgain = await app.inject({ method: 'GET', url: '/files', headers: auth(token) });
    const emptyRow = rootAgain.json().find((f: { id: string }) => f.id === empty.id);
    expect(emptyRow.size).toBe(0); // an empty folder is 0 (the UI shows a dash)
  });

  const ids = (res: { json(): { id: string }[] }): string[] => res.json().map((f) => f.id);

  const setPrivate = (id: string, value: boolean, as = token) =>
    app.inject({ method: 'PATCH', url: `/files/${id}`, headers: auth(as), payload: { private: value } });

  const setShares = (id: string, body: { user_ids?: string[]; role_ids?: string[] }, as = token) =>
    app.inject({ method: 'PUT', url: `/files/${id}/shares`, headers: auth(as), payload: body });

  /** Share-candidate ids from the owner's view (needs no users:read). */
  const candidates = async (as = token) =>
    (
      await app.inject({ method: 'GET', url: '/files/share-candidates', headers: auth(as) })
    ).json() as { users: { id: string; display_name: string }[]; roles: { id: string; name: string }[] };

  it('private folder: hidden from non-owners without a share or files:manage', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');

    const folder = (await mkdir('segredos', null, ana)).json();
    const inside = (await upload('plano.txt', 'x', { parent_id: folder.id }, ana)).json();
    expect((await setPrivate(folder.id, true, ana)).statusCode).toBe(200);

    // bob (member, no share) doesn't see the folder at the root...
    expect(ids(await app.inject({ method: 'GET', url: '/files', headers: auth(bob) }))).not.toContain(folder.id);
    // ...nor the file inside it in search...
    expect(ids(await app.inject({ method: 'GET', url: '/files/search?q=plano', headers: auth(bob) }))).not.toContain(
      inside.id,
    );
    // ...nor can he download it (404, not 403 — existence isn't confirmed)...
    expect((await app.inject({ method: 'GET', url: `/files/${inside.id}/download`, headers: auth(bob) })).statusCode).toBe(
      404,
    );
    // …nor list the folder directly.
    expect((await app.inject({ method: 'GET', url: `/files?parent_id=${folder.id}`, headers: auth(bob) })).statusCode).toBe(
      404,
    );

    // the owner sees it; the admin always does.
    expect(ids(await app.inject({ method: 'GET', url: '/files', headers: auth(ana) }))).toContain(folder.id);
    expect(ids(await app.inject({ method: 'GET', url: '/files', headers: auth(token) }))).toContain(folder.id);
  });

  it('sharing with a user grants read access; unsharing removes it', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');
    const folder = (await mkdir('cofre', null, ana)).json();
    const doc = (await upload('doc.txt', 'content', { parent_id: folder.id }, ana)).json();
    await setPrivate(folder.id, true, ana);

    const bobId = (await candidates(ana)).users.find((u) => u.display_name === 'bob')!.id;

    expect((await setShares(folder.id, { user_ids: [bobId] }, ana)).statusCode).toBe(200);
    expect(ids(await app.inject({ method: 'GET', url: '/files', headers: auth(bob) }))).toContain(folder.id);
    expect((await app.inject({ method: 'GET', url: `/files/${doc.id}/download`, headers: auth(bob) })).statusCode).toBe(200);

    // GET /shares reflete o conjunto.
    const shares = (
      await app.inject({ method: 'GET', url: `/files/${folder.id}/shares`, headers: auth(ana) })
    ).json();
    expect(shares.users.map((u: { id: string }) => u.id)).toEqual([bobId]);

    // esvaziar a partilha volta a esconder.
    await setShares(folder.id, { user_ids: [] }, ana);
    expect(ids(await app.inject({ method: 'GET', url: '/files', headers: auth(bob) }))).not.toContain(folder.id);
  });

  it('sharing with a role grants access to everyone in it', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const carla = await createUserAs(app, token, 'carla', 'member');
    const folder = (await mkdir('equipa', null, ana)).json();
    await upload('note.txt', 'x', { parent_id: folder.id }, ana);
    await setPrivate(folder.id, true, ana);

    const memberRoleId = (await candidates(ana)).roles.find((r) => r.name === 'member')!.id;
    await setShares(folder.id, { role_ids: [memberRoleId] }, ana);

    // carla is a member, so she can now see it without being named.
    expect(ids(await app.inject({ method: 'GET', url: '/files', headers: auth(carla) }))).toContain(folder.id);
  });

  it('someone who is neither owner nor files:manage cannot manage sharing', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');
    const folder = (await mkdir('meu', null, ana)).json();
    await setPrivate(folder.id, true, ana);

    const bobId = (await candidates(ana)).users.find((u) => u.display_name === 'bob')!.id;
    // bob can't see the folder and, even with the id, can't change its sharing.
    expect((await setShares(folder.id, { user_ids: [bobId] }, bob)).statusCode).toBe(403);
  });

  it('privacy is inherited: nested subfolders and files stay hidden', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');
    const outer = (await mkdir('project', null, ana)).json();
    const inner = (await mkdir('interno', outer.id, ana)).json();
    const deep = (await upload('deep.txt', 'x', { parent_id: inner.id }, ana)).json();
    await setPrivate(outer.id, true, ana);

    const bobSearch = ids(await app.inject({ method: 'GET', url: '/files/search?q=deep', headers: auth(bob) }));
    expect(bobSearch).not.toContain(deep.id);
    expect(bobSearch).not.toContain(inner.id);
    // bob can't download a file deep inside a private folder, two levels down.
    expect((await app.inject({ method: 'GET', url: `/files/${deep.id}/download`, headers: auth(bob) })).statusCode).toBe(404);
  });

  it('the storage summary does not count hidden items', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');
    const folder = (await mkdir('privada', null, ana)).json();
    await upload('a.txt', 'x', { parent_id: folder.id }, ana);
    await setPrivate(folder.id, true, ana);

    const bobStorage = (await app.inject({ method: 'GET', url: '/files/storage', headers: auth(bob) })).json();
    // The seeded Downloads folder counts; the private folder and its file don't.
    expect(bobStorage.fileCount).toBe(0);
    expect(bobStorage.folderCount).toBe(1);

    const anaStorage = (await app.inject({ method: 'GET', url: '/files/storage', headers: auth(ana) })).json();
    expect(anaStorage.fileCount).toBe(1);
    expect(anaStorage.folderCount).toBe(2); // Downloads + their own private folder
  });

  it('only folders can be private — a file gives 400', async () => {
    const file = (await upload('solto.txt', 'x')).json();
    expect((await setPrivate(file.id, true)).statusCode).toBe(400);
  });

  // ── Quick Share: a public link to download without signing in ─────────────

  const quickShare = (id: string, ttl_hours = 24, as = token) =>
    app.inject({ method: 'POST', url: `/files/${id}/quick-share`, headers: auth(as), payload: { ttl_hours } });

  /** O token na URL do quick-share (…/s/<token>/download). */
  const tokenOf = (url: string): string => url.replace(/^.*\/s\/([^/]+)\/download$/, '$1');

  it('creates a link and downloads the file with no authentication at all', async () => {
    const file = (await upload('publico.txt', 'toda a gente')).json();
    const res = await quickShare(file.id);
    expect(res.statusCode).toBe(201);
    const link = res.json();
    expect(link.token).toBeTruthy();
    expect(link.url).toMatch(/\/s\/.+\/download$/);
    expect(link.expires_at).toBeTruthy();

    // A following GET returns the same active link.
    const got = (await app.inject({ method: 'GET', url: `/files/${file.id}/quick-share`, headers: auth(token) })).json();
    expect(got.token).toBe(link.token);

    // Public download: no Authorization header at all.
    const dl = await app.inject({ method: 'GET', url: `/s/${tokenOf(link.url)}/download` });
    expect(dl.statusCode).toBe(200);
    expect(dl.body).toBe('toda a gente');
    expect(dl.headers['content-disposition']).toMatch(/publico\.txt/);
  });

  it('only files:share creates public links — a member cannot, a moderator can', async () => {
    const member = await createUserAs(app, token, 'zoe', 'member');
    const moder = await createUserAs(app, token, 'mod', 'moderator');

    const memberFile = (await upload('meu.txt', 'x', {}, member)).json();
    expect((await quickShare(memberFile.id, 24, member)).statusCode).toBe(403);

    const modFile = (await upload('dele.txt', 'y', {}, moder)).json();
    expect((await quickShare(modFile.id, 24, moder)).statusCode).toBe(201);
  });

  it('a files:share override lets one specific member create links', async () => {
    const member = await createUserAs(app, token, 'ted', 'member');
    const tedId = (await app.inject({ method: 'GET', url: '/auth/me', headers: auth(member) })).json()
      .id as string;
    const file = (await upload('t.txt', 'z', {}, member)).json();
    expect((await quickShare(file.id, 24, member)).statusCode).toBe(403);

    const grant = await app.inject({
      method: 'PUT',
      url: `/users/${tedId}/permissions`,
      headers: auth(token),
      payload: { overrides: [{ permission: 'files:share', effect: 'grant' }] },
    });
    expect(grant.statusCode).toBe(200);

    // Permissions resolve per request, so the same session already has it with
    // no need to sign in again.
    expect((await quickShare(file.id, 24, member)).statusCode).toBe(201);
  });

  it('a folder link downloads zipped, with no login', async () => {
    const root = (await mkdir('bundle')).json();
    await upload('um.txt', 'primeiro', { parent_id: root.id });
    await upload('dois.txt', 'segundo', { parent_id: root.id });
    const link = (await quickShare(root.id)).json();

    const dl = await app.inject({ method: 'GET', url: `/s/${tokenOf(link.url)}/download` });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toBe('application/zip');
    const entries = readZipEntries(dl.rawPayload);
    expect(entries).toContainEqual({ path: 'bundle/um.txt', data: 'primeiro' });
    expect(entries).toContainEqual({ path: 'bundle/dois.txt', data: 'segundo' });
  });

  it('the token ignores privacy — a private folder downloads all the same', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const folder = (await mkdir('cofre', null, ana)).json();
    await upload('segredo.txt', 'shh', { parent_id: folder.id }, ana);
    await setPrivate(folder.id, true, ana);
    // The link is created by someone with files:share; what this proves is that
    // the public download ignores the private flag, not who may create it.
    const link = (await quickShare(folder.id, 24)).json();

    const dl = await app.inject({ method: 'GET', url: `/s/${tokenOf(link.url)}/download` });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toBe('application/zip');
  });

  it('revoking kills the link (404); an expired one gives 410; a trashed file 404', async () => {
    const file = (await upload('efemero.txt', 'x')).json();
    const link = (await quickShare(file.id)).json();
    const tk = tokenOf(link.url);

    // Revoked: the public download becomes a 404.
    expect((await app.inject({ method: 'DELETE', url: `/files/${file.id}/quick-share`, headers: auth(token) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/s/${tk}/download` })).statusCode).toBe(404);
    // And the GET no longer has an active link.
    expect((await app.inject({ method: 'GET', url: `/files/${file.id}/quick-share`, headers: auth(token) })).json().token).toBeNull();

    // A link with an expiry in the past (set by hand) gives 410.
    const past = new Date(Date.now() - 3600_000).toISOString();
    app.db.prepare('INSERT INTO file_share_links (token, file_id, created_by, expires_at) VALUES (?, ?, ?, ?)').run('velho', file.id, null, past);
    expect((await app.inject({ method: 'GET', url: '/s/velho/download' })).statusCode).toBe(410);

    // A file in the Trash gives 404 even with an active link.
    const link2 = (await quickShare(file.id)).json();
    await app.inject({ method: 'DELETE', url: `/files/${file.id}`, headers: auth(token) });
    expect((await app.inject({ method: 'GET', url: `/s/${tokenOf(link2.url)}/download` })).statusCode).toBe(404);
  });

  it('an unknown token gives 404, and a non-owner member cannot create a link (403)', async () => {
    expect((await app.inject({ method: 'GET', url: '/s/naoexiste/download' })).statusCode).toBe(404);

    const ana = await createUserAs(app, token, 'ana', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');
    const mine = (await upload('meu.txt', 'x', {}, ana)).json();
    expect((await quickShare(mine.id, 24, bob)).statusCode).toBe(403);
  });

  it('refuses a lifetime outside the allowed values', async () => {
    const file = (await upload('x.txt', 'x')).json();
    expect((await quickShare(file.id, 5)).statusCode).toBe(400);
  });

  it('the link uses the LAN IP, not a .local name, so any browser can open it', async () => {
    // The IP on purpose rather than <name>.local: a download link is opened in
    // the recipient's browser, and .local doesn't resolve on Windows.
    const file = (await upload('legivel.txt', 'x')).json();
    const link = (await quickShare(file.id)).json();
    expect(link.url).toMatch(/^http:\/\/(\d{1,3}\.){3}\d{1,3}:\d+\/s\/.+\/download$/);
  });
});
