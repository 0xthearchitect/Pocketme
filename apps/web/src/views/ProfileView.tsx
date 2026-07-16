import { X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, type Me } from '../api';
import { AVATAR_COLORS, colorFor, initialsOf } from '../avatar';

/**
 * Perfil e password, sem chrome à volta. Quem chama decide o invólucro: modal
 * no browser, cartão do painel no pocket.
 */
export function ProfileBody({ me, onUpdated }: { me: Me; onUpdated: () => void }): JSX.Element {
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
      setMsg('Profile saved.');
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
      setMsg('Password changed.');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <>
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
          <span className="label-text">Display name</span>
          <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required maxLength={128} />
        </label>
        <label className="field">
          <span className="label-text">Avatar color</span>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {AVATAR_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Color ${c}`}
                onClick={() => setColor(c)}
                className="color-swatch"
                style={{ background: c, outline: color === c ? '2px solid #fff' : 'none' }}
              />
            ))}
            <button type="button" className="btn ghost" style={{ minHeight: 28, padding: '2px 10px' }} onClick={() => setColor(null)}>
              Automatic
            </button>
          </div>
        </label>
        <button type="submit" className="btn primary" style={{ width: '100%', justifyContent: 'center' }}>Save profile</button>
      </form>

      <hr style={{ border: 0, borderTop: '1px solid var(--stroke-soft)', margin: '20px 0' }} />

      <form onSubmit={(e) => void changePassword(e)}>
        <label className="field">
          <span className="label-text">Current password</span>
          <input className="input" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        </label>
        <label className="field">
          <span className="label-text">New password</span>
          <input className="input" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required minLength={8} />
        </label>
        <button type="submit" className="btn" style={{ width: '100%', justifyContent: 'center' }}>Change password</button>
      </form>

      {msg && <p style={{ color: 'var(--ok)', fontSize: 13, marginBottom: 0 }} role="status">{msg}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </>
  );
}

/** O perfil como modal — o shell de página inteira (browser). */
export function ProfileView({
  me,
  onClose,
  onUpdated,
}: {
  me: Me;
  onClose: () => void;
  onUpdated: () => void;
}): JSX.Element {
  return (
    <div className="palette-overlay" onMouseDown={onClose} role="dialog" aria-label="Profile">
      <div className="card" style={{ width: 'min(440px, 92vw)', marginTop: '4vh' }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 16 }}>
          <h3 style={{ margin: 0 }}>My profile</h3>
          <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <ProfileBody me={me} onUpdated={onUpdated} />
      </div>
    </div>
  );
}
