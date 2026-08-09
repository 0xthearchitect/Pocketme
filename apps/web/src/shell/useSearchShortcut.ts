import { useEffect, useRef } from 'react';

/**
 * Global search shortcut (Ctrl/⌘+F to open, Escape to close).
 *
 * Lives in the shells rather than the session because each shows search in its
 * own way: a modal in the browser, a panel beside the sidebar in the pocket.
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
