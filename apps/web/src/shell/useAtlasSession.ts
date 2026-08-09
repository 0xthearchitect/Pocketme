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

interface UploadedFile {
  id: string;
  name: string;
  owner_id: string;
}

interface DownloadedFile {
  id: string;
  name: string;
  owner_id: string | null;
  downloaded_by: string;
  downloaded_by_name: string;
}

/** A summary fits one line of a notification; a whole message doesn't. */
const PREVIEW_LENGTH = 120;
const preview = (text: string): string =>
  text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH)}…` : text;

/** Broadcasts call everyone; an @username calls one
    pessoa. Uma mensagem "menciona-me" se traz qualquer uma que me diga respeito. */
const MENTION_RE = /@([a-z0-9_.-]+)/gi;
const mentionsMe = (content: string, username?: string): boolean => {
  for (const match of content.matchAll(MENTION_RE)) {
    const token = (match[1] ?? '').toLowerCase();
    if (token === 'channel' || token === 'here' || token === 'everyone') return true;
    if (username && token === username) return true;
  }
  return false;
};

export interface Focus {
  view: string;
  id?: string;
  /** Changes on each navigation to remount the view, even for the same module. */
  nonce: number;
}

export interface AtlasSession {
  me: Me | null;
  modules: ModuleManifest[];
  edition: string;
  booting: boolean;
  connected: boolean;
  /** Visible modules: registered, active in this edition, and permitted. */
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
 * The whole session: identity, modules, realtime and navigation. The shells
 * handle presentation only and consume this.
 */
export function useAtlasSession(): AtlasSession {
  const [me, setMe] = useState<Me | null>(null);
  const [modules, setModules] = useState<ModuleManifest[]>([]);
  const [edition, setEdition] = useState('');
  const [focus, setFocus] = useState<Focus>({ view: 'chat', nonce: 0 });
  const [connected, setConnected] = useState(false);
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

  useEffect(
    () =>
      realtime.on((event) => {
        if (event.type === 'chat.message') {
          setChatUnread((count) => (focus.view === 'chat' ? 0 : count + 1));
          const message = event.data as unknown as ChatMessage;
          // The counter above only tracks whether the module is open; an OS
          // notification asks for more — the window must also actually be
          // focused, otherwise the
          // pocket escondido na bandeja nunca avisaria de nada.
          const looking = focus.view === 'chat' && document.hasFocus();
          if (!looking && message.author_id !== me?.id) {
            // Se a mensagem me menciona (a mim ou a @channel/@here), a
            // notification says so, which is more urgent than an ordinary one.
            const mentioned = mentionsMe(message.content, me?.username.toLowerCase());
            void notify(
              mentioned ? `${message.display_name} mentioned you` : message.display_name,
              preview(message.content),
            );
          }
        }
        if (event.type === 'files.file.created') {
          const file = event.data as unknown as UploadedFile;
          const looking = focus.view === 'files' && document.hasFocus();
          if (!looking && file.owner_id !== me?.id) {
            void notify('New file', file.name);
          }
        }
        if (event.type === 'files.file.downloaded') {
          const file = event.data as unknown as DownloadedFile;
          // Unlike an upload, a download leaves no trace in the
          // listagem — por isso notifica mesmo que a vista Files esteja
          // open, this is the only way the owner learns of it.
          if (file.owner_id === me?.id && file.downloaded_by !== me?.id) {
            void notify('File downloaded', `${file.downloaded_by_name} downloaded ${file.name}`);
          }
          // For the downloader: a "complete", most useful for a large folder
          // zipped server-side, which takes a moment to prepare — without it
          // there'd be no
          // havia nenhum sinal de que o download tinha mesmo terminado.
          if (file.downloaded_by === me?.id) {
            void notify('Download complete', file.name);
          }
        }
      }),
    [focus.view, me?.id],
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
    badgeFor: (key) => (key === 'chat' ? chatUnread : 0),
    refreshMe: () => void api<Me>('GET', '/auth/me').then(setMe),
    onLogin,
    logout,
  };
}
