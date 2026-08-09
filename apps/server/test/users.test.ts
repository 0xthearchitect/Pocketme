import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, login, makeApp } from './helpers.js';

describe('user management and profile', () => {
  let app: FastifyInstance;
  let admin: string;

  beforeEach(async () => {
    app = await makeApp();
    admin = await bootstrapAdmin(app);
  });
  afterEach(async () => {
    await app.close();
  });

  const createUser = async (username: string, role: string): Promise<string> => {
    const res = await app.inject({
      method: 'POST',
      url: '/users',
      headers: auth(admin),
      payload: { username, password: `${username}-pass-123`, role },
    });
    return res.json().id as string;
  };

  it('admin muda o papel de um utilizador', async () => {
    const id = await createUser('joana', 'member');
    const patch = await app.inject({
      method: 'PATCH',
      url: `/users/${id}`,
      headers: auth(admin),
      payload: { role: 'moderator' },
    });
    expect(patch.statusCode).toBe(200);
    const list = await app.inject({ method: 'GET', url: '/users', headers: auth(admin) });
    const joana = list.json().find((u: { id: string }) => u.id === id);
    expect(joana.role).toBe('moderator');
  });

  it('deactivating a user revokes the session and blocks login', async () => {
    const id = await createUser('rui', 'member');
    const ruiToken = await login(app, 'rui', 'rui-pass-123');

    // valid session before
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: auth(ruiToken) })).statusCode).toBe(200);

    await app.inject({ method: 'PATCH', url: `/users/${id}`, headers: auth(admin), payload: { active: false } });

    // session revoked
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: auth(ruiToken) })).statusCode).toBe(401);
    // login bloqueado
    const relogin = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username: 'rui', password: 'rui-pass-123' },
    });
    expect(relogin.statusCode).toBe(401);

    // absent from the default list, present with include_inactive
    const active = await app.inject({ method: 'GET', url: '/users', headers: auth(admin) });
    expect(active.json().some((u: { id: string }) => u.id === id)).toBe(false);
    const all = await app.inject({ method: 'GET', url: '/users?include_inactive=true', headers: auth(admin) });
    expect(all.json().find((u: { id: string }) => u.id === id).active).toBe(0);
  });

  it('an admin cannot deactivate themselves', async () => {
    const me = await app.inject({ method: 'GET', url: '/auth/me', headers: auth(admin) });
    const res = await app.inject({
      method: 'PATCH',
      url: `/users/${me.json().id}`,
      headers: auth(admin),
      payload: { active: false },
    });
    expect(res.statusCode).toBe(400);
  });

  it('the admin resets the password; the new one works and the old does not', async () => {
    await createUser('tita', 'member');
    const id = (await app.inject({ method: 'GET', url: '/users', headers: auth(admin) }))
      .json()
      .find((u: { username: string }) => u.username === 'tita').id;

    await app.inject({
      method: 'POST',
      url: `/users/${id}/password`,
      headers: auth(admin),
      payload: { password: 'nova-pass-456' },
    });

    const old = await app.inject({ method: 'POST', url: '/auth/login', payload: { username: 'tita', password: 'tita-pass-123' } });
    expect(old.statusCode).toBe(401);
    const neu = await app.inject({ method: 'POST', url: '/auth/login', payload: { username: 'tita', password: 'nova-pass-456' } });
    expect(neu.statusCode).toBe(200);
  });

  it('a user changes their own name, avatar colour and password', async () => {
    const token = await createUserAs(app, admin, 'zeca', 'member');
    const patch = await app.inject({
      method: 'PATCH',
      url: '/auth/me',
      headers: auth(token),
      payload: { display_name: 'Zeca Silva', avatar_color: '#3b82f6' },
    });
    expect(patch.statusCode).toBe(200);
    const me = await app.inject({ method: 'GET', url: '/auth/me', headers: auth(token) });
    expect(me.json().display_name).toBe('Zeca Silva');
    expect(me.json().avatar_color).toBe('#3b82f6');

    // password errada → 403
    const wrong = await app.inject({
      method: 'POST',
      url: '/auth/password',
      headers: auth(token),
      payload: { current_password: 'errada', new_password: 'zeca-nova-789' },
    });
    expect(wrong.statusCode).toBe(403);
    // password certa → 200 e passa a valer
    const ok = await app.inject({
      method: 'POST',
      url: '/auth/password',
      headers: auth(token),
      payload: { current_password: 'zeca-pass-123', new_password: 'zeca-nova-789' },
    });
    expect(ok.statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/auth/login', payload: { username: 'zeca', password: 'zeca-nova-789' } })).statusCode).toBe(200);
  });

  // The photo arrives as a data URI, already resized by the client, and the
  // field must accept images only, since it's served back into a style URL.
  it('a user sets and removes their avatar photo', async () => {
    const token = await createUserAs(app, admin, 'foto', 'member');
    const image = `data:image/jpeg;base64,${Buffer.from('fake-jpeg-bytes').toString('base64')}`;

    const set = await app.inject({
      method: 'PATCH',
      url: '/auth/me',
      headers: auth(token),
      payload: { avatar_image: image },
    });
    expect(set.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: auth(token) })).json().avatar_image).toBe(image);

    // The list shows other people's photos, not only our own.
    const list = await app.inject({ method: 'GET', url: '/users', headers: auth(admin) });
    expect(list.json().find((u: { username: string }) => u.username === 'foto').avatar_image).toBe(image);

    const clear = await app.inject({
      method: 'PATCH',
      url: '/auth/me',
      headers: auth(token),
      payload: { avatar_image: null },
    });
    expect(clear.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: auth(token) })).json().avatar_image).toBeNull();
  });

  it('rejects an avatar that is not an image', async () => {
    const token = await createUserAs(app, admin, 'mau', 'member');
    const res = await app.inject({
      method: 'PATCH',
      url: '/auth/me',
      headers: auth(token),
      payload: { avatar_image: 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('changing the photo does not undo the name or colour', async () => {
    const token = await createUserAs(app, admin, 'parcial', 'member');
    await app.inject({
      method: 'PATCH',
      url: '/auth/me',
      headers: auth(token),
      payload: { display_name: 'Parcial Silva', avatar_color: '#10b981' },
    });
    await app.inject({
      method: 'PATCH',
      url: '/auth/me',
      headers: auth(token),
      payload: { avatar_image: `data:image/png;base64,${Buffer.from('x').toString('base64')}` },
    });
    const me = (await app.inject({ method: 'GET', url: '/auth/me', headers: auth(token) })).json();
    expect(me.display_name).toBe('Parcial Silva');
    expect(me.avatar_color).toBe('#10b981');
  });

  it('a member without users:manage cannot edit users', async () => {
    const memberToken = await createUserAs(app, admin, 'simples', 'member');
    const res = await app.inject({
      method: 'PATCH',
      url: '/users/qualquer',
      headers: auth(memberToken),
      payload: { role: 'admin' },
    });
    expect(res.statusCode).toBe(403);
  });
});
