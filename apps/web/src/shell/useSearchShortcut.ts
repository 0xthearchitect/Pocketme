import { useEffect, useRef } from 'react';

/**
 * Atalho global da pesquisa (Ctrl/⌘+F para abrir, Escape para fechar), como no
 * conceito.
 *
 * Lives in the shells rather than the session because each shows search in its
 * maneira: modal no browser, painel ao lado da sidebar no pocket.
 */
export function useSearchShortcut(open: () => void, close: () => void): void {
  // Held in a ref so the listener is registered once, without capturing stale
  // do primeiro render.
  const handlers = useRef({ open, close });
  handlers.current = { open, close };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        handlers.current.open();
      }
      if (event.key === 'Escape') handlers.current.close();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
