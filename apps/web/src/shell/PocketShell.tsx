import { useEffect, useRef, useState } from 'react';
import type { Me } from '../api';
import { SearchBody } from '../components/SearchPalette';
import {
  getWindowSize,
  hideWindow,
  setAlwaysOnTop,
  setWindowSize,
  startResizeDragging,
} from '../desktop/tauri';
import { ProfileBody } from '../views/ProfileView';
import { SettingsView } from '../views/SettingsView';
import { ContentPane } from './desk/ContentPane';
import { DeskCard } from './desk/DeskCard';
import { PocketFooter } from './pocket/PocketFooter';
import { PocketFrame } from './pocket/PocketFrame';
import { PocketHeader } from './pocket/PocketHeader';
import { PocketMenu } from './pocket/PocketMenu';
import { PocketSearch } from './pocket/PocketSearch';
import { onNavigateRequest } from './navigation';
import type { AtlasSession } from './useAtlasSession';
import { useSearchShortcut } from './useSearchShortcut';

const PIN_KEY = 'pocketme_pocket_pin';
const WIDTH_KEY = 'pocketme_pocket_width';
const PANE_KEY = 'pocketme_pane_size_';
/** Sobe quando um bug corrompeu larguras guardadas e é preciso limpá-las uma
 * vez. v1: o resize transitório de um painel (props dos Files) ficava gravado
 * como a largura do módulo, reabrindo-o esticado com uma zona morta. */
const PANE_RESET_KEY = 'pocketme_pane_reset_v1';

/** Limpa uma só vez as larguras de painel guardadas, para apagar valores
 * inchados por versões anteriores. Corre antes de qualquer paneFor() os ler. */
function resetStalePanes(): void {
  if (localStorage.getItem(PANE_RESET_KEY)) return;
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PANE_KEY)) localStorage.removeItem(key);
  }
  localStorage.setItem(PANE_RESET_KEY, '1');
}
resetStalePanes();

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

/**
 * Painéis do próprio shell. Não são módulos — não vêm do registry nem dependem
 * de edição ou permissões — mas abrem no mesmo sítio e com o mesmo cartão, para
 * a pesquisa e as definições não taparem a sidebar de onde saíram.
 *
 * Perfil e definições são coisas distintas e por isso painéis distintos: o
 * perfil é quem tu és (nome, avatar, password) e sai do avatar; as definições
 * são o cliente e o acesso, e saem do botão do rodapé.
 */
const SEARCH_KEY = 'pocket:search';
const PROFILE_KEY = 'pocket:profile';
const SETTINGS_KEY = 'pocket:settings';

