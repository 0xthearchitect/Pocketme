import type { ReactNode } from 'react';
import { startResizeDragging } from '../../desktop/tauri';

/**
 * Moldura do widget: o painel navy com cantos arredondados.
 *
 * The window is frameless and transparent, so everything that looks like a
 * "window" is
 * CSS.
 */
export function PocketFrame({
  children,
  dragStrip = false,
  grip = false,
}: {
  children: ReactNode;
  /** Drag strip at the top, for screens with no header of their own. */
  dragStrip?: boolean;
  /**
   * Resize grip. Only when the frame is the whole window (login): with cards
   * beside it, the grip belongs to the window's corner, not the sidebar's.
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
            title="Resize"
          />
        )}
      </div>
    </div>
  );
}
