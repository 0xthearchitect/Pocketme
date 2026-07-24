import os from 'node:os';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

/**
 * Definições do servidor (core/routes/settings.ts) — hoje o nome mDNS. O anúncio
 * mDNS em si (core/mdns.ts) não é exercitado aqui: startMdns só corre em main.ts,
 * nunca em buildApp, por isso nenhum teste abre sockets UDP.
 */
describe('settings: nome mDNS do servidor', () => {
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

  it('por omissão o nome mDNS deriva do hostname (sanitizado, nunca vazio)', async () => {
    const net = await systemNetwork();
    expect(net.mdnsName).toBeTruthy();
    expect(net.mdnsName).toMatch(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/);
  });

  it('definir o nome reflete-se no /system', async () => {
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

  it('limpar (null) volta ao default do hostname', async () => {
    await app.inject({ method: 'PUT', url: '/settings/mdns', headers: auth(token), payload: { name: 'temporario' } });
    const cleared = await app.inject({ method: 'PUT', url: '/settings/mdns', headers: auth(token), payload: { name: null } });
    expect(cleared.statusCode).toBe(200);
    // Volta a coincidir com o hostname sanitizado (o mesmo default).
    const expected = os.hostname().toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '') || 'pocketme';
    expect((await systemNetwork()).mdnsName).toBe(expected);
  });

  it('recusa um nome inválido', async () => {
    for (const bad of ['Casa Local', 'nome_com_underscore', '-comeca-com-hifen', 'MAIUSCULAS', '']) {
      const res = await app.inject({ method: 'PUT', url: '/settings/mdns', headers: auth(token), payload: { name: bad } });
      expect(res.statusCode, `"${bad}" devia ser recusado`).toBe(400);
    }
  });

  it('um member sem storage:manage não muda o nome (403)', async () => {
    const member = await createUserAs(app, token, 'joana', 'member');
    const res = await app.inject({ method: 'PUT', url: '/settings/mdns', headers: auth(member), payload: { name: 'invadido' } });
    expect(res.statusCode).toBe(403);
  });
});
