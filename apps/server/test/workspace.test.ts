import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, makeApp } from './helpers.js';

describe('workspace: wiki, tarefas, chat', () => {
  let app: FastifyInstance;
  let token: string;

  beforeEach(async () => {
    app = await makeApp('personal');
    token = await bootstrapAdmin(app);
  });
  afterEach(async () => {
    await app.close();
  });

  it('wiki: criar, ler, atualizar, apagar (soft delete)', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/wiki',
      headers: auth(token),
      payload: { slug: 'politica-devolucoes', title: 'Política de Devoluções', content: '30 dias.' },
    });
    expect(created.statusCode).toBe(201);

    const dup = await app.inject({
      method: 'POST',
      url: '/wiki',
      headers: auth(token),
      payload: { slug: 'politica-devolucoes', title: 'Outra' },
    });
    expect(dup.statusCode).toBe(409);

    const updated = await app.inject({
      method: 'PUT',
      url: '/wiki/politica-devolucoes',
      headers: auth(token),
      payload: { content: '60 dias.' },
    });
    expect(updated.statusCode).toBe(200);

    const page = await app.inject({ method: 'GET', url: '/wiki/politica-devolucoes', headers: auth(token) });
    expect(page.json().content).toBe('60 dias.');

    const deleted = await app.inject({ method: 'DELETE', url: '/wiki/politica-devolucoes', headers: auth(token) });
    expect(deleted.statusCode).toBe(200);
    const gone = await app.inject({ method: 'GET', url: '/wiki/politica-devolucoes', headers: auth(token) });
    expect(gone.statusCode).toBe(404);
  });

  it('tarefas: fluxo todo → doing → done e filtro por estado', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/tasks',
      headers: auth(token),
      payload: { title: 'Preparar inventário' },
    });
    const taskId = created.json().id;

    for (const status of ['doing', 'done'] as const) {
      const patched = await app.inject({
        method: 'PATCH',
        url: `/tasks/${taskId}`,
        headers: auth(token),
        payload: { status },
      });
      expect(patched.statusCode).toBe(200);
    }

    const done = await app.inject({ method: 'GET', url: '/tasks?status=done', headers: auth(token) });
    expect(done.json()).toHaveLength(1);
    const todo = await app.inject({ method: 'GET', url: '/tasks?status=todo', headers: auth(token) });
    expect(todo.json()).toHaveLength(0);
  });

  it('chat: canal, mensagens e polling com ?after=', async () => {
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
      payload: { content: 'Olá!' },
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