const SHELL_PANES: Record<string, { title: string; size: PaneSize }> = {
  [SEARCH_KEY]: { title: 'Search', size: { width: 420, height: 520 } },
  [PROFILE_KEY]: { title: 'My profile', size: { width: 440, height: 640 } },
  [SETTINGS_KEY]: { title: 'Settings', size: { width: 460, height: 560 } },
};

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
  /** Painel visível ao lado — null quando só se vê a sidebar. */
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(
    () => Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_SIDEBAR_WIDTH,
  );
  const rail = sidebarWidth <= RAIL_THRESHOLD;
  const entry = nav.find((module) => module.key === openKey);
  const shellPane = openKey ? SHELL_PANES[openKey] : undefined;

  const openRef = useRef(openKey);
  openRef.current = openKey;
  const sidebarRef = useRef(sidebarWidth);
  sidebarRef.current = sidebarWidth;
  /** Só um redimensionamento a sério (arrastar a pega) é que se guarda. Uma
   * vista pode crescer a janela por conta própria — o painel de propriedades
   * dos Files, o painel de info do Chat — e esse tamanho transitório NÃO é uma
   * escolha do utilizador: se fosse guardado, o módulo reabria já esticado com
   * uma zona morta onde o painel esteve. Ver desk-grip / PocketFrame. */
  const draggingRef = useRef(false);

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
        // Sem drag do utilizador, este resize veio de uma vista a esticar-se
        // para um painel — não é a largura do módulo, não se guarda.
        if (!draggingRef.current) return;
        const pane = { width: Math.max(240, width - sidebarRef.current - GAP), height };
        timer = setTimeout(() => localStorage.setItem(PANE_KEY + key, JSON.stringify(pane)), 300);
        return;
      }
      setSidebarWidth(width);
      // Só a largura expandida se guarda: o rail é um estado, não uma medida.
      if (draggingRef.current && width > RAIL_THRESHOLD) {
        timer = setTimeout(() => localStorage.setItem(WIDTH_KEY, String(width)), 300);
      }
    };
    const stopDragging = (): void => {
      draggingRef.current = false;
    };
    window.addEventListener('resize', onResize);
    // A pega passa o controlo ao SO (startResizeDragging); o pointerup pode não
    // voltar cá, por isso o blur serve de rede quando o SO fica com o rato.
    window.addEventListener('pointerup', stopDragging);
    window.addEventListener('blur', stopDragging);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointerup', stopDragging);
      window.removeEventListener('blur', stopDragging);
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
    return (
      readPane(key) ?? SHELL_PANES[key]?.size ?? module?.paneSize ?? { width: 640, height: 540 }
    );
  };

  const closePane = (): void => {
    setOpenKey(null);
    void applyWindowSize(sidebarWidth, null);
  };

  /** Abre um painel: módulo, pesquisa ou perfil — todos ocupam o mesmo lugar. */
  const openPane = (key: string, id?: string): void => {
    if (!SHELL_PANES[key]) navigate({ view: key, focusId: id });
    setOpenKey(key);
    void applyWindowSize(sidebarWidth, paneFor(key));
  };

  /** Clicar no painel aberto fecha-o — o mesmo gesto liga e desliga. */
  const togglePane = (key: string): void => (openKey === key ? closePane() : openPane(key));

  // Pedidos de navegação vindos de dentro de uma vista (ex.: cartão de serviços
  // do Dashboard → abrir a app Services na ficha do serviço). openPane muda a
  // cada render; um ref garante que o listener (registado uma vez) usa o atual.
  const openPaneRef = useRef(openPane);
  openPaneRef.current = openPane;
  useEffect(() => onNavigateRequest((req) => openPaneRef.current(req.view, req.focusId)), []);

  useSearchShortcut(
    () => openPane(SEARCH_KEY),
    () => {
      if (openKey === SEARCH_KEY) closePane();
    },
  );

  // Encolher/expandir a sidebar encolhe a janela na mesma medida.
  const toggleRail = (): void => {
    const next = rail ? Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_SIDEBAR_WIDTH : RAIL_WIDTH;
    if (!rail) localStorage.setItem(WIDTH_KEY, String(sidebarWidth));
    setSidebarWidth(next);
    void applyWindowSize(next, openKey ? paneFor(openKey) : null);
  };

  const closeAndLogout = (): void => {
    closePane();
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
          onOpenProfile={() => togglePane(PROFILE_KEY)}
          onHide={() => void hideWindow()}
        />
        <PocketSearch active={openKey === SEARCH_KEY} onOpen={() => togglePane(SEARCH_KEY)} />
        <PocketMenu nav={nav} badgeFor={badgeFor} activeKey={openKey} onOpen={togglePane} />
        <PocketFooter
          settingsActive={openKey === SETTINGS_KEY}
          onSettings={() => togglePane(SETTINGS_KEY)}
          onLogout={closeAndLogout}
        />
      </PocketFrame>

      {entry && <ContentPane entry={entry} focusId={session.focus.id} />}

      {shellPane && (
        <div className="desk-pane">
          <DeskCard title={shellPane.title} className="desk-card-full">
            {openKey === SEARCH_KEY && (
              <SearchBody
                me={me}
                modules={session.modules}
                onNavigate={(target) => openPane(target.view, target.focusId)}
              />
            )}
            {openKey === PROFILE_KEY && <ProfileBody me={me} onUpdated={session.refreshMe} />}
            {openKey === SETTINGS_KEY && <SettingsView me={me} />}
          </DeskCard>
        </div>
      )}

      <div
        className="desk-grip"
        onPointerDown={() => {
          draggingRef.current = true;
          void startResizeDragging();
        }}
        role="presentation"
        title="Resize"
      />
    </div>
  );
}
