const TOKEN_KEY = 'atlas_token';

export const getToken = (): string | null => localStorage.getItem(TOKEN_KEY);
export const setToken = (token: string | null): void => {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
};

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
  const res = await fetch(path, {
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

export interface Me {
  id: string;
  username: string;
  display_name: string;
  role: string;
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
