import {
  Boxes,
  CheckSquare,
  LogOut,
  MessageSquare,
  Notebook,
  Package,
  ShoppingCart,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, can, getToken, setToken, type Me, type ModuleManifest } from './api';
import { realtime } from './ws';
import { ChatView } from './views/ChatView';
import { CustomersView } from './views/CustomersView';
import { LoginView } from './views/LoginView';
import { PosView } from './views/PosView';
import { ProductsView } from './views/ProductsView';
import { TasksView } from './views/TasksView';
import { WikiView } from './views/WikiView';

interface NavEntry {
  key: string;
  label: string;
  icon: typeof MessageSquare;
  module: string;
  permission: string;
  render: () => JSX.Element;
}

const NAV: NavEntry[] = [
  { key: 'chat', label: 'Chat', icon: MessageSquare, module: 'chat', permission: 'chat:read', render: () => <ChatView /> },
  { key: 'tasks', label: 'Tarefas', icon: CheckSquare, module: 'tasks', permission: 'tasks:read', render: () => <TasksView /> },
  { key: 'wiki', label: 'Wiki', icon: Notebook, module: 'wiki', permission: 'wiki:read', render: () => <WikiView /> },
  { key: 'pos', label: 'Vendas (POS)', icon: ShoppingCart, module: 'sales', permission: 'sales:create', render: () => <PosView /> },
  { key: 'products', label: 'Produtos & Stock', icon: Package, module: 'products', permission: 'products:read', render: () => <ProductsView /> },
  { key: 'customers', label: 'Clientes', icon: Users, module: 'customers', permission: 'customers:read', render: () => <CustomersView /> },
];

export function App(): JSX.Element {
  const [me, setMe] = useState<Me | null>(null);
  const [modules, setModules] = useState<ModuleManifest[]>([]);
  const [edition, setEdition] = useState('');
  const [view, setView] = useState('chat');
  const [connected, setConnected] = useState(false);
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
    if (nav.length > 0 && !nav.some((entry) => entry.key === view)) {
      setView(nav[0]!.key);
    }
  }, [nav, view]);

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

  const current = nav.find((entry) => entry.key === view) ?? nav[0];

  return (
    <div className="app">
      <nav className="sidebar" aria-label="Módulos">
        <div className="brand">
          <Boxes size={22} color="var(--accent)" aria-hidden />
          <span>Atlas</span>
          <span className="edition">{edition}</span>
        </div>
        <div className="section">Módulos</div>
        {nav.map((entry) => {
          const Icon = entry.icon;
          return (
            <button
              key={entry.key}
              type="button"
              className={`nav-item ${entry.key === current?.key ? 'active' : ''}`}
              onClick={() => setView(entry.key)}
              aria-current={entry.key === current?.key ? 'page' : undefined}
            >
              <Icon size={17} aria-hidden />
              <span>{entry.label}</span>
            </button>
          );
        })}
        <div className="footer">
          <div className="status-row">
            <span
              className={`status-dot ${connected ? 'online' : ''}`}
              role="status"
              aria-label={connected ? 'Ligado em tempo real' : 'Sem ligação em tempo real'}
            />
            <span>{connected ? 'Ligado' : 'Offline'}</span>
          </div>
          <div className="status-row">
            <span>
              {me.display_name} · {me.role}
            </span>
          </div>
          <button type="button" className="nav-item" onClick={() => void logout()}>
            <LogOut size={17} aria-hidden />
            <span>Sair</span>
          </button>
        </div>
      </nav>
      <main className="main">
        <header className="main-header">
          <h2>{current?.label ?? 'Atlas'}</h2>
        </header>
        <div className="main-body">{current?.render()}</div>
      </main>
    </div>
  );
}
