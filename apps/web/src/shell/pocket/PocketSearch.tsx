import { Search } from 'lucide-react';

/** The search pill. Opens the search panel (Ctrl/Cmd+F). */
export function PocketSearch({
  active,
  onOpen,
}: {
  active: boolean;
  onOpen: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      className={`pocket-search ${active ? 'active' : ''}`}
      onClick={onOpen}
      aria-pressed={active}
      data-tip="Search"
    >
      <Search size={15} aria-hidden />
      <span>Search…</span>
      <kbd>Ctrl F</kbd>
    </button>
  );
}
