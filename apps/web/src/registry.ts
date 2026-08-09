import type { LucideIcon } from 'lucide-react';

/**
 * A module's navigation entry. The core registers its own modules; an overlay
 * registers its own through registerModule, without the core knowing any
 * proprietary code.
 */
export interface NavEntry {
  key: string;
  label: string;
  icon: LucideIcon;
  /** The module's name in the server's /modules, to filter by active edition. */
  module: string;
  permission: string;
  /** Stable ordering between core and overlays. */
  order: number;
  /** Platform module: always present, independent of /modules. */
  core?: boolean;
  /** Content pane size on the desktop, on first open. */
  paneSize?: { width: number; height: number };
  /**
   * The view draws its own cards, so the pane doesn't wrap it in a single one.
   */
  rendersOwnCards?: boolean;
  /**
   * Shows the chevron on the sidebar item, marking a module that expands — a
   * centre that can add pages to the sidebar as you install things. Only
   * expandable modules get it; a leaf module doesn't.
   */
  expandable?: boolean;
  /**
   * Supplies the sub-items shown when the item expands. The shell doesn't know
   * what they are: the module returns them with their own click behaviour,
   * keeping the registry agnostic (ADR-0002).
   */
  loadSubItems?: () => Promise<NavSubItem[]>;
  render: (focusId?: string) => JSX.Element;
}

/** A navigation sub-item, such as an installed service under "Services". */
export interface NavSubItem {
  id: string;
  label: string;
  /** The app's slug, for showing its logo (optional). */
  slug?: string;
  /** Status, for the colour dot: 'running' is green, absent or stopped is dimmed. */
  status?: string;
  onSelect: () => void;
}

const registry = new Map<string, NavEntry>();

export function registerModule(entry: NavEntry): void {
  registry.set(entry.key, entry);
}

export function getModules(): NavEntry[] {
  return [...registry.values()].sort((a, b) => a.order - b.order);
}
