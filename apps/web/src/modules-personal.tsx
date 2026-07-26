import { FolderOpen, Gamepad2, LayoutDashboard, LayoutGrid, MessageSquare, ShieldCheck, Users } from 'lucide-react';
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
 * Regista os módulos do repositório core: plataforma (utilizadores) + domínio
 * Personal (chat, ficheiros). Chamado pelo entrypoint antes de montar.
 * Overlays (business) registam os seus com order >= 100.
 */
export function registerPersonalModules(): void {
  // Só o admin (permissão '*') o vê: mostra telemetria da máquina (CPU, disco,
  // interfaces de rede), que é território de quem administra o servidor. Para o
  // abrir a outro papel basta uma migração que lhe conceda 'dashboard:read'.
  registerModule({
    key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, module: 'core', core: true,
    permission: 'dashboard:read', order: 5, rendersOwnCards: true,
    paneSize: { width: 760, height: 580 }, render: () => <DashboardView />,
  });
  registerModule({
    key: 'chat', label: 'Chat', icon: MessageSquare, module: 'chat',
    // O painel de info do canal (tópico, membros) não entra nesta conta: o
    // próprio ChatView cresce a janela quando o abre e encolhe-a ao fechar
    // (ver INFO_PANEL_DELTA em ChatView.tsx) — este tamanho é só o de
    // sempre, canais + conversa.
    permission: 'chat:read', order: 10, paneSize: { width: 560, height: 620 },
    render: (id) => <ChatView focusId={id} />,
  });
  registerModule({
    key: 'files', label: 'Files', icon: FolderOpen, module: 'files',
    // A sidebar de propriedades soma largura à janela, tal como o painel de
    // info do chat — ver PROPS_PANEL_DELTA em FilesView.tsx.
    permission: 'files:read', order: 40, rendersOwnCards: true,
    paneSize: { width: 760, height: 620 },
    render: () => <FilesView />,
  });
  // Services: o centro de aplicações — uma App Store para o servidor. É o
  // único módulo expansível (expandable): a setinha na sidebar assinala que
  // pode acrescentar páginas à medida que instalas apps. Vista larga com abas
  // (Store/Installed/Updates/Categories/Runtime), desenha os próprios cartões.
  registerModule({
    key: 'services', label: 'Services', icon: LayoutGrid, module: 'services',
    permission: 'services:read', order: 50, rendersOwnCards: true, expandable: true,
    paneSize: { width: 880, height: 660 },
    // Sub-itens do acordeão: instaladas primeiro (clicar abre a ficha), depois
    // as disponíveis do catálogo (clicar abre a loja para instalar).
    loadSubItems: loadServiceSubItems,
    render: (id) => <ServicesView focusId={id} />,
  });
  // Game Station: o "Gaming Hub" — uma secção à parte que agrega os servidores
  // de jogo instalados pela loja (apps network:'game', hoje o Terraria) e dá-lhes
  // controlo dedicado (ligar/desligar, endereço para colar no jogo, mundo,
  // jogadores, palavra-passe). Não instala nada — isso é o Services. Sempre
  // presente (core), gated por services:read; desenha os próprios cartões.
  registerModule({
    key: 'game-station', label: 'Game Station', icon: Gamepad2, module: 'core', core: true,
    permission: 'services:read', order: 55, rendersOwnCards: true,
    paneSize: { width: 820, height: 660 },
    render: () => <GameStationView />,
  });
  // Plataforma: segurança (acesso, limites, sessões, auditoria). Só quem tem
  // security:read (admin pelo '*', moderator em leitura — ver migração 0010).
  // Vista larga com abas: desenha os próprios cartões e não redimensiona a
  // janela por sub-painéis.
  registerModule({
    key: 'security', label: 'Security', icon: ShieldCheck, module: 'core', core: true,
    permission: 'security:read', order: 85, rendersOwnCards: true,
    paneSize: { width: 860, height: 640 },
    render: () => <SecurityView />,
  });
  // Plataforma: gestão de utilizadores (present em todas as edições).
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

/** Sub-itens do acordeão do Services na sidebar: só as instâncias instaladas —
 *  o catálogo da loja (apps por instalar) vive só na vista Store, não aqui. */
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
