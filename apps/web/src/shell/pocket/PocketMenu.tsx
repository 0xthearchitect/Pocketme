import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { AppLogo } from '../../appLogos';
import type { NavEntry, NavSubItem } from '../../registry';

/**
 * Module menu with large items. The entries come from the registry, and the
 * presentation is the shell's decoration rather than the module's, so the
 * business overlay needs to know none of this (ADR-0002).
 *
 * The chevron appears only on expandable modules. Clicking it rotates it down
 * and opens an accordion beneath the item with the sub-items the module
 * supplies; clicking the label still opens the module's pane beside it.
 */
export function PocketMenu({
  nav,
  badgeFor,
  activeKey,
  onOpen,
}: {
  nav: NavEntry[];
  badgeFor: (key: string) => number;
  /** The module open in the pane, if any. */
  activeKey: string | null;
  onOpen: (key: string) => void;
}): JSX.Element {
  return (
    <nav className="pocket-menu" aria-label="Modules">
      <div className="pocket-menu-items">
        {nav.map((entry) => (
          <PocketMenuItem
            key={entry.key}
            entry={entry}
            active={entry.key === activeKey}
            badge={badgeFor(entry.key)}
            onOpen={onOpen}
          />
        ))}
      </div>
    </nav>
  );
}

function PocketMenuItem({
  entry,
  active,
  badge,
  onOpen,
}: {
  entry: NavEntry;
  active: boolean;
  badge: number;
  onOpen: (key: string) => void;
}): JSX.Element {
  const Icon = entry.icon;
  const [expanded, setExpanded] = useState(false);
  const [subItems, setSubItems] = useState<NavSubItem[] | null>(null);
  const [loading, setLoading] = useState(false);

  const mainButton = (
    <button
      type="button"
      className={`pocket-item ${active ? 'active' : ''}`}
      onClick={() => onOpen(entry.key)}
      aria-current={active ? 'page' : undefined}
      data-tip={entry.label}
    >
      <Icon size={18} aria-hidden />
      <span className="pocket-item-label">{entry.label}</span>
      {badge > 0 && <span className="count-badge">{badge > 99 ? '99+' : badge}</span>}
    </button>
  );

  if (!entry.expandable) return mainButton;

  const toggle = async (): Promise<void> => {
    const next = !expanded;
    setExpanded(next);
    // Reloads on every open, since service state changes underneath.
    if (next && entry.loadSubItems) {
      setLoading(true);
      try {
        setSubItems(await entry.loadSubItems());
      } catch {
        setSubItems([]);
      } finally {
        setLoading(false);
      }
    }
  };

  return (
    <div className="pocket-item-group">
      <div className="pocket-item-row">
        {mainButton}
        <button
          type="button"
          className="pocket-expand"
          onClick={() => void toggle()}
          aria-expanded={expanded}
          aria-label={expanded ? `Collapse ${entry.label}` : `Expand ${entry.label}`}
        >
          <ChevronRight className={`pocket-chevron ${expanded ? 'open' : ''}`} size={18} aria-hidden />
        </button>
      </div>

      {expanded && (
        <ul className="pocket-subitems">
          {loading && <li className="pocket-subitem muted">Loading…</li>}
          {!loading && subItems?.length === 0 && <li className="pocket-subitem muted">No apps</li>}
          {subItems?.map((item) => (
            <li key={item.id}>
              <button type="button" className="pocket-subitem" onClick={item.onSelect}>
                {item.slug && <AppLogo slug={item.slug} name={item.label} size="sm" />}
                <span className="pocket-subitem-label">{item.label}</span>
                <span className={`pocket-subitem-dot ${item.status === 'running' ? 'on' : ''}`} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
