import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requirePermission } from '../core/auth.js';
import { newId, type DB } from '../core/db.js';
import type { AtlasModule } from '../core/modules.js';

/** Numeração sequencial de documentos, por série anual (ex.: FT 2026/1). */
function nextDocNumber(db: DB, series: string): string {
  const year = new Date().getUTCFullYear();
  const key = `${series}-${year}`;
  db.prepare('INSERT INTO doc_sequences (key, next) VALUES (?, 1) ON CONFLICT(key) DO NOTHING').run(key);
  const row = db
    .prepare('UPDATE doc_sequences SET next = next + 1 WHERE key = ? RETURNING next - 1 AS n')
    .get(key) as { n: number };
  return `${series} ${year}/${row.n}`;
}

export const salesModule: AtlasModule = {
  manifest: {
    name: 'sales',
    edition: 'business',
    description: 'Vendas com movimento de stock automático e numeração sequencial',
    permissions: ['sales:read', 'sales:create', 'stock:read', 'stock:write'],
  },
  register(app) {
    const r = app.withTypeProvider<ZodTypeProvider>();

    r.get(
      '/stock',
      { schema: { tags: ['stock'], summary: 'Níveis de stock por produto' }, preHandler: requirePermission('stock:read') },
      async () =>
        app.db
          .prepare(
            `SELECT p.id AS product_id, p.sku, p.name,
                    COALESCE(SUM(m.qty), 0) AS stock
             FROM products p LEFT JOIN stock_movements m ON m.product_id = p.id
             WHERE p.deleted_at IS NULL
             GROUP BY p.id ORDER BY p.name`,
          )
          .all(),
    );

    r.get(
      '/stock/:productId/movements',
      {
        schema: {
          tags: ['stock'],
          summary: 'Movimentos de stock de um produto',
          params: z.object({ productId: z.string() }),
        },
        preHandler: requirePermission('stock:read'),
      },
      async (req) =>
        app.db
          .prepare(
            `SELECT id, qty, reason, ref_type, ref_id, created_by, created_at
             FROM stock_movements WHERE product_id = ? ORDER BY created_at DESC`,
          )
          .all(req.params.productId),
    );

    r.post(
      '/stock/adjustments',
      {
        schema: {
          tags: ['stock'],
          summary: 'Ajuste manual de stock (entrada/saída)',
          body: z.object({
            product_id: z.string(),
            qty: z.number().int().refine((n) => n !== 0, 'qty não pode ser 0'),
            reason: z.enum(['purchase', 'adjustment']).default('adjustment'),
          }),
        },
        preHandler: requirePermission('stock:write'),
      },
      async (req, reply) => {
        const { product_id, qty, reason } = req.body;
        const product = app.db
          .prepare('SELECT id FROM products WHERE id = ? AND deleted_at IS NULL')
          .get(product_id);
        if (!product) return reply.code(404).send({ error: 'Produto não encontrado' });
        const id = newId();
        app.db
          .prepare(
            'INSERT INTO stock_movements (id, product_id, qty, reason, created_by) VALUES (?, ?, ?, ?, ?)',
          )
          .run(id, product_id, qty, reason, req.user!.id);
        app.audit(req, 'stock.adjust', 'stock_movement', id, { product_id, qty, reason });
        return reply.code(201).send({ id, product_id, qty });
      },
    );

    r.post(
      '/sales',
      {
        schema: {
          tags: ['sales'],
          summary: 'Registar venda (transação ACID: venda → linhas → stock)',
          body: z.object({
            customer_id: z.string().optional(),
            lines: z
              .array(
                z.object({
                  product_id: z.string(),
                  qty: z.number().int().min(1),
                  unit_price_cents: z.number().int().min(0).optional(),
                }),
              )
              .min(1),
          }),
        },
        preHandler: requirePermission('sales:create'),
      },
      async (req, reply) => {
        const { customer_id, lines } = req.body;
        const userId = req.user!.id;

        try {
          const sale = app.db.transaction(() => {
            if (customer_id) {
              const customer = app.db
                .prepare('SELECT id FROM customers WHERE id = ? AND deleted_at IS NULL')
                .get(customer_id);
              if (!customer) throw Object.assign(new Error('Cliente não encontrado'), { status: 404 });
            }

            const saleId = newId();
            let subtotal = 0;
            let vat = 0;
            const resolvedLines = lines.map((line) => {
              const product = app.db
                .prepare(
                  'SELECT id, price_cents, vat_rate FROM products WHERE id = ? AND deleted_at IS NULL',
                )
                .get(line.product_id) as
                | { id: string; price_cents: number; vat_rate: number }
                | undefined;
              if (!product) {
                throw Object.assign(new Error(`Produto não encontrado: ${line.product_id}`), {
                  status: 404,
                });
              }
              const unitPrice = line.unit_price_cents ?? product.price_cents;
              const lineTotal = unitPrice * line.qty;
              subtotal += lineTotal;
              vat += Math.round((lineTotal * product.vat_rate) / 100);
              return { ...line, unitPrice, lineTotal, vatRate: product.vat_rate };
            });

            const number = nextDocNumber(app.db, 'FT');
            app.db
              .prepare(
                `INSERT INTO sales (id, number, customer_id, subtotal_cents, vat_cents, total_cents, created_by)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
              )
              .run(saleId, number, customer_id ?? null, subtotal, vat, subtotal + vat, userId);

            const insertLine = app.db.prepare(
              `INSERT INTO sale_lines (id, sale_id, product_id, qty, unit_price_cents, vat_rate, line_total_cents)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
            );
            const insertMovement = app.db.prepare(
              `INSERT INTO stock_movements (id, product_id, qty, reason, ref_type, ref_id, created_by)
               VALUES (?, ?, ?, 'sale', 'sale', ?, ?)`,
            );
            for (const line of resolvedLines) {
              insertLine.run(newId(), saleId, line.product_id, line.qty, line.unitPrice, line.vatRate, line.lineTotal);
              insertMovement.run(newId(), line.product_id, -line.qty, saleId, userId);
            }

            return { id: saleId, number, subtotal_cents: subtotal, vat_cents: vat, total_cents: subtotal + vat };
          })();

          app.audit(req, 'sale.create', 'sale', sale.id, { number: sale.number, total_cents: sale.total_cents });
          return reply.code(201).send(sale);
        } catch (err) {
          const status = (err as { status?: number }).status ?? 500;
          if (status === 500) throw err;
          return reply.code(status).send({ error: (err as Error).message });
        }
      },
    );

    r.get(
      '/sales',
      { schema: { tags: ['sales'], summary: 'Listar vendas' }, preHandler: requirePermission('sales:read') },
      async () =>
        app.db
          .prepare(
            `SELECT id, number, customer_id, subtotal_cents, vat_cents, total_cents, created_by, created_at
             FROM sales WHERE deleted_at IS NULL ORDER BY created_at DESC`,
          )
          .all(),
    );

    r.get(
      '/sales/:id',
      {
        schema: { tags: ['sales'], summary: 'Obter venda com linhas', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('sales:read'),
      },
      async (req, reply) => {
        const sale = app.db
          .prepare('SELECT * FROM sales WHERE id = ? AND deleted_at IS NULL')
          .get(req.params.id);
        if (!sale) return reply.code(404).send({ error: 'Venda não encontrada' });
        const saleLines = app.db
          .prepare(
            `SELECT l.id, l.product_id, p.sku, p.name, l.qty, l.unit_price_cents, l.vat_rate, l.line_total_cents
             FROM sale_lines l JOIN products p ON p.id = l.product_id WHERE l.sale_id = ?`,
          )
          .all(req.params.id);
        return { ...sale, lines: saleLines };
      },
    );
  },
};
