import { describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

describe('HTTPS opcional — setting', () => {
  it('GET /system reports httpsEnabled=false by default, plus the port', async () => {
    const app = await makeApp();
    const token = await bootstrapAdmin(app);
    const res = await app.inject({ method: 'GET', url: '/system', headers: auth(token) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.network.httpsEnabled).toBe(false);
    expect(body.network.httpsPort).toBe(8723);
    await app.close();
  });

  it('PUT /settings/https alterna a setting sem abrir sockets TLS (refresh undefined nos testes)', async () => {
    const app = await makeApp();
    const token = await bootstrapAdmin(app);

    const on = await app.inject({
      method: 'PUT',
      url: '/settings/https',
      headers: auth(token),
      payload: { enabled: true },
    });
    expect(on.statusCode).toBe(200);
    expect(on.json()).toMatchObject({ enabled: true, port: 8723 });
    // app.https.current stays null: buildApp defines no refresh, so the
    // terminador nunca arranca num teste.
    expect(app.https.current).toBeNull();

    const sys = await app.inject({ method: 'GET', url: '/system', headers: auth(token) });
    expect(sys.json().network.httpsEnabled).toBe(true);

    const off = await app.inject({
      method: 'PUT',
      url: '/settings/https',
      headers: auth(token),
      payload: { enabled: false },
    });
    expect(off.json()).toMatchObject({ enabled: false });
    await app.close();
  });

  it('PUT /settings/https exige o tier de admin (storage:manage)', async () => {
    const app = await makeApp();
    const adminToken = await bootstrapAdmin(app);
    const memberToken = await createUserAs(app, adminToken, 'bob', 'member');
    const res = await app.inject({
      method: 'PUT',
      url: '/settings/https',
      headers: auth(memberToken),
      payload: { enabled: true },
    });
    expect(res.statusCode).toBe(403);
    await app.close();
  });

  it('Vaultwarden advertises requiresHttps in the catalogue', async () => {
    const app = await makeApp();
    const token = await bootstrapAdmin(app);
    const res = await app.inject({ method: 'GET', url: '/services/catalog', headers: auth(token) });
    const vault = res.json().apps.find((a: { slug: string }) => a.slug === 'vaultwarden');
    expect(vault?.requiresHttps).toBe(true);
    await app.close();
  });
});
