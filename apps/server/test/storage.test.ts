import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, login, makeApp } from './helpers.js';

/**
 * The disk quota (src/core/storage.ts). Unlike the rest of the suite, this
 * corre sobre uma BD em ficheiro: a quota mede a pasta de dados, e com
 * :memory: there's no folder to measure.
 *
 * Fullness is reached by dropping a blob in the folder and setting the ceiling
 * to the minimum — what the server sees, without waiting for real growth.
 */

const MIN_LIMIT = 64 * 1024 * 1024;
const GIB = 1024 ** 3;

describe('quota de disco', () => {
  let app: FastifyInstance;
  let token: string;
  let dir: string;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocketme-storage-'));
    app = await makeApp('personal', path.join(dir, 'pocketme.db'));
    token = await bootstrapAdmin(app);
  });
  afterEach(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const setLimit = (limit: number | null, as = token) =>
    app.inject({ method: 'PUT', url: '/storage', headers: auth(as), payload: { limit } });

  // Uma escrita qualquer serve para exercer o hook de quota (bloqueia
  // POST/PUT/PATCH quando cheio) — aqui criar uma pasta nos Files.
  let folderSeq = 0;
  const newItem = (as = token) =>
    app.inject({ method: 'POST', url: '/files/folders', headers: auth(as), payload: { name: `pasta-${folderSeq++}` } });

  /** Pushes usage above the minimum ceiling so the server sees itself full. */
  const fillDisk = (): void => {
    fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.alloc(MIN_LIMIT));
  };

  it('no ceiling by default — Pocketme does not limit itself', async () => {
    const res = await app.inject({ method: 'GET', url: '/storage', headers: auth(token) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ limit: null, full: false });
    // A freshly created DB already takes some space: a 0 would mean we weren't
    // medir a pasta de dados de verdade.
    expect(res.json().used).toBeGreaterThan(0);
  });

  it('guarda o teto definido', async () => {
    expect((await setLimit(10 * GIB)).statusCode).toBe(200);
    const res = await app.inject({ method: 'GET', url: '/storage', headers: auth(token) });
    expect(res.json()).toMatchObject({ limit: 10 * GIB, full: false });
  });

  it('refuses a ceiling below the minimum — that would be a brick, not a limit', async () => {
    expect((await setLimit(1024)).statusCode).toBe(400);
  });

  it('escrever passa enquanto houver folga', async () => {
    await setLimit(10 * GIB);
    expect((await newItem()).statusCode).toBe(201);
  });

  it('full: writing gives 507', async () => {
    fillDisk();
    await setLimit(MIN_LIMIT);
    const res = await newItem();
    expect(res.statusCode).toBe(507);
    expect(res.json().error).toMatch(/limit/i);
  });

  it('full: reads still pass — the data belongs to whoever put it there', async () => {
    await setLimit(10 * GIB);
    const item = (await newItem()).json();
    fillDisk();
    await setLimit(MIN_LIMIT);

    const res = await app.inject({ method: 'GET', url: '/files', headers: auth(token) });
    expect(res.statusCode).toBe(200);
    expect(res.json().some((f: { id: string }) => f.id === item.id)).toBe(true);
  });

  it('full: deletes still pass — that is what the person needs to do', async () => {
    await setLimit(10 * GIB);
    const item = (await newItem()).json();
    fillDisk();
    await setLimit(MIN_LIMIT);

    const res = await app.inject({
      method: 'DELETE',
      url: `/files/${item.id}`,
      headers: auth(token),
    });
    expect(res.statusCode).toBe(200);
  });

  // The two ways out: raising the ceiling, and signing in to get there.
  it('cheio: levantar o teto continua a passar, e volta a deixar escrever', async () => {
    fillDisk();
    await setLimit(MIN_LIMIT);
    expect((await newItem()).statusCode).toBe(507);

    expect((await setLimit(10 * GIB)).statusCode).toBe(200);
    expect((await newItem()).statusCode).toBe(201);
  });

  it('cheio: entrar na app continua a passar', async () => {
    fillDisk();
    await setLimit(MIN_LIMIT);
    await expect(login(app, 'admin', 'admin-pass-123')).resolves.toBeTruthy();
  });

  it('the ceiling belongs to the machine: a member neither reads nor changes it', async () => {
    const member = await createUserAs(app, token, 'joana', 'member');
    expect((await app.inject({ method: 'GET', url: '/storage', headers: auth(member) })).statusCode).toBe(403);
    expect((await setLimit(10 * GIB, member)).statusCode).toBe(403);
  });

  it('no session gives 401, not 507 — someone who never got in is not the cause', async () => {
    fillDisk();
    await setLimit(MIN_LIMIT);
    const res = await app.inject({ method: 'POST', url: '/files/folders', payload: { name: 'x' } });
    expect(res.statusCode).toBe(401);
  });
});
