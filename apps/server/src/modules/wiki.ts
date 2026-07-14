import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requirePermission } from '../core/auth.js';
import { newId, now } from '../core/db.js';
import type { AtlasModule } from '../core/modules.js';

const pageBody = z.object({
  slug: z.string().min(1).max(128).regex(/^[a-z0-9-]+$/),
  title: z.string().min(1).max(256),
  content: z.string().max(1_000_000).default(''),
});

export const wikiModule: AtlasModule = {
  manifest: {
    name: 'wiki',
    edition: 'personal',
    description: 'Base de conhecimento com páginas e ligações',
    permissions: ['wiki:read', 'wiki:write'],
  },
  register(app) {
    const r = app.withTypeProvider<ZodTypeProvider>();

    r.get(
      '/wiki',
      { schema: { tags: ['wiki'], summary: 'Listar páginas' }, preHandler: requirePermission('wiki:read') },
      async () =>
        app.db
          .prepare(
            `SELECT id, slug, title, updated_at FROM wiki_pages
             WHERE deleted_at IS NULL ORDER BY title`,
          )
          .all(),
    );

    r.post(
      '/wiki',
      {
        schema: { tags: ['wiki'], summary: 'Criar página', body: pageBody },
        preHandler: requirePermission('wiki:write'),
      },
      async (req, reply) => {
        const { slug, title, content } = req.body;
        const exists = app.db
          .prepare('SELECT id FROM wiki_pages WHERE slug = ? AND deleted_at IS NULL')
          .get(slug);
        if (exists) return reply.code(409).send({ error: 'Slug já existe' });
        const id = newId();
        app.db
          .prepare(
            `INSERT INTO wiki_pages (id, slug, title, content, created_by) VALUES (?, ?, ?, ?, ?)`,
          )
          .run(id, slug, title, content, req.user!.id);
        return reply.code(201).send({ id, slug, title });
      },
    );

    r.get(
      '/wiki/:slug',
      {
        schema: { tags: ['wiki'], summary: 'Obter página', params: z.object({ slug: z.string() }) },
        preHandler: requirePermission('wiki:read'),
      },
      async (req, reply) => {
        const page = app.db
          .prepare(
            `SELECT id, slug, title, content, created_by, created_at, updated_at
             FROM wiki_pages WHERE slug = ? AND deleted_at IS NULL`,
          )
          .get(req.params.slug);
        if (!page) return reply.code(404).send({ error: 'Página não encontrada' });
        return page;
      },
    );

    r.put(
      '/wiki/:slug',
      {
        schema: {
          tags: ['wiki'],
          summary: 'Atualizar página',
          params: z.object({ slug: z.string() }),
          body: pageBody.omit({ slug: true }).partial(),
        },
        preHandler: requirePermission('wiki:write'),
      },
      async (req, reply) => {
        const page = app.db
          .prepare('SELECT id, title, content FROM wiki_pages WHERE slug = ? AND deleted_at IS NULL')
          .get(req.params.slug) as { id: string; title: string; content: string } | undefined;
        if (!page) return reply.code(404).send({ error: 'Página não encontrada' });
        const title = req.body.title ?? page.title;
        const content = req.body.content ?? page.content;
        app.db
          .prepare('UPDATE wiki_pages SET title = ?, content = ?, updated_at = ? WHERE id = ?')
          .run(title, content, now(), page.id);
        return { id: page.id, slug: req.params.slug, title };
      },
    );

    r.delete(
      '/wiki/:slug',
      {
        schema: { tags: ['wiki'], summary: 'Apagar página', params: z.object({ slug: z.string() }) },
        preHandler: requirePermission('wiki:write'),
      },
      async (req, reply) => {
        const result = app.db
          .prepare('UPDATE wiki_pages SET deleted_at = ? WHERE slug = ? AND deleted_at IS NULL')
          .run(now(), req.params.slug);
        if (result.changes === 0) return reply.code(404).send({ error: 'Página não encontrada' });
        app.audit(req, 'wiki.delete', 'wiki_page', req.params.slug);
        return { ok: true };
      },
    );
  },
};
