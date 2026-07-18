import {
  ChevronRight,
  Download,
  File,
  FileCode,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  MoreVertical,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { api, apiUpload, can, fileUrl, type Me } from '../api';
import { getWindowSize, setWindowSize } from '../desktop/tauri';
import { formatBytes } from '../format';
import { realtime } from '../ws';

/** Tem de casar com o gap de .files em views.css — o mesmo truque do ChatView
 * para o painel de info do canal (ver INFO_PANEL_DELTA lá). */
const PROPS_PANEL_DELTA = 240 + 14;

async function growWindow(delta: number): Promise<void> {
  const size = await getWindowSize();
  if (!size) return;
  await setWindowSize({ width: Math.max(240, size.width + delta), height: size.height });
}

/** O id semeado por migrations/0008_files.sql — só há uma pasta a sério no
 * Quick Access, as outras (Recent/Favorites/Large/Trash) são vistas. */
const DOWNLOADS_ID = 'files-root-downloads';

type ViewMode = 'browse' | 'recent' | 'favorites' | 'large' | 'trash';

interface FileItem {
  id: string;
  parent_id: string | null;
  kind: 'file' | 'folder';
  name: string;
  mime: string | null;
  size: number;
  owner_id: string | null;
  owner_name: string | null;
  favorite: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface StorageInfo {
  used: number;
  limit: number | null;
  disk: number | null;
  full: boolean;
  fileCount: number;
  folderCount: number;
}

interface Crumb {
  id: string | null;
  name: string;
}

const QUICK_ACCESS: { key: ViewMode; label: string }[] = [
  { key: 'recent', label: 'Recent' },
  { key: 'favorites', label: 'Favorites' },
  { key: 'large', label: 'Large Files' },
  { key: 'trash', label: 'Trash' },
];

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']);
const TEXT_EXT = new Set(['txt', 'md', 'json']);
const CODE_EXT = new Set(['js', 'ts', 'tsx', 'jsx', 'py', 'rs', 'go', 'java', 'c', 'cpp', 'sh', 'sql', 'yml', 'yaml']);

function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function RowIcon({ item }: { item: FileItem }): JSX.Element {
  if (item.kind === 'folder') return <Folder size={16} aria-hidden />;
  const ext = extOf(item.name);
  if (IMAGE_EXT.has(ext)) return <FileImage size={16} aria-hidden />;
  if (TEXT_EXT.has(ext)) return <FileText size={16} aria-hidden />;
  if (CODE_EXT.has(ext)) return <FileCode size={16} aria-hidden />;
  return <File size={16} aria-hidden />;
}

const dateLabel = (iso: string): string => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function Preview({ item }: { item: FileItem }): JSX.Element | null {
  const ext = extOf(item.name);
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    setText(null);
    if (!TEXT_EXT.has(ext)) return;
    let alive = true;
    void fetch(fileUrl(`/files/${item.id}/preview`))
      .then((res) => res.text())
      .then((body) => alive && setText(body));
    return () => {
      alive = false;
    };
  }, [item.id, ext]);

  if (IMAGE_EXT.has(ext)) {
    return <img className="files-preview-image" src={fileUrl(`/files/${item.id}/preview`)} alt={item.name} />;
  }
  if (ext === 'pdf') {
    return <iframe className="files-preview-pdf" src={fileUrl(`/files/${item.id}/preview`)} title={item.name} />;
  }
  if (TEXT_EXT.has(ext)) {
    return <pre className="files-preview-text">{text ?? 'Loading…'}</pre>;
  }
  return null;
}

