const TOKEN_KEY = 'pocketme_token';
const SERVER_KEY = 'pocketme_server';

export const getToken = (): string | null => localStorage.getItem(TOKEN_KEY);
export const setToken = (token: string | null): void => {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
};

/**
 * Base do servidor Pocketme. Vazio = same-origin (SPA servida pelo próprio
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
 * Aceita um endereço de servidor "à mão" e devolve um URL canónico — para o
 * utilizador escrever um nome simples (`casa-do-samu.local`) ou um IP em vez do
 * `http://…:8722` completo. Sem esquema → assume `http://`; sem porta num http →
 * assume a 8722 (a porta fixa do sidecar, o caso comum da LAN). Um `https://…`
 * fica intacto (443). `''` se vazio ou irreparável.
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
 * URL para abrir uma app do módulo Services através do reverse-proxy
 * autenticado do Pocketme. O container está preso ao loopback do servidor
 * (inalcançável da LAN); este é o único caminho até ele, e passa pelo mesmo
 * login/RBAC do resto da app. `openPath` (`/services/<id>/app/`) vem de
 * GET /services. O `?token=` autentica o primeiro pedido — o browser do sistema
 * que o "Open" abre não tem a sessão; o servidor troca-o logo por um cookie de
 * âmbito e limpa o URL (ver service-proxy.ts). null quando a app não corre num
 * container (modelo de controlo, sem nada a abrir).
 */
export const serviceProxyUrl = (openPath: string | null | undefined): string | null => {
  if (!openPath) return null;
  return `${getServerUrl()}${openPath}?token=${getToken() ?? ''}`;
};

/**
 * URL de acesso DIRETO a um serviço com public-access ligado: o container está
 * exposto na LAN em IP:porta, sem passar pelo Pocketme nem pelo login. Usa o
 * mesmo host por onde este cliente chegou ao servidor (localhost para o dono, o
 * IP do servidor pela LAN), nunca hardcode localhost — senão o link de um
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
  // `localhost` é uma armadilha IPv4/IPv6: num host dual-stack resolve para ::1
  // (IPv6) primeiro, mas o container Docker publica só em 127.0.0.1 (IPv4) — o
  // browser bate em [::1]:porta e dá ERR_SOCKET_NOT_CONNECTED. Força o IPv4
  // literal para o loopback casar com o bind do container.
  if (host === 'localhost') host = '127.0.0.1';
  return `http://${host}:${port}`;
};

/**
 * URL HTTPS de um serviço que exige HTTPS (Vaultwarden). Aponta ao terminador
 * TLS local (`https://127.0.0.1:<httpsPort>`), o único esquema que o SDK do
 * Bitwarden aceita — abre-se no browser (o certificado é auto-assinado, por isso
 * o browser pede confirmação uma vez). Sempre 127.0.0.1: o terminador está preso
 * ao loopback e o vault web só corre em contexto seguro (localhost), na máquina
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
 * Endereço de ligação de um serviço de JOGO (network: 'game') com public-access
 * ligado: `host:porta`, SEM esquema — não é um URL de browser, é o que se cola
 * no cliente do jogo (ex.: Terraria → Multiplayer → Join via IP). Mesmo host que
 * serviceDirectUrl (aquele por onde este cliente chegou ao servidor, nunca
 * localhost fixo). null sem porta (sem container).
 */
export const serviceConnectAddress = (port: number | null | undefined): string | null => {
  const url = serviceDirectUrl(port);
  return url ? url.replace(/^https?:\/\//, '') : null;
};

/** true quando a app não é servida pelo servidor Pocketme (ex.: Tauri). */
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

/** Envio de multipart/form-data — a única forma de mandar bytes a sério, ao
 * contrário de api() que só fala JSON. Sem content-type próprio: o browser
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

/** URL com o token na query, para <img>/<iframe>/<a> — não conseguem mandar
 * Authorization, o servidor aceita o token assim nessas rotas (core/routes/ws
 * já faz o mesmo truque para o WebSocket). */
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
  /** A sessão deste cliente — distingue "este dispositivo" dos outros. */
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
