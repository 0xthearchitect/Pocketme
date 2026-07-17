import { LogOut, Monitor } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, getServerUrl, type Me } from '../api';

/**
 * Definições da app — distintas do perfil: aqui trata-se do cliente e do
 * acesso, não de quem tu és (nome, avatar, password vivem no ProfileView).
 *
 * Só tem o que faz alguma coisa. Tema, idioma e notificações são as secções
 * óbvias que faltam, mas hoje não haveria nada por trás delas: a app é só
 * escura, só inglesa e não notifica. Entram quando existirem.
 */

interface Session {
  id: string;
  device_name: string;
  created_at: string;
  last_used_at: string;
  expires_at: string;
  revoked_at: string | null;
}

/** "há 5 min", "há 2 h" — a data exata não interessa, a recência sim. */
function timeAgo(iso: string): string {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} d ago`;
}

const Section = ({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}): JSX.Element => (
  <section className="settings-section">
    <h3>{title}</h3>
    {hint && <p className="settings-hint">{hint}</p>}
    {children}
  </section>
);

export function SettingsView({
  me,
  pinned,
  onTogglePin,
  onSessionRevoked,
}: {
  me: Me;
  /** Ausente fora do desktop: no browser não há janela para fixar. */
  pinned?: boolean;
  onTogglePin?: () => void;
  /** Revogar a sessão deste cliente é ficar sem acesso — quem chama trata. */
  onSessionRevoked: () => void;
}): JSX.Element {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [error, setError] = useState('');

  const load = async (): Promise<void> => {
    try {
      const rows = await api<Session[]>('GET', '/auth/sessions');
      // O servidor devolve o histórico todo; aqui só interessa o que ainda dá
      // acesso — sessões revogadas ou expiradas são ruído.
      const now = Date.now();
      setSessions(
        rows.filter((s) => !s.revoked_at && new Date(s.expires_at).getTime() > now),
      );
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const revoke = async (session: Session): Promise<void> => {
    const isCurrent = session.id === me.session_id;
    const question = isCurrent
      ? 'This is the device you are using. Revoking it signs you out. Continue?'
      : `Sign out "${session.device_name}"?`;
    if (!confirm(question)) return;
    try {
      await api('DELETE', `/auth/sessions/${session.id}`);
      if (isCurrent) {
        onSessionRevoked();
        return;
      }
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const others = sessions?.filter((s) => s.id !== me.session_id) ?? [];

  const revokeOthers = async (): Promise<void> => {
    if (!confirm(`Sign out ${others.length} other device(s)?`)) return;
    try {
      await Promise.all(others.map((s) => api('DELETE', `/auth/sessions/${s.id}`)));
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="settings">
      {onTogglePin && (
        <Section title="Window" hint="How the widget behaves on your desktop.">
          <label className="settings-row toggle">
            <span>
              <strong>Keep on top</strong>
              <span className="settings-sub">Stays visible above other windows.</span>
            </span>
            <input type="checkbox" checked={pinned ?? false} onChange={onTogglePin} />
          </label>
        </Section>
      )}

      <Section title="Active sessions" hint="Devices signed in to your account.">
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {sessions === null && !error && <p className="empty-state">Loading…</p>}
        {sessions?.map((session) => {
          const isCurrent = session.id === me.session_id;
          return (
            <div key={session.id} className="settings-row">
              <span className="session-info">
                <Monitor size={15} aria-hidden />
                <span>
                  <strong>{session.device_name}</strong>
                  {isCurrent && <span className="badge ok">this device</span>}
                  <span className="settings-sub">Last used {timeAgo(session.last_used_at)}</span>
                </span>
              </span>
              <button
                type="button"
                className="btn ghost icon danger"
                onClick={() => void revoke(session)}
                title={isCurrent ? 'Sign out this device' : `Sign out ${session.device_name}`}
                aria-label={isCurrent ? 'Sign out this device' : `Sign out ${session.device_name}`}
              >
                <LogOut size={15} />
              </button>
            </div>
          );
        })}
        {others.length > 0 && (
          <button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => void revokeOthers()}>
            Sign out all other devices
          </button>
        )}
      </Section>

      <Section title="About">
        <div className="settings-row">
          <span>Server</span>
          <strong className="settings-value">{getServerUrl() || 'same origin'}</strong>
        </div>
        <div className="settings-row">
          <span>Signed in as</span>
          <strong className="settings-value">
            @{me.username} · {me.role}
          </strong>
        </div>
      </Section>
    </div>
  );
}
