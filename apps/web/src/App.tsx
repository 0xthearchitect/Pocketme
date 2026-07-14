import {
  CheckSquare,
  LogOut,
  MessageSquare,
  Notebook,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  ShoppingCart,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, can, getToken, setToken, type Me, type ModuleManifest } from './api';
import { SearchPalette, type SearchTarget } from './components/SearchPalette';
import { realtime } from './ws';
import { ChatView } from './views/ChatView';
import { CustomersView } from './views/CustomersView';
import { LoginView } from './views/LoginView';
import { PosView } from './views/PosView';
import { ProductsView } from './views/ProductsView';
import { TasksView } from './views/TasksView';
import { WikiView } from './views/WikiView';

const COLLAPSE_KEY = 'atlas_sidebar_collapsed';

interface NavEntry {
  key: string;
  label: string;
  icon: typeof MessageSquare;
  module: string;
  permission: string;
  render: (focusId?: string) => JSX.Element;
}

const NAV: NavEntry[] = [
  { key: 'chat', label: 'Chat', icon: MessageSquare, module: 'chat', permission: 'chat:read', render: (id) => <ChatView focusId={id} /> },
  { key: 'tasks', label: 'Tarefas', icon: CheckSquare, module: 'tasks', permission: 'tasks:read', render: () => <TasksView /> },
  { key: 'wiki', label: 'Wiki', icon: Notebook, module: 'wiki', permission: 'wiki:read', render: (id) => <WikiView focusSlug={id} /> },
  { key: 'pos', label: 'Vendas (POS)', icon: ShoppingCart, module: 'sales', permission: 'sales:create', render: () => <PosView /> },
  { key: 'products', label: 'Produtos & Stock', icon: Package, module: 'products', permission: 'products:read', render: () => <ProductsView /> },
  { key: 'customers', label: 'Clientes', icon: Users, module: 'customers', permission: 'customers:read', render: () => <CustomersView /> },
];

const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');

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
    return NAV.filter((entry) => active.has(entry.module) && can(me, entry.permission));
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
          <div className="avatar" title={connected ? 'Ligado em tempo real' : 'Sem ligação em tempo real'}>
            {initialsOf(me.display_name)}
            <span
              className={`status-dot ${connected ? 'online' : ''}`}
              role="status"
              aria-label={connected ? 'Ligado' : 'Offline'}
            />
          </div>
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
    </div>
  );
}
