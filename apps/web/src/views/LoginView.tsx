import { Boxes } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, getServerUrl, needsServerUrl, setServerUrl, setToken } from '../api';

export function LoginView({ onLogin }: { onLogin: () => Promise<void> }): JSX.Element {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [server, setServer] = useState(getServerUrl() || 'http://127.0.0.1:8080');
  const askServer = needsServerUrl();
  const [bootstrap, setBootstrap] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
          <Boxes size={24} color="var(--accent)" aria-hidden /> Atlas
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
              placeholder="http://127.0.0.1:8080"
              required
            />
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
