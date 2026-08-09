import { ImageUp, Trash2, X } from 'lucide-react';
import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { api, type Me } from '../api';
import { AVATAR_COLORS, avatarFace, toAvatarDataUrl } from '../avatar';

/**
 * Profile and password, with no chrome around them. The caller decides the
 * wrapper: a modal in the browser, a panel card in the pocket.
 */
export function ProfileBody({ me, onUpdated }: { me: Me; onUpdated: () => void }): JSX.Element {
  const [displayName, setDisplayName] = useState(me.display_name);
  const [color, setColor] = useState<string | null>(me.avatar_color);
  const [image, setImage] = useState<string | null>(me.avatar_image);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const face = avatarFace(displayName, color, image);

  const pickPhoto = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    // Cleared immediately: picking the same file again must fire once more.
    event.target.value = '';
    if (!file) return;
    setError('');
    setMsg('');
    try {
      setImage(await toAvatarDataUrl(file));
    } catch {
      setError('Could not read that image.');
    }
  };

  const saveProfile = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setError('');
    setMsg('');
    try {
      await api('PATCH', '/auth/me', {
        display_name: displayName,
        avatar_color: color,
        avatar_image: image,
      });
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
        <span className="profile-avatar" style={face.style}>
          {face.initials}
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

        <div className="field">
          <span className="label-text">Photo</span>
          <div className="row">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => void pickPhoto(e)}
            />
            <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
              <ImageUp size={15} aria-hidden /> {image ? 'Change photo' : 'Choose photo'}
            </button>
            {image && (
              <button type="button" className="btn ghost danger" onClick={() => setImage(null)}>
                <Trash2 size={15} aria-hidden /> Remove
              </button>
            )}
          </div>
        </div>

        {/* The colour is the avatar for anyone without a photo: with a photo
            chosen it paints nothing, and showing it would only suggest it did. */}
        {!image && (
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
        )}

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

/** The profile as a modal — the full-page shell. */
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
