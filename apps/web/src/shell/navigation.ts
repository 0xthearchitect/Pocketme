/**
 * Navegação entre módulos a partir de uma vista, sem passar `navigate` pelo
 * contrato do registry (que é só `render(focusId)`, de propósito — ver
 * registry.ts). Uma vista pede "abre o módulo X focado em Y" por um evento no
 * window; o PocketShell escuta e faz o openPane. É tudo a mesma janela/webview,
 * por isso o evento chega sempre.
 *
 * Usado pelo cartão de Serviços do Dashboard para saltar para a app Services na
 * ficha do serviço clicado.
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
