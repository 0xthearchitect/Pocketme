import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

describe('chat: mensagens e canais', () => {
  let app: FastifyInstance;
  let token: string;
  let channelId: string;

  beforeEach(async () => {
    app = await makeApp();
    token = await bootstrapAdmin(app);
    const channel = await app.inject({
      method: 'POST',
      url: '/chat/channels',
      headers: auth(token),
      payload: { name: 'geral', topic: 'Conversa geral' },
    });
    channelId = channel.json().id;
  });
  afterEach(async () => {
    await app.close();
  });

  const send = (content: string, as = token) =>
    app.inject({
      method: 'POST',
      url: `/chat/channels/${channelId}/messages`,
      headers: auth(as),
      payload: { content },
    });

  const listMessages = async (as = token) =>
    (await app.inject({ method: 'GET', url: `/chat/channels/${channelId}/messages`, headers: auth(as) })).json();

  it('a mensagem vem com o autor: nome, cor e foto', async () => {
    await send('Olá!');
    const [message] = await listMessages();
    expect(message).toMatchObject({ author: 'admin', content: 'Olá!' });
    expect(message).toHaveProperty('display_name');
    expect(message).toHaveProperty('avatar_color');
    expect(message).toHaveProperty('avatar_image');
    expect(message.updated_at).toBe(message.created_at);
  });

  it('o autor edita a própria mensagem — updated_at muda, created_at não', async () => {
    const created = await send('primeira versão');
    const id = created.json().id;
    const before = (await listMessages())[0];

    const res = await app.inject({
      method: 'PATCH',
      url: `/chat/messages/${id}`,
      headers: auth(token),
      payload: { content: 'versão corrigida' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().content).toBe('versão corrigida');

    const after = (await listMessages())[0];
    expect(after.content).toBe('versão corrigida');
    expect(after.created_at).toBe(before.created_at);
    expect(after.updated_at).not.toBe(before.updated_at);
  });

  it('outro utilizador não pode editar a mensagem — nem sequer quem modera', async () => {
    const moderator = await createUserAs(app, token, 'mod-edit', 'moderator');
    const created = await send('mensagem do admin');
    const res = await app.inject({
      method: 'PATCH',
      url: `/chat/messages/${created.json().id}`,
      headers: auth(moderator),
      payload: { content: 'reescrita por outro' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('o autor apaga a própria mensagem — soft delete, some da listagem', async () => {
    const created = await send('para apagar');
    const res = await app.inject({
      method: 'DELETE',
      url: `/chat/messages/${created.json().id}`,
      headers: auth(token),
    });
    expect(res.statusCode).toBe(200);
    expect(await listMessages()).toHaveLength(0);
  });

  it('um member não pode apagar a mensagem de outro, mas o admin pode moderar', async () => {
    const member = await createUserAs(app, token, 'membro-chat', 'member');
    const created = await send('mensagem do admin', token);

    const deniedByMember = await app.inject({
      method: 'DELETE',
      url: `/chat/messages/${created.json().id}`,
      headers: auth(member),
    });
    expect(deniedByMember.statusCode).toBe(403);

    const allowedByAdmin = await app.inject({
      method: 'DELETE',
      url: `/chat/messages/${created.json().id}`,
      headers: auth(token),
    });
    expect(allowedByAdmin.statusCode).toBe(200);
  });

  it('editar/apagar uma mensagem inexistente dá 404', async () => {
    const patch = await app.inject({
      method: 'PATCH',
      url: '/chat/messages/does-not-exist',
      headers: auth(token),
      payload: { content: 'x' },
    });
    expect(patch.statusCode).toBe(404);
    const del = await app.inject({
      method: 'DELETE',
      url: '/chat/messages/does-not-exist',
      headers: auth(token),
    });
    expect(del.statusCode).toBe(404);
  });

  it('atualiza o tópico do canal', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/chat/channels/${channelId}`,
      headers: auth(token),
      payload: { topic: 'Novo tópico' },
    });
    expect(res.statusCode).toBe(200);
    const list = await app.inject({ method: 'GET', url: '/chat/channels', headers: auth(token) });
    expect(list.json().find((c: { id: string }) => c.id === channelId).topic).toBe('Novo tópico');
  });

  it('quem criou o canal apaga-o — desaparece da listagem', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: `/chat/channels/${channelId}`,
      headers: auth(token),
    });
    expect(res.statusCode).toBe(200);
    const list = await app.inject({ method: 'GET', url: '/chat/channels', headers: auth(token) });
    expect(list.json()).toHaveLength(0);
  });

  // chat:write é falar, não decidir a estrutura de canais de toda a gente —
  // isso é gerir o chat (chat:manage), só de moderator/admin.
  it('um member não cria, não edita o tópico, nem apaga canais', async () => {
    const member = await createUserAs(app, token, 'membro-canais', 'member');

    const create = await app.inject({
      method: 'POST',
      url: '/chat/channels',
      headers: auth(member),
      payload: { name: 'tentativa' },
    });
    expect(create.statusCode).toBe(403);

    const patch = await app.inject({
      method: 'PATCH',
      url: `/chat/channels/${channelId}`,
      headers: auth(member),
      payload: { topic: 'x' },
    });
    expect(patch.statusCode).toBe(403);

    const del = await app.inject({
      method: 'DELETE',
      url: `/chat/channels/${channelId}`,
      headers: auth(member),
    });
    expect(del.statusCode).toBe(403);

    const list = await app.inject({ method: 'GET', url: '/chat/channels', headers: auth(token) });
    expect(list.json()).toHaveLength(1);
  });

  it('um moderator cria, edita o tópico e apaga canais — mesmo os que não criou', async () => {
    const moderator = await createUserAs(app, token, 'mod-canais', 'moderator');
    const own = await app.inject({
      method: 'POST',
      url: '/chat/channels',
      headers: auth(moderator),
      payload: { name: 'do-moderator' },
    });
    expect(own.statusCode).toBe(201);
    const deleteOwn = await app.inject({
      method: 'DELETE',
      url: `/chat/channels/${own.json().id}`,
      headers: auth(moderator),
    });
    expect(deleteOwn.statusCode).toBe(200);

    // channelId foi criado pelo admin — o moderator apaga-o na mesma.
    const deleteOther = await app.inject({
      method: 'DELETE',
      url: `/chat/channels/${channelId}`,
      headers: auth(moderator),
    });
    expect(deleteOther.statusCode).toBe(200);
  });

  it('quem modera apaga a mensagem de outro; um member não', async () => {
    const created = await send('mensagem do admin');
    const member = await createUserAs(app, token, 'membro-msg', 'member');
    const denied = await app.inject({
      method: 'DELETE',
      url: `/chat/messages/${created.json().id}`,
      headers: auth(member),
    });
    expect(denied.statusCode).toBe(403);

    const moderator = await createUserAs(app, token, 'mod-msg', 'moderator');
    const allowed = await app.inject({
      method: 'DELETE',
      url: `/chat/messages/${created.json().id}`,
      headers: auth(moderator),
    });
    expect(allowed.statusCode).toBe(200);
  });

  it('sem sessão não edita o tópico — mesmo caminho do resto da RBAC', async () => {
    const patch = await app.inject({
      method: 'PATCH',
      url: `/chat/channels/${channelId}`,
      payload: { topic: 'x' },
    });
    expect(patch.statusCode).toBe(401);
  });

  it('lista quem tem acesso ao chat', async () => {
    await createUserAs(app, token, 'membro-lista', 'member');
    const res = await app.inject({
      method: 'GET',
      url: `/chat/channels/${channelId}/members`,
      headers: auth(token),
    });
    expect(res.statusCode).toBe(200);
    const usernames = res.json().map((u: { username: string }) => u.username);
    expect(usernames).toEqual(expect.arrayContaining(['admin', 'membro-lista']));
  });
});
