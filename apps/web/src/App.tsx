import { LogOut, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, can, getToken, setToken, type Me, type ModuleManifest } from './api';
import { colorFor, initialsOf } from './avatar';
import { SearchPalette, type SearchTarget } from './components/SearchPalette';
import { getModules } from './registry';
import { realtime } from './ws';
import { LoginView } from './views/LoginView';
import { ProfileView } from './views/ProfileView';

const COLLAPSE_KEY = 'atlas_sidebar_collapsed';

export function App(): JSX.Element {
  const [me, setMe] = useState<Me | null>(null);
  const [modules, setModules] = useState<ModuleManifest[]>([]);
  const [edition, setEdition] = useState('');
  const [focus, setFocus] = useState<{ view: string; id?: string; nonce: number }>({
    view: 'chat',
    nonce: 0,
  });
  const [connected, setConnected] = useState(false);
  const [collapsed, setCollapsed] = useState(localStorage.getItem(COLLAPSE_KEY) === '1');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [tasksCount, setTasksCount] = useState(0);
  const [chatUnread, setChatUnread] = useState(0);
  const [booting, setBooting] = useState(Boolean(getToken()));

  const loadSession = useCallback(async () => {
    const [meData, modulesData, health] = await Promise.all([
      api<Me>('GET', '/auth/me'),
      api<ModuleManifest[]>('GET', '/modules'),
      api<{ edition: string }>('GET', '/health'),
    ]);
    setMe(meData);
    setModules(modulesData);
    setEdition(health.edition);
    realtime.start();
  }, []);

  useEffect(() => {
    if (!getToken()) return;
    loadSession()
      .catch(() => setToken(null))
      .finally(() => setBooting(false));
  }, [loadSession]);

  useEffect(() => realtime.onStatus(setConnected), []);

  const nav = useMemo(() => {
    if (!me) return [];
    const active = new Set(modules.map((m) => m.name));
    return getModules().filter(
      (entry) => (entry.core || active.has(entry.module)) && can(me, entry.permission),
    );
  }, [me, modules]);

  useEffect(() => {
    if (nav.length > 0 && !nav.some((entry) => entry.key === focus.view)) {
      setFocus((f) => ({ view: nav[0]!.key, nonce: f.nonce + 1 }));
    }
  }, [nav, focus.view]);

  // Badge de tarefas abertas (todo+doing), atualizado em tempo real.
  const tasksVisible = nav.some((entry) => entry.key === 'tasks');
  const refreshTasksCount = useCallback(async () => {
    if (!tasksVisible) return;
    const tasks = await api<{ status: string }[]>('GET', '/tasks').catch(() => []);
    setTasksCount(tasks.filter((task) => task.status !== 'done').length);
  }, [tasksVisible]);

  useEffect(() => {
    void refreshTasksCount();
  }, [refreshTasksCount]);

  useEffect(
    () =>
      realtime.on((event) => {
        if (event.type === 'task.created' || event.type === 'task.updated') {
          void refreshTasksCount();
        }
        if (event.type === 'chat.message') {
          setChatUnread((count) => (focus.view === 'chat' ? 0 : count + 1));
        }
      }),
    [refreshTasksCount, focus.view],
  );

  useEffect(() => {
    if (focus.view === 'chat') setChatUnread(0);
  }, [focus.view]);

  // Atalho global de pesquisa (Ctrl/⌘+F), como no conceito.
  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setPaletteOpen(true);
      }
      if (event.key === 'Escape') setPaletteOpen(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const toggleCollapse = (): void => {
    setCollapsed((value) => {
      localStorage.setItem(COLLAPSE_KEY, value ? '0' : '1');
      return !value;
    });
  };

  const navigate = (target: SearchTarget): void =>
    setFocus((f) => ({ view: target.view, id: target.focusId, nonce: f.nonce + 1 }));

  const logout = async (): Promise<void> => {
    await api('POST', '/auth/logout').catch(() => undefined);
    realtime.stop();
    setToken(null);
    setMe(null);
  };

  if (booting) return <div className="login-screen" aria-busy="true" />;
  if (!me) {
    return (
      <LoginView
        onLogin={async () => {
          setBooting(true);
          await loadSession().finally(() => setBooting(false));
        }}
      />
    );
  }

  const current = nav.find((entry) => entry.key === focus.view) ?? nav[0];
  const badgeFor = (key: string): number =>
    key === 'tasks' ? tasksCount : key === 'chat' ? chatUnread : 0;

  return (
    <div className="app">
      <nav className={`sidebar ${collapsed ? 'collapsed' : ''}`} aria-label="Módulos">
        <div className="side-head">
          <button
            type="button"
            className="avatar"
            style={{ background: colorFor(me.display_name, me.avatar_color) }}
            onClick={() => setProfileOpen(true)}
            title="O meu perfil"
            aria-label="Abrir o meu perfil"
          >
            {initialsOf(me.display_name)}
            <span
              className={`status-dot ${connected ? 'online' : ''}`}
              role="status"
              aria-label={connected ? 'Ligado' : 'Offline'}
            />
          </button>
          <div className="hello">
            <span className="hi">Olá!</span>
            <strong>{me.display_name}</strong>
            <span className="edition">{edition}</span>
          </div>
          <button
            type="button"
            className="collapse-btn"
            onClick={toggleCollapse}
            aria-label={collapsed ? 'Expandir menu' : 'Encolher menu'}
          >
            {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button>
        </div>

        <button
          type="button"
          className="search-trigger"
          onClick={() => setPaletteOpen(true)}
          data-tip="Procurar"
        >
          <Search size={15} aria-hidden />
          <span>Procurar…</span>
          <kbd>Ctrl F</kbd>
        </button>

        <div className="section">Módulos</div>
        {nav.map((entry) => {
          const Icon = entry.icon;
          const badge = badgeFor(entry.key);
          return (
            <button
              key={entry.key}
              type="button"
              className={`nav-item ${entry.key === current?.key ? 'active' : ''}`}
              onClick={() => navigate({ view: entry.key })}
              aria-current={entry.key === current?.key ? 'page' : undefined}
              data-tip={entry.label}
            >
              <Icon size={17} aria-hidden />
              <span>{entry.label}</span>
              {badge > 0 && <span className="count-badge">{badge > 99 ? '99+' : badge}</span>}
            </button>
          );
        })}

        <div className="footer">
          <button type="button" className="nav-item" onClick={() => void logout()} data-tip="Sair">
            <LogOut size={17} aria-hidden />
            <span>Sair</span>
          </button>
        </div>
      </nav>

      <main className="main">
        <header className="main-header">
          <h2>{current?.label ?? 'Atlas'}</h2>
        </header>
        <div className="main-body" key={focus.nonce}>
          {current?.render(focus.view === current.key ? focus.id : undefined)}
        </div>
      </main>

      {paletteOpen && (
        <SearchPalette
          me={me}
          modules={modules}
          onNavigate={navigate}
          onClose={() => setPaletteOpen(false)}
        />
      )}
      {profileOpen && (
        <ProfileView
          me={me}
          onClose={() => setProfileOpen(false)}
          onUpdated={() => void api<Me>('GET', '/auth/me').then(setMe)}
        />
      )}
    </div>
  );
}
