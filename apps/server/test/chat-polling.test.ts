import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, makeApp } from './helpers.js';

describe('chat: incremental polling', () => {
  let app: FastifyInstance;
  let token: string;

  beforeEach(async () => {
    app = await makeApp('personal');
    token = await bootstrapAdmin(app);
  });
  afterEach(async () => {
    await app.close();
  });

  it('channel, messages and polling with ?after=', async () => {
    const channel = await app.inject({
      method: 'POST',
      url: '/chat/channels',
      headers: auth(token),
      payload: { name: 'geral', topic: 'Conversa geral' },
    });
    const channelId = channel.json().id;

    await app.inject({
      method: 'POST',
      url: `/chat/channels/${channelId}/messages`,
      headers: auth(token),
      payload: { content: 'Hello!' },
    });

    const list = await app.inject({
      method: 'GET',
      url: `/chat/channels/${channelId}/messages`,
      headers: auth(token),
    });
    expect(list.json()).toHaveLength(1);
    const lastTs = list.json()[0].created_at;

    await app.inject({
      method: 'POST',
      url: `/chat/channels/${channelId}/messages`,
      headers: auth(token),
      payload: { content: 'Segunda mensagem' },
    });

    const delta = await app.inject({
      method: 'GET',
      url: `/chat/channels/${channelId}/messages?after=${encodeURIComponent(lastTs)}`,
      headers: auth(token),
    });
    expect(delta.json()).toHaveLength(1);
    expect(delta.json()[0].content).toBe('Segunda mensagem');
  });
});
