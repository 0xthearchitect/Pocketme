import { CheckSquare, LayoutDashboard, MessageSquare, Notebook, Users } from 'lucide-react';
import { registerModule } from './registry';
import { ChatView } from './views/ChatView';
import { DashboardView } from './views/DashboardView';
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
    // Mais largo que os outros de propósito: canais + conversa + o painel de
    // informação do canal (tópico, membros) são três colunas lado a lado, e
    // este é o tamanho em que a janela abre — a mesma mecânica que redimensiona
    // para qualquer outro painel, não um caso especial do chat.
    key: 'chat', label: 'Chat', icon: MessageSquare, module: 'chat',
    permission: 'chat:read', order: 10, paneSize: { width: 780, height: 620 },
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
  // Plataforma: gestão de utilizadores (present em todas as edições).
  registerModule({
    key: 'users', label: 'Users', icon: Users, module: 'core', core: true,
    permission: 'users:read', order: 90, paneSize: { width: 720, height: 520 },
    render: () => <UsersView />,
  });
}
