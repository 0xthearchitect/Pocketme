import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

interface WsEvent {
  type: string;
  data: Record<string, unknown>;
}

/**
 * Liga e acumula mensagens numa fila desde antes do 'open' — o primeiro
 * evento pode chegar no mesmo segmento TCP que o upgrade e ser emitido
 * antes de qualquer listener registado depois.
 */
function connect(url: string): Promise<{ ws: WebSocket; next: () => Promise<WsEvent> }> {
  const ws = new WebSocket(url);
  const queue: WsEvent[] = [];
  const waiters: ((event: WsEvent) => void)[] = [];
  ws.on('message', (raw) => {
    const event = JSON.parse(raw.toString()) as WsEvent;
    const waiter = waiters.shift();
    if (waiter) waiter(event);
    else queue.push(event);
  });
  const next = (): Promise<WsEvent> =>
    new Promise((resolve) => {
      const queued = queue.shift();
      if (queued) resolve(queued);
      else waiters.push(resolve);
    });
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve({ ws, next }));
    ws.once('error', reject);
  });
}

describe('websocket', () => {
  let app: FastifyInstance;
  let base: string;
  let token: string;

  beforeEach(async () => {
    app = await makeApp('personal');
    token = await bootstrapAdmin(app);
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address() as { port: number };
    base = `ws://127.0.0.1:${address.port}`;
  });
  afterEach(async () => {
    await app.close();
  });

  it('without a token the connection closes with 4401', async () => {
    const { ws } = await connect(`${base}/ws`);
    const code = await new Promise<number>((resolve) => ws.once('close', resolve));
    expect(code).toBe(4401);
  });

  it('recebe hello e depois a mensagem de chat em tempo real', async () => {
    const { ws, next } = await connect(`${base}/ws?token=${token}`);
    const hello = await next();
    expect(hello.type).toBe('hello');
    expect(hello.data.username).toBe('admin');

    const channel = await app.inject({
      method: 'POST',
      url: '/chat/channels',
      headers: auth(token),
      payload: { name: 'geral' },
    });
    await app.inject({
      method: 'POST',
      url: `/chat/channels/${channel.json().id}/messages`,
      headers: auth(token),
      payload: { content: 'hello in realtime' },
    });
    const event = await next();
    expect(event.type).toBe('chat.message');
    expect(event.data.content).toBe('hello in realtime');
    expect(event.data.author).toBe('admin');
    ws.close();
  });

  it('events are filtered by the user\'s permission (RBAC)', async () => {
    // A member has no dashboard:read (that's the admin's) but does have chat:read.
    const memberToken = await createUserAs(app, token, 'membro-ws', 'member');
    const { ws, next } = await connect(`${base}/ws?token=${memberToken}`);
    const hello = await next();
    expect(hello.type).toBe('hello');

    app.events.publish({ type: 'system.alert', permission: 'dashboard:read', data: {} });
    app.events.publish({ type: 'chat.message', permission: 'chat:read', data: {} });

    // Se o filtro falhasse, o primeiro evento a chegar seria system.alert.
    const event = await next();
    expect(event.type).toBe('chat.message');
    ws.close();
  });
});
