import { useEffect, useRef } from 'react';

/**
 * Atalho global da pesquisa (Ctrl/⌘+F para abrir, Escape para fechar), como no
 * conceito.
 *
 * Vive nos shells e não na sessão porque cada um mostra a pesquisa à sua
 * maneira: modal no browser, painel ao lado da sidebar no pocket.
 */
export function useSearchShortcut(open: () => void, close: () => void): void {
  // Por ref para o listener ser registado uma vez só, sem prender os callbacks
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
