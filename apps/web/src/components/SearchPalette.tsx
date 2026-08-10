import { File, Folder, Hash, LayoutGrid, Package, Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, can, type Me, type ModuleManifest } from '../api';
import { getModules } from '../registry';

export interface SearchTarget {
  view: string;
  focusId?: string;
}

interface Item {
  group: string;
  icon: typeof Hash;
  label: string;
  sub?: string;
  target: SearchTarget;
}

const normalize = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

/** Group order in the results, so the list doesn't reshuffle as data arrives. */
const GROUP_ORDER = ['Go to', 'Channels', 'Files', 'Apps', 'People', 'Products', 'Customers'];
const groupRank = (group: string): number => {
  const i = GROUP_ORDER.indexOf(group);
  return i === -1 ? GROUP_ORDER.length : i;
};

/**
 * Search field and results, with no chrome around them. The caller decides the
 * wrapper: a modal in the browser, a panel card in the pocket.
 *
 * Most sources are listed once and filtered in memory. Files are the exception:
 * there can be far too many to preload, so they're fetched per query from the
 * server's own search endpoint, debounced.
 */
export function SearchBody({
  me,
  modules,
  onNavigate,
}: {
  me: Me;
  modules: ModuleManifest[];
  onNavigate: (target: SearchTarget) => void;
}): JSX.Element {
  const [items, setItems] = useState<Item[]>([]);
  const [fileHits, setFileHits] = useState<Item[]>([]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const active = useMemo(() => new Set(modules.map((m) => m.name)), [modules]);
  const canSearchFiles = active.has('files') && can(me, 'files:read');

  useEffect(() => {
    inputRef.current?.focus();
    const allowed = (module: string, permission: string): boolean =>
      active.has(module) && can(me, permission);

    // The modules themselves, so the palette also works as a "go to" — the
    // same filter the sidebar uses, so it never offers a page that isn't there.
    const pages: Item[] = getModules()
      .filter((entry) => (entry.core || active.has(entry.module)) && can(me, entry.permission))
      .map((entry) => ({
        group: 'Go to', icon: entry.icon, label: entry.label,
        target: { view: entry.key },
      }));

    const wants: Promise<Item[]>[] = [];

    if (allowed('chat', 'chat:read')) {
      wants.push(
        api<{ id: string; name: string }[]>('GET', '/chat/channels').then((rows) =>
          rows.map((c) => ({
            group: 'Channels', icon: Hash, label: c.name,
            target: { view: 'chat', focusId: c.id },
          })),
        ),
      );
    }
    if (allowed('services', 'services:read')) {
      wants.push(
        api<{ id: string; name: string; status: string }[]>('GET', '/services').then((rows) =>
          rows.map((s) => ({
            group: 'Apps', icon: LayoutGrid, label: s.name, sub: s.status,
            target: { view: 'services', focusId: s.id },
          })),
        ),
      );
    }
    if (can(me, 'users:read')) {
      wants.push(
        api<{ id: string; username: string; display_name: string; role: string }[]>('GET', '/users').then((rows) =>
          rows.map((u) => ({
            group: 'People', icon: Users, label: u.display_name || u.username,
            sub: `@${u.username} · ${u.role}`,
            target: { view: 'users' },
          })),
        ),
      );
    }
    if (allowed('products', 'products:read')) {
      wants.push(
        api<{ id: string; sku: string; name: string }[]>('GET', '/products').then((rows) =>
          rows.map((p) => ({
            group: 'Products', icon: Package, label: p.name, sub: p.sku,
            target: { view: 'products' },
          })),
        ),
      );
    }
    if (allowed('customers', 'customers:read')) {
      wants.push(
        api<{ id: string; name: string }[]>('GET', '/customers').then((rows) =>
          rows.map((c) => ({
            group: 'Customers', icon: Users, label: c.name,
            target: { view: 'customers' },
          })),
        ),
      );
    }
    void Promise.allSettled(wants).then((results) =>
      setItems([...pages, ...results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))]),
    );
  }, [me, active]);

  // Files come from the server per keystroke — there may be thousands, and the
  // endpoint requires a term. Debounced so typing doesn't fire a request a
  // character; the ignore flag drops responses that a newer query superseded.
  useEffect(() => {
    const q = query.trim();
    if (!canSearchFiles || q.length < 2) {
      setFileHits([]);
      return;
    }
    let ignore = false;
    const timer = setTimeout(() => {
      api<{ id: string; name: string; kind: string }[]>(
        'GET', `/files/search?q=${encodeURIComponent(q)}`,
      )
        .then((rows) => {
          if (ignore) return;
          setFileHits(
            rows.slice(0, 20).map((f) => ({
              group: 'Files', icon: f.kind === 'folder' ? Folder : File, label: f.name,
              target: { view: 'files' },
            })),
          );
        })
        .catch(() => {
          if (!ignore) setFileHits([]);
        });
    }, 180);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [query, canSearchFiles]);

  const filtered = useMemo(() => {
    const q = normalize(query.trim());
    const hits = q
      ? items.filter((item) => normalize(`${item.label} ${item.sub ?? ''}`).includes(q))
      : items;
    return [...hits, ...fileHits]
      .sort((a, b) => groupRank(a.group) - groupRank(b.group))
      .slice(0, 40);
  }, [items, fileHits, query]);

  useEffect(() => setSelected(0), [query]);

  const go = (item: Item | undefined): void => {
    if (item) onNavigate(item.target);
  };

  let lastGroup = '';
  return (
    <div className="search-body">
      <input
        ref={inputRef}
        className="search-input"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search pages, channels, files, apps, people…"
        aria-label="Search"
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setSelected((s) => Math.min(s + 1, filtered.length - 1));
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            setSelected((s) => Math.max(s - 1, 0));
          }
          if (event.key === 'Enter') go(filtered[selected]);
        }}
      />
      <div className="palette-results">
        {filtered.map((item, index) => {
          const Icon = item.icon;
          const header = item.group !== lastGroup ? item.group : null;
          lastGroup = item.group;
          return (
            <div key={`${item.group}-${item.label}-${index}`}>
              {header && <div className="palette-group">{header}</div>}
              <button
                type="button"
                className={`palette-item ${index === selected ? 'selected' : ''}`}
                onClick={() => go(item)}
                onMouseEnter={() => setSelected(index)}
              >
                <Icon size={15} aria-hidden />
                <span>{item.label}</span>
                {item.sub && <span className="sub">{item.sub}</span>}
              </button>
            </div>
          );
        })}
        {filtered.length === 0 && <p className="empty-state">No results.</p>}
      </div>
    </div>
  );
}

/** Search as a modal — the full-page shell. */
export function SearchPalette({
  me,
  modules,
  onNavigate,
  onClose,
}: {
  me: Me;
  modules: ModuleManifest[];
  onNavigate: (target: SearchTarget) => void;
  onClose: () => void;
}): JSX.Element {
  return (
    <div className="palette-overlay" onMouseDown={onClose} role="dialog" aria-label="Search">
      <div className="palette" onMouseDown={(event) => event.stopPropagation()}>
        <SearchBody
          me={me}
          modules={modules}
          onNavigate={(target) => {
            onNavigate(target);
            onClose();
          }}
        />
      </div>
    </div>
  );
}
