import { ChevronRight } from 'lucide-react';
import type { NavEntry } from '../../registry';

/**
 * Menu de módulos: itens grandes com chevron, como no conceito. As entradas
 * vêm do registry — o chevron é decoração do shell, nunca do módulo, para o
 * overlay business não ter de saber nada disto (ADR-0002).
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
    <nav className="pocket-menu" aria-label="Módulos">
      <div className="pocket-menu-items">
        {nav.map((entry) => {
          const Icon = entry.icon;
          const badge = badgeFor(entry.key);
          return (
            <button
              key={entry.key}
              type="button"
              className={`pocket-item ${entry.key === activeKey ? 'active' : ''}`}
              onClick={() => onOpen(entry.key)}
              aria-current={entry.key === activeKey ? 'page' : undefined}
              data-tip={entry.label}
            >
              <Icon size={18} aria-hidden />
              <span className="pocket-item-label">{entry.label}</span>
              {badge > 0 && <span className="count-badge">{badge > 99 ? '99+' : badge}</span>}
              <ChevronRight className="pocket-chevron" size={18} aria-hidden />
            </button>
          );
        })}
      </div>
    </nav>
  );
}
