import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, login, makeApp } from './helpers.js';

const loginAttempt = (app: FastifyInstance, password: string) =>
  app.inject({ method: 'POST', url: '/auth/login', payload: { username: 'admin', password } });

describe('auth', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await makeApp();
  });
  afterEach(async () => {
    await app.close();
  });

  it('bootstrap: the first registration creates the admin; the second is refused', async () => {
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

  it('a wrong password fails and is recorded in the audit log', async () => {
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

  it('a valid token reaches /auth/me; logout revokes the session', async () => {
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

  it('a request without a token is 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/files' });
    expect(res.statusCode).toBe(401);
  });

  it('lockout: after 5 failures the account locks, even with the right password', async () => {
    await bootstrapAdmin(app);
    for (let i = 0; i < 5; i++) {
      expect((await loginAttempt(app, 'password-errada')).statusCode).toBe(401);
    }
    // The sixth attempt, now with the correct password, is refused as locked.
    const locked = await loginAttempt(app, 'admin-pass-123');
    expect(locked.statusCode).toBe(429);
    expect(locked.json().retry_after_seconds).toBeGreaterThan(0);
  });

  it('lockout: a successful login clears the failure counter', async () => {
    await bootstrapAdmin(app);
    // Four failures, below the threshold of five, don't lock.
    for (let i = 0; i < 4; i++) {
      expect((await loginAttempt(app, 'password-errada')).statusCode).toBe(401);
    }
    // Entrar com sucesso reinicia a contagem...
    expect((await loginAttempt(app, 'admin-pass-123')).statusCode).toBe(200);
    // ...so four more still don't lock, and signing in still works.
    for (let i = 0; i < 4; i++) {
      expect((await loginAttempt(app, 'password-errada')).statusCode).toBe(401);
    }
    expect((await loginAttempt(app, 'admin-pass-123')).statusCode).toBe(200);
  });

  it('lockout: an admin password reset unlocks the account', async () => {
    const token = await bootstrapAdmin(app);
    const meId = (await app.inject({ method: 'GET', url: '/auth/me', headers: auth(token) })).json()
      .id as string;
    for (let i = 0; i < 5; i++) await loginAttempt(app, 'password-errada');
    expect((await loginAttempt(app, 'admin-pass-123')).statusCode).toBe(429);

    const reset = await app.inject({
      method: 'POST',
      url: `/users/${meId}/password`,
      headers: auth(token),
      payload: { password: 'nova-pass-999' },
    });
    expect(reset.statusCode).toBe(200);
    expect((await loginAttempt(app, 'nova-pass-999')).statusCode).toBe(200);
  });

  it('changing your own password revokes other devices but not this one', async () => {
    const tokenA = await bootstrapAdmin(app);
    const tokenB = await login(app, 'admin', 'admin-pass-123');

    const change = await app.inject({
      method: 'POST',
      url: '/auth/password',
      headers: auth(tokenB),
      payload: { current_password: 'admin-pass-123', new_password: 'nova-pass-456' },
    });
    expect(change.statusCode).toBe(200);

    // The other device (A) was signed out; the one that changed the password (B) stays.
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: auth(tokenA) })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: auth(tokenB) })).statusCode).toBe(200);
  });

  it('the auth.max_sessions limit revokes the oldest device on sign-in', async () => {
    const admin = await bootstrapAdmin(app);
    const bobToken1 = await createUserAs(app, admin, 'bob', 'member'); // session #1
    const bobId = (await app.inject({ method: 'GET', url: '/auth/me', headers: auth(bobToken1) })).json()
      .id as string;

    const set = await app.inject({
      method: 'PUT',
      url: `/users/${bobId}/limits`,
      headers: auth(admin),
      payload: { values: { 'auth.max_sessions': 2 } },
    });
    expect(set.statusCode).toBe(200);

    const bobToken2 = await login(app, 'bob', 'bob-pass-123'); // #2
    const bobToken3 = await login(app, 'bob', 'bob-pass-123'); // #3 → revoga a #1

    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: auth(bobToken1) })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: auth(bobToken2) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: auth(bobToken3) })).statusCode).toBe(200);
  });

  // Settings lists sessions and allows revoking them: without knowing which is
  // its own, the client can't warn that revoking that one signs you out.
  it('/auth/me identifies the session making the request', async () => {
    const token = await bootstrapAdmin(app);
    const me = await app.inject({ method: 'GET', url: '/auth/me', headers: auth(token) });
    const sessions = await app.inject({ method: 'GET', url: '/auth/sessions', headers: auth(token) });

    const sessionId = me.json().session_id as string;
    expect(sessionId).toBeTruthy();
    expect(sessions.json().map((s: { id: string }) => s.id)).toContain(sessionId);
  });
});
