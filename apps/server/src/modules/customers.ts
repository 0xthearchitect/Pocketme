import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requirePermission } from '../core/auth.js';
import { newId, now } from '../core/db.js';
import type { AtlasModule } from '../core/modules.js';

const customerBody = z.object({
  name: z.string().min(1).max(256),
  email: z.string().email().optional(),
  phone: z.string().max(32).optional(),
  tax_id: z.string().max(32).optional(),
  notes: z.string().max(10_000).default(''),
});

export const customersModule: AtlasModule = {
  manifest: {
    name: 'customers',
    edition: 'business',
    description: 'Ficha de clientes com histórico (CRM leve)',
    permissions: ['customers:read', 'customers:write'],
  },
  register(app) {
    const r = app.withTypeProvider<ZodTypeProvider>();

    r.get(
      '/customers',
      { schema: { tags: ['customers'], summary: 'Listar clientes' }, preHandler: requirePermission('customers:read') },
      async () =>
        app.db
          .prepare(
            `SELECT id, name, email, phone, tax_id, updated_at
             FROM customers WHERE deleted_at IS NULL ORDER BY name`,
          )
          .all(),
    );

    r.post(
      '/customers',
      {
        schema: { tags: ['customers'], summary: 'Criar cliente', body: customerBody },
        preHandler: requirePermission('customers:write'),
      },
      async (req, reply) => {
        const id = newId();
        const { name, email, phone, tax_id, notes } = req.body;
        app.db
          .prepare(
            'INSERT INTO customers (id, name, email, phone, tax_id, notes) VALUES (?, ?, ?, ?, ?, ?)',
          )
          .run(id, name, email ?? null, phone ?? null, tax_id ?? null, notes);
        app.audit(req, 'customer.create', 'customer', id, { name });
        return reply.code(201).send({ id, name });
      },
    );

    r.get(
      '/customers/:id',
      {
        schema: { tags: ['customers'], summary: 'Obter cliente', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('customers:read'),
      },
      async (req, reply) => {
        const customer = app.db
          .prepare('SELECT * FROM customers WHERE id = ? AND deleted_at IS NULL')
          .get(req.params.id);
        if (!customer) return reply.code(404).send({ error: 'Cliente não encontrado' });
        return customer;
      },
    );

    r.put(
      '/customers/:id',
      {
        schema: {
          tags: ['customers'],
          summary: 'Atualizar cliente',
          params: z.object({ id: z.string() }),
          body: customerBody.partial(),
        },
        preHandler: requirePermission('customers:write'),
      },
      async (req, reply) => {
        const customer = app.db
          .prepare('SELECT * FROM customers WHERE id = ? AND deleted_at IS NULL')
          .get(req.params.id) as Record<string, unknown> | undefined;
        if (!customer) return reply.code(404).send({ error: 'Cliente não encontrado' });
        const b = req.body;
        app.db
          .prepare(
            'UPDATE customers SET name = ?, email = ?, phone = ?, tax_id = ?, notes = ?, updated_at = ? WHERE id = ?',
          )
          .run(
            b.name ?? customer.name,
            b.email === undefined ? customer.email : b.email,
            b.phone === undefined ? customer.phone : b.phone,
            b.tax_id === undefined ? customer.tax_id : b.tax_id,
            b.notes ?? customer.notes,
            now(),
            req.params.id,
          );
        app.audit(req, 'customer.update', 'customer', req.params.id);
        return { ok: true };
      },
    );
  },
};
