import {
  Check,
  ChevronDown,
  Copy,
  Hash,
  Info,
  Megaphone,
  Pencil,
  Plus,
  Reply,
  SendHorizontal,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { api, can, type Me } from '../api';
import { avatarFace } from '../avatar';
import { getWindowSize, setWindowSize } from '../desktop/tauri';
import { usePresence } from '../usePresence';
import { realtime } from '../ws';

/** Must match .chat's gap in views.css — this is the space the info panel adds
    to the window, not just its own width. */
const INFO_PANEL_DELTA = 220 + 14;

/** Grows or shrinks the real window when the info panel opens or closes —
    the same mechanism PocketShell uses for every other panel, only triggered
    from inside the module rather than by the shell. */
async function growWindow(delta: number): Promise<void> {
  const size = await getWindowSize();
  if (!size) return;
  await setWindowSize({ width: Math.max(240, size.width + delta), height: size.height });
}

interface Channel {
  id: string;
  name: string;
  topic: string;
  created_by: string;
  unread?: number;
}

interface Message {
  id: string;
  channel_id?: string;
  author_id: string;
  author: string;
  display_name: string;
  avatar_color: string | null;
  avatar_image: string | null;
  content: string;
  created_at: string;
  updated_at: string;
  reply_to?: string | null;
  reply_to_author?: string | null;
  reply_to_content?: string | null;
  reply_to_username?: string | null;
  starred?: number;
}

interface Member {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string | null;
  avatar_image: string | null;
}

/** An `@` autocomplete candidate: a person, or a broadcast to everyone. */
type MentionOption =
  | { kind: 'member'; member: Member }
  | { kind: 'broadcast'; token: string; name: string; hint: string };

/** Consecutive messages from the same author share a group, without repeating
    the header — up to this interval. Past it, it's a resumption, not a continuation. */
const GROUP_GAP_MS = 5 * 60 * 1000;

const time = (iso: string): string =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

const dayLabel = (iso: string): string => {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString();
  if (sameDay(date, today)) return 'Today';
  if (sameDay(date, yesterday)) return 'Yesterday';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
};

type Item =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'group'; key: string; first: Message; messages: Message[] };

/** Raw messages into days and author groups, so the JSX walks one list. */
function toItems(messages: Message[]): Item[] {
  const items: Item[] = [];
  let lastDay = '';
  let group: Message[] | null = null;

  for (const message of messages) {
    const day = new Date(message.created_at).toDateString();
    if (day !== lastDay) {
      items.push({ kind: 'day', key: `day:${day}`, label: dayLabel(message.created_at) });
      lastDay = day;
      group = null;
    }
    const prev = group?.[group.length - 1];
    const continues =
      prev &&
      prev.author_id === message.author_id &&
      new Date(message.created_at).getTime() - new Date(prev.created_at).getTime() < GROUP_GAP_MS;
    if (continues && group) {
      group.push(message);
    } else {
      group = [message];
      items.push({ kind: 'group', key: `group:${message.id}`, first: message, messages: group });
    }
  }
  return items;
}

/** A username's charset. A mention in the text is `@` followed by this; only
    those pointing at someone the client knows are highlighted. */
const MENTION_RE = /@([a-z0-9_.-]+)/gi;

/** Broadcast mentions call the whole channel rather than a person. Highlighted
    separately, since they aren't members, and notified as a mention of you. */
const BROADCAST_MENTIONS = new Set(['channel', 'here', 'everyone']);

/** Fixed autocomplete options that call everyone, listed before members. */
const BROADCASTS: { token: string; name: string; hint: string; match: string[] }[] = [
  { token: 'channel', name: '@channel', hint: 'Notify everyone in this channel', match: ['channel', 'everyone', 'all'] },
  { token: 'here', name: '@here', hint: 'Notify who is online', match: ['here', 'online'] },
];

