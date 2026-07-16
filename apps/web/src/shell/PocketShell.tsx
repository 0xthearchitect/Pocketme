import { useEffect, useRef, useState } from 'react';
import type { Me } from '../api';
import { SearchPalette } from '../components/SearchPalette';
import {
  getWindowSize,
  hideWindow,
  setAlwaysOnTop,
  setWindowSize,
  startResizeDragging,
} from '../desktop/tauri';
import { ProfileView } from '../views/ProfileView';
import { ContentPane } from './desk/ContentPane';
import { PocketFooter } from './pocket/PocketFooter';
import { PocketFrame } from './pocket/PocketFrame';
import { PocketHeader } from './pocket/PocketHeader';
import { PocketMenu } from './pocket/PocketMenu';
import { PocketSearch } from './pocket/PocketSearch';
import type { AtlasSession } from './useAtlasSession';

const PIN_KEY = 'pocketme_pocket_pin';
const WIDTH_KEY = 'pocketme_pocket_width';
const PANE_KEY = 'pocketme_pane_size_';

/** Largura da sidebar em modo rail. */
const RAIL_WIDTH = 72;
/** Até aqui não há espaço para texto e o painel vira rail de ícones.
    Tem de casar com a container query de shell-pocket.css. */
const RAIL_THRESHOLD = 192;
const DEFAULT_SIDEBAR_WIDTH = 360;
/** Folga entre a sidebar e os cartões, como no conceito. */
const GAP = 12;

interface PaneSize {
  width: number;
  height: number;
}

const readPane = (key: string): PaneSize | null => {
  const raw = localStorage.getItem(PANE_KEY + key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PaneSize;
  } catch {
    return null;
  }
};

/**
 * Shell do cliente desktop: o widget compacto que vive na bandeja
 * (conceito_pocketme.png) e, ao lado, os cartões do módulo aberto
 * (pocketme_content_dashboard.png).
 *
 * Sidebar e cartões são a MESMA janela — é o que os faz andar sempre juntos.
 * Duas janelas não serviam: no Wayland uma aplicação não pode saber nem definir
 * a posição das suas janelas, portanto nunca conseguiria mantê-las coladas.
 * A janela é só a sidebar quando não há módulo aberto, e cresce para a direita
 * quando abres um.
 */
export function PocketShell({ session, me }: { session: AtlasSession; me: Me }): JSX.Element {
  const { nav, navigate, badgeFor } = session;
  const [pinned, setPinned] = useState(localStorage.getItem(PIN_KEY) === '1');
  const [profileOpen, setProfileOpen] = useState(false);
  /** Módulo visível ao lado — null quando só se vê a sidebar. */
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(
    () => Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_SIDEBAR_WIDTH,
  );
  const rail = sidebarWidth <= RAIL_THRESHOLD;
  const entry = nav.find((module) => module.key === openKey);

  const openRef = useRef(openKey);
  openRef.current = openKey;
  const sidebarRef = useRef(sidebarWidth);
  sidebarRef.current = sidebarWidth;

  // O "fixar por cima" é do sistema, não do DOM: reaplicar a cada arranque.
  useEffect(() => {
    if (pinned) void setAlwaysOnTop(true);
  }, [pinned]);

  // A janela guardada entre arranques pode incluir a largura de um módulo que
  // estava aberto; ao arrancar só há sidebar, por isso repõe-se a largura dela.
  useEffect(() => {
    void (async () => {
      const current = await getWindowSize();
      if (current) await setWindowSize({ width: sidebarRef.current, height: current.height });
    })();
  }, []);

  /**
   * A pega redimensiona a janela; o que ela estica depende do que está aberto:
   * com um módulo à vista, os cartões; sem ele, a própria sidebar.
   * A janela não tem decorações, por isso innerWidth é a largura da janela.
   */
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onResize = (): void => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      const key = openRef.current;
      clearTimeout(timer);
      if (key) {
        const pane = { width: Math.max(240, width - sidebarRef.current - GAP), height };
        timer = setTimeout(() => localStorage.setItem(PANE_KEY + key, JSON.stringify(pane)), 300);
        return;
      }
      setSidebarWidth(width);
      // Só a largura expandida se guarda: o rail é um estado, não uma medida.
      if (width > RAIL_THRESHOLD) {
        timer = setTimeout(() => localStorage.setItem(WIDTH_KEY, String(width)), 300);
      }
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      clearTimeout(timer);
    };
  }, []);

  const togglePin = (): void => {
    const next = !pinned;
    localStorage.setItem(PIN_KEY, next ? '1' : '0');
    void setAlwaysOnTop(next);
    setPinned(next);
  };

  /** A janela é a sidebar, mais os cartões quando os há. */
  const applyWindowSize = async (width: number, pane: PaneSize | null): Promise<void> => {
    const current = await getWindowSize();
    if (!current) return;
    await setWindowSize({
      width: pane ? width + GAP + pane.width : width,
      height: pane ? Math.max(current.height, pane.height) : current.height,
    });
  };

  const paneFor = (key: string): PaneSize => {
    const module = nav.find((item) => item.key === key);
    return readPane(key) ?? module?.paneSize ?? { width: 640, height: 540 };
  };

  const showModule = (key: string, id?: string): void => {
    navigate({ view: key, focusId: id });
    setOpenKey(key);
    void applyWindowSize(sidebarWidth, paneFor(key));
  };

  /** Clicar no módulo aberto fecha-o — o mesmo gesto liga e desliga. */
  const toggleModule = (key: string): void => {
    if (openKey !== key) {
      showModule(key);
      return;
    }
    setOpenKey(null);
    void applyWindowSize(sidebarWidth, null);
  };

  // Encolher/expandir a sidebar encolhe a janela na mesma medida.
  const toggleRail = (): void => {
    const next = rail ? Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_SIDEBAR_WIDTH : RAIL_WIDTH;
    if (!rail) localStorage.setItem(WIDTH_KEY, String(sidebarWidth));
    setSidebarWidth(next);
    void applyWindowSize(next, openKey ? paneFor(openKey) : null);
  };

  const closeAndLogout = (): void => {
    setOpenKey(null);
    void applyWindowSize(sidebarWidth, null);
    void session.logout();
  };

  return (
    <div className="desk" style={{ ['--sidebar-w' as string]: `${sidebarWidth}px` }}>
      <PocketFrame>
        <PocketHeader
          me={me}
          pinned={pinned}
          rail={rail}
          onTogglePin={togglePin}
          onToggleRail={toggleRail}
          onOpenProfile={() => setProfileOpen(true)}
          onHide={() => void hideWindow()}
        />
        <PocketSearch onOpen={() => session.setPaletteOpen(true)} />
        <PocketMenu nav={nav} badgeFor={badgeFor} activeKey={openKey} onOpen={toggleModule} />
        <PocketFooter onSettings={() => setProfileOpen(true)} onLogout={closeAndLogout} />
      </PocketFrame>

      {entry && <ContentPane entry={entry} focusId={session.focus.id} />}

      <div
        className="desk-grip"
        onPointerDown={() => void startResizeDragging()}
        role="presentation"
        title="Redimensionar"
      />

      {session.paletteOpen && (
        <SearchPalette
          me={me}
          modules={session.modules}
          onNavigate={(target) => showModule(target.view, target.focusId)}
          onClose={() => session.setPaletteOpen(false)}
        />
      )}
      {profileOpen && (
        <ProfileView me={me} onClose={() => setProfileOpen(false)} onUpdated={session.refreshMe} />
      )}
    </div>
  );
}
