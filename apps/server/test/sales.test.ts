import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, makeApp } from './helpers.js';

describe('vendas e stock', () => {
  let app: FastifyInstance;
  let token: string;
  let productId: string;

  beforeEach(async () => {
    app = await makeApp();
    token = await bootstrapAdmin(app);
    const product = await app.inject({
      method: 'POST',
      url: '/products',
      headers: auth(token),
      payload: { sku: 'CAFE-1', name: 'Café em grão 1kg', price_cents: 1250, vat_rate: 23 },
    });
    productId = product.json().id;
    await app.inject({
      method: 'POST',
      url: '/stock/adjustments',
      headers: auth(token),
      payload: { product_id: productId, qty: 10, reason: 'purchase' },
    });
  });
  afterEach(async () => {
    await app.close();
  });

  it('venda desce o stock automaticamente e calcula totais com IVA', async () => {
    const sale = await app.inject({
      method: 'POST',
      url: '/sales',
      headers: auth(token),
      payload: { lines: [{ product_id: productId, qty: 3 }] },
    });
    expect(sale.statusCode).toBe(201);
    const body = sale.json();
    expect(body.number).toMatch(/^FT \d{4}\/1$/);
    expect(body.subtotal_cents).toBe(3750);
    expect(body.vat_cents).toBe(Math.round(3750 * 0.23));
    expect(body.total_cents).toBe(body.subtotal_cents + body.vat_cents);

    const stock = await app.inject({ method: 'GET', url: '/stock', headers: auth(token) });
    const level = stock.json().find((s: { product_id: string }) => s.product_id === productId);
    expect(level.stock).toBe(7);
  });

  it('numeração de documentos é sequencial', async () => {
    const numbers: string[] = [];
    for (let i = 0; i < 3; i++) {
      const sale = await app.inject({
        method: 'POST',
        url: '/sales',
        headers: auth(token),
        payload: { lines: [{ product_id: productId, qty: 1 }] },
      });
      numbers.push(sale.json().number);
    }
    const year = new Date().getUTCFullYear();
    expect(numbers).toEqual([`FT ${year}/1`, `FT ${year}/2`, `FT ${year}/3`]);
  });

  it('venda com produto inexistente não deixa escritas parciais (rollback)', async () => {
    const sale = await app.inject({
      method: 'POST',
      url: '/sales',
      headers: auth(token),
      payload: {
        lines: [
          { product_id: productId, qty: 2 },
          { product_id: 'nao-existe', qty: 1 },
        ],
      },
    });
    expect(sale.statusCode).toBe(404);

    const sales = await app.inject({ method: 'GET', url: '/sales', headers: auth(token) });
    expect(sales.json()).toHaveLength(0);

    const stock = await app.inject({ method: 'GET', url: '/stock', headers: auth(token) });
    const level = stock.json().find((s: { product_id: string }) => s.product_id === productId);
    expect(level.stock).toBe(10);
  });

  it('venda fica registada na auditoria', async () => {
    await app.inject({
      method: 'POST',
      url: '/sales',
      headers: auth(token),
      payload: { lines: [{ product_id: productId, qty: 1 }] },
    });
    const audit = await app.inject({
      method: 'GET',
      url: '/audit?action=sale.create',
      headers: auth(token),
    });
    expect(audit.json()).toHaveLength(1);
  });
});
