/**
 * Integration with the native window (Tauri v2).
 *
 * Only the desktop client has these capabilities; in a browser everything here
 * is a no-op. `@tauri-apps/api` is imported dynamically so it lands in its own
 * chunk, which the browser bundle never loads.
 *
 * The matching permissions live in
 * apps/desktop/src-tauri/capabilities/default.json; sem elas estas chamadas
 * falham em runtime.
 */

/** True only inside the Tauri webview (not to be confused with needsServerUrl). */
export const isTauri = (): boolean => '__TAURI_INTERNALS__' in window;

const appWindow = async () => (await import('@tauri-apps/api/window')).getCurrentWindow();

/** Hides the window; it stays reachable from the tray icon. */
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

/** The window's current logical size, independent of DPI. */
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
 * decorations the window manager offers no reliable resize borders, so the
 * pocket draws a grip of its own.
 */
export async function startResizeDragging(): Promise<void> {
  if (!isTauri()) return;
  await (await appWindow()).startResizeDragging('SouthEast');
}

/**
 * Requests the system notification permission. Called once after
 * login chega: o SO lembra-se da resposta entre arranques, e pedir de novo a
 * anyone who already answered it does nothing.
 */
export async function requestNotificationPermission(): Promise<void> {
  if (!isTauri()) return;
  const { isPermissionGranted, requestPermission } = await import('@tauri-apps/plugin-notification');
  if (!(await isPermissionGranted())) await requestPermission();
}

/**
 * A native OS notification, for things that arrive while the widget is in the
 * tray or unfocused. Silently does nothing without permission: asking for it is
 * requestNotificationPermission's job, not the caller's.
 */
export async function notify(title: string, body: string): Promise<void> {
  if (!isTauri()) return;
  const { isPermissionGranted, sendNotification } = await import('@tauri-apps/plugin-notification');
  if (!(await isPermissionGranted())) return;
  sendNotification({ title, body });
}

/**
 * Opens a URL in the system's default browser rather than the pocket's webview.
 * On the desktop this uses the shell plugin (permission shell:allow-open in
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
 * Trusts (or untrusts) Pocketme's local CA in the browser's trust store for the
 * utilizador — para as apps HTTPS (Vaultwarden) abrirem sem aviso de certificado.
 * Corre o comando de trust por SO (comando Rust). Devolve a mensagem de resultado
 * (such as "restart your browser") and throws on failure. Meaningless outside
 * Tauri.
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
