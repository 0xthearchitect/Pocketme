import { KeyRound, Plus, UserCheck, UserX } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api, can, type Me } from '../api';
import { colorFor, initialsOf } from '../avatar';
import { usePresence } from '../usePresence';

interface User {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string | null;
  role: string;
  active: number;
}

const ROLES = ['admin', 'manager', 'member', 'cashier'] as const;

export function UsersView(): JSX.Element {
  const [users, setUsers] = useState<User[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ username: '', password: '', display_name: '', role: 'member' });
  const [error, setError] = useState('');
  const online = usePresence();

  const load = async (): Promise<void> =>
    setUsers(await api<User[]>('GET', '/users?include_inactive=true'));

  useEffect(() => {
    void load();
    void api<Me>('GET', '/auth/me').then(setMe);
  }, []);

  const manage = me ? can(me, 'users:manage') : false;

  const create = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setError('');
    try {
      await api('POST', '/users', {
        username: form.username,
        password: form.password,
        display_name: form.display_name || undefined,
        role: form.role,
      });
      setForm({ username: '', password: '', display_name: '', role: 'member' });
      setShowForm(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const changeRole = async (user: User, role: string): Promise<void> => {
    await api('PATCH', `/users/${user.id}`, { role });
    await load();
  };

  const toggleActive = async (user: User): Promise<void> => {
    await api('PATCH', `/users/${user.id}`, { active: !user.active });
    await load();
  };

  const resetPassword = async (user: User): Promise<void> => {
    const pw = prompt(`Nova password para ${user.display_name} (mín. 8 caracteres):`);
    if (!pw) return;
    try {
      await api('POST', `/users/${user.id}/password`, { password: pw });
      alert('Password reposta.');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div>
      {manage && (
        <div style={{ marginBottom: 16 }}>
          {!showForm ? (
            <button type="button" className="btn primary" onClick={() => setShowForm(true)}>
              <Plus size={15} aria-hidden /> Novo utilizador
            </button>
          ) : (
            <form className="card row" style={{ flexWrap: 'wrap' }} onSubmit={(e) => void create(e)}>
              <label className="field" style={{ margin: 0 }}>
                <span className="label-text">Utilizador</span>
                <input className="input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required minLength={3} />
              </label>
              <label className="field" style={{ margin: 0, flex: 1, minWidth: 140 }}>
                <span className="label-text">Nome</span>
                <input className="input" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
              </label>
              <label className="field" style={{ margin: 0 }}>
                <span className="label-text">Password</span>
                <input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={8} />
              </label>
              <label className="field" style={{ margin: 0 }}>
                <span className="label-text">Papel</span>
                <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                  {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </label>
              <button type="submit" className="btn primary" style={{ alignSelf: 'flex-end' }}>Criar</button>
              <button type="button" className="btn" style={{ alignSelf: 'flex-end' }} onClick={() => setShowForm(false)}>Cancelar</button>
            </form>
          )}
        </div>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="card" style={{ padding: 0 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Utilizador</th>
              <th>Papel</th>
              <th>Estado</th>
              {manage && <th aria-label="Ações" />}
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id} style={{ opacity: user.active ? 1 : 0.5 }}>
                <td>
                  <span className="row">
                    <span className="user-chip-avatar" style={{ background: colorFor(user.display_name, user.avatar_color) }}>
                      {initialsOf(user.display_name)}
                      <span className={`status-dot ${online.has(user.id) ? 'online' : ''}`} />
                    </span>
                    <span>
                      <strong>{user.display_name}</strong>
                      <span style={{ color: 'var(--text-dim)', marginLeft: 6 }}>@{user.username}</span>
                    </span>
                  </span>
                </td>
                <td>
                  {manage && user.id !== me?.id ? (
                    <select className="input" style={{ width: 130, minHeight: 32, padding: '4px 8px' }} value={user.role} onChange={(e) => void changeRole(user, e.target.value)}>
                      {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                  ) : (
                    <span className="badge">{user.role}</span>
                  )}
                </td>
                <td>
                  <span className={`badge ${user.active ? 'ok' : ''}`}>{online.has(user.id) ? 'online' : user.active ? 'ativo' : 'inativo'}</span>
                </td>
                {manage && (
                  <td className="num">
                    {user.id !== me?.id && (
                      <span className="row" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="btn ghost icon" title="Repor password" aria-label={`Repor password de ${user.display_name}`} onClick={() => void resetPassword(user)}>
                          <KeyRound size={15} />
                        </button>
                        <button type="button" className={`btn ghost icon ${user.active ? 'danger' : ''}`} title={user.active ? 'Desativar' : 'Reativar'} aria-label={user.active ? `Desativar ${user.display_name}` : `Reativar ${user.display_name}`} onClick={() => void toggleActive(user)}>
                          {user.active ? <UserX size={15} /> : <UserCheck size={15} />}
                        </button>
                      </span>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
