import { CheckSquare, MessageSquare, Notebook, Users } from 'lucide-react';
import { registerModule } from './registry';
import { ChatView } from './views/ChatView';
import { TasksView } from './views/TasksView';
import { UsersView } from './views/UsersView';
import { WikiView } from './views/WikiView';

/**
 * Regista os módulos do repositório core: plataforma (utilizadores) + domínio
 * Personal (chat, tarefas, wiki). Chamado pelo entrypoint antes de montar.
 * Overlays (business) registam os seus com order >= 100.
 */
export function registerPersonalModules(): void {
  registerModule({
    key: 'chat', label: 'Chat', icon: MessageSquare, module: 'chat',
    permission: 'chat:read', order: 10, render: (id) => <ChatView focusId={id} />,
  });
  registerModule({
    key: 'tasks', label: 'Tarefas', icon: CheckSquare, module: 'tasks',
    permission: 'tasks:read', order: 20, render: () => <TasksView />,
  });
  registerModule({
    key: 'wiki', label: 'Wiki', icon: Notebook, module: 'wiki',
    permission: 'wiki:read', order: 30, render: (id) => <WikiView focusSlug={id} />,
  });
  // Plataforma: gestão de utilizadores (present em todas as edições).
  registerModule({
    key: 'users', label: 'Utilizadores', icon: Users, module: 'core', core: true,
    permission: 'users:read', order: 90, render: () => <UsersView />,
  });
}
