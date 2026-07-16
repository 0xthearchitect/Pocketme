import { CheckSquare, FileText, Hash, Package, Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, can, type Me, type ModuleManifest } from '../api';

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

/**
 * Campo de pesquisa e resultados, sem chrome à volta. Quem chama decide o
 * invólucro: modal no browser, cartão do painel no pocket.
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
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const active = new Set(modules.map((m) => m.name));
    const wants: Promise<Item[]>[] = [];
    const allowed = (module: string, permission: string): boolean =>
      active.has(module) && can(me, permission);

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
    if (allowed('wiki', 'wiki:read')) {
      wants.push(
        api<{ slug: string; title: string }[]>('GET', '/wiki').then((rows) =>
          rows.map((p) => ({
            group: 'Wiki', icon: FileText, label: p.title, sub: p.slug,
            target: { view: 'wiki', focusId: p.slug },
          })),
        ),
      );
    }
    if (allowed('tasks', 'tasks:read')) {
      wants.push(
        api<{ id: string; title: string; status: string }[]>('GET', '/tasks').then((rows) =>
          rows.map((t) => ({
            group: 'Tasks', icon: CheckSquare, label: t.title, sub: t.status,
            target: { view: 'tasks' },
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
      setItems(results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))),
    );
  }, [me, modules]);

  const filtered = useMemo(() => {
    const q = normalize(query.trim());
    const hits = q
      ? items.filter((item) => normalize(`${item.label} ${item.sub ?? ''}`).includes(q))
      : items;
    return hits.slice(0, 40);
  }, [items, query]);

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
        placeholder="Search channels, pages, tasks, products…"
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

/** A pesquisa como modal — o shell de página inteira (browser). */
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
