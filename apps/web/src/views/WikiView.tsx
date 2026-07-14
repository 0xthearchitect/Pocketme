import { FileText, Pencil, Plus, Save, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';

interface PageSummary {
  id: string;
  slug: string;
  title: string;
}

interface Page extends PageSummary {
  content: string;
}

export function WikiView({ focusSlug }: { focusSlug?: string | undefined }): JSX.Element {
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [page, setPage] = useState<Page | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [error, setError] = useState('');

  const load = async (): Promise<void> => setPages(await api<PageSummary[]>('GET', '/wiki'));

  useEffect(() => {
    void load();
    if (focusSlug) void open(focusSlug);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSlug]);

  const open = async (slug: string): Promise<void> => {
    const data = await api<Page>('GET', `/wiki/${slug}`);
    setPage(data);
    setDraft(data.content);
    setEditing(false);
  };

  const save = async (): Promise<void> => {
    if (!page) return;
    await api('PUT', `/wiki/${page.slug}`, { content: draft });
    setPage({ ...page, content: draft });
    setEditing(false);
  };

  const create = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const slug = newTitle
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    try {
      await api('POST', '/wiki', { slug, title: newTitle, content: '' });
      setNewTitle('');
      setCreating(false);
      await load();
      await open(slug);
      setEditing(true);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="wiki">
      <div className="wiki-list">
        <div className="row" style={{ justifyContent: 'space-between', paddingBottom: 8 }}>
          <strong>Páginas</strong>
          <button
            type="button"
            className="btn ghost icon"
            onClick={() => setCreating((v) => !v)}
            aria-label="Criar página"
          >
            <Plus size={16} />
          </button>
        </div>
        {creating && (
          <form onSubmit={(event) => void create(event)}>
            <input
              className="input"
              placeholder="Título da página"
              value={newTitle}
              onChange={(event) => setNewTitle(event.target.value)}
              required
              autoFocus
            />
          </form>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {pages.map((summary) => (
          <button
            key={summary.id}
            type="button"
            className={`nav-item ${summary.slug === page?.slug ? 'active' : ''}`}
            onClick={() => void open(summary.slug)}
          >
            <FileText size={15} aria-hidden />
            <span>{summary.title}</span>
          </button>
        ))}
        {pages.length === 0 && !creating && <p className="empty-state">Sem páginas ainda.</p>}
      </div>
      <div className="wiki-content">
        {!page && <p className="empty-state">Escolhe uma página ou cria uma nova.</p>}
        {page && (
          <>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>{page.title}</h3>
              {editing ? (
                <div className="row">
                  <button type="button" className="btn ghost" onClick={() => setEditing(false)}>
                    <X size={15} aria-hidden /> Cancelar
                  </button>
                  <button type="button" className="btn primary" onClick={() => void save()}>
                    <Save size={15} aria-hidden /> Guardar
                  </button>
                </div>
              ) : (
                <button type="button" className="btn" onClick={() => setEditing(true)}>
                  <Pencil size={15} aria-hidden /> Editar
                </button>
              )}
            </div>
            {editing ? (
              <textarea
                className="input"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                aria-label="Conteúdo da página"
              />
            ) : (
              <div className="wiki-view">{page.content || 'Página vazia — clica em Editar.'}</div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
