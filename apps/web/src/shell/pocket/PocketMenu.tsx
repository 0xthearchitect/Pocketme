import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { AppLogo } from '../../appLogos';
import type { NavEntry, NavSubItem } from '../../registry';

/**
 * Menu de módulos: itens grandes, como no conceito. As entradas vêm do
 * registry — a apresentação é decoração do shell, nunca do módulo, para o
 * overlay business não ter de saber nada disto (ADR-0002).
 *
 * A setinha (chevron) só aparece nos módulos expansíveis (entry.expandable) —
 * hoje o Services. Clicá-la roda-a para baixo e abre, por baixo do item, um
 * acordeão com os sub-itens que o módulo fornece (loadSubItems); clicar no
 * rótulo continua a abrir o painel do módulo ao lado.
 */
export function PocketMenu({
  nav,
  badgeFor,
  activeKey,
  onOpen,
}: {
  nav: NavEntry[];
  badgeFor: (key: string) => number;
  /** Módulo aberto na popup, se algum. */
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
    // Recarrega sempre que abre — o estado dos serviços muda por baixo.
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
          aria-label={expanded ? `Recolher ${entry.label}` : `Expandir ${entry.label}`}
        >
          <ChevronRight className={`pocket-chevron ${expanded ? 'open' : ''}`} size={18} aria-hidden />
        </button>
      </div>

      {expanded && (
        <ul className="pocket-subitems">
          {loading && <li className="pocket-subitem muted">A carregar…</li>}
          {!loading && subItems?.length === 0 && <li className="pocket-subitem muted">Sem apps</li>}
          {subItems?.map((item) => (
            <li key={item.id}>
              <button type="button" className="pocket-subitem" onClick={item.onSelect}>
                {item.slug && <AppLogo slug={item.slug} name={item.label} size="sm" />}
                <span className="pocket-subitem-label">{item.label}</span>
                {item.available ? (
                  <span className="pocket-subitem-tag">disponível</span>
                ) : (
                  <span className={`pocket-subitem-dot ${item.status === 'running' ? 'on' : ''}`} aria-hidden />
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
