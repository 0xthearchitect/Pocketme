import { Boxes } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api, getServerUrl, needsServerUrl, setServerUrl, setToken } from '../api';

// Porta do servidor sidecar embutido na app desktop.
const SIDECAR_URL = 'http://127.0.0.1:8722';

type Probe = 'checking' | 'ok' | 'down';

export function LoginView({ onLogin }: { onLogin: () => Promise<void> }): JSX.Element {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const askServer = needsServerUrl();
  const [server, setServer] = useState(getServerUrl() || (askServer ? SIDECAR_URL : ''));
  const [probe, setProbe] = useState<Probe>('checking');
  const [bootstrap, setBootstrap] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Sonda o servidor até responder (o sidecar demora ~1s a arrancar) e
  // liga automaticamente o bootstrap quando a instância ainda não tem admin.
  useEffect(() => {
    if (!askServer) return;
    let cancelled = false;
    setProbe('checking');
    const check = async (): Promise<void> => {
      try {
        const res = await fetch(`${server.replace(/\/+$/, '')}/health`);
        const health = (await res.json()) as { initialized: boolean };
        if (cancelled) return;
        setProbe('ok');
        setBootstrap(!health.initialized);
      } catch {
        if (!cancelled) setProbe('down');
      }
    };
    void check();
    const timer = setInterval(() => {
      void check();
    }, 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [server, askServer]);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (askServer) setServerUrl(server);
      if (bootstrap) {
        await api('POST', '/auth/register', { username, password });
      }
      const res = await api<{ token: string }>('POST', '/auth/login', {
        username,
        password,
        device_name: navigator.userAgent.includes('Firefox') ? 'browser-firefox' : 'browser',
      });
      setToken(res.token);
      await onLogin();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={(event) => void submit(event)}>
        <h1>
          <Boxes size={24} color="var(--accent)" aria-hidden /> Pocketme
        </h1>
        <p className="subtitle">Plataforma operacional — offline-first, dados teus.</p>
        {askServer && (
          <label className="field">
            <span className="label-text">Servidor</span>
            <input
              className="input"
              type="url"
              value={server}
              onChange={(event) => setServer(event.target.value)}
              placeholder={SIDECAR_URL}
              required
            />
            <span
              className="label-text"
              style={{ marginTop: 4, color: probe === 'ok' ? 'var(--accent)' : undefined }}
              role="status"
            >
              {probe === 'checking' && 'A contactar o servidor…'}
              {probe === 'ok' && (bootstrap ? 'Servidor novo — vamos criar o administrador' : 'Servidor ligado')}
              {probe === 'down' && 'Servidor inacessível — a tentar de novo…'}
            </span>
          </label>
        )}
        <label className="field">
          <span className="label-text">Utilizador</span>
          <input
            className="input"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="username"
            required
            minLength={3}
          />
        </label>
        <label className="field">
          <span className="label-text">Password</span>
          <input
            className="input"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            required
            minLength={8}
          />
        </label>
        {/* No desktop o estado de bootstrap vem da sonda ao servidor; o
            checkbox manual só faz sentido no browser, onde não há sonda. */}
        {!askServer && (
          <label className="field row" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={bootstrap}
              onChange={(event) => setBootstrap(event.target.checked)}
            />
            <span className="label-text" style={{ margin: 0 }}>
              Primeira utilização — criar administrador
            </span>
          </label>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn primary" disabled={busy} style={{ width: '100%', justifyContent: 'center' }}>
          {busy ? 'A entrar…' : bootstrap ? 'Criar e entrar' : 'Entrar'}
        </button>
      </form>
    </div>
  );
}
