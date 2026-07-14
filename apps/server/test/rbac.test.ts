import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

describe('RBAC', () => {
  let app: FastifyInstance;
  let adminToken: string;

  beforeEach(async () => {
    app = await makeApp();
    adminToken = await bootstrapAdmin(app);
  });
  afterEach(async () => {
    await app.close();
  });

  it('cashier pode vender mas não pode criar produtos nem ler auditoria', async () => {
    const cashierToken = await createUserAs(app, adminToken, 'caixa1', 'cashier');

    const createProduct = await app.inject({
      method: 'POST',
      url: '/products',
      headers: auth(cashierToken),
      payload: { sku: 'X1', name: 'Produto X', price_cents: 100 },
    });
    expect(createProduct.statusCode).toBe(403);

    const audit = await app.inject({ method: 'GET', url: '/audit', headers: auth(cashierToken) });
    expect(audit.statusCode).toBe(403);

    const products = await app.inject({ method: 'GET', url: '/products', headers: auth(cashierToken) });
    expect(products.statusCode).toBe(200);
  });

  it('member não pode gerir utilizadores; admin pode', async () => {
    const memberToken = await createUserAs(app, adminToken, 'membro1', 'member');

    const denied = await app.inject({
      method: 'POST',
      url: '/users',
      headers: auth(memberToken),
      payload: { username: 'novo', password: 'novo-pass-123', role: 'member' },
    });
    expect(denied.statusCode).toBe(403);

    const allowed = await app.inject({
      method: 'POST',
      url: '/users',
      headers: auth(adminToken),
      payload: { username: 'novo', password: 'novo-pass-123', role: 'member' },
    });
    expect(allowed.statusCode).toBe(201);
  });

  it('manager consegue ler auditoria', async () => {
    const managerToken = await createUserAs(app, adminToken, 'gestor1', 'manager');
    const audit = await app.inject({ method: 'GET', url: '/audit', headers: auth(managerToken) });
    expect(audit.statusCode).toBe(200);
  });
});
