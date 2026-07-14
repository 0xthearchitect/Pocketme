import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requirePermission } from '../core/auth.js';
import { newId, now } from '../core/db.js';
import type { AtlasModule } from '../core/modules.js';

const productBody = z.object({
  sku: z.string().min(1).max(64),
  name: z.string().min(1).max(256),
  price_cents: z.number().int().min(0),
  vat_rate: z.number().min(0).max(100).default(23),
});

export const productsModule: AtlasModule = {
  manifest: {
    name: 'products',
    edition: 'business',
    description: 'Catálogo de produtos com SKU, preço e IVA',
    permissions: ['products:read', 'products:write'],
  },
  register(app) {
    const r = app.withTypeProvider<ZodTypeProvider>();

    r.get(
      '/products',
      { schema: { tags: ['products'], summary: 'Listar produtos' }, preHandler: requirePermission('products:read') },
      async () =>
        app.db
          .prepare(
            `SELECT id, sku, name, price_cents, vat_rate, updated_at
             FROM products WHERE deleted_at IS NULL ORDER BY name`,
          )
          .all(),
    );

    r.post(
      '/products',
      {
        schema: { tags: ['products'], summary: 'Criar produto', body: productBody },
        preHandler: requirePermission('products:write'),
      },
      async (req, reply) => {
        const { sku, name, price_cents, vat_rate } = req.body;
        const exists = app.db
          .prepare('SELECT id FROM products WHERE sku = ? AND deleted_at IS NULL')
          .get(sku);
        if (exists) return reply.code(409).send({ error: 'SKU já existe' });
        const id = newId();
        app.db
          .prepare(
            'INSERT INTO products (id, sku, name, price_cents, vat_rate) VALUES (?, ?, ?, ?, ?)',
          )
          .run(id, sku, name, price_cents, vat_rate);
        app.audit(req, 'product.create', 'product', id, { sku, name });
        return reply.code(201).send({ id, sku, name });
      },
    );

    r.get(
      '/products/:id',
      {
        schema: { tags: ['products'], summary: 'Obter produto', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('products:read'),
      },
      async (req, reply) => {
        const product = app.db
          .prepare(
            `SELECT p.id, p.sku, p.name, p.price_cents, p.vat_rate, p.created_at, p.updated_at,
                    COALESCE((SELECT SUM(qty) FROM stock_movements WHERE product_id = p.id), 0) AS stock
             FROM products p WHERE p.id = ? AND p.deleted_at IS NULL`,
          )
          .get(req.params.id);
        if (!product) return reply.code(404).send({ error: 'Produto não encontrado' });
        return product;
      },
    );

    r.put(
      '/products/:id',
      {
        schema: {
          tags: ['products'],
          summary: 'Atualizar produto',
          params: z.object({ id: z.string() }),
          body: productBody.partial(),
        },
        preHandler: requirePermission('products:write'),
      },
      async (req, reply) => {
        const product = app.db
          .prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL')
          .get(req.params.id) as Record<string, unknown> | undefined;
        if (!product) return reply.code(404).send({ error: 'Produto não encontrado' });
        const b = req.body;
        app.db
          .prepare(
            'UPDATE products SET sku = ?, name = ?, price_cents = ?, vat_rate = ?, updated_at = ? WHERE id = ?',
          )
          .run(
            b.sku ?? product.sku,
            b.name ?? product.name,
            b.price_cents ?? product.price_cents,
            b.vat_rate ?? product.vat_rate,
            now(),
            req.params.id,
          );
        app.audit(req, 'product.update', 'product', req.params.id, b);
        return { ok: true };
      },
    );

    r.delete(
      '/products/:id',
      {
        schema: { tags: ['products'], summary: 'Apagar produto', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('products:write'),
      },
      async (req, reply) => {
        const result = app.db
          .prepare('UPDATE products SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL')
          .run(now(), req.params.id);
        if (result.changes === 0) return reply.code(404).send({ error: 'Produto não encontrado' });
        app.audit(req, 'product.delete', 'product', req.params.id);
        return { ok: true };
      },
    );
  },
};
