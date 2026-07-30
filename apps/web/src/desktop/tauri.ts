/**
 * Integração com a janela nativa (Tauri v2).
 *
 * Só o cliente desktop tem estas capacidades: no browser tudo aqui é no-op.
 * O `@tauri-apps/api` entra por import dinâmico para ficar num chunk à parte —
 * o bundle servido pelo browser nunca o carrega.
 *
 * As permissões correspondentes vivem em
 * apps/desktop/src-tauri/capabilities/default.json; sem elas estas chamadas
 * falham em runtime.
 */

/** true apenas dentro do webview do Tauri (não confundir com needsServerUrl). */
export const isTauri = (): boolean => '__TAURI_INTERNALS__' in window;

const appWindow = async () => (await import('@tauri-apps/api/window')).getCurrentWindow();

/** Esconde a janela — fica acessível pelo ícone na bandeja. */
export async function hideWindow(): Promise<void> {
  if (!isTauri()) return;
  await (await appWindow()).hide();
}

/** Fixa (ou solta) a janela por cima das outras. */
export async function setAlwaysOnTop(value: boolean): Promise<void> {
  if (!isTauri()) return;
  await (await appWindow()).setAlwaysOnTop(value);
}

export interface WindowSize {
  width: number;
  height: number;
}

/** Tamanho lógico atual da janela (independente do DPI). */
export async function getWindowSize(): Promise<WindowSize | null> {
  if (!isTauri()) return null;
  const win = await appWindow();
  const size = (await win.innerSize()).toLogical(await win.scaleFactor());
  return { width: size.width, height: size.height };
}

export async function setWindowSize(size: WindowSize): Promise<void> {
  if (!isTauri()) return;
  const { LogicalSize } = await import('@tauri-apps/api/window');
  await (await appWindow()).setSize(new LogicalSize(size.width, size.height));
}

/**
 * Inicia o redimensionamento a partir do canto inferior-direito. Sem
 * decorações o gestor de janelas não oferece bordas de resize fiáveis, por
 * isso o pocket desenha uma pega própria.
 */
export async function startResizeDragging(): Promise<void> {
  if (!isTauri()) return;
  await (await appWindow()).startResizeDragging('SouthEast');
}

/**
 * Pede a permissão de notificações do sistema. Chamar uma vez a seguir ao
 * login chega: o SO lembra-se da resposta entre arranques, e pedir de novo a
 * quem já respondeu não faz nada.
 */
export async function requestNotificationPermission(): Promise<void> {
  if (!isTauri()) return;
  const { isPermissionGranted, requestPermission } = await import('@tauri-apps/plugin-notification');
  if (!(await isPermissionGranted())) await requestPermission();
}

/**
 * Notificação nativa do SO — para o que chega enquanto o widget está na
 * bandeja ou sem foco. Falha calada sem permissão: pedi-la é
 * responsabilidade de requestNotificationPermission, não de quem notifica.
 */
export async function notify(title: string, body: string): Promise<void> {
  if (!isTauri()) return;
  const { isPermissionGranted, sendNotification } = await import('@tauri-apps/plugin-notification');
  if (!(await isPermissionGranted())) return;
  sendNotification({ title, body });
}

/**
 * Abre um URL no browser predefinido do sistema (não no webview do pocket).
 * No desktop usa o plugin shell (permissão shell:allow-open em
 * capabilities/default.json); no browser cai para window.open.
 */
export async function openExternal(url: string): Promise<void> {
  if (!isTauri()) {
    window.open(url, '_blank', 'noopener');
    return;
  }
  const { open } = await import('@tauri-apps/plugin-shell');
  await open(url);
}

/**
 * Confia (ou remove a confiança) na CA local do Pocketme na store do browser do
 * utilizador — para as apps HTTPS (Vaultwarden) abrirem sem aviso de certificado.
 * Corre o comando de trust por SO (comando Rust). Devolve a mensagem de resultado
 * (ex.: "restart your browser"); lança em erro. Fora do Tauri não faz sentido.
 */
export async function trustLocalCa(): Promise<string> {
  if (!isTauri()) throw new Error('Only available in the desktop app.');
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('trust_local_ca');
}

export async function untrustLocalCa(): Promise<string> {
  if (!isTauri()) throw new Error('Only available in the desktop app.');
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('untrust_local_ca');
}
