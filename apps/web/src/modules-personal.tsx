import { CheckSquare, FolderOpen, LayoutDashboard, MessageSquare, Notebook, Users } from 'lucide-react';
import { registerModule } from './registry';
import { ChatView } from './views/ChatView';
import { DashboardView } from './views/DashboardView';
import { FilesView } from './views/FilesView';
import { TasksView } from './views/TasksView';
import { UsersView } from './views/UsersView';
import { WikiView } from './views/WikiView';

/**
 * Regista os módulos do repositório core: plataforma (utilizadores) + domínio
 * Personal (chat, tarefas, wiki). Chamado pelo entrypoint antes de montar.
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
    key: 'tasks', label: 'Tasks', icon: CheckSquare, module: 'tasks',
    permission: 'tasks:read', order: 20, paneSize: { width: 680, height: 560 },
    render: () => <TasksView />,
  });
  registerModule({
    key: 'wiki', label: 'Wiki', icon: Notebook, module: 'wiki',
    permission: 'wiki:read', order: 30, paneSize: { width: 720, height: 560 },
    render: (id) => <WikiView focusSlug={id} />,
  });
  registerModule({
    key: 'files', label: 'Files', icon: FolderOpen, module: 'files',
    // A sidebar de propriedades soma largura à janela, tal como o painel de
    // info do chat — ver PROPS_PANEL_DELTA em FilesView.tsx.
    permission: 'files:read', order: 40, rendersOwnCards: true,
    paneSize: { width: 760, height: 620 },
    render: () => <FilesView />,
  });
  // Plataforma: gestão de utilizadores (present em todas as edições).
  registerModule({
    key: 'users', label: 'Users', icon: Users, module: 'core', core: true,
    permission: 'users:read', order: 90, paneSize: { width: 720, height: 520 },
    render: () => <UsersView />,
  });
}
