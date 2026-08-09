import {
  Boxes,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Download,
  File,
  FileCode,
  FileImage,
  FileStack,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Grid2x2,
  HardDrive,
  Link as LinkIcon,
  List,
  Lock,
  type LucideIcon,
  MoreVertical,
  RotateCcw,
  Search,
  Share2,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { api, apiUpload, can, fileUrl, type Me } from '../api';
import { AppLogo } from '../appLogos';
import { getWindowSize, setWindowSize } from '../desktop/tauri';
import { formatBytes } from '../format';
import { realtime } from '../ws';

/** Tem de casar com o gap de .files em views.css — o mesmo truque do ChatView
 * for the channel info panel (see INFO_PANEL_DELTA there). */
const PROPS_PANEL_DELTA = 240 + 14;

async function growWindow(delta: number): Promise<void> {
  const size = await getWindowSize();
  if (!size) return;
  await setWindowSize({ width: Math.max(240, size.width + delta), height: size.height });
}

/** The id seeded by the files migration: Quick Access has one real folder, and
 * the rest are computed views. */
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

const QUICK_ACCESS: { key: ViewMode; label: string; icon: LucideIcon }[] = [
  { key: 'recent', label: 'Recent', icon: Clock },
  { key: 'favorites', label: 'Favorites', icon: Star },
  { key: 'large', label: 'Large Files', icon: FileStack },
  { key: 'trash', label: 'Trash', icon: Trash2 },
];

/** Presentation mode for the file list, persisted in localStorage. */
type Layout = 'details' | 'icons';
const LAYOUT_KEY = 'pocketme_files_layout';
const LAYOUTS: { key: Layout; label: string; icon: LucideIcon }[] = [
  { key: 'icons', label: 'Icons', icon: Grid2x2 },
  { key: 'details', label: 'Details', icon: List },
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

/** Sharing dialog for a private folder: pick users and roles that may see it.
 * Replaces the whole set at once. Candidates come from a files:read-gated
 * endpoint, because the owner doesn't have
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

interface QuickShareLink {
  token: string;
  url: string;
  expires_at: string;
}

const SHARE_DURATIONS: { hours: 1 | 24 | 168 | 720; label: string }[] = [
  { hours: 1, label: '1 hora' },
  { hours: 24, label: '1 dia' },
  { hours: 168, label: '7 dias' },
  { hours: 720, label: '30 dias' },
];

/** Quick share dialog: creates (or revokes) a public link to download this item
 * without signing in. Unlike ShareDialog, which shares by user or
 * papel dentro do servidor), o link serve qualquer pessoa na rede — o token na
 * the URL itself is the credential. It arrives ready from the server, with the
 * LAN IP. */
function QuickShareDialog({ item, onClose }: { item: FileItem; onClose: () => void }): JSX.Element {
  const [link, setLink] = useState<QuickShareLink | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [ttl, setTtl] = useState<1 | 24 | 168 | 720>(24);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const cur = await api<{ token: string | null; url?: string; expires_at?: string }>('GET', `/files/${item.id}/quick-share`);
        if (!alive) return;
        setLink(cur.token && cur.url && cur.expires_at ? { token: cur.token, url: cur.url, expires_at: cur.expires_at } : null);
      } catch (err) {
        if (alive) setError((err as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [item.id]);

  const create = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      setLink(await api<QuickShareLink>('POST', `/files/${item.id}/quick-share`, { ttl_hours: ttl }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await api('DELETE', `/files/${item.id}/quick-share`);
      setLink(null);
      setCopied(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const copy = (): void => {
    if (!link) return;
    void navigator.clipboard?.writeText(link.url);
    setCopied(true);
  };

  return (
    <div className="files-share-overlay" onClick={onClose}>
      <div className="files-share-dialog" onClick={(event) => event.stopPropagation()}>
        <div className="files-share-head">
          <h3>
            <LinkIcon size={15} aria-hidden /> Quick share &ldquo;{item.name}&rdquo;
          </h3>
          <button type="button" className="btn ghost icon" aria-label="Close" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <p className="files-share-hint">
          Qualquer pessoa na rede com este link descarrega {item.kind === 'folder' ? 'esta pasta (.zip)' : 'este ficheiro'}, sem
          precisar de conta.
        </p>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {loading ? (
          <p className="empty-state">A carregar…</p>
        ) : link ? (
          <>
            <div className="files-share-section">
              <div className="files-quickshare-url">
                <input type="text" readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className={`btn ghost icon ${copied ? 'active' : ''}`} aria-label="Copiar link" onClick={copy}>
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                </button>
              </div>
              <p className="files-share-hint">
                {copied ? 'Copiado. ' : ''}Expira em {new Date(link.expires_at).toLocaleString()}.
              </p>
            </div>
            <div className="files-share-foot">
              <button type="button" className="btn ghost danger" onClick={() => void revoke()} disabled={busy}>
                Revogar
              </button>
              <button type="button" className="btn primary" onClick={copy} disabled={busy}>
                Copiar link
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="files-share-section">
              <h4>Validade</h4>
              <div className="files-quickshare-ttl" role="group" aria-label="Validade do link">
                {SHARE_DURATIONS.map((d) => (
                  <button
                    key={d.hours}
                    type="button"
                    className={`btn ghost ${ttl === d.hours ? 'active' : ''}`}
                    aria-pressed={ttl === d.hours}
                    onClick={() => setTtl(d.hours)}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="files-share-foot">
              <button type="button" className="btn ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="button" className="btn primary" onClick={() => void create()} disabled={busy}>
                Criar link
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function FilesView(): JSX.Element {
  const [me, setMe] = useState<Me | null>(null);
  const [view, setView] = useState<ViewMode>('browse');
  // The "Services" view is a separate browser over the real folders mounted into
  // services, not the files tree; when on, it replaces the explorer.
  const [servicesMode, setServicesMode] = useState(false);
  const [crumbs, setCrumbs] = useState<Crumb[]>([{ id: null, name: 'Home' }]);
  const [items, setItems] = useState<FileItem[]>([]);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [selected, setSelected] = useState<FileItem | null>(null);
  const [propsOpen, setPropsOpen] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // Anchor point for a row or tile's `⋮` menu, in screen coordinates. The menu
  // is fixed-positioned to escape the explorer's overflow; otherwise, on a tile
  // in the leftmost column it grew outside and the grid clipped it.
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [bgMenu, setBgMenu] = useState<{ x: number; y: number } | null>(null);
  const [shareFor, setShareFor] = useState<FileItem | null>(null);
  const [quickShareFor, setQuickShareFor] = useState<FileItem | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<FileItem[] | null>(null);
  const [layout, setLayout] = useState<Layout>(() => {
    // Only 'icons' and 'details' are valid; an older stored value falls back to
    // 'details' rather than leaving the table in an invalid state.
    const saved = localStorage.getItem(LAYOUT_KEY);
    return saved === 'icons' ? 'icons' : 'details';
  });
  const changeLayout = (next: Layout): void => {
    setLayout(next);
    localStorage.setItem(LAYOUT_KEY, next);
  };
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Drag and drop: the item being dragged, in a ref to avoid re-rendering on
  // dragstart) e o alvo destacado (state, para o realce da pasta sob o rato).
  const dragItem = useRef<FileItem | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const parentId = crumbs[crumbs.length - 1]?.id ?? null;
  const write = me ? can(me, 'files:write') : false;
  const manage = me ? can(me, 'files:manage') : false;
  const share = me ? can(me, 'files:share') : false;
  const canTouch = (item: FileItem): boolean => manage || (write && item.owner_id === me?.id);

  // A click outside the actions menu closes it; without this it only closed by
  // volta nos 3 pontinhos que o abriram.
  useEffect(() => {
    if (!menuFor) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (!(event.target as HTMLElement).closest('.files-menu, .files-row-actions')) setMenuFor(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [menuFor]);

  // The same for the explorer's background context menu (empty space).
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
      // The storage counter is incidental: the explorer works without it.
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

  // The window grows while the properties panel is open and shrinks again when
  // it closes *or* when the view unmounts (switching module, navigating away).
  // Tying the resize to the effect's lifecycle keeps grow and shrink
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

  // Mover um item para dentro de uma pasta (ou para a raiz, parent=null). O
  // the backend validates cycles, name collisions, visibility and permissions.
  const moveItem = async (item: FileItem, targetParentId: string | null): Promise<void> => {
    if (item.parent_id === targetParentId) return; // already there
    setError('');
    try {
      await api('PATCH', `/files/${item.id}`, { parent_id: targetParentId });
      await loadItems();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  // Drag-and-drop props for an item. Only in the normal explorer: in the
  // computed views, moving makes no sense.
  //
  // Draggable for anyone with files:write, rather than the per-item owner check:
  // gating on ownership left non-owned rows without `draggable`, so the browser
  // performed a *native* text drag instead of ours. The server validates the
  // real permission on the move, so nothing is lost.
  const dnd = view === 'browse' && searchResults === null && write;
  const dndSource = (item: FileItem): Record<string, unknown> =>
    dnd
      ? {
          draggable: true,
          onDragStart: (e: ReactDragEvent) => {
            dragItem.current = item;
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', item.name);
            // Drag image: a chip with just the name, rather than the whole row
            // (que arrastava owner/size/data/⋮ todos juntos). Cria-se um
            // element off-screen, take the snapshot, and remove it a tick later
            // — removing it immediately erased the snapshot in some browsers.
            const ghost = document.createElement('div');
            ghost.className = 'files-drag-ghost';
            ghost.textContent = item.name;
            document.body.appendChild(ghost);
            e.dataTransfer.setDragImage(ghost, 14, 14);
            setTimeout(() => ghost.remove(), 0);
          },
          onDragEnd: () => {
            dragItem.current = null;
            setDropTarget(null);
          },
        }
      : {};
  const dndFolderTarget = (item: FileItem): Record<string, unknown> =>
    dnd && item.kind === 'folder'
      ? {
          onDragOver: (e: ReactDragEvent) => {
            const d = dragItem.current;
            if (d && d.id !== item.id && d.parent_id !== item.id) {
              // preventDefault allows the drop; dropEffect gives the cursor for
              // "mover" (sem ele, o Chromium mostra 🚫 mesmo com preventDefault).
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setDropTarget(item.id);
            }
          },
          onDragLeave: () => setDropTarget((c) => (c === item.id ? null : c)),
          onDrop: (e: ReactDragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            const d = dragItem.current;
            setDropTarget(null);
            if (d && d.id !== item.id) void moveItem(d, item.id);
          },
        }
      : {};

  // Interactions shared by every view mode, table or grid:
  // clicar abre as propriedades, duplo-clique entra numa pasta, e o clique
  // right-click opens the row's actions menu.
  const itemHandlers = (item: FileItem): {
    onClick: () => void;
    onDoubleClick: () => void;
    onContextMenu: (event: ReactMouseEvent) => void;
  } => ({
    onClick: () => openProps(item),
    onDoubleClick: () => item.kind === 'folder' && openFolder(item),
    onContextMenu: (event) => {
      event.preventDefault();
      event.stopPropagation();
      setSelected(item);
      setBgMenu(null);
      setMenuAt({ x: event.clientX, y: event.clientY });
      setMenuFor(item.id);
    },
  });

  // Opens or closes an item's `⋮` menu, anchored to the button that fired it
  // inferior direito) — as coordenadas alimentam o posicionamento fixed do menu.
  const toggleMenu = (item: FileItem, event: ReactMouseEvent): void => {
    event.stopPropagation();
    if (menuFor === item.id) {
      setMenuFor(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    setMenuAt({ x: rect.right, y: rect.bottom });
    setMenuFor(item.id);
  };

  // An item's `⋮` menu, identical in every view mode, hence a helper rather than
  // duplicated JSX. Favourites, privacy, sharing and Trash belong here because
  // these *are* rows in the files table, unlike the Services view.
  const rowMenu = (item: FileItem): JSX.Element => {
    // Fixed and clamped to the screen: aligns the menu's right edge to the
    // anchor and never lets it overflow the window.
    const MENU_W = 190;
    const MENU_H = 300;
    const a = menuAt ?? { x: 0, y: 0 };
    const left = Math.max(8, Math.min(a.x - MENU_W, window.innerWidth - MENU_W - 8));
    const top = Math.max(8, Math.min(a.y, window.innerHeight - MENU_H - 8));
    return (
    <div
      className="files-menu"
      style={{ position: 'fixed', left, top, right: 'auto', zIndex: 45 }}
      onClick={(event) => event.stopPropagation()}
    >
      {!item.deleted_at && (item.kind === 'file' || item.size > 0) && (
        <a className="files-menu-item" href={fileUrl(`/files/${item.id}/download`)} download onClick={() => setMenuFor(null)}>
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
          {share && (item.kind === 'file' || item.size > 0) && (
            <button type="button" className="files-menu-item" onClick={() => { setMenuFor(null); setQuickShareFor(item); }}>
              <LinkIcon size={14} /> Quick share…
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
    );
  };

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
            <entry.icon size={15} aria-hidden />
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
        <ServicesFiles write={write} layout={layout} changeLayout={changeLayout} />
      ) : (
      <>
      <div
        className="files-explorer"
        onContextMenu={(event) => {
          // Right-click on the explorer's empty space: a menu with New folder and
          // Upload, em vez do menu nativo do WebView. Inputs (procura, nome de
          // keep the native menu, so copy and paste remain available.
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
                  <button
                    type="button"
                    className={`files-crumb-btn ${dropTarget === `crumb:${crumb.id}` ? 'drop-target' : ''}`}
                    onClick={() => goToCrumb(index)}
                    // Largar um item num crumb move-o para essa pasta (ex.: um
                    // a parent crumb means "move out". Only on crumbs that aren't
                    // the current one, since moving where you already are is a no-op.
                    onDragOver={dnd && index < crumbs.length - 1 ? (e) => {
                      const d = dragItem.current;
                      if (d && d.parent_id !== crumb.id) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDropTarget(`crumb:${crumb.id}`); }
                    } : undefined}
                    onDragLeave={dnd ? () => setDropTarget((c) => (c === `crumb:${crumb.id}` ? null : c)) : undefined}
                    onDrop={dnd && index < crumbs.length - 1 ? (e) => {
                      e.preventDefault();
                      const d = dragItem.current;
                      setDropTarget(null);
                      if (d) void moveItem(d, crumb.id);
                    } : undefined}
                  >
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
            <div className="files-layout-toggle" role="group" aria-label="View">
              {LAYOUTS.map((l) => (
                <button
                  key={l.key}
                  type="button"
                  className={`btn ghost icon ${layout === l.key ? 'active' : ''}`}
                  aria-label={l.label}
                  aria-pressed={layout === l.key}
                  title={l.label}
                  onClick={() => changeLayout(l.key)}
                >
                  <l.icon size={16} />
                </button>
              ))}
            </div>
          </div>
        </div>

        {creatingFolder && (
          <form
            className="files-newfolder"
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
              onKeyDown={(event) => {
                // Escape cancels; otherwise the form stayed open until you left.
                if (event.key === 'Escape') {
                  setCreatingFolder(false);
                  setNewFolderName('');
                }
              }}
              autoFocus
            />
            <button type="submit" className="btn primary">Create</button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setCreatingFolder(false);
                setNewFolderName('');
              }}
            >
              Cancel
            </button>
          </form>
        )}

        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}

        {layout === 'icons' ? (
          <div className="files-grid">
            {listed.map((item) => (
              <div
                key={item.id}
                className={`files-tile ${selected?.id === item.id ? 'active' : ''} ${dropTarget === item.id ? 'drop-target' : ''}`}
                {...itemHandlers(item)}
                {...dndSource(item)}
                {...dndFolderTarget(item)}
              >
                <span className="files-tile-icon"><RowIcon item={item} /></span>
                <span className="files-tile-name" title={item.name}>{item.name}</span>
                {item.private === 1 && <Lock size={11} className="files-private-mark files-tile-mark" aria-label="Private" />}
                {item.favorite === 1 && <Star size={11} className="files-favorite-mark files-tile-mark" aria-label="Favorite" />}
                <button
                  type="button"
                  className="btn ghost icon files-tile-menu-btn files-row-actions"
                  aria-label="More actions"
                  onClick={(event) => toggleMenu(item, event)}
                >
                  <MoreVertical size={15} />
                </button>
                {menuFor === item.id && rowMenu(item)}
              </div>
            ))}
          </div>
        ) : (
          <table className="table files-table">
            <thead>
              <tr>
                <th>Name</th>
                <th className="files-col-owner">Owner</th>
                <th className="num">Size</th>
                <th className="files-col-modified">Modified</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {listed.map((item) => (
                <tr
                  key={item.id}
                  {...itemHandlers(item)}
                  {...dndSource(item)}
                  {...dndFolderTarget(item)}
                  className={`${selected?.id === item.id ? 'active' : ''} ${dropTarget === item.id ? 'drop-target' : ''}`}
                >
                  <td>
                    <span className="files-name-cell">
                      <RowIcon item={item} />
                      <span>{item.name}</span>
                      {item.private === 1 && <Lock size={12} className="files-private-mark" aria-label="Private" />}
                      {item.favorite === 1 && <Star size={12} className="files-favorite-mark" aria-label="Favorite" />}
                    </span>
                  </td>
                  <td className="files-col-owner">{item.owner_name ?? '—'}</td>
                  <td className="num">{item.kind === 'file' || item.size > 0 ? formatBytes(item.size) : '—'}</td>
                  <td className="files-col-modified">{dateLabel(item.updated_at)}</td>
                  <td className="files-row-actions">
                    <button
                      type="button"
                      className="btn ghost icon"
                      aria-label="More actions"
                      onClick={(event) => toggleMenu(item, event)}
                    >
                      <MoreVertical size={15} />
                    </button>
                    {menuFor === item.id && rowMenu(item)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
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

      {quickShareFor && <QuickShareDialog item={quickShareFor} onClose={() => setQuickShareFor(null)} />}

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

// ── "Services" view: a browser over each service's shared folder ─────────────
//
// A data source separate from the files table: it reads and writes the real
// folders mounted into containers. No Trash and no sharing — it's a
// service-level shared folder. Reuses the explorer's CSS.

interface ServiceShareEntry {
  name: string;
  kind: 'file' | 'folder';
  size: number;
  modified: string;
}

function ServicesFiles({ write, layout, changeLayout }: { write: boolean; layout: Layout; changeLayout: (l: Layout) => void }): JSX.Element {
  const [shares, setShares] = useState<{ id: string; name: string; slug: string }[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [serviceName, setServiceName] = useState('');
  const [pathStack, setPathStack] = useState<string[]>([]);
  const [entries, setEntries] = useState<ServiceShareEntry[]>([]);
  const [error, setError] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // Fixed-position anchor for the `⋮` menu — see the note in the normal
  // explorer: without it the menu was clipped by overflow on a left-hand tile.
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [bgMenu, setBgMenu] = useState<{ x: number; y: number } | null>(null);
  const [selected, setSelected] = useState<ServiceShareEntry | null>(null);
  const [propsOpen, setPropsOpen] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const dragItem = useRef<{ name: string; path: string; kind: 'file' | 'folder' } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const currentPath = pathStack.join('/');
  const entryPath = (name: string): string => (currentPath ? `${currentPath}/${name}` : name);
  const dlUrl = (name: string): string =>
    fileUrl(`/files/services/${activeId}/download?path=${encodeURIComponent(entryPath(name))}`);

  // The window grows while the properties panel is open (the same pattern
  // do explorador normal) e volta a encolher ao fechar ou desmontar.
  useEffect(() => {
    if (!propsOpen) return;
    void growWindow(PROPS_PANEL_DELTA);
    return () => void growWindow(-PROPS_PANEL_DELTA);
  }, [propsOpen]);

  // Closes the row's actions menu on an outside click, the same pattern as the
  // normal explorer, where each menu owns its own state.
  useEffect(() => {
    if (!menuFor) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (!(event.target as HTMLElement).closest('.files-menu, .files-row-actions')) setMenuFor(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [menuFor]);

  // The same for the background context menu (right-click on empty space).
  useEffect(() => {
    if (!bgMenu) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (!(event.target as HTMLElement).closest('.files-context-menu')) setBgMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [bgMenu]);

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
    // Deleting is permanent here — a real folder has no Trash — hence the warning.
    if (!confirm(`Delete "${name}" from this service's folder? This can't be undone.`)) return;
    const p = currentPath ? `${currentPath}/${name}` : name;
    try {
      await api('DELETE', `/files/services/${activeId}?path=${encodeURIComponent(p)}`);
      await loadEntries(activeId, pathStack);
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const rename = async (name: string): Promise<void> => {
    if (!activeId) return;
    const next = prompt('New name', name);
    if (next === null || !next.trim() || next.trim() === name) return;
    const p = currentPath ? `${currentPath}/${name}` : name;
    try {
      await api('PATCH', `/files/services/${activeId}/rename`, { path: p, name: next.trim() });
      await loadEntries(activeId, pathStack);
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const moveEntry = async (sourcePath: string, destDir: string): Promise<void> => {
    if (!activeId) return;
    setError('');
    try {
      await api('PATCH', `/files/services/${activeId}/move`, { path: sourcePath, dir: destDir });
      await loadEntries(activeId, pathStack);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const openEntryProps = (entry: ServiceShareEntry): void => {
    setSelected(entry);
    setPropsOpen(true);
  };

  // Drag and drop within the share, moving into subfolders or back via the
  // breadcrumbs. files:write only; the server validates the rest.
  const dndSource = (entry: ServiceShareEntry): Record<string, unknown> =>
    write
      ? {
          draggable: true,
          onDragStart: (e: ReactDragEvent) => {
            dragItem.current = { name: entry.name, path: entryPath(entry.name), kind: entry.kind };
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', entry.name);
            const ghost = document.createElement('div');
            ghost.className = 'files-drag-ghost';
            ghost.textContent = entry.name;
            document.body.appendChild(ghost);
            e.dataTransfer.setDragImage(ghost, 14, 14);
            setTimeout(() => ghost.remove(), 0);
          },
          onDragEnd: () => {
            dragItem.current = null;
            setDropTarget(null);
          },
        }
      : {};
  const dndFolderTarget = (entry: ServiceShareEntry): Record<string, unknown> => {
    if (!write || entry.kind !== 'folder') return {};
    const targetDir = entryPath(entry.name);
    return {
      onDragOver: (e: ReactDragEvent) => {
        const d = dragItem.current;
        // don't drop onto itself, or where it already is
        if (d && d.path !== targetDir && d.path !== `${targetDir}/${d.name}`) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          setDropTarget(entry.name);
        }
      },
      onDragLeave: () => setDropTarget((c) => (c === entry.name ? null : c)),
      onDrop: (e: ReactDragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        const d = dragItem.current;
        setDropTarget(null);
        if (d && d.path !== targetDir) void moveEntry(d.path, targetDir);
      },
    };
  };
  // Largar num crumb move o item para essa pasta ancestral (ex.: "tirar para
  // out". A depth of -1 is the share's root, the service-name crumb.
  const crumbDrop = (destDir: string, key: string): Record<string, unknown> =>
    write
      ? {
          onDragOver: (e: ReactDragEvent) => {
            const d = dragItem.current;
            const parentDir = d ? d.path.split('/').slice(0, -1).join('/') : null;
            if (d && parentDir !== destDir) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDropTarget(key); }
          },
          onDragLeave: () => setDropTarget((c) => (c === key ? null : c)),
          onDrop: (e: ReactDragEvent) => {
            e.preventDefault();
            const d = dragItem.current;
            setDropTarget(null);
            if (d) void moveEntry(d.path, destDir);
          },
        }
      : {};

  const entryMenu = (entry: ServiceShareEntry): JSX.Element => {
    const MENU_W = 190;
    const MENU_H = 180;
    const a = menuAt ?? { x: 0, y: 0 };
    const left = Math.max(8, Math.min(a.x - MENU_W, window.innerWidth - MENU_W - 8));
    const top = Math.max(8, Math.min(a.y, window.innerHeight - MENU_H - 8));
    return (
    <div
      className="files-menu"
      style={{ position: 'fixed', left, top, right: 'auto', zIndex: 45 }}
      onClick={(e) => e.stopPropagation()}
    >
      <a className="files-menu-item" href={dlUrl(entry.name)} download onClick={() => setMenuFor(null)}>
        <Download size={14} /> Download{entry.kind === 'folder' ? ' (.zip)' : ''}
      </a>
      {write && (
        <>
          <button type="button" className="files-menu-item" onClick={() => { setMenuFor(null); void rename(entry.name); }}>
            <FileText size={14} /> Rename
          </button>
          <button type="button" className="files-menu-item danger" onClick={() => { setMenuFor(null); void remove(entry.name); }}>
            <Trash2 size={14} /> Delete
          </button>
        </>
      )}
    </div>
    );
  };

  // Opens or closes an entry's `⋮` menu, anchored to its button.
  const toggleMenu = (entry: ServiceShareEntry, event: ReactMouseEvent): void => {
    event.stopPropagation();
    if (menuFor === entry.name) {
      setMenuFor(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    setMenuAt({ x: rect.right, y: rect.bottom });
    setMenuFor(entry.name);
  };

  const entryHandlers = (entry: ServiceShareEntry): Record<string, unknown> => ({
    onClick: () => openEntryProps(entry),
    onDoubleClick: () => entry.kind === 'folder' && openFolder(entry.name),
    onContextMenu: (e: ReactMouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setSelected(entry);
      setBgMenu(null);
      setMenuAt({ x: e.clientX, y: e.clientY });
      setMenuFor(entry.name);
    },
  });

  // Ícone por tipo (tamanho 16; a grelha Icons amplia-o via CSS, como no normal).
  const entryIcon = (entry: ServiceShareEntry): JSX.Element => {
    if (entry.kind === 'folder') return <Folder size={16} aria-hidden />;
    const ext = extOf(entry.name);
    if (IMAGE_EXT.has(ext)) return <FileImage size={16} aria-hidden />;
    if (TEXT_EXT.has(ext)) return <FileText size={16} aria-hidden />;
    if (CODE_EXT.has(ext)) return <FileCode size={16} aria-hidden />;
    return <File size={16} aria-hidden />;
  };

  // The service list, the view's top level.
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
                <AppLogo slug={s.slug} name={s.name} size="lg" />
                <span>{s.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Inside a service: a browser over the real folder. A fragment (explorer plus
  // de propriedades), como o explorador normal.
  const selectedIsImage = selected ? IMAGE_EXT.has(extOf(selected.name)) : false;
  return (
    <>
      <div
        className="files-explorer"
        onContextMenu={(event) => {
          if ((event.target as HTMLElement).closest('input, textarea')) return;
          event.preventDefault();
          if (!write) {
            setBgMenu(null);
            return;
          }
          setMenuFor(null);
          setBgMenu({ x: event.clientX, y: event.clientY });
        }}
      >
        <div className="files-toolbar">
          <div className="files-breadcrumb">
            <span className="files-crumb">
              <button type="button" className="files-crumb-btn" onClick={backToServices}>Services</button>
            </span>
            <span className="files-crumb">
              <ChevronRight size={13} aria-hidden />
              <button
                type="button"
                className={`files-crumb-btn ${dropTarget === 'crumb:root' ? 'drop-target' : ''}`}
                onClick={() => goToDepth(0)}
                {...crumbDrop('', 'crumb:root')}
              >
                {serviceName}
              </button>
            </span>
            {pathStack.map((seg, i) => (
              <span key={`${seg}-${i}`} className="files-crumb">
                <ChevronRight size={13} aria-hidden />
                <button
                  type="button"
                  className={`files-crumb-btn ${dropTarget === `crumb:${i}` ? 'drop-target' : ''}`}
                  onClick={() => goToDepth(i + 1)}
                  {...(i < pathStack.length - 1 ? crumbDrop(pathStack.slice(0, i + 1).join('/'), `crumb:${i}`) : {})}
                >
                  {seg}
                </button>
              </span>
            ))}
          </div>
          <div className="row">
            {write && (
              <>
                <button type="button" className="btn ghost icon" aria-label="New folder" onClick={() => setCreatingFolder((v) => !v)}>
                  <FolderPlus size={16} />
                </button>
                <button type="button" className="btn ghost icon" aria-label="Upload" onClick={() => fileInputRef.current?.click()}>
                  <Upload size={16} />
                </button>
                <input ref={fileInputRef} type="file" hidden onChange={(e) => void onPickFile(e)} />
              </>
            )}
            <div className="files-layout-toggle" role="group" aria-label="View">
              {LAYOUTS.map((l) => (
                <button
                  key={l.key}
                  type="button"
                  className={`btn ghost icon ${layout === l.key ? 'active' : ''}`}
                  aria-label={l.label}
                  aria-pressed={layout === l.key}
                  title={l.label}
                  onClick={() => changeLayout(l.key)}
                >
                  <l.icon size={16} />
                </button>
              ))}
            </div>
          </div>
        </div>

        {creatingFolder && (
          <form className="files-newfolder" onSubmit={(event) => { event.preventDefault(); void createFolder(); }}>
            <input
              className="input"
              placeholder="Folder name"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { setCreatingFolder(false); setNewFolderName(''); } }}
              autoFocus
            />
            <button type="submit" className="btn primary">Create</button>
            <button type="button" className="btn ghost" onClick={() => { setCreatingFolder(false); setNewFolderName(''); }}>Cancel</button>
          </form>
        )}

        {error && <p className="error-text" role="alert">{error}</p>}

        {layout === 'icons' ? (
          <div className="files-grid">
            {entries.map((entry) => (
              <div
                key={entry.name}
                className={`files-tile ${selected?.name === entry.name ? 'active' : ''} ${dropTarget === entry.name ? 'drop-target' : ''}`}
                {...entryHandlers(entry)}
                {...dndSource(entry)}
                {...dndFolderTarget(entry)}
              >
                <span className="files-tile-icon">{entryIcon(entry)}</span>
                <span className="files-tile-name" title={entry.name}>{entry.name}</span>
                <button
                  type="button"
                  className="btn ghost icon files-tile-menu-btn files-row-actions"
                  aria-label="More actions"
                  onClick={(e) => toggleMenu(entry, e)}
                >
                  <MoreVertical size={15} />
                </button>
                {menuFor === entry.name && entryMenu(entry)}
              </div>
            ))}
          </div>
        ) : (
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
                <tr
                  key={entry.name}
                  {...entryHandlers(entry)}
                  {...dndSource(entry)}
                  {...dndFolderTarget(entry)}
                  className={`${selected?.name === entry.name ? 'active' : ''} ${dropTarget === entry.name ? 'drop-target' : ''}`}
                >
                  <td>
                    <span className="files-name-cell">
                      {entryIcon(entry)}
                      <span>{entry.name}</span>
                    </span>
                  </td>
                  <td className="num">{entry.kind === 'file' || entry.size > 0 ? formatBytes(entry.size) : '—'}</td>
                  <td>{dateLabel(entry.modified)}</td>
                  <td className="files-row-actions">
                    <button
                      type="button"
                      className="btn ghost icon"
                      aria-label="More actions"
                      onClick={(event) => toggleMenu(entry, event)}
                    >
                      <MoreVertical size={15} />
                    </button>
                    {menuFor === entry.name && entryMenu(entry)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {entries.length === 0 && (
          <p className="empty-state" style={{ textAlign: 'left' }}>
            This folder is empty. Upload files here and <strong>{serviceName}</strong> will see them.
          </p>
        )}

        {bgMenu && (
          <div
            className="files-menu files-context-menu"
            style={{ top: bgMenu.y, left: bgMenu.x }}
            onClick={(event) => event.stopPropagation()}
          >
            <button type="button" className="files-menu-item" onClick={() => { setBgMenu(null); setCreatingFolder(true); }}>
              <FolderPlus size={14} /> New folder
            </button>
            <button type="button" className="files-menu-item" onClick={() => { setBgMenu(null); fileInputRef.current?.click(); }}>
              <Upload size={14} /> Upload file
            </button>
          </div>
        )}
      </div>

      {propsOpen && selected && (
        <div className="files-props">
          <div className="files-props-head">
            <h3>Properties</h3>
            <button type="button" className="btn ghost icon" aria-label="Close" onClick={() => setPropsOpen(false)}>
              <X size={15} />
            </button>
          </div>
          {selectedIsImage && <img className="files-preview-image" src={dlUrl(selected.name)} alt={selected.name} />}
          <div className="files-props-list">
            <div className="files-props-row"><span>Name</span><strong>{selected.name}</strong></div>
            <div className="files-props-row"><span>Type</span><strong>{selected.kind === 'folder' ? 'Folder' : (extOf(selected.name).toUpperCase() || 'File')}</strong></div>
            {(selected.kind === 'file' || selected.size > 0) && (
              <div className="files-props-row"><span>Size</span><strong>{formatBytes(selected.size)}</strong></div>
            )}
            <div className="files-props-row"><span>Modified</span><strong>{dateLabel(selected.modified)}</strong></div>
          </div>
          <div className="files-props-actions">
            <a className="btn ghost" href={dlUrl(selected.name)} download>
              <Download size={14} /> Download{selected.kind === 'folder' ? ' (.zip)' : ''}
            </a>
            {write && (
              <>
                <button type="button" className="btn ghost" onClick={() => void rename(selected.name)}>
                  <FileText size={14} /> Rename
                </button>
                <button type="button" className="btn danger" onClick={() => void remove(selected.name)}>
                  <Trash2 size={14} /> Delete
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
