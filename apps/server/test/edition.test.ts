import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, makeApp } from './helpers.js';

// O core open-source (Personal) não contém código business. O overlay
// pocketwork tem os seus próprios testes de gating (business ativa os 6).
describe('núcleo Personal (open-source)', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  it('expõe apenas os módulos personal', async () => {
    app = await makeApp('personal');
    const token = await bootstrapAdmin(app);

    const modules = await app.inject({ method: 'GET', url: '/modules', headers: auth(token) });
    const names = modules.json().map((m: { name: string }) => m.name);
    expect(names).toEqual(['wiki', 'tasks', 'chat', 'files']);

    const wiki = await app.inject({ method: 'GET', url: '/wiki', headers: auth(token) });
    expect(wiki.statusCode).toBe(200);
  });

  it('não contém endpoints business, mesmo com POCKETME_EDITION=business', async () => {
    app = await makeApp('business');
    const token = await bootstrapAdmin(app);

    // Sem overlay, não há módulos business para injetar → rotas inexistentes.
    const products = await app.inject({ method: 'GET', url: '/products', headers: auth(token) });
    expect(products.statusCode).toBe(404);
    const sales = await app.inject({ method: 'POST', url: '/sales', headers: auth(token), payload: {} });
    expect(sales.statusCode).toBe(404);
  });
});
