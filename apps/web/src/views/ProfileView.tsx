import { X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, type Me } from '../api';
import { AVATAR_COLORS, colorFor, initialsOf } from '../avatar';

export function ProfileView({
  me,
  onClose,
  onUpdated,
}: {
  me: Me;
  onClose: () => void;
  onUpdated: () => void;
}): JSX.Element {
  const [displayName, setDisplayName] = useState(me.display_name);
  const [color, setColor] = useState<string | null>(me.avatar_color);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const saveProfile = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setError('');
    setMsg('');
    try {
      await api('PATCH', '/auth/me', { display_name: displayName, avatar_color: color });
      setMsg('Perfil guardado.');
      onUpdated();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const changePassword = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setError('');
    setMsg('');
    try {
      await api('POST', '/auth/password', { current_password: current, new_password: next });
      setCurrent('');
      setNext('');
      setMsg('Password alterada.');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="palette-overlay" onMouseDown={onClose} role="dialog" aria-label="Perfil">
      <div className="card" style={{ width: 'min(440px, 92vw)', marginTop: '4vh' }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 16 }}>
          <h3 style={{ margin: 0 }}>O meu perfil</h3>
          <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Fechar"><X size={16} /></button>
        </div>

        <div className="row" style={{ marginBottom: 16 }}>
          <span className="profile-avatar" style={{ background: colorFor(displayName, color) }}>
            {initialsOf(displayName)}
          </span>
          <div>
            <strong>@{me.username}</strong>
            <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>{me.role}</div>
          </div>
        </div>

        <form onSubmit={(e) => void saveProfile(e)}>
          <label className="field">
            <span className="label-text">Nome a mostrar</span>
            <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required maxLength={128} />
          </label>
          <label className="field">
            <span className="label-text">Cor do avatar</span>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {AVATAR_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Cor ${c}`}
                  onClick={() => setColor(c)}
                  className="color-swatch"
                  style={{ background: c, outline: color === c ? '2px solid #fff' : 'none' }}
                />
              ))}
              <button type="button" className="btn ghost" style={{ minHeight: 28, padding: '2px 10px' }} onClick={() => setColor(null)}>
                Automática
              </button>
            </div>
          </label>
          <button type="submit" className="btn primary" style={{ width: '100%', justifyContent: 'center' }}>Guardar perfil</button>
        </form>

        <hr style={{ border: 0, borderTop: '1px solid var(--stroke-soft)', margin: '20px 0' }} />

        <form onSubmit={(e) => void changePassword(e)}>
          <label className="field">
            <span className="label-text">Password atual</span>
            <input className="input" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
          </label>
          <label className="field">
            <span className="label-text">Nova password</span>
            <input className="input" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required minLength={8} />
          </label>
          <button type="submit" className="btn" style={{ width: '100%', justifyContent: 'center' }}>Mudar password</button>
        </form>

        {msg && <p style={{ color: 'var(--ok)', fontSize: 13, marginBottom: 0 }} role="status">{msg}</p>}
        {error && <p className="error-text" role="alert">{error}</p>}
      </div>
    </div>
  );
}
