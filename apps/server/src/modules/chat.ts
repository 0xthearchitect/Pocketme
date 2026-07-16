import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requirePermission } from '../core/auth.js';
import { newId } from '../core/db.js';
import type { AtlasModule } from '../core/modules.js';

export const chatModule: AtlasModule = {
  manifest: {
    name: 'chat',
    edition: 'personal',
    description: 'Canais e mensagens (REST; tempo real na Fase 3)',
    permissions: ['chat:read', 'chat:write'],
  },
  register(app) {
    const r = app.withTypeProvider<ZodTypeProvider>();

    r.get(
      '/chat/channels',
      { schema: { tags: ['chat'], summary: 'Listar canais' }, preHandler: requirePermission('chat:read') },
      async () =>
        app.db
          .prepare(
            'SELECT id, name, topic, created_at FROM channels WHERE deleted_at IS NULL ORDER BY name',
          )
          .all(),
    );

    r.post(
      '/chat/channels',
      {
        schema: {
          tags: ['chat'],
          summary: 'Criar canal',
          body: z.object({
            name: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/),
            topic: z.string().max(256).default(''),
          }),
        },
        preHandler: requirePermission('chat:write'),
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
        return reply.code(201).send({ id, name: req.body.name });
      },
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
              `SELECT m.id, m.author_id, u.username AS author, m.content, m.created_at
               FROM messages m JOIN users u ON u.id = m.author_id
               WHERE m.channel_id = ? AND m.deleted_at IS NULL AND m.created_at > ?
               ORDER BY m.created_at ASC LIMIT ?`,
            )
            .all(req.params.id, after, limit);
        }
        return app.db
          .prepare(
            `SELECT * FROM (
               SELECT m.id, m.author_id, u.username AS author, m.content, m.created_at
               FROM messages m JOIN users u ON u.id = m.author_id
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
        const id = newId();
        app.db
          .prepare('INSERT INTO messages (id, channel_id, author_id, content) VALUES (?, ?, ?, ?)')
          .run(id, req.params.id, req.user!.id, req.body.content);
        const message = app.db
          .prepare(
            `SELECT m.id, m.channel_id, m.author_id, u.username AS author, m.content, m.created_at
             FROM messages m JOIN users u ON u.id = m.author_id WHERE m.id = ?`,
          )
          .get(id);
        app.events.publish({ type: 'chat.message', permission: 'chat:read', data: message });
        return reply.code(201).send({ id });
      },
    );
  },
};
