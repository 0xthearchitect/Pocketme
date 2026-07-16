import { Search } from 'lucide-react';

/** Pílula de pesquisa do conceito. Abre a paleta global (Ctrl/⌘+F). */
export function PocketSearch({ onOpen }: { onOpen: () => void }): JSX.Element {
  return (
    <button type="button" className="pocket-search" onClick={onOpen} data-tip="Procurar">
      <Search size={15} aria-hidden />
      <span>Procurar…</span>
      <kbd>Ctrl F</kbd>
    </button>
  );
}
