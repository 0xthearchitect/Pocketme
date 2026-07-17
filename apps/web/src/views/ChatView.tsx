import {
  Check,
  Hash,
  Info,
  Pencil,
  Plus,
  SendHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { api, can, type Me } from '../api';
import { avatarFace } from '../avatar';
import { getWindowSize, setWindowSize } from '../desktop/tauri';
import { usePresence } from '../usePresence';
import { realtime } from '../ws';

/** Tem de casar com o gap de .chat em views.css — é o espaço que o painel
    de info soma à janela, não só a sua própria largura. */
const INFO_PANEL_DELTA = 220 + 14;

/** Cresce ou encolhe a janela real ao abrir/fechar o painel de info — a
    mesma mecânica que o PocketShell usa para todos os outros painéis, só
    que despoletada por dentro do módulo, não pelo shell. */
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
}

interface Member {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string | null;
  avatar_image: string | null;
}

/** Mensagens seguidas do mesmo autor ficam no mesmo grupo, sem repetir o
    cabeçalho — até este intervalo. Passado isso, é uma retoma, não uma continuação. */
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

/** Mensagens cruas → dias e grupos por autor, para o JSX só percorrer uma lista. */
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
  onStartEdit,
  onCancelEdit,
  onSave,
  onDelete,
}: {
  message: Message;
  mine: boolean;
  canModerate: boolean;
  editing: boolean;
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
    return (
      <div className="msg-bubble editing">
        <input
          className="input"
          value={draft}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <button type="button" className="btn ghost icon" aria-label="Save" onClick={submit}>
          <Check size={14} />
        </button>
        <button type="button" className="btn ghost icon" aria-label="Cancel" onClick={onCancelEdit}>
          <X size={14} />
        </button>
      </div>
    );
  }

  return (
    <div className="msg-bubble">
      <span className="msg-text">{message.content}</span>
      {message.updated_at !== message.created_at && <span className="msg-edited">(edited)</span>}
      {(mine || canModerate) && (
        <span className="msg-actions">
          {mine && (
            <button type="button" className="btn ghost icon" aria-label="Edit" onClick={onStartEdit}>
              <Pencil size={12} />
            </button>
          )}
          <button type="button" className="btn ghost icon danger" aria-label="Delete" onClick={onDelete}>
            <Trash2 size={12} />
          </button>
        </span>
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
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [infoOpen, setInfoOpen] = useState(false);
  const [topicDraft, setTopicDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const online = usePresence();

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
    // O painel de info não fecha ao trocar de canal: o tópico e os membros
    // já se atualizam sozinhos (efeitos abaixo) para refletir o novo canal.
    void api<Message[]>('GET', `/chat/channels/${selected.id}/messages?limit=100`).then(setMessages);
    void api<Member[]>('GET', `/chat/channels/${selected.id}/members`).then(setMembers);
  }, [selected?.id]);

  useEffect(() => {
    if (selected) setTopicDraft(selected.topic);
  }, [selected]);

  useEffect(
    () =>
      realtime.on((event) => {
        if (event.type === 'chat.message') {
          const message = event.data as unknown as Message;
          if (message.channel_id !== selected?.id) return;
          setMessages((current) =>
            current.some((m) => m.id === message.id) ? current : [...current, message],
          );
        }
        if (event.type === 'chat.message.updated') {
          const message = event.data as unknown as Message;
          setMessages((current) => current.map((m) => (m.id === message.id ? message : m)));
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
    [selected?.id],
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  const send = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!selected || !draft.trim()) return;
    const content = draft;
    setDraft('');
    try {
      await api('POST', `/chat/channels/${selected.id}/messages`, { content });
    } catch (err) {
      setError((err as Error).message);
      setDraft(content);
    }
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

  // Uma só permissão para tudo o que é estrutura do chat (criar/editar
  // tópico/apagar canais, moderar mensagens de outros) — chat:write é só
  // para falar. O admin passa por aqui na mesma: can() aceita '*'.
  const manage = me ? can(me, 'chat:manage') : false;

  return (
    <div className="chat">
      <div className="chat-channels">
        <div className="row" style={{ justifyContent: 'space-between', paddingBottom: 8 }}>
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
            className={`nav-item ${channel.id === selected?.id ? 'active' : ''}`}
            onClick={() => setSelected(channel)}
          >
            <Hash size={15} aria-hidden />
            <span>{channel.name}</span>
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
          <form className="chat-compose" onSubmit={(event) => void send(event)}>
            <input
              className="input"
              placeholder={`Message #${selected.name}`}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              aria-label="Write message"
            />
            <button type="submit" className="btn primary icon" aria-label="Send" disabled={!draft.trim()}>
              <SendHorizontal size={16} />
            </button>
          </form>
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
