import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { hasPermission, requirePermission } from '../core/auth.js';
import { newId, now } from '../core/db.js';
import { resolveLimit } from '../core/limits.js';
import type { AtlasModule } from '../core/modules.js';
import { allow } from '../core/ratelimit.js';

/** Junta sempre o autor: uma mensagem sem nome nem avatar é só um id. Junta
    também a mensagem citada (reply_to), para o cliente desenhar a citação sem
    uma segunda ida ao servidor. A estrela NÃO vem daqui — é privada e por
    utilizador (ver `starredCol`). */
const MESSAGE_COLUMNS = `
  m.id, m.channel_id, m.author_id, u.username AS author, u.display_name,
  u.avatar_color, u.avatar_image, m.content, m.created_at, m.updated_at,
  m.reply_to,
  rm.content AS reply_to_content,
  ru.display_name AS reply_to_author,
  ru.username AS reply_to_username
`;

/** O FROM que casa com MESSAGE_COLUMNS: autor + mensagem citada + autor dela. */
const MESSAGE_FROM = `
  FROM messages m
  JOIN users u ON u.id = m.author_id
  LEFT JOIN messages rm ON rm.id = m.reply_to
  LEFT JOIN users ru ON ru.id = rm.author_id
`;

/** Coluna `starred` (0/1) do ponto de vista de um utilizador. O `?` que
    injeta tem de ser o PRIMEIRO parâmetro da query (aparece no SELECT). */
const starredCol = 'EXISTS(SELECT 1 FROM message_stars s WHERE s.message_id = m.id AND s.user_id = ?) AS starred';

