import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

describe('GET /system', () => {
  let app: FastifyInstance;
  let adminToken: string;

  beforeEach(async () => {
    app = await makeApp();
    adminToken = await bootstrapAdmin(app);
  });
  afterEach(async () => {
    await app.close();
  });

  it('exige dashboard:read — o member não passa', async () => {
    const memberToken = await createUserAs(app, adminToken, 'membro-sys', 'member');
    const denied = await app.inject({ method: 'GET', url: '/system', headers: auth(memberToken) });
    expect(denied.statusCode).toBe(403);

    const anonymous = await app.inject({ method: 'GET', url: '/system' });
    expect(anonymous.statusCode).toBe(401);
  });

  it('reporta o consumo do servidor e o seu estado com valores plausíveis', async () => {
    const res = await app.inject({ method: 'GET', url: '/system', headers: auth(adminToken) });
    expect(res.statusCode).toBe(200);
    const body = res.json();

    expect(body.cpu.usage).toBeGreaterThanOrEqual(0);
    expect(body.cpu.usage).toBeLessThanOrEqual(1);
    expect(body.cpu.cores).toBeGreaterThan(0);

    // A memória é a do processo, logo bem abaixo da RAM da máquina.
    expect(body.memory.used).toBeGreaterThan(0);
    expect(body.memory.used).toBeLessThan(body.memory.total);

    expect(body.network.hostname).toBeTruthy();
    expect(Array.isArray(body.network.interfaces)).toBe(true);

    expect(body.server.edition).toBe('personal');
    expect(body.server.modules).toEqual(expect.arrayContaining(['chat', 'tasks', 'wiki']));
    expect(body.server.online).toBe(0);
    expect(body.server.uptime).toBeGreaterThanOrEqual(0);
  });

  it('não anuncia pontes de contentores como forma de chegar ao servidor', async () => {
    const res = await app.inject({ method: 'GET', url: '/system', headers: auth(adminToken) });
    const names = res.json().network.interfaces.map((entry: { name: string }) => entry.name);
    expect(names.filter((name: string) => /^(br-|docker|veth|virbr)/.test(name))).toEqual([]);
  });

  it('aguenta a BD em memória: sem ficheiro, não há dados no disco', async () => {
    const res = await app.inject({ method: 'GET', url: '/system', headers: auth(adminToken) });
    expect(res.json().storage?.used ?? 0).toBe(0);
  });

  it('com um teto definido, o disco mede-se contra ele — não contra o disco', async () => {
    const limit = 5 * 1024 ** 3;
    await app.inject({
      method: 'PUT',
      url: '/storage',
      headers: auth(adminToken),
      payload: { limit },
    });
    const res = await app.inject({ method: 'GET', url: '/system', headers: auth(adminToken) });
    // Sem o teto, "total" seria o disco físico — muito maior que 5 GB.
    expect(res.json().storage.total).toBe(limit);
  });
});