export function FilesView(): JSX.Element {
  const [me, setMe] = useState<Me | null>(null);
  const [view, setView] = useState<ViewMode>('browse');
  const [crumbs, setCrumbs] = useState<Crumb[]>([{ id: null, name: 'Home' }]);
  const [items, setItems] = useState<FileItem[]>([]);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [selected, setSelected] = useState<FileItem | null>(null);
  const [propsOpen, setPropsOpen] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<FileItem[] | null>(null);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const parentId = crumbs[crumbs.length - 1]?.id ?? null;
  const write = me ? can(me, 'files:write') : false;
  const manage = me ? can(me, 'files:manage') : false;
  const canTouch = (item: FileItem): boolean => manage || (write && item.owner_id === me?.id);

  // Um clique fora do menu de ações fecha-o — sem isto só fechava clicando de
  // volta nos 3 pontinhos que o abriram.
  useEffect(() => {
    if (!menuFor) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (!(event.target as HTMLElement).closest('.files-menu, .files-row-actions')) setMenuFor(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [menuFor]);

  useEffect(() => {
    void api<Me>('GET', '/auth/me').then(setMe);
  }, []);

  const loadStorage = async (): Promise<void> => {
    try {
      setStorage(await api<StorageInfo>('GET', '/files/storage'));
    } catch {
      // O contador de armazenamento é acessório: o explorer continua a funcionar sem ele.
    }
  };

  const loadItems = async (): Promise<void> => {
    try {
      const qs = view === 'browse' ? (parentId ? `?parent_id=${parentId}` : '') : `?view=${view}`;
      setItems(await api<FileItem[]>('GET', `/files${qs}`));
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    void loadItems();
  }, [view, parentId]);

  useEffect(() => {
    void loadStorage();
  }, []);

  // Ficheiros mudam pouco (comparado com mensagens de chat) — em vez de mesclar
  // caso a caso por tipo de evento, um refetch simples da pasta atual chega e
  // fica bem mais simples de acompanhar.
  useEffect(
    () =>
      realtime.on((event) => {
        if (!event.type.startsWith('files.')) return;
        void loadItems();
        void loadStorage();
        if (event.type === 'files.item.deleted' || event.type === 'files.item.purged') {
          const { id } = event.data as unknown as { id: string };
          setSelected((current) => {
            if (current?.id !== id) return current;
            closeProps();
            return null;
          });
        }
      }),
    [view, parentId],
  );

  const openFolder = (item: FileItem): void => {
    setView('browse');
    setSearchResults(null);
    setQuery('');
    setCrumbs((current) => {
      const atThisFolder = current.some((c) => c.id === item.parent_id) && current[current.length - 1]?.id === item.parent_id;
      if (atThisFolder) return [...current, { id: item.id, name: item.name }];
      return [{ id: null, name: 'Home' }, { id: item.id, name: item.name }];
    });
  };

  const goToCrumb = (index: number): void => {
    setCrumbs((current) => current.slice(0, index + 1));
  };

  const openQuickAccess = (key: ViewMode): void => {
    setSearchResults(null);
    setQuery('');
    setView(key);
  };

  const openDownloads = (): void => {
    setSearchResults(null);
    setQuery('');
    setView('browse');
    setCrumbs([{ id: null, name: 'Home' }, { id: DOWNLOADS_ID, name: 'Downloads' }]);
  };

  const runSearch = async (q: string): Promise<void> => {
    setQuery(q);
    if (!q.trim()) {
      setSearchResults(null);
      return;
    }
    try {
      setSearchResults(await api<FileItem[]>('GET', `/files/search?q=${encodeURIComponent(q)}`));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const openProps = (item: FileItem): void => {
    setSelected(item);
    setPropsOpen(true);
  };
  const closeProps = (): void => {
    setPropsOpen(false);
  };

  // A janela cresce enquanto o painel de propriedades está aberto e volta a
  // encolher quando fecha OU quando a vista desmonta (trocar de módulo/navegar).
  // Ligar o resize ao ciclo de vida do efeito mantém o crescer/encolher
  // equilibrado — antes eram chamadas soltas e um desmonte com o painel aberto
  // deixava a janela larga com a lista esticada para o vazio.
  useEffect(() => {
    if (!propsOpen) return;
    void growWindow(PROPS_PANEL_DELTA);
    return () => void growWindow(-PROPS_PANEL_DELTA);
  }, [propsOpen]);

  const createFolder = async (): Promise<void> => {
    if (!newFolderName.trim()) return;
    setError('');
    try {
      await api('POST', '/files/folders', { name: newFolderName.trim(), parent_id: parentId });
      setNewFolderName('');
      setCreatingFolder(false);
      await loadItems();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const onPickFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const form = new FormData();
    if (parentId) form.append('parent_id', parentId);
    form.append('file', file);
    setError('');
    try {
      await apiUpload('/files/upload', form);
      await loadItems();
      await loadStorage();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const toggleFavorite = async (item: FileItem): Promise<void> => {
    setError('');
    try {
      await api('PATCH', `/files/${item.id}`, { favorite: item.favorite !== 1 });
      await loadItems();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const renameItem = async (item: FileItem): Promise<void> => {
    const name = prompt('New name', item.name);
    if (!name || name === item.name) return;
    setError('');
    try {
      await api('PATCH', `/files/${item.id}`, { name });
      await loadItems();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const trashItem = async (item: FileItem): Promise<void> => {
    if (!confirm(`Move "${item.name}" to Trash?`)) return;
    setError('');
    try {
      await api('DELETE', `/files/${item.id}`);
      await loadItems();
      await loadStorage();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const restoreItem = async (item: FileItem): Promise<void> => {
    setError('');
    try {
      await api('POST', `/files/${item.id}/restore`);
      await loadItems();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const purgeItem = async (item: FileItem): Promise<void> => {
    if (!confirm(`Permanently delete "${item.name}"? This cannot be undone.`)) return;
    setError('');
    try {
      await api('DELETE', `/files/${item.id}/permanent`);
      await loadItems();
      await loadStorage();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const listed = searchResults ?? items;
  const viewLabel = QUICK_ACCESS.find((q) => q.key === view)?.label;

  return (
    <div className="files">
      <div className="files-rail">
        <button
          type="button"
          className={`nav-item ${view === 'browse' && parentId === null ? 'active' : ''}`}
          onClick={() => {
            setSearchResults(null);
            setQuery('');
            setView('browse');
            setCrumbs([{ id: null, name: 'Home' }]);
          }}
        >
          <FolderOpen size={15} aria-hidden />
          <span>Home</span>
        </button>
        {QUICK_ACCESS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            className={`nav-item ${view === entry.key ? 'active' : ''}`}
            onClick={() => openQuickAccess(entry.key)}
          >
            {entry.key === 'trash' ? <Trash2 size={15} aria-hidden /> : <Star size={15} aria-hidden />}
            <span>{entry.label}</span>
          </button>
        ))}
        <button
          type="button"
          className={`nav-item ${view === 'browse' && parentId === DOWNLOADS_ID ? 'active' : ''}`}
          onClick={openDownloads}
        >
          <Download size={15} aria-hidden />
          <span>Downloads</span>
        </button>

        {storage && (
          <div className="files-storage-meter">
            <div className="meter">
              <div className="meter-head">
                <span>
                  <HardDrive size={13} aria-hidden /> Storage
                </span>
                <strong>{formatBytes(storage.used)}{storage.limit && <span className="meter-total"> of {formatBytes(storage.limit)}</span>}</strong>
              </div>
              {storage.limit && (
                <div className="meter-track" role="meter" aria-valuenow={storage.used} aria-valuemin={0} aria-valuemax={storage.limit}>
                  <span
                    className={`meter-fill ${storage.full ? 'full' : 'ok'}`}
                    style={{ width: `max(3px, ${Math.min(100, (storage.used / storage.limit) * 100)}%)` }}
                  />
                </div>
              )}
            </div>
            <p className="files-storage-counts">
              {storage.fileCount} files · {storage.folderCount} folders
            </p>
          </div>
        )}
      </div>

      <div className="files-explorer">
        <div className="files-toolbar">
          <div className="files-breadcrumb">
            {searchResults !== null ? (
              <span>Search results for &ldquo;{query}&rdquo;</span>
            ) : view !== 'browse' ? (
              <span>{viewLabel}</span>
            ) : (
              crumbs.map((crumb, index) => (
                <span key={crumb.id ?? 'home'} className="files-crumb">
                  {index > 0 && <ChevronRight size={13} aria-hidden />}
                  <button type="button" className="files-crumb-btn" onClick={() => goToCrumb(index)}>
                    {crumb.name}
                  </button>
                </span>
              ))
            )}
          </div>
          <div className="row">
            <div className="files-search">
              <Search size={14} aria-hidden />
              <input
                className="input"
                placeholder="Search files…"
                value={query}
                onChange={(event) => void runSearch(event.target.value)}
              />
            </div>
            {write && view === 'browse' && (
              <>
                <button type="button" className="btn ghost icon" aria-label="New folder" onClick={() => setCreatingFolder((v) => !v)}>
                  <FolderPlus size={16} />
                </button>
                <button type="button" className="btn ghost icon" aria-label="Upload" onClick={() => fileInputRef.current?.click()}>
                  <Upload size={16} />
                </button>
                <input ref={fileInputRef} type="file" hidden onChange={(event) => void onPickFile(event)} />
              </>
            )}
          </div>
        </div>

        {creatingFolder && (
          <form
            className="row"
            onSubmit={(event) => {
              event.preventDefault();
              void createFolder();
            }}
          >
            <input
              className="input"
              placeholder="Folder name"
              value={newFolderName}
              onChange={(event) => setNewFolderName(event.target.value)}
              autoFocus
            />
            <button type="submit" className="btn primary">
              Create
            </button>
          </form>
        )}

        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}

        <table className="table files-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Owner</th>
              <th className="num">Size</th>
              <th>Modified</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {listed.map((item) => (
              <tr
                key={item.id}
                onClick={() => openProps(item)}
                onDoubleClick={() => item.kind === 'folder' && openFolder(item)}
                className={selected?.id === item.id ? 'active' : ''}
              >
                <td>
                  <span className="files-name-cell">
                    <RowIcon item={item} />
                    <span>{item.name}</span>
                    {item.favorite === 1 && <Star size={12} className="files-favorite-mark" aria-label="Favorite" />}
                  </span>
                </td>
                <td>{item.owner_name ?? '—'}</td>
                <td className="num">{item.kind === 'file' || item.size > 0 ? formatBytes(item.size) : '—'}</td>
                <td>{dateLabel(item.updated_at)}</td>
                <td className="files-row-actions">
                  <button
                    type="button"
                    className="btn ghost icon"
                    aria-label="More actions"
                    onClick={(event) => {
                      event.stopPropagation();
                      setMenuFor((current) => (current === item.id ? null : item.id));
                    }}
                  >
                    <MoreVertical size={15} />
                  </button>
                  {menuFor === item.id && (
                    <div className="files-menu" onClick={(event) => event.stopPropagation()}>
                      {!item.deleted_at && (item.kind === 'file' || item.size > 0) && (
                        <a className="files-menu-item" href={fileUrl(`/files/${item.id}/download`)} download>
                          <Download size={14} /> Download{item.kind === 'folder' ? ' (.zip)' : ''}
                        </a>
                      )}
                      {!item.deleted_at && canTouch(item) && (
                        <>
                          <button type="button" className="files-menu-item" onClick={() => { setMenuFor(null); void renameItem(item); }}>
                            <FileText size={14} /> Rename
                          </button>
                          <button type="button" className="files-menu-item" onClick={() => { setMenuFor(null); void toggleFavorite(item); }}>
                            <Star size={14} /> {item.favorite === 1 ? 'Unfavorite' : 'Favorite'}
                          </button>
                          <button type="button" className="files-menu-item danger" onClick={() => { setMenuFor(null); void trashItem(item); }}>
                            <Trash2 size={14} /> Move to Trash
                          </button>
                        </>
                      )}
                      {item.deleted_at && canTouch(item) && (
                        <>
                          <button type="button" className="files-menu-item" onClick={() => { setMenuFor(null); void restoreItem(item); }}>
                            <RotateCcw size={14} /> Restore
                          </button>
                          <button type="button" className="files-menu-item danger" onClick={() => { setMenuFor(null); void purgeItem(item); }}>
                            <Trash2 size={14} /> Delete permanently
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {listed.length === 0 && <p className="empty-state">{searchResults !== null ? 'No matches.' : 'Empty.'}</p>}
      </div>

      {propsOpen && selected && (
        <div className="files-props">
          <div className="files-props-head">
            <h3>Properties</h3>
            <button type="button" className="btn ghost icon" aria-label="Close" onClick={closeProps}>
              <X size={15} />
            </button>
          </div>

          <Preview item={selected} />

          <div className="files-props-list">
            <div className="files-props-row">
              <span>Name</span>
              <strong>{selected.name}</strong>
            </div>
            <div className="files-props-row">
              <span>Type</span>
              <strong>{selected.kind === 'folder' ? 'Folder' : selected.mime ?? 'Unknown'}</strong>
            </div>
            {(selected.kind === 'file' || selected.size > 0) && (
              <div className="files-props-row">
                <span>Size</span>
                <strong>{formatBytes(selected.size)}</strong>
              </div>
            )}
            <div className="files-props-row">
              <span>Owner</span>
              <strong>{selected.owner_name ?? 'System'}</strong>
            </div>
            <div className="files-props-row">
              <span>Modified</span>
              <strong>{dateLabel(selected.updated_at)}</strong>
            </div>
          </div>

          {canTouch(selected) && (
            <div className="files-props-actions">
              {!selected.deleted_at && (selected.kind === 'file' || selected.size > 0) && (
                <a className="btn ghost" href={fileUrl(`/files/${selected.id}/download`)} download>
                  <Download size={14} /> Download{selected.kind === 'folder' ? ' (.zip)' : ''}
                </a>
              )}
              <button type="button" className="btn ghost" onClick={() => void toggleFavorite(selected)}>
                <Star size={14} /> {selected.favorite === 1 ? 'Unfavorite' : 'Favorite'}
              </button>
              {!selected.deleted_at ? (
                <button type="button" className="btn danger" onClick={() => void trashItem(selected)}>
                  <Trash2 size={14} /> Move to Trash
                </button>
              ) : (
                <>
                  <button type="button" className="btn ghost" onClick={() => void restoreItem(selected)}>
                    <RotateCcw size={14} /> Restore
                  </button>
                  <button type="button" className="btn danger" onClick={() => void purgeItem(selected)}>
                    <Trash2 size={14} /> Delete permanently
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
