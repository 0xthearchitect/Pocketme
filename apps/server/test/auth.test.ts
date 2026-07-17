import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, makeApp } from './helpers.js';

describe('auth', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await makeApp();
  });
  afterEach(async () => {
    await app.close();
  });

  it('bootstrap: o primeiro registo cria o admin; o segundo é recusado', async () => {
    const first = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { username: 'admin', password: 'admin-pass-123' },
    });
    expect(first.statusCode).toBe(201);
    expect(first.json().role).toBe('admin');

    const second = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { username: 'intruso', password: 'intruso-pass-1' },
    });
    expect(second.statusCode).toBe(403);
  });

  it('login com password errada falha e fica na auditoria', async () => {
    const token = await bootstrapAdmin(app);
    const bad = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username: 'admin', password: 'password-errada' },
    });
    expect(bad.statusCode).toBe(401);

    const audit = await app.inject({
      method: 'GET',
      url: '/audit?action=user.login_failed',
      headers: auth(token),
    });
    expect(audit.statusCode).toBe(200);
    expect(audit.json().length).toBe(1);
  });

  it('token válido dá acesso a /auth/me; logout revoga a sessão', async () => {
    const token = await bootstrapAdmin(app);

    const me = await app.inject({ method: 'GET', url: '/auth/me', headers: auth(token) });
    expect(me.statusCode).toBe(200);
    expect(me.json().username).toBe('admin');
    expect(me.json().permissions).toContain('*');

    const logout = await app.inject({ method: 'POST', url: '/auth/logout', headers: auth(token) });
    expect(logout.statusCode).toBe(200);

    const meAfter = await app.inject({ method: 'GET', url: '/auth/me', headers: auth(token) });
    expect(meAfter.statusCode).toBe(401);
  });

  it('pedido sem token é 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/tasks' });
    expect(res.statusCode).toBe(401);
  });

  // As definições listam as sessões e deixam revogá-las: sem saber qual é a
  // sua, o cliente não consegue avisar que revogar aquela é sair.
  it('/auth/me identifica a sessão do próprio pedido', async () => {
    const token = await bootstrapAdmin(app);
    const me = await app.inject({ method: 'GET', url: '/auth/me', headers: auth(token) });
    const sessions = await app.inject({ method: 'GET', url: '/auth/sessions', headers: auth(token) });

    const sessionId = me.json().session_id as string;
    expect(sessionId).toBeTruthy();
    expect(sessions.json().map((s: { id: string }) => s.id)).toContain(sessionId);
  });
});
