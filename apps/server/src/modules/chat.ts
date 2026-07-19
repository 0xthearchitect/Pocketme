import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { hasPermission, requirePermission } from '../core/auth.js';
import { newId, now } from '../core/db.js';
import { resolveLimit } from '../core/limits.js';
import type { AtlasModule } from '../core/modules.js';
import { allow } from '../core/ratelimit.js';

/** Junta sempre o autor: uma mensagem sem nome nem avatar é só um id. */
const MESSAGE_COLUMNS = `
  m.id, m.channel_id, m.author_id, u.username AS author, u.display_name,
  u.avatar_color, u.avatar_image, m.content, m.created_at, m.updated_at
`;

export const chatModule: AtlasModule = {
  manifest: {
    name: 'chat',
    edition: 'personal',
    description: 'Canais e mensagens, em tempo real',
    permissions: ['chat:read', 'chat:write', 'chat:manage'],
  },
  register(app) {
    const r = app.withTypeProvider<ZodTypeProvider>();

    r.get(
      '/chat/channels',
      { schema: { tags: ['chat'], summary: 'Listar canais' }, preHandler: requirePermission('chat:read') },
      async () =>
        app.db
          .prepare(
            'SELECT id, name, topic, created_by, created_at, updated_at FROM channels WHERE deleted_at IS NULL ORDER BY name',
          )
          .all(),
    );

    r.post(
      '/chat/channels',
      {
        schema: {
          tags: ['chat'],
          summary: 'Criar canal (quem modera)',
          body: z.object({
            name: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/),
            topic: z.string().max(256).default(''),
          }),
        },
        // Falar (chat:write) não é o mesmo que decidir a estrutura de canais
        // que toda a gente vê — isso é gerir o chat, não usá-lo.
        preHandler: requirePermission('chat:manage'),
      },
      async (req, reply) => {
        const exists = app.db
          .prepare('SELECT id FROM channels WHERE name = ? AND deleted_at IS NULL')
          .get(req.body.name);
        if (exists) return reply.code(409).send({ error: 'Channel already exists' });
        const id = newId();
        app.db
          .prepare('INSERT INTO channels (id, name, topic, created_by) VALUES (?, ?, ?, ?)')
          .run(id, req.body.name, req.body.topic, req.user!.id);
        return reply.code(201).send({ id, name: req.body.name, topic: req.body.topic });
      },
    );

    r.patch(
      '/chat/channels/:id',
      {
        schema: {
          tags: ['chat'],
          summary: 'Atualizar o tópico de um canal',
          params: z.object({ id: z.string() }),
          body: z.object({ topic: z.string().max(256) }),
        },
        preHandler: requirePermission('chat:manage'),
      },
      async (req, reply) => {
        const result = app.db
          .prepare('UPDATE channels SET topic = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL')
          .run(req.body.topic, now(), req.params.id);
        if (result.changes === 0) return reply.code(404).send({ error: 'Channel not found' });
        const data = { id: req.params.id, topic: req.body.topic };
        app.events.publish({ type: 'chat.channel.updated', permission: 'chat:read', data });
        return data;
      },
    );

    r.delete(
      '/chat/channels/:id',
      {
        schema: {
          tags: ['chat'],
          summary: 'Apagar canal (quem modera)',
          params: z.object({ id: z.string() }),
        },
        preHandler: requirePermission('chat:manage'),
      },
      async (req, reply) => {
        const result = app.db
          .prepare('UPDATE channels SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL')
          .run(now(), req.params.id);
        if (result.changes === 0) return reply.code(404).send({ error: 'Channel not found' });
        app.audit(req, 'chat.channel_delete', 'channel', req.params.id);
        app.events.publish({
          type: 'chat.channel.deleted',
          permission: 'chat:read',
          data: { id: req.params.id },
        });
        return { ok: true };
      },
    );

    r.get(
      '/chat/channels/:id/members',
      {
        schema: {
          tags: ['chat'],
          summary: 'Quem tem acesso ao chat',
          params: z.object({ id: z.string() }),
        },
        preHandler: requirePermission('chat:read'),
      },
      async () =>
        // Os canais são globais e a RBAC é por papel, não por canal: "acesso"
        // é ter chat:read (ou '*') no papel, não uma lista de membros à parte.
        // A presença fica de fora — o cliente já a segue por /presence e
        // presence.changed (usePresence), sem precisar de outra cópia daqui.
        app.db
          .prepare(
            `SELECT DISTINCT u.id, u.username, u.display_name, u.avatar_color, u.avatar_image
             FROM users u
             JOIN roles r ON r.id = u.role_id
             JOIN role_permissions rp ON rp.role_id = r.id
             WHERE u.deleted_at IS NULL AND rp.permission IN ('chat:read', '*')
             ORDER BY u.username`,
          )
          .all(),
    );

    r.get(
      '/chat/channels/:id/messages',
      {
        schema: {
          tags: ['chat'],
          summary: 'Listar mensagens (polling com ?after=)',
          params: z.object({ id: z.string() }),
          querystring: z.object({
            after: z.string().optional(),
            limit: z.coerce.number().int().min(1).max(200).default(50),
          }),
        },
        preHandler: requirePermission('chat:read'),
      },
      async (req, reply) => {
        const channel = app.db
          .prepare('SELECT id FROM channels WHERE id = ? AND deleted_at IS NULL')
          .get(req.params.id);
        if (!channel) return reply.code(404).send({ error: 'Channel not found' });
        const { after, limit } = req.query;
        if (after) {
          return app.db
            .prepare(
              `SELECT ${MESSAGE_COLUMNS} FROM messages m JOIN users u ON u.id = m.author_id
               WHERE m.channel_id = ? AND m.deleted_at IS NULL AND m.created_at > ?
               ORDER BY m.created_at ASC LIMIT ?`,
            )
            .all(req.params.id, after, limit);
        }
        return app.db
          .prepare(
            `SELECT * FROM (
               SELECT ${MESSAGE_COLUMNS} FROM messages m JOIN users u ON u.id = m.author_id
               WHERE m.channel_id = ? AND m.deleted_at IS NULL
               ORDER BY m.created_at DESC LIMIT ?
             ) ORDER BY created_at ASC`,
          )
          .all(req.params.id, limit);
      },
    );

    r.post(
      '/chat/channels/:id/messages',
      {
        schema: {
          tags: ['chat'],
          summary: 'Enviar mensagem',
          params: z.object({ id: z.string() }),
          body: z.object({ content: z.string().min(1).max(10_000) }),
        },
        preHandler: requirePermission('chat:write'),
      },
      async (req, reply) => {
        const channel = app.db
          .prepare('SELECT id FROM channels WHERE id = ? AND deleted_at IS NULL')
          .get(req.params.id);
        if (!channel) return reply.code(404).send({ error: 'Channel not found' });

        // Limites do chat (secção de Segurança): tamanho da mensagem (413) e
        // anti-flood por janela deslizante (429). O max(10_000) do zod continua
        // como teto absoluto; este é o configurável, sempre ≤ esse.
        const maxMsg = resolveLimit(app.db, req.user!.id, req.user!.roleId, 'chat.max_message_bytes');
        if (maxMsg !== null && Buffer.byteLength(req.body.content) > maxMsg) {
          return reply.code(413).send({ error: 'Message exceeds the maximum allowed size.' });
        }
        const rate = resolveLimit(app.db, req.user!.id, req.user!.roleId, 'chat.rate_per_min');
        if (rate !== null && !allow(`chat:${req.user!.id}`, rate, 60_000)) {
          return reply.code(429).send({ error: 'Too many messages. Slow down a moment.' });
        }

        const id = newId();
        app.db
          .prepare('INSERT INTO messages (id, channel_id, author_id, content) VALUES (?, ?, ?, ?)')
          .run(id, req.params.id, req.user!.id, req.body.content);
        const message = app.db
          .prepare(`SELECT ${MESSAGE_COLUMNS} FROM messages m JOIN users u ON u.id = m.author_id WHERE m.id = ?`)
          .get(id);
        app.events.publish({ type: 'chat.message', permission: 'chat:read', data: message });
        return reply.code(201).send({ id });
      },
    );

    r.patch(
      '/chat/messages/:id',
      {
        schema: {
          tags: ['chat'],
          summary: 'Editar a própria mensagem',
          params: z.object({ id: z.string() }),
          body: z.object({ content: z.string().min(1).max(10_000) }),
        },
        preHandler: requirePermission('chat:write'),
      },
      async (req, reply) => {
        const message = app.db
          .prepare('SELECT id, author_id FROM messages WHERE id = ? AND deleted_at IS NULL')
          .get(req.params.id) as { id: string; author_id: string } | undefined;
        if (!message) return reply.code(404).send({ error: 'Message not found' });
        // Editar é falar por alguém: só quem escreveu pode, mesmo que outros
        // tenham chat:write — aqui a permissão sozinha não chega.
        if (message.author_id !== req.user!.id) {
          return reply.code(403).send({ error: "You can't edit someone else's message" });
        }
        app.db
          .prepare('UPDATE messages SET content = ?, updated_at = ? WHERE id = ?')
          .run(req.body.content, now(), message.id);
        const updated = app.db
          .prepare(`SELECT ${MESSAGE_COLUMNS} FROM messages m JOIN users u ON u.id = m.author_id WHERE m.id = ?`)
          .get(message.id);
        app.events.publish({ type: 'chat.message.updated', permission: 'chat:read', data: updated });
        return updated;
      },
    );

    r.delete(
      '/chat/messages/:id',
      {
        schema: {
          tags: ['chat'],
          summary: 'Apagar mensagem (o autor, ou quem modera)',
          params: z.object({ id: z.string() }),
        },
        preHandler: requirePermission('chat:write'),
      },
      async (req, reply) => {
        const message = app.db
          .prepare('SELECT id, channel_id, author_id FROM messages WHERE id = ? AND deleted_at IS NULL')
          .get(req.params.id) as { id: string; channel_id: string; author_id: string } | undefined;
        if (!message) return reply.code(404).send({ error: 'Message not found' });
        if (message.author_id !== req.user!.id && !hasPermission(req.user!, 'chat:manage')) {
          return reply.code(403).send({ error: "You can't delete someone else's message" });
        }
        app.db.prepare('UPDATE messages SET deleted_at = ? WHERE id = ?').run(now(), message.id);
        app.events.publish({
          type: 'chat.message.deleted',
          permission: 'chat:read',
          data: { id: message.id, channel_id: message.channel_id },
        });
        return { ok: true };
      },
    );
  },
};
