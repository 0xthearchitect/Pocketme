import { useEffect, useRef, useState } from 'react';
import type { Me } from '../api';
import { SearchBody } from '../components/SearchPalette';
import {
  getWindowSize,
  hideWindow,
  isTauri,
  setAlwaysOnTop,
  setWindowSize,
  startResizeDragging,
} from '../desktop/tauri';
import { ProfileBody } from '../views/ProfileView';
import { SettingsView } from '../views/SettingsView';
import { ContentPane } from './desk/ContentPane';
import { DeskCard } from './desk/DeskCard';
import { WelcomePane } from './desk/WelcomePane';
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
/** Bumped when a bug corrupted stored widths and they need a one-off clear. v1:
 * a panel's transient resize was saved as the module's width, so the module
 * reopened stretched with a dead strip. */
const PANE_RESET_KEY = 'pocketme_pane_reset_v1';

/** Clears stored pane widths once, wiping values inflated by earlier versions.
 * Runs before any paneFor() reads them. */
function resetStalePanes(): void {
  if (localStorage.getItem(PANE_RESET_KEY)) return;
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PANE_KEY)) localStorage.removeItem(key);
  }
  localStorage.setItem(PANE_RESET_KEY, '1');
}
resetStalePanes();

/** Sidebar width in rail mode. */
const RAIL_WIDTH = 72;
/** Below this there's no room for text and the panel becomes an icon rail.
    Must match the container query in shell-pocket.css. */
const RAIL_THRESHOLD = 192;
const DEFAULT_SIDEBAR_WIDTH = 360;
/** Gap between the sidebar and the cards. */
const GAP = 12;

interface PaneSize {
  width: number;
  height: number;
}

/**
 * The shell's own panes. They aren't modules — they don't come from the registry
 * and don't depend on edition or permissions — but they open in the same place
 * and in the same card, so search and settings don't cover the sidebar they came
 * from.
 *
 * Profile and settings are distinct things and so distinct panes: the profile is
 * who you are and opens from the avatar; settings are the client and its access,
 * and open from the footer button.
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
 * Desktop client shell: the compact widget that lives in the tray and, beside
 * it, the open module's cards
 * (pocketme_content_dashboard.png).
 *
 * The sidebar and the cards are the *same* window, which is what keeps them
 * together. Two windows wouldn't do: on Wayland an application can neither know
 * nor set its own window positions, so it could never keep them joined. The
 * window is just the sidebar with no module open, and grows rightwards
 * when one opens.
 */
export function PocketShell({ session, me }: { session: AtlasSession; me: Me }): JSX.Element {
  const { nav, navigate, badgeFor } = session;
  const [pinned, setPinned] = useState(localStorage.getItem(PIN_KEY) === '1');
  /** The pane visible beside it; null when only the sidebar shows. */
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
  /** Only a real resize (dragging the grip) is stored. A view can grow the
   * window by itself — Files' properties panel, Chat's info panel — and that
   * transient size is *not* a user choice: saved, the module would reopen
   * stretched with
   * a dead strip where the panel used to be. See desk-grip / PocketFrame. */
  const draggingRef = useRef(false);

  // Always-on-top belongs to the system, not the DOM: reapply on each start.
  useEffect(() => {
    if (pinned) void setAlwaysOnTop(true);
  }, [pinned]);

  // The window size persisted across restarts may include an open module's
  // width; at startup there's only the sidebar, so its width is restored.
  useEffect(() => {
    void (async () => {
      const current = await getWindowSize();
      if (current) await setWindowSize({ width: sidebarRef.current, height: current.height });
    })();
  }, []);

  /**
   * The grip resizes the window, and what it stretches depends on what's open:
   * the cards with a module in view, otherwise the sidebar itself. The window
   * has no decorations, so innerWidth is the window's width.
   */
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onResize = (): void => {
      // In a browser the window is the page, not the shell: resizing the tab
      // says nothing about how wide the sidebar should be, and taking it as the
      // sidebar's width silently undid the rail whenever the window moved.
      if (!isTauri()) return;
      const width = window.innerWidth;
      const height = window.innerHeight;
      const key = openRef.current;
      clearTimeout(timer);
      if (key) {
        // With no user drag, this resize came from a view stretching itself
        // for a panel, so it isn't the module's width and isn't stored.
        if (!draggingRef.current) return;
        const pane = { width: Math.max(240, width - sidebarRef.current - GAP), height };
        timer = setTimeout(() => localStorage.setItem(PANE_KEY + key, JSON.stringify(pane)), 300);
        return;
      }
      setSidebarWidth(width);
      // Only the expanded width is stored: the rail is a state, not a measure.
      if (draggingRef.current && width > RAIL_THRESHOLD) {
        timer = setTimeout(() => localStorage.setItem(WIDTH_KEY, String(width)), 300);
      }
    };
    const stopDragging = (): void => {
      draggingRef.current = false;
    };
    window.addEventListener('resize', onResize);
    // The grip hands control to the OS, and pointerup may never come back here,
    // so blur acts as a net while the OS holds the mouse.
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

  /** The window is the sidebar, plus the cards when there are any. */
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

  /** Opens a pane: module, search or profile — all take the same place. */
  const openPane = (key: string, id?: string): void => {
    if (!SHELL_PANES[key]) navigate({ view: key, focusId: id });
    setOpenKey(key);
    void applyWindowSize(sidebarWidth, paneFor(key));
  };

  /** Clicking the open pane closes it — one gesture toggles both ways. */
  const togglePane = (key: string): void => (openKey === key ? closePane() : openPane(key));

  // Navigation requests from inside a view, such as the dashboard's services
  // card opening the Services app at that service. openPane changes on
  // every render, so a ref keeps the once-registered listener on the current one.
  const openPaneRef = useRef(openPane);
  openPaneRef.current = openPane;
  useEffect(() => onNavigateRequest((req) => openPaneRef.current(req.view, req.focusId)), []);

  useSearchShortcut(
    () => openPane(SEARCH_KEY),
    () => {
      if (openKey === SEARCH_KEY) closePane();
    },
  );

  // Collapsing or expanding the sidebar resizes the window by the same amount.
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
    // data-rail carries the collapsed state to CSS. On the desktop the width
    // alone says it, since the sidebar *is* the window; in a browser the column
    // is sized by the page (shell-web.css), so without this the collapse button
    // changed a number nothing was reading and appeared to do nothing.
    <div
      className="desk"
      data-rail={rail}
      style={{ ['--sidebar-w' as string]: `${sidebarWidth}px` }}
    >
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

      {/* Nothing open. On the desktop that means the window is just the sidebar
          and there is no space to fill; in a browser it's half the page. */}
      {!entry && !shellPane && !isTauri() && <WelcomePane nav={nav} onOpen={openPane} />}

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
