import { LogOut, Settings } from 'lucide-react';

/** Rodapé do conceito: separador, definições e sair. */
export function PocketFooter({
  onSettings,
  onLogout,
}: {
  onSettings: () => void;
  onLogout: () => void;
}): JSX.Element {
  return (
    <div className="pocket-footer">
      <button type="button" className="pocket-item" onClick={onSettings} data-tip="Definições">
        <Settings size={17} aria-hidden />
        <span className="pocket-item-label">Definições</span>
      </button>
      <button type="button" className="pocket-item" onClick={onLogout} data-tip="Sair">
        <LogOut size={17} aria-hidden />
        <span className="pocket-item-label">Sair</span>
      </button>
    </div>
  );
}
