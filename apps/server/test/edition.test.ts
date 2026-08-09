import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, makeApp } from './helpers.js';

// The open-source core contains no business code. The overlay has its own
// gating tests.
describe('Personal core (open-source)', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  it('exposes only the personal modules', async () => {
    app = await makeApp('personal');
    const token = await bootstrapAdmin(app);

    const modules = await app.inject({ method: 'GET', url: '/modules', headers: auth(token) });
    const names = modules.json().map((m: { name: string }) => m.name);
    expect(names).toEqual(['chat', 'files', 'services']);

    const files = await app.inject({ method: 'GET', url: '/files', headers: auth(token) });
    expect(files.statusCode).toBe(200);
  });

  it('contains no business endpoints, even with POCKETME_EDITION=business', async () => {
    app = await makeApp('business');
    const token = await bootstrapAdmin(app);

    // With no overlay there are no business modules to inject, so no routes.
    const products = await app.inject({ method: 'GET', url: '/products', headers: auth(token) });
    expect(products.statusCode).toBe(404);
    const sales = await app.inject({ method: 'POST', url: '/sales', headers: auth(token), payload: {} });
    expect(sales.statusCode).toBe(404);
  });
});
