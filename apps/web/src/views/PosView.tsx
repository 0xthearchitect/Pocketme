import { Minus, Plus, ShoppingCart } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { eur } from './ProductsView';

interface Product {
  id: string;
  sku: string;
  name: string;
  price_cents: number;
  vat_rate: number;
}

interface Sale {
  id: string;
  number: string;
  total_cents: number;
  created_at: string;
}

interface CartLine {
  product: Product;
  qty: number;
}

export function PosView(): JSX.Element {
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [lastSale, setLastSale] = useState<{ number: string; total_cents: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = async (): Promise<void> => {
    const [productList, saleList] = await Promise.all([
      api<Product[]>('GET', '/products'),
      api<Sale[]>('GET', '/sales').catch(() => [] as Sale[]),
    ]);
    setProducts(productList);
    setSales(saleList.slice(0, 8));
  };

  useEffect(() => {
    void load();
  }, []);

  const add = (product: Product): void => {
    setLastSale(null);
    setCart((current) => {
      const line = current.find((l) => l.product.id === product.id);
      if (line) {
        return current.map((l) => (l.product.id === product.id ? { ...l, qty: l.qty + 1 } : l));
      }
      return [...current, { product, qty: 1 }];
    });
  };

  const changeQty = (productId: string, delta: number): void => {
    setCart((current) =>
      current
        .map((l) => (l.product.id === productId ? { ...l, qty: l.qty + delta } : l))
        .filter((l) => l.qty > 0),
    );
  };

  const totals = useMemo(() => {
    const subtotal = cart.reduce((sum, l) => sum + l.product.price_cents * l.qty, 0);
    const vat = cart.reduce(
      (sum, l) => sum + Math.round((l.product.price_cents * l.qty * l.product.vat_rate) / 100),
      0,
    );
    return { subtotal, vat, total: subtotal + vat };
  }, [cart]);

  const checkout = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      const sale = await api<{ number: string; total_cents: number }>('POST', '/sales', {
        lines: cart.map((l) => ({ product_id: l.product.id, qty: l.qty })),
      });
      setLastSale(sale);
      setCart([]);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pos">
      <div>
        <div className="pos-grid">
          {products.map((product) => (
            <button key={product.id} type="button" className="pos-product" onClick={() => add(product)}>
              <span className="name">{product.name}</span>
              <span className="price">{eur(product.price_cents)}</span>
              <div className="sku">{product.sku}</div>
            </button>
          ))}
        </div>
        {products.length === 0 && (
          <p className="empty-state">Sem produtos no catálogo — cria-os em «Produtos &amp; Stock».</p>
        )}
        {sales.length > 0 && (
          <div className="card" style={{ marginTop: 24, padding: 0 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Documento</th>
                  <th>Data</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((sale) => (
                  <tr key={sale.id}>
                    <td>{sale.number}</td>
                    <td style={{ color: 'var(--text-dim)' }}>
                      {new Date(sale.created_at).toLocaleString('pt-PT')}
                    </td>
                    <td className="num">{eur(sale.total_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <aside className="card" aria-label="Carrinho">
        <h3 style={{ marginTop: 0 }} className="row">
          <ShoppingCart size={17} aria-hidden /> Carrinho
        </h3>
        {cart.length === 0 && !lastSale && <p className="empty-state">Toca num produto para adicionar.</p>}
        {cart.map((line) => (
          <div key={line.product.id} className="cart-line">
            <span style={{ flex: 1 }}>{line.product.name}</span>
            <button
              type="button"
              className="btn ghost icon"
              onClick={() => changeQty(line.product.id, -1)}
              aria-label={`Menos um ${line.product.name}`}
            >
              <Minus size={13} />
            </button>
            <span className="num" style={{ width: 24, textAlign: 'center' }}>
              {line.qty}
            </span>
            <button
              type="button"
              className="btn ghost icon"
              onClick={() => changeQty(line.product.id, 1)}
              aria-label={`Mais um ${line.product.name}`}
            >
              <Plus size={13} />
            </button>
            <span className="num" style={{ width: 70 }}>
              {eur(line.product.price_cents * line.qty)}
            </span>
          </div>
        ))}
        {cart.length > 0 && (
          <>
            <div className="cart-line">
              <span style={{ color: 'var(--text-dim)' }}>Subtotal</span>
              <span className="num">{eur(totals.subtotal)}</span>
            </div>
            <div className="cart-line">
              <span style={{ color: 'var(--text-dim)' }}>IVA</span>
              <span className="num">{eur(totals.vat)}</span>
            </div>
            <div className="cart-total">
              <span>Total</span>
              <span>{eur(totals.total)}</span>
            </div>
            <button
              type="button"
              className="btn primary"
              style={{ width: '100%', justifyContent: 'center', marginTop: 12 }}
              onClick={() => void checkout()}
              disabled={busy}
            >
              {busy ? 'A registar…' : 'Finalizar venda'}
            </button>
          </>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {lastSale && (
          <div className="sale-ok" role="status">
            Venda registada: {lastSale.number} — {eur(lastSale.total_cents)}
          </div>
        )}
      </aside>
    </div>
  );
}
