import { Minus, PanelLeftClose, PanelLeftOpen, Pin, PinOff } from 'lucide-react';
import type { Me } from '../../api';
import { colorFor, initialsOf } from '../../avatar';

/**
 * Barra do topo: identidade à esquerda, controlos de janela à direita.
 * É também a zona de arrasto — a janela não tem barra de título do sistema.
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
  return (
    <header className="pocket-header" data-tauri-drag-region>
      <button
        type="button"
        className="avatar"
        style={{ background: colorFor(me.display_name, me.avatar_color) }}
        onClick={onOpenProfile}
        title="O meu perfil"
        aria-label="Abrir o meu perfil"
      >
        {initialsOf(me.display_name)}
      </button>

      <div className="hello" data-tauri-drag-region>
        <span className="hi" data-tauri-drag-region>
          Olá!
        </span>
        <strong data-tauri-drag-region>{me.display_name}</strong>
      </div>

      <div className="pocket-controls">
        <button
          type="button"
          className="pocket-ctrl"
          onClick={onToggleRail}
          title={rail ? 'Expandir painel' : 'Encolher painel'}
          aria-label={rail ? 'Expandir painel' : 'Encolher painel'}
        >
          {rail ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
        </button>
        <button
          type="button"
          className={`pocket-ctrl ${pinned ? 'on' : ''}`}
          onClick={onTogglePin}
          aria-pressed={pinned}
          title={pinned ? 'Desafixar' : 'Fixar por cima'}
          aria-label={pinned ? 'Desafixar' : 'Fixar por cima'}
        >
          {pinned ? <PinOff size={14} /> : <Pin size={14} />}
        </button>
        <button
          type="button"
          className="pocket-ctrl"
          onClick={onHide}
          title="Esconder para a bandeja"
          aria-label="Esconder para a bandeja"
        >
          <Minus size={14} />
        </button>
      </div>
    </header>
  );
}
