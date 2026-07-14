import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, makeApp } from './helpers.js';

describe('gating por edição (Personal vs Business)', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  it('edição personal não expõe módulos business', async () => {
    app = await makeApp('personal');
    const token = await bootstrapAdmin(app);

    const products = await app.inject({ method: 'GET', url: '/products', headers: auth(token) });
    expect(products.statusCode).toBe(404);
    const sales = await app.inject({ method: 'POST', url: '/sales', headers: auth(token), payload: {} });
    expect(sales.statusCode).toBe(404);

    const modules = await app.inject({ method: 'GET', url: '/modules', headers: auth(token) });
    const names = modules.json().map((m: { name: string }) => m.name);
    expect(names).toEqual(['wiki', 'tasks', 'chat']);

    // O núcleo Personal continua completo
    const wiki = await app.inject({ method: 'GET', url: '/wiki', headers: auth(token) });
    expect(wiki.statusCode).toBe(200);
  });

  it('edição business ativa todos os módulos', async () => {
    app = await makeApp('business');
    const token = await bootstrapAdmin(app);
    const modules = await app.inject({ method: 'GET', url: '/modules', headers: auth(token) });
    const names = modules.json().map((m: { name: string }) => m.name);
    expect(names).toEqual(['wiki', 'tasks', 'chat', 'products', 'customers', 'sales']);
  });
});
