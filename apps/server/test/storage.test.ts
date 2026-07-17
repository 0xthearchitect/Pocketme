import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, login, makeApp } from './helpers.js';

/**
 * A quota de disco (src/core/storage.ts). Ao contrário do resto da suite, isto
 * corre sobre uma BD em ficheiro: a quota mede a pasta de dados, e com
 * :memory: não há pasta nenhuma para medir.
 *
 * Encher-se atinge-se pondo um blob na pasta e o teto no mínimo — é o que o
 * servidor vê, sem esperar que a app cresça de verdade.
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

  /** Põe o uso acima do teto mínimo, para o servidor se ver cheio. */
  const fillDisk = (): void => {
    fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.alloc(MIN_LIMIT));
  };

  it('sem teto por omissão — o Pocketme não se limita sozinho', async () => {
    const res = await app.inject({ method: 'GET', url: '/storage', headers: auth(token) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ limit: null, full: false });
    // A BD acabada de criar já ocupa alguma coisa: se desse 0, não se estaria a
    // medir a pasta de dados de verdade.
    expect(res.json().used).toBeGreaterThan(0);
  });

  it('guarda o teto definido', async () => {
    expect((await setLimit(10 * GIB)).statusCode).toBe(200);
    const res = await app.inject({ method: 'GET', url: '/storage', headers: auth(token) });
    expect(res.json()).toMatchObject({ limit: 10 * GIB, full: false });
  });

  it('recusa um teto abaixo do mínimo — seria um tijolo, não um limite', async () => {
    expect((await setLimit(1024)).statusCode).toBe(400);
  });

  it('escrever passa enquanto houver folga', async () => {
    await setLimit(10 * GIB);
    expect((await newItem()).statusCode).toBe(201);
  });

  it('cheio: escrever dá 507', async () => {
    fillDisk();
    await setLimit(MIN_LIMIT);
    const res = await newItem();
    expect(res.statusCode).toBe(507);
    expect(res.json().error).toMatch(/limit/i);
  });

  it('cheio: ler continua a passar — os dados são de quem lá os pôs', async () => {
    await setLimit(10 * GIB);
    const item = (await newItem()).json();
    fillDisk();
    await setLimit(MIN_LIMIT);

    const res = await app.inject({ method: 'GET', url: '/files', headers: auth(token) });
    expect(res.statusCode).toBe(200);
    expect(res.json().some((f: { id: string }) => f.id === item.id)).toBe(true);
  });

  it('cheio: apagar continua a passar — é o que a pessoa precisa de fazer', async () => {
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

  // As duas saídas do beco: levantar o teto, e entrar na app para lá chegar.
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

  it('o teto é da máquina: um member não o lê nem lhe mexe', async () => {
    const member = await createUserAs(app, token, 'joana', 'member');
    expect((await app.inject({ method: 'GET', url: '/storage', headers: auth(member) })).statusCode).toBe(403);
    expect((await setLimit(10 * GIB, member)).statusCode).toBe(403);
  });

  it('sem sessão é 401, não 507 — quem nem entrou não tem culpa do disco', async () => {
    fillDisk();
    await setLimit(MIN_LIMIT);
    const res = await app.inject({ method: 'POST', url: '/files/folders', payload: { name: 'x' } });
    expect(res.statusCode).toBe(401);
  });
});