export const chatModule: AtlasModule = {
  manifest: {
    name: 'chat',
    edition: 'personal',
    description: 'Channels and messages, in real time',
    permissions: ['chat:read', 'chat:write', 'chat:manage'],
  },
  register(app) {
    const r = app.withTypeProvider<ZodTypeProvider>();

    r.get(
      '/chat/channels',
      { schema: { tags: ['chat'], summary: 'List channels' }, preHandler: requirePermission('chat:read') },
      async (req) =>
        // `unread`: mensagens de OUTROS, ainda vivas, chegadas depois da minha
        // marca de leitura deste canal (created_at é ISO, ordenável como texto,
        // por isso `> ''` conta tudo quando ainda não li o canal nenhuma vez).
        app.db
          .prepare(
            `SELECT c.id, c.name, c.topic, c.created_by, c.created_at, c.updated_at,
               (SELECT COUNT(*) FROM messages m
                  WHERE m.channel_id = c.id AND m.deleted_at IS NULL AND m.author_id != ?
                    AND m.created_at > COALESCE(
                      (SELECT last_read_at FROM channel_reads r WHERE r.user_id = ? AND r.channel_id = c.id), '')
               ) AS unread
             FROM channels c
             WHERE c.deleted_at IS NULL
             ORDER BY c.name`,
          )
          .all(req.user!.id, req.user!.id),
    );

    r.put(
      '/chat/channels/:id/read',
      {
        schema: {
          tags: ['chat'],
          summary: 'Mark a channel read up to now (clears its unread badge)',
          params: z.object({ id: z.string() }),
        },
        preHandler: requirePermission('chat:read'),
      },
      async (req) => {
        app.db
          .prepare(
            `INSERT INTO channel_reads (user_id, channel_id, last_read_at) VALUES (?, ?, ?)
             ON CONFLICT(user_id, channel_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
          )
          .run(req.user!.id, req.params.id, now());
        return { ok: true };
      },
    );

    r.post(
      '/chat/channels',
      {
        schema: {
          tags: ['chat'],
          summary: 'Create channel (moderators)',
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
          summary: 'Update a channel\'s topic',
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
          summary: 'Delete channel (moderators)',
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
          summary: 'Who has access to chat',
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
          summary: 'List messages (polling with ?after=)',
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
        const uid = req.user!.id;
        if (after) {
          return app.db
            .prepare(
              `SELECT ${MESSAGE_COLUMNS}, ${starredCol} ${MESSAGE_FROM}
               WHERE m.channel_id = ? AND m.deleted_at IS NULL AND m.created_at > ?
               ORDER BY m.created_at ASC LIMIT ?`,
            )
            .all(uid, req.params.id, after, limit);
        }
        return app.db
          .prepare(
            `SELECT * FROM (
               SELECT ${MESSAGE_COLUMNS}, ${starredCol} ${MESSAGE_FROM}
               WHERE m.channel_id = ? AND m.deleted_at IS NULL
               ORDER BY m.created_at DESC LIMIT ?
             ) ORDER BY created_at ASC`,
          )
          .all(uid, req.params.id, limit);
      },
    );

    r.post(
      '/chat/channels/:id/messages',
      {
        schema: {
          tags: ['chat'],
          summary: 'Send message',
          params: z.object({ id: z.string() }),
          body: z.object({
            content: z.string().min(1).max(10_000),
            reply_to: z.string().optional(),
          }),
        },
        preHandler: requirePermission('chat:write'),
      },
      async (req, reply) => {
        const channel = app.db
          .prepare('SELECT id FROM channels WHERE id = ? AND deleted_at IS NULL')
          .get(req.params.id);
        if (!channel) return reply.code(404).send({ error: 'Channel not found' });

        // Só se pode responder a uma mensagem viva do mesmo canal — senão a
        // citação apontava para o nada (ou para outra conversa).
        if (req.body.reply_to) {
          const target = app.db
            .prepare('SELECT id FROM messages WHERE id = ? AND channel_id = ? AND deleted_at IS NULL')
            .get(req.body.reply_to, req.params.id);
          if (target == null) return reply.code(400).send({ error: 'Reply target not found' });
        }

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
          .prepare('INSERT INTO messages (id, channel_id, author_id, content, reply_to) VALUES (?, ?, ?, ?, ?)')
          .run(id, req.params.id, req.user!.id, req.body.content, req.body.reply_to ?? null);
        // starred = 0 no evento: uma mensagem acabada de nascer não está na
        // estrela de ninguém, logo o valor é o mesmo para todos os recetores.
        const message = app.db
          .prepare(`SELECT ${MESSAGE_COLUMNS}, 0 AS starred ${MESSAGE_FROM} WHERE m.id = ?`)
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
          summary: 'Edit your own message',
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
          .prepare(`SELECT ${MESSAGE_COLUMNS}, 0 AS starred ${MESSAGE_FROM} WHERE m.id = ?`)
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
          summary: 'Delete message (the author, or a moderator)',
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

    // Estrela: privada, por utilizador. Basta ver a mensagem (chat:read) para
    // a poder marcar — não altera nada de partilhado, por isso não há evento
    // de realtime; o cliente que marca atualiza-se sozinho.
    r.put(
      '/chat/messages/:id/star',
      {
        schema: {
          tags: ['chat'],
          summary: 'Star a message (private to you)',
          params: z.object({ id: z.string() }),
        },
        preHandler: requirePermission('chat:read'),
      },
      async (req, reply) => {
        const message = app.db
          .prepare('SELECT id FROM messages WHERE id = ? AND deleted_at IS NULL')
          .get(req.params.id);
        if (message == null) return reply.code(404).send({ error: 'Message not found' });
        app.db
          .prepare('INSERT OR IGNORE INTO message_stars (user_id, message_id) VALUES (?, ?)')
          .run(req.user!.id, req.params.id);
        return { starred: true };
      },
    );

    r.delete(
      '/chat/messages/:id/star',
      {
        schema: {
          tags: ['chat'],
          summary: 'Remove your star from a message',
          params: z.object({ id: z.string() }),
        },
        preHandler: requirePermission('chat:read'),
      },
      async (req) => {
        app.db
          .prepare('DELETE FROM message_stars WHERE user_id = ? AND message_id = ?')
          .run(req.user!.id, req.params.id);
        return { starred: false };
      },
    );
  },
};
