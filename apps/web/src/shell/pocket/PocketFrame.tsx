import type { ReactNode } from 'react';
import { startResizeDragging } from '../../desktop/tauri';

/**
 * Moldura do widget: o painel navy com cantos arredondados.
 *
 * A janela é frameless e transparente, por isso tudo o que parece "janela" é
 * CSS.
 */
export function PocketFrame({
  children,
  dragStrip = false,
  grip = false,
}: {
  children: ReactNode;
  /** Faixa de arrasto no topo, para ecrãs sem header próprio (ex.: login). */
  dragStrip?: boolean;
  /**
   * Pega de redimensionar. Só quando a moldura é a janela toda (login): com
   * cartões ao lado, a pega pertence ao canto da janela, não ao da sidebar.
   */
  grip?: boolean;
}): JSX.Element {
  return (
    <div className="pocket-root">
      <div className="pocket-window">
        {dragStrip && <div className="pocket-dragstrip" data-tauri-drag-region />}
        {children}
        {grip && (
          <div
            className="pocket-grip"
            onPointerDown={() => void startResizeDragging()}
            role="presentation"
            title="Redimensionar"
          />
        )}
      </div>
    </div>
  );
}
