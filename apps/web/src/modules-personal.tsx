import { CheckSquare, MessageSquare, Notebook } from 'lucide-react';
import { registerModule } from './registry';
import { ChatView } from './views/ChatView';
import { TasksView } from './views/TasksView';
import { WikiView } from './views/WikiView';

/**
 * Regista os módulos do núcleo open-source (Atlas Personal). Chamado pelo
 * entrypoint antes de montar a app. Overlays (business) fazem o mesmo com os
 * seus módulos, com order >= 100.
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
}
