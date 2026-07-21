import {
  Boxes,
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
  Lock,
  MoreVertical,
  RotateCcw,
  Search,
  Share2,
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
  private: number;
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

/** Diálogo de partilha de uma pasta privada: escolhe utilizadores e/ou papéis
 * que passam a poder vê-la. Substitui o conjunto de uma vez (PUT). Os candidatos
 * vêm de /files/share-candidates (gated files:read) porque o dono não tem
 * users:read para chamar GET /users/roles. */
function ShareDialog({ item, onClose }: { item: FileItem; onClose: () => void }): JSX.Element {
  const [users, setUsers] = useState<{ id: string; display_name: string }[]>([]);
  const [roles, setRoles] = useState<{ id: string; name: string }[]>([]);
  const [userIds, setUserIds] = useState<Set<string>>(new Set());
  const [roleIds, setRoleIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const cand = await api<{ users: { id: string; display_name: string }[]; roles: { id: string; name: string }[] }>(
          'GET',
          '/files/share-candidates',
        );
        const cur = await api<{ users: { id: string }[]; roles: { id: string }[] }>('GET', `/files/${item.id}/shares`);
        if (!alive) return;
        setUsers(cand.users);
        setRoles(cand.roles);
        setUserIds(new Set(cur.users.map((u) => u.id)));
        setRoleIds(new Set(cur.roles.map((r) => r.id)));
      } catch (err) {
        if (alive) setError((err as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, [item.id]);

  const flip = (set: Set<string>, setter: (next: Set<string>) => void, id: string): void => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setter(next);
  };

  const save = async (): Promise<void> => {
    setSaving(true);
    setError('');
    try {
      await api('PUT', `/files/${item.id}/shares`, { user_ids: [...userIds], role_ids: [...roleIds] });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <div className="files-share-overlay" onClick={onClose}>
      <div className="files-share-dialog" onClick={(event) => event.stopPropagation()}>
        <div className="files-share-head">
          <h3>
            <Lock size={15} aria-hidden /> Share &ldquo;{item.name}&rdquo;
          </h3>
          <button type="button" className="btn ghost icon" aria-label="Close" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <p className="files-share-hint">Only the owner, whoever you pick here, and admins can see this folder.</p>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="files-share-section">
          <h4>People</h4>
          <div className="files-share-list">
            {users.length === 0 && <p className="empty-state">No other users.</p>}
            {users.map((u) => (
              <label key={u.id} className="files-share-item">
                <input type="checkbox" checked={userIds.has(u.id)} onChange={() => flip(userIds, setUserIds, u.id)} />
                <span>{u.display_name}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="files-share-section">
          <h4>Roles</h4>
          <div className="files-share-list">
            {roles.map((role) => (
              <label key={role.id} className="files-share-item">
                <input type="checkbox" checked={roleIds.has(role.id)} onChange={() => flip(roleIds, setRoleIds, role.id)} />
                <span>{role.name}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="files-share-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={() => void save()} disabled={saving}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

export function FilesView(): JSX.Element {
  const [me, setMe] = useState<Me | null>(null);
  const [view, setView] = useState<ViewMode>('browse');
  // A view "Services" é um browser à parte (pastas reais montadas nos serviços),
  // não a árvore da tabela `files`; quando ligada, substitui o explorador.
  const [servicesMode, setServicesMode] = useState(false);
  const [crumbs, setCrumbs] = useState<Crumb[]>([{ id: null, name: 'Home' }]);
  const [items, setItems] = useState<FileItem[]>([]);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [selected, setSelected] = useState<FileItem | null>(null);
  const [propsOpen, setPropsOpen] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [bgMenu, setBgMenu] = useState<{ x: number; y: number } | null>(null);
  const [shareFor, setShareFor] = useState<FileItem | null>(null);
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

  // O mesmo para o menu de contexto do fundo do explorador (espaço vazio).
  useEffect(() => {
    if (!bgMenu) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (!(event.target as HTMLElement).closest('.files-context-menu')) setBgMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [bgMenu]);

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
    setServicesMode(false);
    setSearchResults(null);
    setQuery('');
    setView(key);
  };

  const openDownloads = (): void => {
    setServicesMode(false);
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

  const togglePrivate = async (item: FileItem): Promise<void> => {
    setError('');
    try {
      const next = item.private !== 1;
      await api('PATCH', `/files/${item.id}`, { private: next });
      // Espelha logo no painel de propriedades (o refetch atualiza a lista).
      setSelected((cur) => (cur?.id === item.id ? { ...cur, private: next ? 1 : 0 } : cur));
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
          className={`nav-item ${!servicesMode && view === 'browse' && parentId === null ? 'active' : ''}`}
          onClick={() => {
            setServicesMode(false);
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
            className={`nav-item ${!servicesMode && view === entry.key ? 'active' : ''}`}
            onClick={() => openQuickAccess(entry.key)}
          >
            {entry.key === 'trash' ? <Trash2 size={15} aria-hidden /> : <Star size={15} aria-hidden />}
            <span>{entry.label}</span>
          </button>
        ))}
        <button
          type="button"
          className={`nav-item ${!servicesMode && view === 'browse' && parentId === DOWNLOADS_ID ? 'active' : ''}`}
          onClick={openDownloads}
        >
          <Download size={15} aria-hidden />
          <span>Downloads</span>
        </button>
        <button
          type="button"
          className={`nav-item ${servicesMode ? 'active' : ''}`}
          onClick={() => {
            setSearchResults(null);
            setQuery('');
            setServicesMode(true);
          }}
        >
          <Boxes size={15} aria-hidden />
          <span>Services</span>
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

      {servicesMode ? (
        <ServicesFiles write={write} />
      ) : (
      <>
      <div
        className="files-explorer"
        onContextMenu={(event) => {
          // Clique direito no espaço vazio do explorador: menu com New folder /
          // Upload, em vez do menu nativo do WebView. Inputs (procura, nome de
          // pasta) mantêm o menu nativo — para copiar/colar continuar a haver.
          if ((event.target as HTMLElement).closest('input, textarea')) return;
          event.preventDefault();
          if (!write || view !== 'browse') {
            setBgMenu(null);
            return;
          }
          setMenuFor(null);
          setBgMenu({ x: event.clientX, y: event.clientY });
        }}
      >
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
                onContextMenu={(event) => {
                  // Clique direito abre o menu de ações da app em vez do menu
                  // nativo do WebView (Back/Forward/Reload) — preventDefault
                  // suprime esse. stopPropagation evita que o menu de fundo do
                  // explorador (espaço vazio) também dispare.
                  event.preventDefault();
                  event.stopPropagation();
                  setSelected(item);
                  setBgMenu(null);
                  setMenuFor(item.id);
                }}
                className={selected?.id === item.id ? 'active' : ''}
              >
                <td>
                  <span className="files-name-cell">
                    <RowIcon item={item} />
                    <span>{item.name}</span>
                    {item.private === 1 && <Lock size={12} className="files-private-mark" aria-label="Private" />}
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
                          {item.kind === 'folder' && (
                            <button type="button" className="files-menu-item" onClick={() => { setMenuFor(null); void togglePrivate(item); }}>
                              <Lock size={14} /> {item.private === 1 ? 'Make public' : 'Make private'}
                            </button>
                          )}
                          {item.kind === 'folder' && item.private === 1 && (
                            <button type="button" className="files-menu-item" onClick={() => { setMenuFor(null); setShareFor(item); }}>
                              <Share2 size={14} /> Share…
                            </button>
                          )}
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
            {selected.kind === 'folder' && (
              <div className="files-props-row">
                <span>Visibility</span>
                <strong>{selected.private === 1 ? 'Private' : 'Everyone'}</strong>
              </div>
            )}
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
              {selected.kind === 'folder' && !selected.deleted_at && (
                <button type="button" className="btn ghost" onClick={() => void togglePrivate(selected)}>
                  <Lock size={14} /> {selected.private === 1 ? 'Make public' : 'Make private'}
                </button>
              )}
              {selected.kind === 'folder' && selected.private === 1 && !selected.deleted_at && (
                <button type="button" className="btn ghost" onClick={() => setShareFor(selected)}>
                  <Share2 size={14} /> Share…
                </button>
              )}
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

      {shareFor && (
        <ShareDialog
          item={shareFor}
          onClose={() => {
            setShareFor(null);
            void loadItems();
          }}
        />
      )}

      {bgMenu && (
        <div
          className="files-menu files-context-menu"
          style={{ top: bgMenu.y, left: bgMenu.x }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="files-menu-item"
            onClick={() => {
              setBgMenu(null);
              setCreatingFolder(true);
            }}
          >
            <FolderPlus size={14} /> New folder
          </button>
          <button
            type="button"
            className="files-menu-item"
            onClick={() => {
              setBgMenu(null);
              fileInputRef.current?.click();
            }}
          >
            <Upload size={14} /> Upload file
          </button>
        </div>
      )}
      </>
      )}
    </div>
  );
}

// ── View "Services": browser das pastas partilhadas com cada serviço ─────────
//
// Fonte de dados à parte da tabela `files`: lê/escreve as pastas reais montadas
// nos containers (rotas /files/services* no servidor). Sem Trash/partilha — é
// uma pasta partilhada ao nível do serviço. Reutiliza o CSS do explorador.

interface ServiceShareEntry {
  name: string;
  kind: 'file' | 'folder';
  size: number;
  modified: string;
}

function ServicesFiles({ write }: { write: boolean }): JSX.Element {
  const [shares, setShares] = useState<{ id: string; name: string; slug: string }[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [serviceName, setServiceName] = useState('');
  const [pathStack, setPathStack] = useState<string[]>([]);
  const [entries, setEntries] = useState<ServiceShareEntry[]>([]);
  const [error, setError] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const currentPath = pathStack.join('/');

  const loadShares = async (): Promise<void> => {
    try {
      setShares(await api<{ id: string; name: string; slug: string }[]>('GET', '/files/services'));
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  };
  useEffect(() => {
    void loadShares();
  }, []);

  const loadEntries = async (id: string, sub: string[]): Promise<void> => {
    try {
      const res = await api<{ service: { name: string }; entries: ServiceShareEntry[] }>(
        'GET',
        `/files/services/${id}?path=${encodeURIComponent(sub.join('/'))}`,
      );
      setServiceName(res.service.name);
      setEntries(res.entries);
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const openService = (id: string): void => {
    setActiveId(id);
    setPathStack([]);
    void loadEntries(id, []);
  };
  const openFolder = (name: string): void => {
    const next = [...pathStack, name];
    setPathStack(next);
    void loadEntries(activeId!, next);
  };
  const goToDepth = (depth: number): void => {
    const next = pathStack.slice(0, depth);
    setPathStack(next);
    void loadEntries(activeId!, next);
  };
  const backToServices = (): void => {
    setActiveId(null);
    setEntries([]);
    setPathStack([]);
    void loadShares();
  };

  const onPickFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !activeId) return;
    const form = new FormData();
    if (currentPath) form.append('path', currentPath);
    form.append('file', file);
    try {
      await apiUpload(`/files/services/${activeId}/upload`, form);
      await loadEntries(activeId, pathStack);
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const createFolder = async (): Promise<void> => {
    if (!newFolderName.trim() || !activeId) return;
    try {
      await api('POST', `/files/services/${activeId}/folder`, { path: currentPath, name: newFolderName.trim() });
      setNewFolderName('');
      setCreatingFolder(false);
      await loadEntries(activeId, pathStack);
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const remove = async (name: string): Promise<void> => {
    if (!activeId) return;
    if (!confirm(`Delete "${name}" from this service's folder?`)) return;
    const p = currentPath ? `${currentPath}/${name}` : name;
    try {
      await api('DELETE', `/files/services/${activeId}?path=${encodeURIComponent(p)}`);
      await loadEntries(activeId, pathStack);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  // Lista de serviços (nível de topo da view).
  if (activeId === null) {
    return (
      <div className="files-explorer">
        <div className="files-toolbar">
          <div className="files-breadcrumb"><span>Services</span></div>
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
        {shares === null ? (
          <p className="empty-state">Loading…</p>
        ) : shares.length === 0 ? (
          <p className="empty-state" style={{ textAlign: 'left' }}>
            No running service shares its files here yet. Install an app with the <strong>Files</strong> integration
            (like Jellyfin) and its folder shows up.
          </p>
        ) : (
          <div className="svc-share-grid">
            {shares.map((s) => (
              <button key={s.id} type="button" className="svc-share-card" onClick={() => openService(s.id)}>
                <Boxes size={22} aria-hidden />
                <span>{s.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Dentro de um serviço: browser da pasta real.
  return (
    <div className="files-explorer">
      <div className="files-toolbar">
        <div className="files-breadcrumb">
          <span className="files-crumb">
            <button type="button" className="files-crumb-btn" onClick={backToServices}>Services</button>
          </span>
          <span className="files-crumb">
            <ChevronRight size={13} aria-hidden />
            <button type="button" className="files-crumb-btn" onClick={() => goToDepth(0)}>{serviceName}</button>
          </span>
          {pathStack.map((seg, i) => (
            <span key={`${seg}-${i}`} className="files-crumb">
              <ChevronRight size={13} aria-hidden />
              <button type="button" className="files-crumb-btn" onClick={() => goToDepth(i + 1)}>{seg}</button>
            </span>
          ))}
        </div>
        {write && (
          <div className="row">
            <button type="button" className="btn ghost icon" aria-label="New folder" onClick={() => setCreatingFolder((v) => !v)}>
              <FolderPlus size={16} />
            </button>
            <button type="button" className="btn ghost icon" aria-label="Upload" onClick={() => fileInputRef.current?.click()}>
              <Upload size={16} />
            </button>
            <input ref={fileInputRef} type="file" hidden onChange={(e) => void onPickFile(e)} />
          </div>
        )}
      </div>

      {creatingFolder && (
        <form
          className="files-newfolder"
          onSubmit={(event) => {
            event.preventDefault();
            void createFolder();
          }}
        >
          <input className="input" placeholder="Folder name" value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)} autoFocus />
          <button type="submit" className="btn primary">Create</button>
        </form>
      )}

      {error && <p className="error-text" role="alert">{error}</p>}

      <table className="table files-table">
        <thead>
          <tr>
            <th>Name</th>
            <th className="num">Size</th>
            <th>Modified</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.name} onDoubleClick={() => entry.kind === 'folder' && openFolder(entry.name)}>
              <td>
                <span className="files-name-cell">
                  {entry.kind === 'folder' ? <Folder size={16} className="files-icon folder" /> : <File size={16} className="files-icon" />}
                  {entry.kind === 'folder' ? (
                    <button type="button" className="files-crumb-btn" onClick={() => openFolder(entry.name)}>{entry.name}</button>
                  ) : (
                    <span>{entry.name}</span>
                  )}
                </span>
              </td>
              <td className="num">{entry.kind === 'file' ? formatBytes(entry.size) : '—'}</td>
              <td>{dateLabel(entry.modified)}</td>
              <td className="files-row-actions">
                {entry.kind === 'file' && (
                  <a
                    className="btn ghost icon"
                    aria-label="Download"
                    href={fileUrl(`/files/services/${activeId}/download?path=${encodeURIComponent(currentPath ? `${currentPath}/${entry.name}` : entry.name)}`)}
                    download
                  >
                    <Download size={15} />
                  </a>
                )}
                {write && (
                  <button type="button" className="btn ghost icon danger" aria-label="Delete" onClick={() => void remove(entry.name)}>
                    <Trash2 size={15} />
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {entries.length === 0 && (
        <p className="empty-state" style={{ textAlign: 'left' }}>
          This folder is empty. Upload files here and <strong>{serviceName}</strong> will see them.
        </p>
      )}
    </div>
  );
}
