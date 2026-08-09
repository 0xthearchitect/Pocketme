import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * A themed dropdown replacing the native <select>, whose option list the OS
 * draws without following the theme. Follows the pattern
 * visual dos menus dos Files.
 *
 * The list opens in a portal positioned `fixed` from the trigger rather than
 * `absolute` in flow, so an ancestor with `overflow` can't clip it — such as the
 * Security permissions table, which scrolls horizontally.
 * Fecha ao clicar fora, ao rolar e ao carregar em Escape.
 */
export interface SelectOption {
  value: string;
  label: string;
}

export function Select({
  value,
  options,
  onChange,
  disabled = false,
  ariaLabel,
  className,
}: {
  value: string;
  options: (SelectOption | string)[];
  onChange: (value: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}): JSX.Element {
  const opts: SelectOption[] = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
  const current = opts.find((o) => o.value === value);
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const close = (): void => setOpen(false);
  const toggle = (): void => {
    if (disabled) return;
    if (open) return close();
    const r = triggerRef.current?.getBoundingClientRect();
    if (r) setRect(r);
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as HTMLElement;
      if (target.closest('.ui-select-menu') || triggerRef.current?.contains(target)) return;
      close();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    // Fechar ao rolar (a lista fixa deixaria de estar colada ao gatilho).
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return (
    <div className={`ui-select ${className ?? ''}`}>
      <button
        type="button"
        ref={triggerRef}
        className="ui-select-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={toggle}
      >
        <span>{current?.label ?? value}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      {open &&
        rect &&
        createPortal(
          <div
            className="ui-select-menu"
            role="listbox"
            style={{ position: 'fixed', top: rect.bottom + 4, left: rect.left, minWidth: rect.width }}
          >
            {opts.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={opt.value === value}
                className={`ui-select-option ${opt.value === value ? 'active' : ''}`}
                onClick={() => {
                  onChange(opt.value);
                  close();
                }}
              >
                <span>{opt.label}</span>
                {opt.value === value && <Check size={13} aria-hidden />}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
