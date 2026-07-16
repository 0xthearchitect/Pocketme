import { LogOut, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react';
import { useState } from 'react';
import type { Me } from '../api';
import { colorFor, initialsOf } from '../avatar';
import { SearchPalette } from '../components/SearchPalette';
import { ProfileView } from '../views/ProfileView';
import type { AtlasSession } from './useAtlasSession';

const COLLAPSE_KEY = 'pocketme_sidebar_collapsed';

/**
 * Shell de página inteira, servido pelo browser: sidebar de módulos + área de
 * conteúdo. O cliente desktop usa o PocketShell.
 */
export function BrowserShell({ session, me }: { session: AtlasSession; me: Me }): JSX.Element {
  const { nav, current, focus, navigate, badgeFor, connected, edition } = session;
  const [collapsed, setCollapsed] = useState(localStorage.getItem(COLLAPSE_KEY) === '1');
  const [profileOpen, setProfileOpen] = useState(false);

  const toggleCollapse = (): void => {
    setCollapsed((value) => {
      localStorage.setItem(COLLAPSE_KEY, value ? '0' : '1');
      return !value;
    });
  };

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
          onClick={() => session.setPaletteOpen(true)}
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
          <button
            type="button"
            className="nav-item"
            onClick={() => void session.logout()}
            data-tip="Sair"
          >
            <LogOut size={17} aria-hidden />
            <span>Sair</span>
          </button>
        </div>
      </nav>

      <main className="main">
        <header className="main-header">
          <h2>{current?.label ?? 'Pocketme'}</h2>
        </header>
        <div className="main-body" key={focus.nonce}>
          {current?.render(focus.view === current.key ? focus.id : undefined)}
        </div>
      </main>

      {session.paletteOpen && (
        <SearchPalette
          me={me}
          modules={session.modules}
          onNavigate={navigate}
          onClose={() => session.setPaletteOpen(false)}
        />
      )}
      {profileOpen && (
        <ProfileView me={me} onClose={() => setProfileOpen(false)} onUpdated={session.refreshMe} />
      )}
    </div>
  );
}