/** Raw content into text with known members' `@username` highlighted. Mentions
    are stored as plain text in the message — the backend knows nothing of them —
    and gain their colour here, at render time, with the one pointing at you
    standing out further. */
function renderContent(
  content: string,
  mentionable: Map<string, Member>,
  myUsername?: string,
): ReactNode {
  const parts: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const match of content.matchAll(MENTION_RE)) {
    const uname = (match[1] ?? '').toLowerCase();
    const member = mentionable.get(uname);
    const broadcast = BROADCAST_MENTIONS.has(uname);
    if (!member && !broadcast) continue; // `@something` that's nobody: plain text
    const at = match.index;
    if (at > last) parts.push(content.slice(last, at));
    const me = !broadcast && uname === myUsername;
    parts.push(
      <span key={key++} className={`mention ${broadcast ? 'broadcast' : ''} ${me ? 'me' : ''}`}>
        @{broadcast ? uname : member!.username}
      </span>,
    );
    last = at + match[0].length;
  }
  if (last < content.length) parts.push(content.slice(last));
  return parts.length ? parts : content;
}

function GroupAvatar({ message }: { message: Message }): JSX.Element {
  const face = avatarFace(message.display_name, message.avatar_color, message.avatar_image);
  return (
    <span className="msg-avatar" style={face.style}>
      {face.initials}
    </span>
  );
}

