import { Plus } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api, can, type Me } from '../api';

interface Customer {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  tax_id: string | null;
}

export function CustomersView(): JSX.Element {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', phone: '', tax_id: '' });
  const [error, setError] = useState('');

  const load = async (): Promise<void> => setCustomers(await api<Customer[]>('GET', '/customers'));

  useEffect(() => {
    void load();
    void api<Me>('GET', '/auth/me').then(setMe);
  }, []);

  const create = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setError('');
    try {
      await api('POST', '/customers', {
        name: form.name,
        email: form.email || undefined,
        phone: form.phone || undefined,
        tax_id: form.tax_id || undefined,
      });
      setForm({ name: '', email: '', phone: '', tax_id: '' });
      setShowForm(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div>
      {me && can(me, 'customers:write') && (
        <div style={{ marginBottom: 16 }}>
          {!showForm ? (
            <button type="button" className="btn primary" onClick={() => setShowForm(true)}>
              <Plus size={15} aria-hidden /> Novo cliente
            </button>
          ) : (
            <form className="card row" style={{ flexWrap: 'wrap' }} onSubmit={(event) => void create(event)}>
              <label className="field" style={{ margin: 0, flex: 1, minWidth: 160 }}>
                <span className="label-text">Nome</span>
                <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
              </label>
              <label className="field" style={{ margin: 0 }}>
                <span className="label-text">Email</span>
                <input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </label>
              <label className="field" style={{ margin: 0 }}>
                <span className="label-text">Telefone</span>
                <input className="input" type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </label>
              <label className="field" style={{ margin: 0 }}>
                <span className="label-text">NIF</span>
                <input className="input" value={form.tax_id} onChange={(e) => setForm({ ...form, tax_id: e.target.value })} />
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
              <th>Nome</th>
              <th>Email</th>
              <th>Telefone</th>
              <th>NIF</th>
            </tr>
          </thead>
          <tbody>
            {customers.map((customer) => (
              <tr key={customer.id}>
                <td>{customer.name}</td>
                <td style={{ color: 'var(--text-dim)' }}>{customer.email ?? '—'}</td>
                <td style={{ color: 'var(--text-dim)' }}>{customer.phone ?? '—'}</td>
                <td style={{ color: 'var(--text-dim)' }}>{customer.tax_id ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {customers.length === 0 && <p className="empty-state">Sem clientes registados.</p>}
      </div>
    </div>
  );
}
