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

  it('cashier não pode escrever na wiki nem ler auditoria, mas usa o chat', async () => {
    const cashierToken = await createUserAs(app, adminToken, 'caixa1', 'cashier');

    // cashier não tem wiki:read/write no core Personal
    const createPage = await app.inject({
      method: 'POST',
      url: '/wiki',
      headers: auth(cashierToken),
      payload: { slug: 'x1', title: 'Página X', content: '' },
    });
    expect(createPage.statusCode).toBe(403);

    const audit = await app.inject({ method: 'GET', url: '/audit', headers: auth(cashierToken) });
    expect(audit.statusCode).toBe(403);

    // ...mas tem chat:read
    const channels = await app.inject({ method: 'GET', url: '/chat/channels', headers: auth(cashierToken) });
    expect(channels.statusCode).toBe(200);
  });

  it('member pode ler e escrever na wiki', async () => {
    const memberToken = await createUserAs(app, adminToken, 'membro-wiki', 'member');
    const created = await app.inject({
      method: 'POST',
      url: '/wiki',
      headers: auth(memberToken),
      payload: { slug: 'nota', title: 'Nota', content: 'olá' },
    });
    expect(created.statusCode).toBe(201);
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