function MessageBubble({
  message,
  mine,
  canModerate,
  editing,
  mentionable,
  myUsername,
  menuOpen,
  onOpenMenu,
  onCloseMenu,
  onReply,
  onCopy,
  onToggleStar,
  onJumpTo,
  onStartEdit,
  onCancelEdit,
  onSave,
  onDelete,
}: {
  message: Message;
  mine: boolean;
  canModerate: boolean;
  editing: boolean;
  mentionable: Map<string, Member>;
  myUsername: string | undefined;
  menuOpen: boolean;
  onOpenMenu: () => void;
  onCloseMenu: () => void;
  onReply: () => void;
  onCopy: () => void;
  onToggleStar: () => void;
  onJumpTo: (id: string) => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSave: (content: string) => void;
  onDelete: () => void;
}): JSX.Element {
  const [draft, setDraft] = useState(message.content);

  useEffect(() => {
    if (editing) setDraft(message.content);
  }, [editing, message.content]);

  const submit = (): void => {
    const trimmed = draft.trim();
    if (trimmed && trimmed !== message.content) onSave(trimmed);
    else onCancelEdit();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') submit();
    if (event.key === 'Escape') onCancelEdit();
  };

  if (editing) {
    // Deliberately outside .msg-bubble, so it doesn't inherit your own bubbles'
    // accent background and stays a clean editing box.
    return (
      <div className="msg-edit">
        <input
          className="input"
          value={draft}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="msg-edit-actions">
          <span className="msg-edit-hint">Enter to save · Esc to cancel</span>
          <button type="button" className="btn ghost sm" onClick={onCancelEdit}>
            Cancel
          </button>
          <button type="button" className="btn primary sm" onClick={submit}>
            <Check size={14} /> Save
          </button>
        </div>
      </div>
    );
  }

  // Each menu item runs its action and closes at once: the menu is single-use.
  const run = (action: () => void) => (): void => {
    action();
    onCloseMenu();
  };

  return (
    <div className="msg-bubble" id={`msg-${message.id}`}>
      {message.reply_to && (
        <button
          type="button"
          className="msg-quote"
          onClick={() => onJumpTo(message.reply_to!)}
          title="Go to the replied message"
        >
          <span className="msg-quote-author">{message.reply_to_author ?? 'Someone'}</span>
          <span className="msg-quote-text">{message.reply_to_content ?? 'Message deleted'}</span>
        </button>
      )}
      <span className="msg-text">{renderContent(message.content, mentionable, myUsername)}</span>
      {message.starred ? <Star size={11} className="msg-star" fill="currentColor" aria-label="Starred" /> : null}
      {message.updated_at !== message.created_at && <span className="msg-edited">(edited)</span>}

      <span className={`msg-tools ${menuOpen ? 'open' : ''}`}>
        <button
          type="button"
          className="msg-menu-trigger"
          aria-label="Message options"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => (menuOpen ? onCloseMenu() : onOpenMenu())}
        >
          <ChevronDown size={15} />
        </button>
      </span>
      {/* Deliberately outside .msg-tools, so the menu positions against the
          bubble rather than the trigger's small box, and opens inwards. */}
      {menuOpen && (
        <div className="msg-menu" role="menu">
          <button type="button" role="menuitem" onClick={run(onReply)}>
            <Reply size={14} /> Reply
          </button>
          <button type="button" role="menuitem" onClick={run(onCopy)}>
            <Copy size={14} /> Copy
          </button>
          <button type="button" role="menuitem" onClick={run(onToggleStar)}>
            <Star size={14} fill={message.starred ? 'currentColor' : 'none'} />
            {message.starred ? 'Remove star' : 'Star'}
          </button>
          {mine && (
            <button type="button" role="menuitem" onClick={run(onStartEdit)}>
              <Pencil size={14} /> Edit
            </button>
          )}
          {(mine || canModerate) && (
            <button type="button" role="menuitem" className="danger" onClick={run(onDelete)}>
              <Trash2 size={14} /> Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function ChatView({ focusId }: { focusId?: string | undefined }): JSX.Element {
  const [me, setMe] = useState<Me | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [selected, setSelected] = useState<Channel | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [draft, setDraft] = useState('');
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const composeRef = useRef<HTMLInputElement>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [infoOpen, setInfoOpen] = useState(false);
  const [topicDraft, setTopicDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const online = usePresence();

  // Closes a message's menu on an outside click, the same pattern as FilesView:
  // a global listener only while a menu is open, distinguishing "clicked the
  // menu or its trigger" from "clicked anywhere else".
  useEffect(() => {
    if (!menuFor) return;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as HTMLElement;
      if (!target.closest('.msg-menu, .msg-menu-trigger')) setMenuFor(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [menuFor]);

  // Who can be mentioned here is whoever has access, the already-loaded members.
  // Indexed by lowercase username so highlighting and autocomplete look at the
  // same place.
  const mentionable = useMemo(() => {
    const map = new Map<string, Member>();
    for (const member of members) map.set(member.username.toLowerCase(), member);
    return map;
  }, [members]);

  const myUsername = me?.username.toLowerCase();

  // Popup candidates: first the broadcasts matching the
  // texto, depois os membros. Poucos, para caber por cima da barra de escrita.
  const mentionCandidates = useMemo(() => {
    if (!mention) return [] as MentionOption[];
    const q = mention.query.toLowerCase();
    const broadcasts: MentionOption[] = BROADCASTS.filter(
      (b) => !q || b.match.some((m) => m.startsWith(q)),
    ).map((b) => ({ kind: 'broadcast', token: b.token, name: b.name, hint: b.hint }));
    const people: MentionOption[] = members
      .filter((m) => m.id !== me?.id) // no sense in calling yourself
      .filter((m) => !q || m.username.toLowerCase().includes(q) || m.display_name.toLowerCase().includes(q))
      .map((m) => ({ kind: 'member', member: m }));
    return [...broadcasts, ...people].slice(0, 8);
  }, [mention, members, me?.id]);

  useEffect(() => {
    void api<Me>('GET', '/auth/me').then(setMe);
  }, []);

  const loadChannels = async (): Promise<void> => {
    const list = await api<Channel[]>('GET', '/chat/channels');
    setChannels(list);
    setSelected((current) => {
      if (current && list.some((c) => c.id === current.id)) return current;
      return list.find((c) => c.id === focusId) ?? list[0] ?? null;
    });
  };

  useEffect(() => {
    void loadChannels();
  }, []);

  useEffect(() => {
    if (!selected) {
      setMessages([]);
      return;
    }
    // The info panel doesn't close when switching channels: the topic and
    // members update themselves to reflect the new one.
    void api<Message[]>('GET', `/chat/channels/${selected.id}/messages?limit=100`).then(setMessages);
    void api<Member[]>('GET', `/chat/channels/${selected.id}/members`).then(setMembers);
    markRead(selected.id); // opening a channel reads it: clears the badge here and on the server
    setMention(null);
    setMenuFor(null);
    setReplyTo(null);
  }, [selected?.id]);

  useEffect(() => {
    if (selected) setTopicDraft(selected.topic);
  }, [selected]);

  useEffect(
    () =>
      realtime.on((event) => {
        if (event.type === 'chat.message') {
          const message = event.data as unknown as Message;
          if (message.channel_id === selected?.id) {
            setMessages((current) =>
              current.some((m) => m.id === message.id) ? current : [...current, message],
            );
            markRead(message.channel_id!); // estou a olhar para ele: continua lido
          } else if (message.author_id !== me?.id) {
            // Arrived in another channel: add an unread (your own don't count).
            setChannels((current) =>
              current.map((c) =>
                c.id === message.channel_id ? { ...c, unread: (c.unread ?? 0) + 1 } : c,
              ),
            );
          }
        }
        if (event.type === 'chat.message.updated') {
          const message = event.data as unknown as Message;
          // The star is private and doesn't travel in the event (always 0), so
          // keep what this client already had; otherwise editing a message would
          // strip its
          // estrela na UI de quem a marcou.
          setMessages((current) =>
            current.map((m) => (m.id === message.id ? { ...message, starred: m.starred } : m)),
          );
        }
        if (event.type === 'chat.message.deleted') {
          const { id } = event.data as unknown as { id: string };
          setMessages((current) => current.filter((m) => m.id !== id));
        }
        if (event.type === 'chat.channel.updated') {
          const { id, topic } = event.data as unknown as { id: string; topic: string };
          setChannels((current) => current.map((c) => (c.id === id ? { ...c, topic } : c)));
          setSelected((current) => (current?.id === id ? { ...current, topic } : current));
        }
        if (event.type === 'chat.channel.deleted') {
          const { id } = event.data as unknown as { id: string };
          setChannels((current) => current.filter((c) => c.id !== id));
          setSelected((current) => (current?.id === id ? null : current));
        }
      }),
    [selected?.id, me?.id],
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  // Marcar um canal como lido: limpa o badge localmente e persiste a marca no
  // servidor (idempotente). Abrir o canal ou receber-lhe mensagem chama isto.
  const markRead = (id: string): void => {
    setChannels((current) => current.map((c) => (c.id === id ? { ...c, unread: 0 } : c)));
    void api('PUT', `/chat/channels/${id}/read`).catch(() => undefined);
  };

  // Detects the mention being typed: the nearest `@` before the cursor with no
  // spaces between. Only checked while typing, since moving the cursor with the
  // arrows navigates the popup rather than reopening it.
  const syncMention = (value: string, caret: number): void => {
    const before = value.slice(0, caret);
    const match = before.match(/(?:^|\s)@([a-z0-9_.-]*)$/i);
    if (!match) {
      setMention(null);
      return;
    }
    const query = match[1] ?? '';
    setMention({ start: caret - query.length - 1, query });
    setMentionIndex(0);
  };

  const onDraftChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const { value, selectionStart } = event.target;
    setDraft(value);
    syncMention(value, selectionStart ?? value.length);
  };

  // Aceita um candidato: troca o `@parcial` sob o cursor por `@alvo ` e volta a
  // placing the cursor right after it to keep typing. The target is the person's
  // username, or the broadcast token.
  const acceptMention = (option: MentionOption): void => {
    if (!mention) return;
    const caret = composeRef.current?.selectionStart ?? draft.length;
    const token = option.kind === 'member' ? option.member.username : option.token;
    const insert = `@${token} `;
    const next = draft.slice(0, mention.start) + insert + draft.slice(caret);
    setDraft(next);
    setMention(null);
    const pos = mention.start + insert.length;
    requestAnimationFrame(() => {
      const el = composeRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(pos, pos);
      }
    });
  };

  // Com o popup aberto, as setas/Enter/Tab conduzem-no em vez de mexerem no
  // text or send — hence preventDefault, or Enter would submit the form.
  const onComposeKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (!mention || mentionCandidates.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setMentionIndex((i) => (i + 1) % mentionCandidates.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setMentionIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      acceptMention(mentionCandidates[mentionIndex] ?? mentionCandidates[0]!);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setMention(null);
    }
  };

  const send = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!selected || !draft.trim()) return;
    const content = draft;
    const reply = replyTo;
    setDraft('');
    setMention(null);
    setReplyTo(null);
    try {
      await api('POST', `/chat/channels/${selected.id}/messages`, {
        content,
        ...(reply ? { reply_to: reply.id } : {}),
      });
    } catch (err) {
      setError((err as Error).message);
      setDraft(content);
      setReplyTo(reply);
    }
  };

  // Responder: guarda a mensagem citada e leva o cursor para a barra de escrita.
  const startReply = (message: Message): void => {
    setReplyTo(message);
    requestAnimationFrame(() => composeRef.current?.focus());
  };

  const copyMessage = (message: Message): void => {
    void navigator.clipboard?.writeText(message.content).catch(() => setError('Could not copy'));
  };

  // Star, optimistically: marks in the UI at once and calls the server, undoing
  // on failure.
  const toggleStar = async (message: Message): Promise<void> => {
    const next = message.starred ? 0 : 1;
    setMessages((current) => current.map((m) => (m.id === message.id ? { ...m, starred: next } : m)));
    try {
      await api(next ? 'PUT' : 'DELETE', `/chat/messages/${message.id}/star`);
    } catch (err) {
      setError((err as Error).message);
      setMessages((current) =>
        current.map((m) => (m.id === message.id ? { ...m, starred: message.starred } : m)),
      );
    }
  };

  // Jumps to the quoted message and flashes it, if still loaded on screen.
  const jumpTo = (id: string): void => {
    const el = document.getElementById(`msg-${id}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('msg-flash');
    setTimeout(() => el.classList.remove('msg-flash'), 1200);
  };

  const createChannel = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    try {
      await api('POST', '/chat/channels', { name: newName });
      setNewName('');
      setCreating(false);
      await loadChannels();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const saveEdit = async (id: string, content: string): Promise<void> => {
    setEditingId(null);
    try {
      await api('PATCH', `/chat/messages/${id}`, { content });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const deleteMessage = async (id: string): Promise<void> => {
    if (!confirm('Delete this message?')) return;
    try {
      await api('DELETE', `/chat/messages/${id}`);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const saveTopic = async (): Promise<void> => {
    if (!selected) return;
    try {
      await api('PATCH', `/chat/channels/${selected.id}`, { topic: topicDraft });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const deleteChannel = async (): Promise<void> => {
    if (!selected || !confirm(`Delete #${selected.name}? This cannot be undone.`)) return;
    try {
      await api('DELETE', `/chat/channels/${selected.id}`);
      closeInfo();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const openInfo = (): void => {
    setInfoOpen(true);
    void growWindow(INFO_PANEL_DELTA);
  };
  const closeInfo = (): void => {
    setInfoOpen(false);
    void growWindow(-INFO_PANEL_DELTA);
  };

  // One permission for everything structural in the chat — creating channels,
  // editing topics, deleting them, moderating others' messages. chat:write is
  // only
  // para falar. O admin passa por aqui na mesma: can() aceita '*'.
  const manage = me ? can(me, 'chat:manage') : false;

  return (
    <div className="chat">
      <div className="chat-channels">
        <div className="row chat-channels-head" style={{ justifyContent: 'space-between', paddingBottom: 8 }}>
          <strong>Channels</strong>
          {manage && (
            <button
              type="button"
              className="btn ghost icon"
              onClick={() => setCreating((v) => !v)}
              aria-label="Create channel"
            >
              <Plus size={16} />
            </button>
          )}
        </div>
        {creating && (
          <form onSubmit={(event) => void createChannel(event)}>
            <input
              className="input"
              placeholder="channel-name"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              pattern="[a-z0-9-]+"
              required
              autoFocus
            />
          </form>
        )}
        {channels.map((channel) => (
          <button
            key={channel.id}
            type="button"
            className={`nav-item chat-channel ${channel.id === selected?.id ? 'active' : ''} ${
              channel.unread ? 'unread' : ''
            }`}
            onClick={() => setSelected(channel)}
          >
            <Hash size={15} aria-hidden />
            <span>{channel.name}</span>
            {channel.unread ? (
              <span className="chat-unread-badge">{channel.unread > 99 ? '99+' : channel.unread}</span>
            ) : null}
          </button>
        ))}
        {channels.length === 0 && !creating && (
          <p className="empty-state">
            {manage ? 'No channels. Create the first one.' : 'No channels yet.'}
          </p>
        )}
      </div>

      <div className="chat-thread">
        {selected && (
          <div className="chat-thread-head">
            <div className="chat-thread-title">
              <Hash size={15} aria-hidden />
              <strong>{selected.name}</strong>
              {selected.topic && <span className="chat-topic">{selected.topic}</span>}
            </div>
            <button
              type="button"
              className={`btn ghost icon ${infoOpen ? 'active' : ''}`}
              aria-label="Channel info"
              onClick={() => (infoOpen ? closeInfo() : openInfo())}
            >
              <Info size={15} />
            </button>
          </div>
        )}

        <div className="chat-messages" role="log" aria-live="polite">
          {toItems(messages).map((item) =>
            item.kind === 'day' ? (
              <div key={item.key} className="chat-day-sep">
                <span>{item.label}</span>
              </div>
            ) : (
              <div key={item.key} className={`msg-group ${item.first.author_id === me?.id ? 'mine' : ''}`}>
                <GroupAvatar message={item.first} />
                <div className="msg-col">
                  <span className="msg-meta">
                    <strong>{item.first.display_name}</strong>
                    <span className="msg-time">{time(item.first.created_at)}</span>
                  </span>
                  {item.messages.map((message) => (
                    <MessageBubble
                      key={message.id}
                      message={message}
                      mine={message.author_id === me?.id}
                      canModerate={manage && message.author_id !== me?.id}
                      editing={editingId === message.id}
                      mentionable={mentionable}
                      myUsername={myUsername}
                      menuOpen={menuFor === message.id}
                      onOpenMenu={() => setMenuFor(message.id)}
                      onCloseMenu={() => setMenuFor(null)}
                      onReply={() => startReply(message)}
                      onCopy={() => copyMessage(message)}
                      onToggleStar={() => void toggleStar(message)}
                      onJumpTo={jumpTo}
                      onStartEdit={() => setEditingId(message.id)}
                      onCancelEdit={() => setEditingId(null)}
                      onSave={(content) => void saveEdit(message.id, content)}
                      onDelete={() => void deleteMessage(message.id)}
                    />
                  ))}
                </div>
              </div>
            ),
          )}
          {selected && messages.length === 0 && (
            <p className="empty-state">No messages in #{selected.name} yet.</p>
          )}
          <div ref={endRef} />
        </div>

        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}

        {selected && (
          <div className="chat-composer">
            {replyTo && (
              <div className="chat-reply-bar">
                <Reply size={15} aria-hidden />
                <div className="chat-reply-info">
                  <span className="chat-reply-author">Replying to {replyTo.display_name}</span>
                  <span className="chat-reply-text">{replyTo.content}</span>
                </div>
                <button
                  type="button"
                  className="btn ghost icon"
                  aria-label="Cancel reply"
                  onClick={() => setReplyTo(null)}
                >
                  <X size={14} />
                </button>
              </div>
            )}
            <form className="chat-compose" onSubmit={(event) => void send(event)}>
              {mention && mentionCandidates.length > 0 && (
              <ul className="chat-mentions" role="listbox" aria-label="Mention someone">
                {mentionCandidates.map((option, index) => {
                  const key = option.kind === 'member' ? option.member.id : option.token;
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={index === mentionIndex}
                        className={`chat-mention-item ${index === mentionIndex ? 'active' : ''}`}
                        // mousedown rather than click: preventDefault keeps focus (and the
                        // cursor) no input para o acceptMention o ler.
                        onMouseDown={(event) => {
                          event.preventDefault();
                          acceptMention(option);
                        }}
                        onMouseEnter={() => setMentionIndex(index)}
                      >
                        {option.kind === 'broadcast' ? (
                          <>
                            <span className="chat-mention-broadcast">
                              <Megaphone size={15} />
                            </span>
                            <span className="chat-mention-name">{option.name}</span>
                            <span className="chat-mention-user">{option.hint}</span>
                          </>
                        ) : (
                          <>
                            <span
                              className="user-chip-avatar"
                              style={avatarFace(
                                option.member.display_name,
                                option.member.avatar_color,
                                option.member.avatar_image,
                              ).style}
                            >
                              {avatarFace(
                                option.member.display_name,
                                option.member.avatar_color,
                                option.member.avatar_image,
                              ).initials}
                            </span>
                            <span className="chat-mention-name">{option.member.display_name}</span>
                            <span className="chat-mention-user">@{option.member.username}</span>
                          </>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <input
              ref={composeRef}
              className="input"
              placeholder={`Message #${selected.name}`}
              value={draft}
              onChange={onDraftChange}
              onKeyDown={onComposeKeyDown}
              aria-label="Write message"
            />
            <button type="submit" className="btn primary icon" aria-label="Send" disabled={!draft.trim()}>
              <SendHorizontal size={16} />
            </button>
            </form>
          </div>
        )}
      </div>

      {selected && infoOpen && (
        <div className="chat-info">
          <div className="chat-info-head">
            <h3>#{selected.name}</h3>
            <button
              type="button"
              className="btn ghost icon"
              aria-label="Close channel info"
              onClick={closeInfo}
            >
              <X size={15} />
            </button>
          </div>
          <label className="field">
            <span className="label-text">Topic</span>
            <input
              className="input"
              value={topicDraft}
              disabled={!manage}
              onChange={(event) => setTopicDraft(event.target.value)}
              onBlur={() => topicDraft !== selected.topic && void saveTopic()}
              onKeyDown={(event) => event.key === 'Enter' && (event.target as HTMLInputElement).blur()}
            />
          </label>

          <div className="chat-info-section">
            <span className="settings-hint">People with access</span>
            {members.map((member) => {
              const face = avatarFace(member.display_name, member.avatar_color, member.avatar_image);
              return (
                <span key={member.id} className="row chat-member">
                  <span className="user-chip-avatar" style={face.style}>
                    {face.initials}
                    <span className={`status-dot ${online.has(member.id) ? 'online' : ''}`} />
                  </span>
                  <span>{member.display_name}</span>
                </span>
              );
            })}
          </div>

          {manage && (
            <button type="button" className="btn danger" onClick={() => void deleteChannel()}>
              <Trash2 size={14} /> Delete channel
            </button>
          )}
        </div>
      )}
    </div>
  );
}
