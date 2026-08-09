import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

function connect(url: string): Promise<WebSocket> {
  const ws = new WebSocket(url);
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('presence', () => {
  let app: FastifyInstance;
  let base: string;
  let admin: string;

  beforeEach(async () => {
    app = await makeApp();
    admin = await bootstrapAdmin(app);
    await app.listen({ host: '127.0.0.1', port: 0 });
    base = `ws://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  });
  afterEach(async () => {
    await app.close();
  });

  it('/presence reflects who is connected over WebSocket', async () => {
    const meId = (await app.inject({ method: 'GET', url: '/auth/me', headers: auth(admin) })).json().id;

    let presence = await app.inject({ method: 'GET', url: '/presence', headers: auth(admin) });
    expect(presence.json().online).toEqual([]);

    const ws = await connect(`${base}/ws?token=${admin}`);
    await wait(150);
    presence = await app.inject({ method: 'GET', url: '/presence', headers: auth(admin) });
    expect(presence.json().online).toContain(meId);

    ws.close();
    await wait(150);
    presence = await app.inject({ method: 'GET', url: '/presence', headers: auth(admin) });
    expect(presence.json().online).not.toContain(meId);
  });

  it('publishes presence.changed to other clients on connect', async () => {
    const otherToken = await createUserAs(app, admin, 'other', 'member');
    const watcher = await connect(`${base}/ws?token=${admin}`);
    await wait(100);

    const events: { type: string; data: { user_id: string; online: boolean } }[] = [];
    watcher.on('message', (raw) => events.push(JSON.parse(raw.toString())));

    const other = await connect(`${base}/ws?token=${otherToken}`);
    await wait(150);
    const online = events.find((e) => e.type === 'presence.changed' && e.data.online);
    expect(online).toBeTruthy();

    other.close();
    watcher.close();
  });
});
