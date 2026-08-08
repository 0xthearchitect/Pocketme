import { Minus, PanelLeftClose, PanelLeftOpen, Pin, PinOff } from 'lucide-react';
import type { Me } from '../../api';
import { avatarFace } from '../../avatar';
import { isTauri } from '../../desktop/tauri';

/**
 * Barra do topo: identidade à esquerda, controlos de janela à direita.
 * É também a zona de arrasto — a janela não tem barra de título do sistema.
 *
 * Fixar-por-cima e esconder-na-bandeja são operações sobre uma JANELA: no
 * browser (acesso pelo browser, ver core/web.ts no servidor) não há janela
 * nossa, as funções são no-op e os botões prometiam o que não acontece — por
 * isso não se desenham. Encolher para rail fica: é uma preferência de layout,
 * vale nos dois sítios.
 */
export function PocketHeader({
  me,
  pinned,
  rail,
  onTogglePin,
  onToggleRail,
  onOpenProfile,
  onHide,
}: {
  me: Me;
  pinned: boolean;
  /** true quando o widget está encolhido a rail de ícones. */
  rail: boolean;
  onTogglePin: () => void;
  onToggleRail: () => void;
  onOpenProfile: () => void;
  onHide: () => void;
}): JSX.Element {
  const face = avatarFace(me.display_name, me.avatar_color, me.avatar_image);
  return (
    <header className="pocket-header" data-tauri-drag-region>
      <button
        type="button"
        className="avatar"
        style={face.style}
        onClick={onOpenProfile}
        title="My profile"
        aria-label="Open my profile"
      >
        {face.initials}
      </button>

      <div className="hello" data-tauri-drag-region>
        <span className="hi" data-tauri-drag-region>
          Hi!
        </span>
        <strong data-tauri-drag-region>{me.display_name}</strong>
      </div>

      <div className="pocket-controls">
        <button
          type="button"
          className="pocket-ctrl"
          onClick={onToggleRail}
          title={rail ? 'Expand panel' : 'Collapse panel'}
          aria-label={rail ? 'Expand panel' : 'Collapse panel'}
        >
          {rail ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
        </button>
        {isTauri() && (
          <>
            <button
              type="button"
              className={`pocket-ctrl ${pinned ? 'on' : ''}`}
              onClick={onTogglePin}
              aria-pressed={pinned}
              title={pinned ? 'Unpin' : 'Pin on top'}
              aria-label={pinned ? 'Unpin' : 'Pin on top'}
            >
              {pinned ? <PinOff size={14} /> : <Pin size={14} />}
            </button>
            <button
              type="button"
              className="pocket-ctrl"
              onClick={onHide}
              title="Hide to tray"
              aria-label="Hide to tray"
            >
              <Minus size={14} />
            </button>
          </>
        )}
      </div>
    </header>
  );
}
