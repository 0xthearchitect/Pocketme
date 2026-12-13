import { Blocks, ChartColumn, FolderOpen, Gamepad2, MessageSquare, ShieldCheck, Users } from 'lucide-react';
import { api } from './api';
import { registerModule, type NavSubItem } from './registry';
import { requestNavigate } from './shell/navigation';
import { ChatView } from './views/ChatView';
import { DashboardView } from './views/DashboardView';
import { FilesView } from './views/FilesView';
import { GameStationView } from './views/GameStationView';
import { SecurityView } from './views/SecurityView';
import { ServicesView } from './views/ServicesView';
import { UsersView } from './views/UsersView';

/**
 * Registers the core repository's modules: platform (users) plus domain
 * Personal (chat, files). Called by the entrypoint before mounting.
 * Business overlays register theirs with order >= 100.
 */
export function registerPersonalModules(): void {
  // Only the admin sees it: it shows machine telemetry (CPU, disk, network
  // interfaces), which belongs to whoever administers the server. Opening it to
  // another role needs only a migration granting 'dashboard:read'.
  registerModule({
    key: 'dashboard', label: 'Dashboard', icon: ChartColumn, module: 'core', core: true,
    permission: 'dashboard:read', order: 5, rendersOwnCards: true,
    paneSize: { width: 760, height: 580 }, render: () => <DashboardView />,
  });
  registerModule({
    key: 'chat', label: 'Chat', icon: MessageSquare, module: 'chat',
    // The channel info panel isn't counted here: ChatView grows the window when
    // it opens and shrinks it on close (see INFO_PANEL_DELTA), so this size is
    // only that of the base layout: channels plus conversation.
    permission: 'chat:read', order: 10, rendersOwnCards: true, paneSize: { width: 560, height: 620 },
    render: (id) => <ChatView focusId={id} />,
  });
  registerModule({
    key: 'files', label: 'Files', icon: FolderOpen, module: 'files',
    // The properties sidebar adds width to the window, just like the
    // info do chat — ver PROPS_PANEL_DELTA em FilesView.tsx.
    permission: 'files:read', order: 40, rendersOwnCards: true,
    paneSize: { width: 760, height: 620 },
    render: () => <FilesView />,
  });
  // Services: the app centre, an app store for the server. The only expandable
  // module: the sidebar chevron marks that it can add pages as you install apps.
  // A wide, tabbed view that draws its own cards.
  registerModule({
    key: 'services', label: 'Services', icon: Blocks, module: 'services',
    permission: 'services:read', order: 50, rendersOwnCards: true, expandable: true,
    paneSize: { width: 880, height: 660 },
    // Accordion sub-items: installed apps first, opening their detail page.
    loadSubItems: loadServiceSubItems,
    render: (id) => <ServicesView focusId={id} />,
  });
  // Game Station: a gaming hub, a separate section gathering the game servers
  // installed from the store and giving them dedicated control — start and stop,
  // the address to paste into the game, world, players and password. It installs
  // nothing; that's Services. Always present, gated on services:read.
  registerModule({
    key: 'game-station', label: 'Game Station', icon: Gamepad2, module: 'core', core: true,
    permission: 'services:read', order: 55, rendersOwnCards: true,
    paneSize: { width: 820, height: 660 },
    render: () => <GameStationView />,
  });
  // Platform: security (access, limits, sessions, audit). Only for security:read
  // holders. A wide, tabbed view that draws its own cards and never resizes the
  // window for sub-panels.
  registerModule({
    key: 'security', label: 'Security', icon: ShieldCheck, module: 'core', core: true,
    permission: 'security:read', order: 85, rendersOwnCards: true,
    paneSize: { width: 860, height: 640 },
    render: () => <SecurityView />,
  });
  // Platform: user management, present in every edition.
  registerModule({
    key: 'users', label: 'Users', icon: Users, module: 'core', core: true,
    permission: 'users:read', order: 90, paneSize: { width: 720, height: 520 },
    render: () => <UsersView />,
  });
}

interface InstalledLite {
  id: string;
  slug: string;
  name: string;
  status: string;
}

/** Sidebar accordion sub-items for Services: installed instances only. The
 *  store catalogue lives in the Store view, not here. */
async function loadServiceSubItems(): Promise<NavSubItem[]> {
  const installed = await api<InstalledLite[]>('GET', '/services');
  return installed.map((s) => ({
    id: s.id,
    label: s.name,
    slug: s.slug,
    status: s.status,
    onSelect: () => requestNavigate({ view: 'services', focusId: s.id }),
  }));
}
