import type { DB } from './db.js';

/**
 * Limites de uso — teto por chave, com o mesmo princípio do acesso:
 *
 *     override_user(key) ?? valor_papel(key) ?? default_no_código(key)
 *
 * Guardados na tabela `limits` (scope_type 'role'|'user'). Uma linha com value
 * NULL é um "sem limite" *explícito* neste nível (trava a resolução), diferente
 * de não haver linha nenhuma (cai para o nível seguinte). null final = ilimitado.
 *
 * A quota global de disco (core/storage.ts) é outra coisa — é o teto da máquina;
 * estes são por pessoa/papel e mais apertados.
 */

export type LimitKind = 'bytes' | 'count' | 'rate';

export interface LimitMeta {
  key: string;
  module: 'files' | 'chat' | 'auth';
  kind: LimitKind;
  label: string;
  /** Default quando nada foi configurado. null = ilimitado. */
  default: number | null;
}

export const CORE_LIMITS: LimitMeta[] = [
  {
    key: 'files.quota_bytes',
    module: 'files',
    kind: 'bytes',
    label: 'Disk quota per user',
    default: null,
  },
  {
    key: 'files.max_file_bytes',
    module: 'files',
    kind: 'bytes',
    label: 'Maximum size per file',
    default: null,
  },
  {
    key: 'chat.rate_per_min',
    module: 'chat',
    kind: 'rate',
    label: 'Messages per minute',
    default: null,
  },
  {
    // O teto absoluto do schema (zod max 10_000) continua a valer como sanidade;
    // este é o limite configurável e nunca deve ser maior do que ele.
    key: 'chat.max_message_bytes',
    module: 'chat',
    kind: 'bytes',
    label: 'Maximum message size',
    default: 10_000,
  },
  {
    // Teto de sessões ativas por utilizador. Ao logar-se num dispositivo novo,
    // as sessões mais antigas acima do teto são revogadas (core/auth.ts →
    // enforceSessionCap). null = sem teto.
    key: 'auth.max_sessions',
    module: 'auth',
    kind: 'count',
    label: 'Maximum active devices',
    default: null,
  },
  {
    // Downloads por minuto por utilizador (janela deslizante, como o rate do
    // chat). Vale para /files/:id/download autenticado, não para o quick-share
    // público por token. null = sem teto.
    key: 'files.download_rate_per_min',
    module: 'files',
    kind: 'rate',
    label: 'Downloads per minute',
    default: null,
  },
];

const DEFAULTS = new Map(CORE_LIMITS.map((l) => [l.key, l.default] as const));

export const limitKeys = (): Set<string> => new Set(CORE_LIMITS.map((l) => l.key));

/**
 * Lê o limite de um nível. `undefined` = não há linha (cai para o nível
 * seguinte); `null` = linha com "sem limite"; número = o teto.
 *
 * `row == null` (não `!== undefined`) porque o bun:sqlite devolve null e o
 * better-sqlite3 undefined quando a .get() não acerta em nada (ver CLAUDE.md).
 */
function readScope(
  db: DB,
  scopeType: 'role' | 'user',
  scopeId: string,
  key: string,
): number | null | undefined {
  const row = db
    .prepare('SELECT value FROM limits WHERE scope_type = ? AND scope_id = ? AND key = ?')
    .get(scopeType, scopeId, key) as { value: number | null } | undefined | null;
  if (row == null) return undefined;
  return row.value == null ? null : Number(row.value);
}

/** O limite efetivo de uma chave para um utilizador. null = ilimitado. */
export function resolveLimit(
  db: DB,
  userId: string,
  roleId: string,
  key: string,
): number | null {
  const u = readScope(db, 'user', userId, key);
  if (u !== undefined) return u;
  const r = readScope(db, 'role', roleId, key);
  if (r !== undefined) return r;
  return DEFAULTS.get(key) ?? null;
}

/** Os valores configurados de um dado scope, como mapa key→value (só linhas existentes). */
export function scopeLimits(db: DB, scopeType: 'role' | 'user', scopeId: string): Record<string, number | null> {
  const rows = db
    .prepare('SELECT key, value FROM limits WHERE scope_type = ? AND scope_id = ?')
    .all(scopeType, scopeId) as { key: string; value: number | null }[];
  const out: Record<string, number | null> = {};
  for (const row of rows) out[row.key] = row.value == null ? null : Number(row.value);
  return out;
}

/**
 * Substitui *todos* os limites de um scope pelos indicados (semântica de PUT,
 * como o /roles/:name/permissions): as chaves presentes ficam com o seu valor
 * (número = teto, null = "sem limite" explícito), e qualquer chave ausente é
 * apagada — volta a herdar do nível seguinte.
 */
export function replaceScopeLimits(
  db: DB,
  scopeType: 'role' | 'user',
  scopeId: string,
  values: Record<string, number | null>,
): void {
  const insert = db.prepare(
    'INSERT INTO limits (scope_type, scope_id, key, value) VALUES (?, ?, ?, ?)',
  );
  db.transaction(() => {
    db.prepare('DELETE FROM limits WHERE scope_type = ? AND scope_id = ?').run(scopeType, scopeId);
    for (const [key, value] of Object.entries(values)) insert.run(scopeType, scopeId, key, value);
  })();
}
