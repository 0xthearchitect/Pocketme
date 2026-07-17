import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, can, getToken, setToken, type Me, type ModuleManifest } from '../api';
import type { SearchTarget } from '../components/SearchPalette';
import { notify, requestNotificationPermission } from '../desktop/tauri';
import { getModules, type NavEntry } from '../registry';
import { realtime } from '../ws';

interface ChatMessage {
  channel_id: string;
  author_id: string;
  display_name: string;
  content: string;
}

/** Um resumo cabe numa linha da notificação; a mensagem toda não. */
const PREVIEW_LENGTH = 120;
const preview = (text: string): string =>
  text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH)}…` : text;

export interface Focus {
  view: string;
  id?: string;
  /** Muda a cada navegação para remontar a vista, mesmo repetindo o módulo. */
  nonce: number;
}

export interface AtlasSession {
  me: Me | null;
  modules: ModuleManifest[];
  edition: string;
  booting: boolean;
  connected: boolean;
  /** Módulos visíveis: registados × ativos na edição × permitidos ao utilizador. */
  nav: NavEntry[];
  current: NavEntry | undefined;
  focus: Focus;
  navigate: (target: SearchTarget) => void;
  badgeFor: (key: string) => number;
  refreshMe: () => void;
  onLogin: () => Promise<void>;
  logout: () => Promise<void>;
}

/**
 * Toda a sessão do Atlas: identidade, módulos, tempo real e navegação.
 * Os shells (pocket e browser) só tratam de apresentação e consomem isto.
 */
export function useAtlasSession(): AtlasSession {
  const [me, setMe] = useState<Me | null>(null);
  const [modules, setModules] = useState<ModuleManifest[]>([]);
  const [edition, setEdition] = useState('');
  const [focus, setFocus] = useState<Focus>({ view: 'chat', nonce: 0 });
  const [connected, setConnected] = useState(false);
  const [tasksCount, setTasksCount] = useState(0);
  const [chatUnread, setChatUnread] = useState(0);
  const [booting, setBooting] = useState(Boolean(getToken()));

  const loadSession = useCallback(async () => {
    const [meData, modulesData, health] = await Promise.all([
      api<Me>('GET', '/auth/me'),
      api<ModuleManifest[]>('GET', '/modules'),
      api<{ edition: string }>('GET', '/health'),
    ]);
    setMe(meData);
    setModules(modulesData);
    setEdition(health.edition);
    realtime.start();
    void requestNotificationPermission();
  }, []);

  useEffect(() => {
    if (!getToken()) return;
    loadSession()
      .catch(() => setToken(null))
      .finally(() => setBooting(false));
  }, [loadSession]);

  useEffect(() => realtime.onStatus(setConnected), []);

  const nav = useMemo(() => {
    if (!me) return [];
    const active = new Set(modules.map((m) => m.name));
    return getModules().filter(
      (entry) => (entry.core || active.has(entry.module)) && can(me, entry.permission),
    );
  }, [me, modules]);

  useEffect(() => {
    if (nav.length > 0 && !nav.some((entry) => entry.key === focus.view)) {
      setFocus((f) => ({ view: nav[0]!.key, nonce: f.nonce + 1 }));
    }
  }, [nav, focus.view]);

  // Badge de tarefas abertas (todo+doing), atualizado em tempo real.
  const tasksVisible = nav.some((entry) => entry.key === 'tasks');
  const refreshTasksCount = useCallback(async () => {
    if (!tasksVisible) return;
    const tasks = await api<{ status: string }[]>('GET', '/tasks').catch(() => []);
    setTasksCount(tasks.filter((task) => task.status !== 'done').length);
  }, [tasksVisible]);

  useEffect(() => {
    void refreshTasksCount();
  }, [refreshTasksCount]);

  useEffect(
    () =>
      realtime.on((event) => {
        if (event.type === 'task.created' || event.type === 'task.updated') {
          void refreshTasksCount();
        }
        if (event.type === 'chat.message') {
          setChatUnread((count) => (focus.view === 'chat' ? 0 : count + 1));
          const message = event.data as unknown as ChatMessage;
          // O contador acima é só do módulo estar aberto; a notificação do SO
          // pede mais: a janela também tem de estar mesmo em foco, senão o
          // pocket escondido na bandeja nunca avisaria de nada.
          const looking = focus.view === 'chat' && document.hasFocus();
          if (!looking && message.author_id !== me?.id) {
            void notify(message.display_name, preview(message.content));
          }
        }
      }),
    [refreshTasksCount, focus.view, me?.id],
  );

  useEffect(() => {
    if (focus.view === 'chat') setChatUnread(0);
  }, [focus.view]);

  const navigate = (target: SearchTarget): void =>
    setFocus((f) => ({ view: target.view, id: target.focusId, nonce: f.nonce + 1 }));

  const logout = async (): Promise<void> => {
    await api('POST', '/auth/logout').catch(() => undefined);
    realtime.stop();
    setToken(null);
    setMe(null);
  };

  const onLogin = async (): Promise<void> => {
    setBooting(true);
    await loadSession().finally(() => setBooting(false));
  };

  return {
    me,
    modules,
    edition,
    booting,
    connected,
    nav,
    current: nav.find((entry) => entry.key === focus.view) ?? nav[0],
    focus,
    navigate,
    badgeFor: (key) => (key === 'tasks' ? tasksCount : key === 'chat' ? chatUnread : 0),
    refreshMe: () => void api<Me>('GET', '/auth/me').then(setMe),
    onLogin,
    logout,
  };
}
