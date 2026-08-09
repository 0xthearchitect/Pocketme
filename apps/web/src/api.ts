const TOKEN_KEY = 'pocketme_token';
const SERVER_KEY = 'pocketme_server';

export const getToken = (): string | null => localStorage.getItem(TOKEN_KEY);
export const setToken = (token: string | null): void => {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
};

/**
 * Pocketme server base. Empty means same-origin (the SPA served by the
 * servidor). No cliente Desktop (origem tauri://) tem de ser um URL absoluto.
 */
export const getServerUrl = (): string =>
  (localStorage.getItem(SERVER_KEY) ?? '').replace(/\/+$/, '');
export const setServerUrl = (url: string): void => {
  const clean = normalizeServerUrl(url);
  if (clean) localStorage.setItem(SERVER_KEY, clean);
  else localStorage.removeItem(SERVER_KEY);
};

/**
 * Accepts a hand-typed server address and returns a canonical URL, so the
 * utilizador escrever um nome simples (`casa-do-samu.local`) ou um IP em vez do
 * `http://…:8722` completo. Sem esquema → assume `http://`; sem porta num http →
 * assume a 8722 (a porta fixa do sidecar, o caso comum da LAN). Um `https://…`
 * left intact. Returns `''` when empty or unusable.
 */
export const normalizeServerUrl = (input: string): string => {
  const raw = input.trim().replace(/\/+$/, '');
  if (!raw) return '';
  const withScheme = /^\w+:\/\//.test(raw) ? raw : `http://${raw}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname) return '';
    if (!url.port && url.protocol === 'http:') url.port = '8722';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
};

/**
 * URL for opening a Services app through Pocketme's authenticated
 * reverse-proxy. The container is bound to the server's loopback and
 * unreachable from the LAN, so this is the only way in, and it goes through the
 * same
 * login/RBAC do resto da app. `openPath` (`/services/<id>/app/`) vem de
 * GET /services. O `?token=` autentica o primeiro pedido — o browser do sistema
 * the browser that Open launches has no session; the server immediately swaps
 * it for a scoped cookie and cleans the URL. null when the app isn't running in
 * a
 * container (modelo de controlo, sem nada a abrir).
 */
export const serviceProxyUrl = (openPath: string | null | undefined): string | null => {
  if (!openPath) return null;
  return `${getServerUrl()}${openPath}?token=${getToken() ?? ''}`;
};

/**
 * Direct-access URL for a service with public-access on: the container is
 * exposto na LAN em IP:porta, sem passar pelo Pocketme nem pelo login. Usa o
 * mesmo host por onde este cliente chegou ao servidor (localhost para o dono, o
 * the server's LAN IP for others — never a hardcoded localhost, or a remote
 * cliente remoto abria o localhost dele. null sem porta (sem container).
 */
export const serviceDirectUrl = (port: number | null | undefined): string | null => {
  if (!port) return null;
  const base = getServerUrl();
  let host = location.hostname || 'localhost';
  if (base) {
    try {
      host = new URL(base).hostname;
    } catch {
      /* base malformado — fica o location.hostname */
    }
  }
  // `localhost` is an IPv4/IPv6 trap: on a dual-stack host it resolves to ::1
  // first, but the container publishes only on 127.0.0.1, so the browser hits
  // [::1]:port and fails. Forcing the IPv4 literal matches the container's bind.
  if (host === 'localhost') host = '127.0.0.1';
  return `http://${host}:${port}`;
};

/**
 * HTTPS URL for a service that requires it. Points at the local TLS terminator,
 * the only scheme such apps accept. The certificate is self-signed, so the
 * browser asks for confirmation once. Always loopback: the terminator is bound
 * there and the app only runs in a secure context, on the machine
 * do dono. null sem openPath.
 */
export const serviceSecureUrl = (
  openPath: string | null | undefined,
  httpsPort: number,
): string | null => {
  if (!openPath) return null;
  return `https://127.0.0.1:${httpsPort}${openPath}?token=${getToken() ?? ''}`;
};

/**
 * Connection address for a game service with public-access on: `host:port` with
 * no scheme — not a browser URL, but what you paste
 * no cliente do jogo (ex.: Terraria → Multiplayer → Join via IP). Mesmo host que
 * serviceDirectUrl (aquele por onde este cliente chegou ao servidor, nunca
 * localhost fixo). null sem porta (sem container).
 */
export const serviceConnectAddress = (port: number | null | undefined): string | null => {
  const url = serviceDirectUrl(port);
  return url ? url.replace(/^https?:\/\//, '') : null;
};

/** True when the app isn't served by the Pocketme server itself (e.g. Tauri). */
export const needsServerUrl = (): boolean =>
  '__TAURI_INTERNALS__' in window ||
  !location.protocol.startsWith('http') ||
  location.hostname.endsWith('tauri.localhost');

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T = unknown>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(getServerUrl() + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new ApiError(res.status, (data?.error ?? data?.message ?? res.statusText) as string);
  }
  return data as T;
}

/** Sends multipart/form-data — the only way to send real bytes, unlike api()
 * which speaks JSON only. No content-type of its own: the browser
 * preenche a boundary sozinho a partir do FormData. */
export async function apiUpload<T = unknown>(path: string, form: FormData): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(getServerUrl() + path, { method: 'POST', headers, body: form });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new ApiError(res.status, (data?.error ?? data?.message ?? res.statusText) as string);
  }
  return data as T;
}

/** URL with the token in the query, for <img>, <iframe> and <a>, which can't
 * Authorization, o servidor aceita o token assim nessas rotas (core/routes/ws
 * send an Authorization header (the same trick the WebSocket uses). */
export const fileUrl = (path: string): string =>
  `${getServerUrl()}${path}${path.includes('?') ? '&' : '?'}token=${getToken() ?? ''}`;

export interface Me {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string | null;
  /** Foto como data URI; null = iniciais sobre avatar_color. */
  avatar_image: string | null;
  role: string;
  /** This client's session, distinguishing "this device" from the others. */
  session_id: string;
  permissions: string[];
}

export const can = (me: Me, permission: string): boolean =>
  me.permissions.includes('*') || me.permissions.includes(permission);

export interface ModuleManifest {
  name: string;
  edition: string;
  description: string;
  permissions: string[];
}
