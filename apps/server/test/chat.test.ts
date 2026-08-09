import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

describe('chat: messages and channels', () => {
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

  it('a message arrives with its author: name, colour and photo', async () => {
    await send('Hello!');
    const [message] = await listMessages();
    expect(message).toMatchObject({ author: 'admin', content: 'Hello!' });
    expect(message).toHaveProperty('display_name');
    expect(message).toHaveProperty('avatar_color');
    expect(message).toHaveProperty('avatar_image');
    expect(message.updated_at).toBe(message.created_at);
  });

  it('the author edits their own message — updated_at changes, created_at does not', async () => {
    const created = await send('first version');
    const id = created.json().id;
    const before = (await listMessages())[0];

    const res = await app.inject({
      method: 'PATCH',
      url: `/chat/messages/${id}`,
      headers: auth(token),
      payload: { content: 'corrected version' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().content).toBe('corrected version');

    const after = (await listMessages())[0];
    expect(after.content).toBe('corrected version');
    expect(after.created_at).toBe(before.created_at);
    expect(after.updated_at).not.toBe(before.updated_at);
  });

  it('another user cannot edit the message — not even a moderator', async () => {
    const moderator = await createUserAs(app, token, 'mod-edit', 'moderator');
    const created = await send('a message from the admin');
    const res = await app.inject({
      method: 'PATCH',
      url: `/chat/messages/${created.json().id}`,
      headers: auth(moderator),
      payload: { content: 'reescrita por outro' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('the author deletes their own message — soft delete, gone from the listing', async () => {
    const created = await send('to be deleted');
    const res = await app.inject({
      method: 'DELETE',
      url: `/chat/messages/${created.json().id}`,
      headers: auth(token),
    });
    expect(res.statusCode).toBe(200);
    expect(await listMessages()).toHaveLength(0);
  });

  it('a member cannot delete another\'s message, but the admin can moderate', async () => {
    const member = await createUserAs(app, token, 'chat-member', 'member');
    const created = await send('a message from the admin', token);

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

  it('editing or deleting a missing message gives 404', async () => {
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

  it('updates the channel topic', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/chat/channels/${channelId}`,
      headers: auth(token),
      payload: { topic: 'New topic' },
    });
    expect(res.statusCode).toBe(200);
    const list = await app.inject({ method: 'GET', url: '/chat/channels', headers: auth(token) });
    expect(list.json().find((c: { id: string }) => c.id === channelId).topic).toBe('New topic');
  });

  it('whoever created the channel deletes it — it leaves the listing', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: `/chat/channels/${channelId}`,
      headers: auth(token),
    });
    expect(res.statusCode).toBe(200);
    const list = await app.inject({ method: 'GET', url: '/chat/channels', headers: auth(token) });
    expect(list.json()).toHaveLength(0);
  });

  // chat:write is speaking, not deciding everyone's channel structure — that's
  // managing the chat, and belongs to moderator and admin.
  it('a member cannot create, retopic or delete channels', async () => {
    const member = await createUserAs(app, token, 'channels-member', 'member');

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

  it('a moderator creates, retopics and deletes channels, including others\'', async () => {
    const moderator = await createUserAs(app, token, 'channels-mod', 'moderator');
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

    // channelId was created by the admin — the moderator deletes it anyway.
    const deleteOther = await app.inject({
      method: 'DELETE',
      url: `/chat/channels/${channelId}`,
      headers: auth(moderator),
    });
    expect(deleteOther.statusCode).toBe(200);
  });

  it('a moderator deletes another\'s message; a member cannot', async () => {
    const created = await send('a message from the admin');
    const member = await createUserAs(app, token, 'msg-member', 'member');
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

  it('no session, no topic edit — the same path as the rest of RBAC', async () => {
    const patch = await app.inject({
      method: 'PATCH',
      url: `/chat/channels/${channelId}`,
      payload: { topic: 'x' },
    });
    expect(patch.statusCode).toBe(401);
  });

  it('lists who has access to chat', async () => {
    await createUserAs(app, token, 'list-member', 'member');
    const res = await app.inject({
      method: 'GET',
      url: `/chat/channels/${channelId}/members`,
      headers: auth(token),
    });
    expect(res.statusCode).toBe(200);
    const usernames = res.json().map((u: { username: string }) => u.username);
    expect(usernames).toEqual(expect.arrayContaining(['admin', 'list-member']));
  });
});
