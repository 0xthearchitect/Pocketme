import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requirePermission } from '../core/auth.js';
import { newId, now } from '../core/db.js';
import type { AtlasModule } from '../core/modules.js';

const status = z.enum(['todo', 'doing', 'done']);

export const tasksModule: AtlasModule = {
  manifest: {
    name: 'tasks',
    edition: 'personal',
    description: 'Tarefas com estados kanban, atribuições e prazos',
    permissions: ['tasks:read', 'tasks:write'],
  },
  register(app) {
    const r = app.withTypeProvider<ZodTypeProvider>();

    r.get(
      '/tasks',
      {
        schema: {
          tags: ['tasks'],
          summary: 'Listar tarefas',
          querystring: z.object({
            status: status.optional(),
            assignee_id: z.string().optional(),
          }),
        },
        preHandler: requirePermission('tasks:read'),
      },
      async (req) => {
        const where: string[] = ['deleted_at IS NULL'];
        const params: unknown[] = [];
        if (req.query.status) {
          where.push('status = ?');
          params.push(req.query.status);
        }
        if (req.query.assignee_id) {
          where.push('assignee_id = ?');
          params.push(req.query.assignee_id);
        }
        return app.db
          .prepare(
            `SELECT id, title, description, status, assignee_id, due_date, created_by, created_at, updated_at
             FROM tasks WHERE ${where.join(' AND ')} ORDER BY created_at DESC`,
          )
          .all(...params);
      },
    );

    r.post(
      '/tasks',
      {
        schema: {
          tags: ['tasks'],
          summary: 'Criar tarefa',
          body: z.object({
            title: z.string().min(1).max(256),
            description: z.string().max(10_000).default(''),
            assignee_id: z.string().optional(),
            due_date: z.string().date().optional(),
          }),
        },
        preHandler: requirePermission('tasks:write'),
      },
      async (req, reply) => {
        const id = newId();
        const { title, description, assignee_id, due_date } = req.body;
        app.db
          .prepare(
            `INSERT INTO tasks (id, title, description, assignee_id, due_date, created_by)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(id, title, description, assignee_id ?? null, due_date ?? null, req.user!.id);
        app.events.publish({
          type: 'task.created',
          permission: 'tasks:read',
          data: { id, title, status: 'todo', assignee_id: assignee_id ?? null },
        });
        return reply.code(201).send({ id, title, status: 'todo' });
      },
    );

    r.patch(
      '/tasks/:id',
      {
        schema: {
          tags: ['tasks'],
          summary: 'Atualizar tarefa',
          params: z.object({ id: z.string() }),
          body: z.object({
            title: z.string().min(1).max(256).optional(),
            description: z.string().max(10_000).optional(),
            status: status.optional(),
            assignee_id: z.string().nullable().optional(),
            due_date: z.string().date().nullable().optional(),
          }),
        },
        preHandler: requirePermission('tasks:write'),
      },
      async (req, reply) => {
        const task = app.db
          .prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL')
          .get(req.params.id) as Record<string, unknown> | undefined;
        if (!task) return reply.code(404).send({ error: 'Tarefa não encontrada' });
        const b = req.body;
        app.db
          .prepare(
            `UPDATE tasks SET title = ?, description = ?, status = ?, assignee_id = ?, due_date = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            b.title ?? task.title,
            b.description ?? task.description,
            b.status ?? task.status,
            b.assignee_id === undefined ? task.assignee_id : b.assignee_id,
            b.due_date === undefined ? task.due_date : b.due_date,
            now(),
            req.params.id,
          );
        app.events.publish({
          type: 'task.updated',
          permission: 'tasks:read',
          data: { id: req.params.id, status: b.status ?? task.status },
        });
        return { ok: true };
      },
    );

    r.delete(
      '/tasks/:id',
      {
        schema: { tags: ['tasks'], summary: 'Apagar tarefa', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('tasks:write'),
      },
      async (req, reply) => {
        const result = app.db
          .prepare('UPDATE tasks SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL')
          .run(now(), req.params.id);
        if (result.changes === 0) return reply.code(404).send({ error: 'Tarefa não encontrada' });
        return { ok: true };
      },
    );
  },
};
