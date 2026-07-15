import { Hash, Plus, SendHorizontal } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { colorFor } from '../avatar';
import { realtime } from '../ws';

interface Channel {
  id: string;
  name: string;
  topic: string;
}

interface Message {
  id: string;
  channel_id?: string;
  author: string;
  content: string;
  created_at: string;
}

export function ChatView({ focusId }: { focusId?: string | undefined }): JSX.Element {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [selected, setSelected] = useState<Channel | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  const loadChannels = async (): Promise<void> => {
    const list = await api<Channel[]>('GET', '/chat/channels');
    setChannels(list);
    setSelected((current) => current ?? list.find((c) => c.id === focusId) ?? list[0] ?? null);
  };

  useEffect(() => {
    void loadChannels();
  }, []);

  useEffect(() => {
    if (!selected) return;
    void api<Message[]>('GET', `/chat/channels/${selected.id}/messages?limit=100`).then(setMessages);
  }, [selected]);

  useEffect(
    () =>
      realtime.on((event) => {
        if (event.type !== 'chat.message') return;
        const message = event.data as unknown as Message;
        if (message.channel_id !== selected?.id) return;
        setMessages((current) =>
          current.some((m) => m.id === message.id) ? current : [...current, message],
        );
      }),
    [selected],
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

  return (
    <div className="chat">
      <div className="chat-channels">
        <div className="row" style={{ justifyContent: 'space-between', paddingBottom: 8 }}>
          <strong>Canais</strong>
          <button
            type="button"
            className="btn ghost icon"
            onClick={() => setCreating((v) => !v)}
            aria-label="Criar canal"
          >
            <Plus size={16} />
          </button>
        </div>
        {creating && (
          <form onSubmit={(event) => void createChannel(event)}>
            <input
              className="input"
              placeholder="nome-do-canal"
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
          <p className="empty-state">Sem canais. Cria o primeiro.</p>
        )}
      </div>
      <div className="chat-thread">
        <div className="chat-messages" role="log" aria-live="polite">
          {messages.map((message) => (
            <div key={message.id} className="msg">
              <span className="meta">
                <span className="author" style={{ color: colorFor(message.author) }}>{message.author}</span>{' '}
                {new Date(message.created_at).toLocaleTimeString('pt-PT', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
              {message.content}
            </div>
          ))}
          {selected && messages.length === 0 && (
            <p className="empty-state">Ainda não há mensagens em #{selected.name}.</p>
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
              placeholder={`Mensagem para #${selected.name}`}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              aria-label="Escrever mensagem"
            />
            <button type="submit" className="btn primary icon" aria-label="Enviar" disabled={!draft.trim()}>
              <SendHorizontal size={16} />
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
