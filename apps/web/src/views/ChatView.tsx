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

/** Um candidato do autocomplete de `@`: uma pessoa, ou uma difusão (todos). */
type MentionOption =
  | { kind: 'member'; member: Member }
  | { kind: 'broadcast'; token: string; name: string; hint: string };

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

/** Charset de um username (ver auth.ts). Uma menção no texto é `@` seguido
    disto; só realçamos as que apontam a alguém que o cliente conhece. */
const MENTION_RE = /@([a-z0-9_.-]+)/gi;

/** Menções de difusão: chamam toda a gente do canal, não uma pessoa. Realçam-se
    à parte (não são membros) e a notificação trata-as como "mencionou-te". */
const BROADCAST_MENTIONS = new Set(['channel', 'here', 'everyone']);

/** Opções fixas do autocomplete que chamam todos, antes dos membros. */
const BROADCASTS: { token: string; name: string; hint: string; match: string[] }[] = [
  { token: 'channel', name: '@channel', hint: 'Notify everyone in this channel', match: ['channel', 'everyone', 'all'] },
  { token: 'here', name: '@here', hint: 'Notify who is online', match: ['here', 'online'] },
];

/** Conteúdo cru → texto com `@username` de membros conhecidos realçados.
    As menções ficam guardadas como texto simples na mensagem (o backend não
    sabe delas); é aqui, ao renderizar, que ganham cor — e a que aponta para
    mim ganha um destaque à parte. */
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
    if (!member && !broadcast) continue; // `@algo` que não é ninguém: texto normal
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
    // Fora da classe .msg-bubble de propósito: assim não herda o fundo accent
    // das minhas bolhas (que tapava tudo de roxo), é uma caixa de edição limpa.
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

  // Cada item do menu executa a sua ação e fecha logo — o menu é de uso único.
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
      {/* Fora do .msg-tools de propósito: assim o menu posiciona-se relativo à
          bolha (não ao caixote de 22px do gatilho) e abre para dentro do ecrã. */}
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

  // Fecha o menu de uma mensagem ao clicar fora dele (mesmo padrão do FilesView):
  // um ouvinte global só enquanto há menu aberto, que distingue "carregou no
  // menu ou no seu gatilho" de "carregou noutro sítio qualquer".
  useEffect(() => {
    if (!menuFor) return;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as HTMLElement;
      if (!target.closest('.msg-menu, .msg-menu-trigger')) setMenuFor(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [menuFor]);

  // Quem se pode mencionar neste canal = quem lá tem acesso (os membros já
  // carregados). Indexado por username em minúsculas para o realce e o
  // autocomplete olharem para o mesmo sítio.
  const mentionable = useMemo(() => {
    const map = new Map<string, Member>();
    for (const member of members) map.set(member.username.toLowerCase(), member);
    return map;
  }, [members]);

  const myUsername = me?.username.toLowerCase();

  // Candidatos do popup: primeiro as difusões (@channel/@here) que casam com o
  // texto, depois os membros. Poucos, para caber por cima da barra de escrita.
  const mentionCandidates = useMemo(() => {
    if (!mention) return [] as MentionOption[];
    const q = mention.query.toLowerCase();
    const broadcasts: MentionOption[] = BROADCASTS.filter(
      (b) => !q || b.match.some((m) => m.startsWith(q)),
    ).map((b) => ({ kind: 'broadcast', token: b.token, name: b.name, hint: b.hint }));
    const people: MentionOption[] = members
      .filter((m) => m.id !== me?.id) // não faz sentido chamar-me a mim próprio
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
    // O painel de info não fecha ao trocar de canal: o tópico e os membros
    // já se atualizam sozinhos (efeitos abaixo) para refletir o novo canal.
    void api<Message[]>('GET', `/chat/channels/${selected.id}/messages?limit=100`).then(setMessages);
    void api<Member[]>('GET', `/chat/channels/${selected.id}/members`).then(setMembers);
    markRead(selected.id); // abrir um canal é lê-lo: limpa o badge, cá e no servidor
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
            // Chegou noutro canal: soma-lhe uma não-lida (as minhas não contam).
            setChannels((current) =>
              current.map((c) =>
                c.id === message.channel_id ? { ...c, unread: (c.unread ?? 0) + 1 } : c,
              ),
            );
          }
        }
        if (event.type === 'chat.message.updated') {
          const message = event.data as unknown as Message;
          // A estrela é privada e não viaja no evento (vem sempre 0): mantém a
          // que este cliente já tinha, senão editar uma mensagem tirava-lhe a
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

  // Deteta a menção a escrever: o `@` mais próximo antes do cursor, sem
  // espaços pelo meio. Só olhamos ao escrever (onChange) — mexer o cursor com
  // as setas serve para navegar o popup, não para reabri-lo.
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
  // pôr o cursor logo a seguir, para continuar a escrever. O alvo é o username
  // da pessoa, ou o token da difusão (@channel/@here).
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
  // texto ou enviarem — daí o preventDefault, senão o Enter submetia o form.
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

  // Estrela: otimista. Marca já na UI e chama o servidor; se falhar, desfaz.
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

  // Salta para a mensagem citada e pisca-a, se ainda estiver carregada no ecrã.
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

  // Uma só permissão para tudo o que é estrutura do chat (criar/editar
  // tópico/apagar canais, moderar mensagens de outros) — chat:write é só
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
                        // mousedown, não click: preventDefault mantém o foco (e o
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
