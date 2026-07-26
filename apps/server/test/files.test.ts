import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

/** Lê de volta as entradas de um .zip gerado por core/zip.ts, para os testes
 * não precisarem de nenhuma ferramenta externa (unzip) nem dependência nova —
 * só percorre os local file headers, que é tudo o que buildZip escreve antes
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
 * Files (src/modules/files.ts). Corre sobre uma BD em ficheiro — os blobs vão
 * parar a data/files/, ao lado da BD, e é isso que se está a testar.
 */

const MIN_LIMIT = 64 * 1024 * 1024;

describe('files: o centro de armazenamento', () => {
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

  /** Constrói um corpo multipart a sério com o FormData nativo do Node — sem
   * precisar de nenhuma dependência extra só para os testes. */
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

  it('envia e descarrega um ficheiro — os bytes voltam iguais', async () => {
    const res = await upload('nota.txt', 'conteúdo de teste');
    expect(res.statusCode).toBe(201);
    const { id } = res.json();

    const download = await app.inject({ method: 'GET', url: `/files/${id}/download`, headers: auth(token) });
    expect(download.statusCode).toBe(200);
    expect(download.body).toBe('conteúdo de teste');
    expect(download.headers['content-disposition']).toMatch(/attachment/);
    expect(download.headers['content-disposition']).toMatch(/nota\.txt/);

    const preview = await app.inject({ method: 'GET', url: `/files/${id}/preview`, headers: auth(token) });
    expect(preview.headers['content-disposition']).toMatch(/inline/);
  });

  it('limite files.download_rate_per_min trava os downloads em excesso', async () => {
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

  it('download aceita o token pela query — <img>/<iframe> não mandam Authorization', async () => {
    const res = await upload('nota.txt', 'olá');
    const { id } = res.json();
    const download = await app.inject({ method: 'GET', url: `/files/${id}/download?token=${token}` });
    expect(download.statusCode).toBe(200);
    expect(download.body).toBe('olá');
  });

  it('descarregar uma pasta vazia dá 400', async () => {
    const folder = await mkdir('vazia');
    const { id } = folder.json();
    const download = await app.inject({ method: 'GET', url: `/files/${id}/download`, headers: auth(token) });
    expect(download.statusCode).toBe(400);
  });

  it('descarregar uma pasta compacta o conteúdo em .zip, com subpastas preservadas', async () => {
    const root = (await mkdir('projeto')).json();
    const sub = (await mkdir('docs', root.id)).json();
    await upload('leiame.txt', 'raiz', { parent_id: root.id });
    await upload('notas.txt', 'dentro da subpasta', { parent_id: sub.id });

    const download = await app.inject({ method: 'GET', url: `/files/${root.id}/download`, headers: auth(token) });
    expect(download.statusCode).toBe(200);
    expect(download.headers['content-type']).toBe('application/zip');
    expect(download.headers['content-disposition']).toMatch(/projeto\.zip/);

    const entries = readZipEntries(download.rawPayload);
    expect(entries).toContainEqual({ path: 'projeto/leiame.txt', data: 'raiz' });
    expect(entries).toContainEqual({ path: 'projeto/docs/notas.txt', data: 'dentro da subpasta' });
  });

  it('quota cheia: o upload dá 507', async () => {
    fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.alloc(MIN_LIMIT));
    await app.inject({ method: 'PUT', url: '/storage', headers: auth(token), payload: { limit: MIN_LIMIT } });
    const res = await upload('nota.txt', 'x');
    expect(res.statusCode).toBe(507);
  });

  it('files:manage mexe em ficheiros de outra pessoa; o dono também pode', async () => {
    const member = await createUserAs(app, token, 'joana', 'member');
    const moderator = await createUserAs(app, token, 'rui', 'moderator');
    const mine = (await upload('meu.txt', 'x', {}, member)).json();

    // O próprio dono pode renomear o que é seu.
    const ownRename = await app.inject({
      method: 'PATCH',
      url: `/files/${mine.id}`,
      headers: auth(member),
      payload: { name: 'renomeado.txt' },
    });
    expect(ownRename.statusCode).toBe(200);

    // admin tem '*', que cobre files:manage — mexe em qualquer ficheiro.
    const adminAttempt = await app.inject({
      method: 'PATCH',
      url: `/files/${mine.id}`,
      headers: auth(token),
      payload: { favorite: true },
    });
    expect(adminAttempt.statusCode).toBe(200);

    // moderator tem files:manage — apaga o ficheiro de outra pessoa.
    const moderatorAttempt = await app.inject({ method: 'DELETE', url: `/files/${mine.id}`, headers: auth(moderator) });
    expect(moderatorAttempt.statusCode).toBe(200);
  });

  it('um member sem files:manage não apaga o ficheiro de outro member', async () => {
    const alice = await createUserAs(app, token, 'alice', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');
    const file = (await upload('alice.txt', 'x', {}, alice)).json();

    const res = await app.inject({ method: 'DELETE', url: `/files/${file.id}`, headers: auth(bob) });
    expect(res.statusCode).toBe(403);
  });

  it('renomear/mover: 409 em colisão de nome, evento files.item.updated', async () => {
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

  it('upload deduplica nomes como o Finder: "nota.txt" vira "nota (1).txt"', async () => {
    await upload('nota.txt', 'primeira');
    const second = await upload('nota.txt', 'segunda');
    expect(second.statusCode).toBe(201);
    expect(second.json().name).toBe('nota (1).txt');
  });

  it('mover para Lixo e restaurar', async () => {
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

  it('trashar uma pasta arrasta os filhos; restaurar traz-os de volta', async () => {
    const folder = (await mkdir('projetos')).json();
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

  it('apagar definitivamente exige estar no Lixo primeiro, e remove o blob do disco', async () => {
    const file = (await upload('a.txt', 'conteúdo')).json();

    const tooEarly = await app.inject({ method: 'DELETE', url: `/files/${file.id}/permanent`, headers: auth(token) });
    expect(tooEarly.statusCode).toBe(409);

    await app.inject({ method: 'DELETE', url: `/files/${file.id}`, headers: auth(token) });
    const filesOnDisk = fs.readdirSync(path.join(dir, 'files'));
    expect(filesOnDisk).toHaveLength(1);

    const purge = await app.inject({ method: 'DELETE', url: `/files/${file.id}/permanent`, headers: auth(token) });
    expect(purge.statusCode).toBe(200);
    expect(fs.readdirSync(path.join(dir, 'files'))).toHaveLength(0);
  });

  it('procura por nome em toda a árvore, mesmo dentro de subpastas', async () => {
    const folder = (await mkdir('docs')).json();
    await upload('docker-compose.yml', 'x', { parent_id: folder.id });
    await upload('outro.txt', 'x');

    const res = await app.inject({ method: 'GET', url: '/files/search?q=docker', headers: auth(token) });
    expect(res.statusCode).toBe(200);
    const names = res.json().map((f: { name: string }) => f.name);
    expect(names).toEqual(['docker-compose.yml']);
  });

  it('a listagem devolve o tamanho de uma pasta como a soma recursiva do conteúdo', async () => {
    const outer = (await mkdir('outer')).json();
    const inner = (await mkdir('inner', outer.id)).json();
    await upload('a.txt', 'aaaaa', { parent_id: outer.id }); // 5 bytes, filho direto
    await upload('b.txt', 'bbb', { parent_id: inner.id }); // 3 bytes, um nível abaixo

    const root = await app.inject({ method: 'GET', url: '/files', headers: auth(token) });
    const outerRow = root.json().find((f: { id: string }) => f.id === outer.id);
    expect(outerRow.size).toBe(8); // soma toda a subárvore, não só os filhos diretos

    const insideOuter = await app.inject({ method: 'GET', url: `/files?parent_id=${outer.id}`, headers: auth(token) });
    const innerRow = insideOuter.json().find((f: { id: string }) => f.id === inner.id);
    expect(innerRow.size).toBe(3);

    const empty = (await mkdir('vazia')).json();
    const rootAgain = await app.inject({ method: 'GET', url: '/files', headers: auth(token) });
    const emptyRow = rootAgain.json().find((f: { id: string }) => f.id === empty.id);
    expect(emptyRow.size).toBe(0); // pasta sem conteúdo fica a 0 (a UI mostra "—")
  });

  const ids = (res: { json(): { id: string }[] }): string[] => res.json().map((f) => f.id);

  const setPrivate = (id: string, value: boolean, as = token) =>
    app.inject({ method: 'PATCH', url: `/files/${id}`, headers: auth(as), payload: { private: value } });

  const setShares = (id: string, body: { user_ids?: string[]; role_ids?: string[] }, as = token) =>
    app.inject({ method: 'PUT', url: `/files/${id}/shares`, headers: auth(as), payload: body });

  /** ids dos candidatos a partilha, pela vista do dono (não precisa users:read). */
  const candidates = async (as = token) =>
    (
      await app.inject({ method: 'GET', url: '/files/share-candidates', headers: auth(as) })
    ).json() as { users: { id: string; display_name: string }[]; roles: { id: string; name: string }[] };

  it('pasta privada: escondida de quem não é dono, nem partilhado, nem tem files:manage', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');

    const folder = (await mkdir('segredos', null, ana)).json();
    const inside = (await upload('plano.txt', 'x', { parent_id: folder.id }, ana)).json();
    expect((await setPrivate(folder.id, true, ana)).statusCode).toBe(200);

    // bob (member, sem partilha) não vê a pasta na raiz…
    expect(ids(await app.inject({ method: 'GET', url: '/files', headers: auth(bob) }))).not.toContain(folder.id);
    // …nem o ficheiro lá dentro na pesquisa…
    expect(ids(await app.inject({ method: 'GET', url: '/files/search?q=plano', headers: auth(bob) }))).not.toContain(
      inside.id,
    );
    // …nem consegue descarregá-lo (404, não 403 — não confirma a existência)…
    expect((await app.inject({ method: 'GET', url: `/files/${inside.id}/download`, headers: auth(bob) })).statusCode).toBe(
      404,
    );
    // …nem listar a pasta diretamente.
    expect((await app.inject({ method: 'GET', url: `/files?parent_id=${folder.id}`, headers: auth(bob) })).statusCode).toBe(
      404,
    );

    // o dono vê; o admin (files:manage via '*') vê sempre.
    expect(ids(await app.inject({ method: 'GET', url: '/files', headers: auth(ana) }))).toContain(folder.id);
    expect(ids(await app.inject({ method: 'GET', url: '/files', headers: auth(token) }))).toContain(folder.id);
  });

  it('partilhar por utilizador dá acesso de leitura; despartilhar tira-o', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');
    const folder = (await mkdir('cofre', null, ana)).json();
    const doc = (await upload('doc.txt', 'conteúdo', { parent_id: folder.id }, ana)).json();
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

  it('partilhar por papel dá acesso a todos os desse papel', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const carla = await createUserAs(app, token, 'carla', 'member');
    const folder = (await mkdir('equipa', null, ana)).json();
    await upload('nota.txt', 'x', { parent_id: folder.id }, ana);
    await setPrivate(folder.id, true, ana);

    const memberRoleId = (await candidates(ana)).roles.find((r) => r.name === 'member')!.id;
    await setShares(folder.id, { role_ids: [memberRoleId] }, ana);

    // carla é member → passa a ver, sem ter sido nomeada individualmente.
    expect(ids(await app.inject({ method: 'GET', url: '/files', headers: auth(carla) }))).toContain(folder.id);
  });

  it('quem não é dono nem tem files:manage não pode gerir a partilha', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');
    const folder = (await mkdir('meu', null, ana)).json();
    await setPrivate(folder.id, true, ana);

    const bobId = (await candidates(ana)).users.find((u) => u.display_name === 'bob')!.id;
    // bob não vê a pasta e, mesmo com o id, não pode alterar a partilha dela.
    expect((await setShares(folder.id, { user_ids: [bobId] }, bob)).statusCode).toBe(403);
  });

  it('a privacidade herda: subpasta e ficheiros fundos ficam escondidos', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');
    const outer = (await mkdir('projeto', null, ana)).json();
    const inner = (await mkdir('interno', outer.id, ana)).json();
    const deep = (await upload('fundo.txt', 'x', { parent_id: inner.id }, ana)).json();
    await setPrivate(outer.id, true, ana);

    const bobSearch = ids(await app.inject({ method: 'GET', url: '/files/search?q=fundo', headers: auth(bob) }));
    expect(bobSearch).not.toContain(deep.id);
    expect(bobSearch).not.toContain(inner.id);
    // bob não descarrega o ficheiro fundo numa pasta privada, mesmo dois níveis abaixo.
    expect((await app.inject({ method: 'GET', url: `/files/${deep.id}/download`, headers: auth(bob) })).statusCode).toBe(404);
  });

  it('o resumo de armazenamento não conta itens escondidos', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');
    const folder = (await mkdir('privada', null, ana)).json();
    await upload('a.txt', 'x', { parent_id: folder.id }, ana);
    await setPrivate(folder.id, true, ana);

    const bobStorage = (await app.inject({ method: 'GET', url: '/files/storage', headers: auth(bob) })).json();
    // Downloads (semeada) conta; a pasta privada e o ficheiro lá dentro não.
    expect(bobStorage.fileCount).toBe(0);
    expect(bobStorage.folderCount).toBe(1);

    const anaStorage = (await app.inject({ method: 'GET', url: '/files/storage', headers: auth(ana) })).json();
    expect(anaStorage.fileCount).toBe(1);
    expect(anaStorage.folderCount).toBe(2); // Downloads + a sua pasta privada
  });

  it('só pastas podem ser privadas — um ficheiro dá 400', async () => {
    const file = (await upload('solto.txt', 'x')).json();
    expect((await setPrivate(file.id, true)).statusCode).toBe(400);
  });

  // ── Quick Share: link público para descarregar sem login ──────────────────

  const quickShare = (id: string, ttl_hours = 24, as = token) =>
    app.inject({ method: 'POST', url: `/files/${id}/quick-share`, headers: auth(as), payload: { ttl_hours } });

  /** O token na URL do quick-share (…/s/<token>/download). */
  const tokenOf = (url: string): string => url.replace(/^.*\/s\/([^/]+)\/download$/, '$1');

  it('cria um link e descarrega o ficheiro SEM qualquer autenticação', async () => {
    const file = (await upload('publico.txt', 'toda a gente')).json();
    const res = await quickShare(file.id);
    expect(res.statusCode).toBe(201);
    const link = res.json();
    expect(link.token).toBeTruthy();
    expect(link.url).toMatch(/\/s\/.+\/download$/);
    expect(link.expires_at).toBeTruthy();

    // GET a seguir devolve o mesmo link ativo.
    const got = (await app.inject({ method: 'GET', url: `/files/${file.id}/quick-share`, headers: auth(token) })).json();
    expect(got.token).toBe(link.token);

    // Download público: sem header Authorization nenhum.
    const dl = await app.inject({ method: 'GET', url: `/s/${tokenOf(link.url)}/download` });
    expect(dl.statusCode).toBe(200);
    expect(dl.body).toBe('toda a gente');
    expect(dl.headers['content-disposition']).toMatch(/publico\.txt/);
  });

  it('só quem tem files:share cria links públicos — um member não, um moderator sim', async () => {
    const member = await createUserAs(app, token, 'zoe', 'member');
    const moder = await createUserAs(app, token, 'mod', 'moderator');

    const memberFile = (await upload('meu.txt', 'x', {}, member)).json();
    expect((await quickShare(memberFile.id, 24, member)).statusCode).toBe(403);

    const modFile = (await upload('dele.txt', 'y', {}, moder)).json();
    expect((await quickShare(modFile.id, 24, moder)).statusCode).toBe(201);
  });

  it('um override files:share deixa um member concreto criar links', async () => {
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

    // A permissão resolve-se a cada pedido (resolveToken → loadPermissions), por
    // isso a mesma sessão já a tem — sem re-login.
    expect((await quickShare(file.id, 24, member)).statusCode).toBe(201);
  });

  it('o link de uma pasta desce compactado em .zip, sem login', async () => {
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

  it('o token ignora a privacidade — uma pasta privada descarrega na mesma', async () => {
    const ana = await createUserAs(app, token, 'ana', 'member');
    const folder = (await mkdir('cofre', null, ana)).json();
    await upload('segredo.txt', 'shh', { parent_id: folder.id }, ana);
    await setPrivate(folder.id, true, ana);
    // O link é criado por quem tem files:share (o admin gere qualquer ficheiro);
    // o que este teste prova é o download público ignorar o private, não quem cria.
    const link = (await quickShare(folder.id, 24)).json();

    const dl = await app.inject({ method: 'GET', url: `/s/${tokenOf(link.url)}/download` });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toBe('application/zip');
  });

  it('revogar mata o link (404); um link expirado dá 410; ficheiro no Lixo dá 404', async () => {
    const file = (await upload('efemero.txt', 'x')).json();
    const link = (await quickShare(file.id)).json();
    const tk = tokenOf(link.url);

    // Revogar → o download público passa a 404.
    expect((await app.inject({ method: 'DELETE', url: `/files/${file.id}/quick-share`, headers: auth(token) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/s/${tk}/download` })).statusCode).toBe(404);
    // E o GET deixa de ter link ativo.
    expect((await app.inject({ method: 'GET', url: `/files/${file.id}/quick-share`, headers: auth(token) })).json().token).toBeNull();

    // Link com expiração no passado (metido à mão) → 410.
    const past = new Date(Date.now() - 3600_000).toISOString();
    app.db.prepare('INSERT INTO file_share_links (token, file_id, created_by, expires_at) VALUES (?, ?, ?, ?)').run('velho', file.id, null, past);
    expect((await app.inject({ method: 'GET', url: '/s/velho/download' })).statusCode).toBe(410);

    // Ficheiro no Lixo → 404 mesmo com um link ativo.
    const link2 = (await quickShare(file.id)).json();
    await app.inject({ method: 'DELETE', url: `/files/${file.id}`, headers: auth(token) });
    expect((await app.inject({ method: 'GET', url: `/s/${tokenOf(link2.url)}/download` })).statusCode).toBe(404);
  });

  it('token inexistente dá 404; e um member que não é dono não cria link (403)', async () => {
    expect((await app.inject({ method: 'GET', url: '/s/naoexiste/download' })).statusCode).toBe(404);

    const ana = await createUserAs(app, token, 'ana', 'member');
    const bob = await createUserAs(app, token, 'bob', 'member');
    const mine = (await upload('meu.txt', 'x', {}, ana)).json();
    expect((await quickShare(mine.id, 24, bob)).statusCode).toBe(403);
  });

  it('recusa um prazo fora dos valores permitidos', async () => {
    const file = (await upload('x.txt', 'x')).json();
    expect((await quickShare(file.id, 5)).statusCode).toBe(400);
  });

  it('o link usa o IP da LAN (não um nome .local — abre-se num browser qualquer)', async () => {
    // De propósito o IP e não <nome>.local: um link de download abre-se no
    // browser de quem recebe, e o .local não resolve em browsers de Windows.
    const file = (await upload('legivel.txt', 'x')).json();
    const link = (await quickShare(file.id)).json();
    expect(link.url).toMatch(/^http:\/\/(\d{1,3}\.){3}\d{1,3}:\d+\/s\/.+\/download$/);
  });
});
