/**
 * Integration with the native window (Tauri v2).
 *
 * Only the desktop client has these capabilities; in a browser everything here
 * is a no-op. `@tauri-apps/api` is imported dynamically so it lands in its own
 * chunk, which the browser bundle never loads.
 *
 * The matching permissions live in
 * apps/desktop/src-tauri/capabilities/default.json; without them these calls
 * fail at runtime.
 */

/** True only inside the Tauri webview (not to be confused with needsServerUrl). */
export const isTauri = (): boolean => '__TAURI_INTERNALS__' in window;

const appWindow = async () => (await import('@tauri-apps/api/window')).getCurrentWindow();

/** Hides the window; it stays reachable from the tray icon. */
export async function hideWindow(): Promise<void> {
  if (!isTauri()) return;
  await (await appWindow()).hide();
}

/** Pins (or unpins) the window above the others. */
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
 * Starts a resize from the bottom-right corner. With no window decorations
 * the window manager offers no reliable resize borders, so the
 * pocket draws a grip of its own.
 */
export async function startResizeDragging(): Promise<void> {
  if (!isTauri()) return;
  await (await appWindow()).startResizeDragging('SouthEast');
}

/**
 * Requests the system notification permission. Called once after
 * login is enough: the OS remembers the answer across restarts, and asking
 * again does nothing for anyone who already answered.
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
 * capabilities/default.json); in a browser it falls back to window.open.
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
 * current user, so HTTPS apps open with no certificate warning. Runs the
 * per-OS trust command on the Rust side and returns the result message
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
