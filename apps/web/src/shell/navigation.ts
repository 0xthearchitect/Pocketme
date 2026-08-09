/**
 * Navigating between modules from inside a view, without threading `navigate`
 * through the registry contract, which is deliberately just `render(focusId)`.
 * A view asks for "open module X focused on Y" through an event on
 * window; o PocketShell escuta e faz o openPane. É tudo a mesma janela/webview,
 * por isso o evento chega sempre.
 *
 * Used by the dashboard's services card to jump into the Services app at the
 * clicked service.
 */

const EVENT = 'pocketme:navigate';

export interface NavRequest {
  view: string;
  focusId?: string;
}

export function requestNavigate(req: NavRequest): void {
  window.dispatchEvent(new CustomEvent<NavRequest>(EVENT, { detail: req }));
}

export function onNavigateRequest(handler: (req: NavRequest) => void): () => void {
  const listener = (e: Event): void => handler((e as CustomEvent<NavRequest>).detail);
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
