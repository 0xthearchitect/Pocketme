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

  // The core's roles are these three and no others; business roles live in the
  // overlay (ADR-0002).
  it('the core knows only admin, moderator and member', async () => {
    const res = await app.inject({ method: 'GET', url: '/roles', headers: auth(adminToken) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(['admin', 'member', 'moderator']);
  });

  it('a role that does not exist is refused on create and on update', async () => {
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

  it('a member cannot read the audit log but can use chat', async () => {
    const memberToken = await createUserAs(app, adminToken, 'membro-audit', 'member');
    const audit = await app.inject({ method: 'GET', url: '/audit', headers: auth(memberToken) });
    expect(audit.statusCode).toBe(403);

    const channels = await app.inject({ method: 'GET', url: '/chat/channels', headers: auth(memberToken) });
    expect(channels.statusCode).toBe(200);
  });

  it('member pode ler e escrever nos ficheiros', async () => {
    const memberToken = await createUserAs(app, adminToken, 'membro-files', 'member');
    const created = await app.inject({
      method: 'POST',
      url: '/files/folders',
      headers: auth(memberToken),
      payload: { name: 'nota' },
    });
    expect(created.statusCode).toBe(201);
  });

  it('a member cannot manage users; an admin can', async () => {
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
