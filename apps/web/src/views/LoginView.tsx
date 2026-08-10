import { AlertCircle } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api, getServerUrl, needsServerUrl, normalizeServerUrl, setServerUrl, setToken } from '../api';
import logo from '../assets/logo.png';

// Port of the sidecar server embedded in the desktop app.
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

  // Probes the server until it answers (the sidecar takes about a second to
  // start) and switches to bootstrap when the instance has no admin yet. It runs
  // in the browser too, where the base is the page's own origin: asking the
  // server whether it already has an administrator is always better than asking
  // the person, who used to have to tick a box and got an error when they were
  // wrong.
  useEffect(() => {
    let cancelled = false;
    setProbe('checking');
    const base = askServer ? normalizeServerUrl(server) : getServerUrl();
    const check = async (): Promise<void> => {
      try {
        const res = await fetch(`${base}/health`);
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
          <img src={logo} alt="" width={34} height={34} aria-hidden /> Pocketme
        </h1>
        {askServer && (
          <label className="field">
            <span className="label-text">Server</span>
            <input
              className="input"
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={server}
              onChange={(event) => setServer(event.target.value)}
              placeholder="casa-do-samu.local"
              required
            />
            <span
              className="label-text"
              style={{ marginTop: 4, color: probe === 'ok' ? 'var(--accent)' : undefined }}
              role="status"
            >
              {probe === 'checking' && 'Contacting server…'}
              {probe === 'ok' && (bootstrap ? "New server — let's create the administrator" : 'Server connected')}
              {probe === 'down' && 'Server unreachable — retrying…'}
            </span>
          </label>
        )}
        <label className="field">
          <span className="label-text">Username</span>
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
        {error && (
          <p className="alert danger" role="alert">
            <AlertCircle size={16} aria-hidden />
            <span>{error}</span>
          </p>
        )}
        <button type="submit" className="btn primary" disabled={busy} style={{ width: '100%', justifyContent: 'center' }}>
          {busy ? 'Signing in…' : bootstrap ? 'Create and sign in' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
