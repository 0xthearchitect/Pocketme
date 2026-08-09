import os from 'node:os';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

/**
 * Server settings (core/routes/settings.ts) — today, the mDNS name. The mDNS
 * announcement itself isn't exercised here: startMdns only runs in main.ts,
 * nunca em buildApp, por isso nenhum teste abre sockets UDP.
 */
describe('settings: the server\'s mDNS name', () => {
  let app: FastifyInstance;
  let token: string;

  beforeEach(async () => {
    app = await makeApp();
    token = await bootstrapAdmin(app);
  });
  afterEach(async () => {
    await app.close();
  });

  const systemNetwork = async (as = token) =>
    (await app.inject({ method: 'GET', url: '/system', headers: auth(as) })).json().network as {
      hostname: string;
      mdnsName: string;
      interfaces: { name: string; address: string }[];
    };

  it('by default the mDNS name derives from the hostname, sanitised and never empty', async () => {
    const net = await systemNetwork();
    expect(net.mdnsName).toBeTruthy();
    expect(net.mdnsName).toMatch(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/);
  });

  it('setting the name shows up in /system', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/settings/mdns',
      headers: auth(token),
      payload: { name: 'casa-do-samu' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().name).toBe('casa-do-samu');
    expect((await systemNetwork()).mdnsName).toBe('casa-do-samu');
  });

  it('clearing it (null) reverts to the hostname default', async () => {
    await app.inject({ method: 'PUT', url: '/settings/mdns', headers: auth(token), payload: { name: 'temporario' } });
    const cleared = await app.inject({ method: 'PUT', url: '/settings/mdns', headers: auth(token), payload: { name: null } });
    expect(cleared.statusCode).toBe(200);
    // Volta a coincidir com o hostname sanitizado (o mesmo default).
    const expected = os.hostname().toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '') || 'pocketme';
    expect((await systemNetwork()).mdnsName).toBe(expected);
  });

  it('refuses an invalid name', async () => {
    for (const bad of ['Casa Local', 'nome_com_underscore', '-comeca-com-hifen', 'MAIUSCULAS', '']) {
      const res = await app.inject({ method: 'PUT', url: '/settings/mdns', headers: auth(token), payload: { name: bad } });
      expect(res.statusCode, `"${bad}" devia ser recusado`).toBe(400);
    }
  });

  it('a member without storage:manage cannot change the name (403)', async () => {
    const member = await createUserAs(app, token, 'joana', 'member');
    const res = await app.inject({ method: 'PUT', url: '/settings/mdns', headers: auth(member), payload: { name: 'invadido' } });
    expect(res.statusCode).toBe(403);
  });
});
