import { PackagePlus, Plus } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api, can, type Me } from '../api';

interface Product {
  id: string;
  sku: string;
  name: string;
  price_cents: number;
  vat_rate: number;
}

interface StockLevel {
  product_id: string;
  stock: number;
}

export const eur = (cents: number): string =>
  (cents / 100).toLocaleString('pt-PT', { style: 'currency', currency: 'EUR' });

export function ProductsView(): JSX.Element {
  const [products, setProducts] = useState<Product[]>([]);
  const [stock, setStock] = useState<Map<string, number>>(new Map());
  const [me, setMe] = useState<Me | null>(null);
  const [form, setForm] = useState({ sku: '', name: '', price: '', vat: '23' });
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');

  const load = async (): Promise<void> => {
    const [productList, levels] = await Promise.all([
      api<Product[]>('GET', '/products'),
      api<StockLevel[]>('GET', '/stock'),
    ]);
    setProducts(productList);
    setStock(new Map(levels.map((level) => [level.product_id, level.stock])));
  };

  useEffect(() => {
    void load();
    void api<Me>('GET', '/auth/me').then(setMe);
  }, []);

  const create = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setError('');
    try {
      await api('POST', '/products', {
        sku: form.sku,
        name: form.name,
        price_cents: Math.round(parseFloat(form.price.replace(',', '.')) * 100),
        vat_rate: parseFloat(form.vat),
      });
      setForm({ sku: '', name: '', price: '', vat: '23' });
      setShowForm(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const adjust = async (product: Product): Promise<void> => {
    const raw = prompt(`Ajuste de stock para "${product.name}" (ex.: 10 ou -2):`);
    if (!raw) return;
    const qty = parseInt(raw, 10);
    if (!qty) return;
    try {
      await api('POST', '/stock/adjustments', { product_id: product.id, qty });
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const canWrite = me ? can(me, 'products:write') : false;
  const canAdjust = me ? can(me, 'stock:write') : false;

  return (
    <div>
      {canWrite && (
        <div style={{ marginBottom: 16 }}>
          {!showForm ? (
            <button type="button" className="btn primary" onClick={() => setShowForm(true)}>
              <Plus size={15} aria-hidden /> Novo produto
            </button>
          ) : (
            <form className="card row" style={{ flexWrap: 'wrap' }} onSubmit={(event) => void create(event)}>
              <label className="field" style={{ margin: 0 }}>
                <span className="label-text">SKU</span>
                <input className="input" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} required />
              </label>
              <label className="field" style={{ margin: 0, flex: 1, minWidth: 160 }}>
                <span className="label-text">Nome</span>
                <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
              </label>
              <label className="field" style={{ margin: 0, width: 110 }}>
                <span className="label-text">Preço (€)</span>
                <input className="input" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} required />
              </label>
              <label className="field" style={{ margin: 0, width: 90 }}>
                <span className="label-text">IVA %</span>
                <input className="input" inputMode="numeric" value={form.vat} onChange={(e) => setForm({ ...form, vat: e.target.value })} required />
              </label>
              <button type="submit" className="btn primary" style={{ alignSelf: 'flex-end' }}>
                Criar
              </button>
              <button type="button" className="btn" style={{ alignSelf: 'flex-end' }} onClick={() => setShowForm(false)}>
                Cancelar
              </button>
            </form>
          )}
        </div>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="card" style={{ padding: 0 }}>
        <table className="table">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Nome</th>
              <th className="num">Preço</th>
              <th className="num">IVA</th>
              <th className="num">Stock</th>
              {canAdjust && <th aria-label="Ações" />}
            </tr>
          </thead>
          <tbody>
            {products.map((product) => {
              const level = stock.get(product.id) ?? 0;
              return (
                <tr key={product.id}>
                  <td style={{ color: 'var(--text-dim)' }}>{product.sku}</td>
                  <td>{product.name}</td>
                  <td className="num">{eur(product.price_cents)}</td>
                  <td className="num">{product.vat_rate}%</td>
                  <td className="num">
                    <span className={`badge ${level > 0 ? 'ok' : 'low'}`}>{level}</span>
                  </td>
                  {canAdjust && (
                    <td className="num">
                      <button
                        type="button"
                        className="btn ghost icon"
                        onClick={() => void adjust(product)}
                        aria-label={`Ajustar stock de ${product.name}`}
                        title="Ajustar stock"
                      >
                        <PackagePlus size={15} />
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
        {products.length === 0 && <p className="empty-state">Sem produtos. Cria o primeiro.</p>}
      </div>
    </div>
  );
}
