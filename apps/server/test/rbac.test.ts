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

  // Os papéis do core são estes três e mais nenhum: caixa e gestor de stock
  // são do Business e vivem no overlay (ADR-0002).
  it('o núcleo só conhece admin, moderator e member', async () => {
    const res = await app.inject({ method: 'GET', url: '/roles', headers: auth(adminToken) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(['admin', 'member', 'moderator']);
  });

  it('um papel que não existe é recusado ao criar e ao atualizar', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/users',
      headers: auth(adminToken),
      payload: { username: 'caixa1', password: 'caixa-pass-123', role: 'cashier' },
    });
    expect(created.statusCode).toBe(400);

    const member = await app.inject({
      method: 'POST',
      url: '/users',
      headers: auth(adminToken),
      payload: { username: 'alguem', password: 'alguem-pass-123', role: 'member' },
    });
    const patched = await app.inject({
      method: 'PATCH',
      url: `/users/${created.json().id ?? member.json().id}`,
      headers: auth(adminToken),
      payload: { role: 'cashier' },
    });
    expect(patched.statusCode).toBe(400);
  });

  it('member não lê auditoria, mas usa o chat', async () => {
    const memberToken = await createUserAs(app, adminToken, 'membro-audit', 'member');
    const audit = await app.inject({ method: 'GET', url: '/audit', headers: auth(memberToken) });
    expect(audit.statusCode).toBe(403);

    const channels = await app.inject({ method: 'GET', url: '/chat/channels', headers: auth(memberToken) });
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

  it('moderator consegue ler auditoria', async () => {
    const moderatorToken = await createUserAs(app, adminToken, 'mod1', 'moderator');
    const audit = await app.inject({ method: 'GET', url: '/audit', headers: auth(moderatorToken) });
    expect(audit.statusCode).toBe(200);
  });
});
