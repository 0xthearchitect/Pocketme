import { hasPermission } from './auth.js';
import type { DB } from './db.js';
import type { AuthUser } from './types.js';

/**
 * Visibilidade das pastas privadas do módulo Files (migration 0011). Partilhado
 * de propósito entre o módulo (src/modules/files.ts, que injeta o filtro em
 * todas as queries de leitura) e o canal WS (core/routes/ws.ts, que o usa para
 * não difundir a existência de itens privados a quem não lhes tem acesso). A
 * tabela `files`/`file_shares` é definida pelas migrações do core, por isso o
 * filtro mora aqui, no core, tal como core/storage.ts já conhece data/files/.
 *
 * `gates`  = pastas privadas a que o utilizador NÃO tem acesso: não é dono, nem
 *            lhe foi partilhada (por utilizador nem por papel).
 * `blocked` = essas pastas E toda a subárvore por baixo delas — a privacidade
 *            herda para dentro, por isso um ficheiro fundo numa pasta privada
 *            fica escondido na mesma.
 *
 * Quem tem files:manage (ou '*') vê tudo — filtro vazio, comportamento idêntico
 * ao anterior a esta funcionalidade.
 */
export interface Visibility {
  /** Prefixo `WITH RECURSIVE …` a colar antes do SELECT (define `blocked`). */
  cte: string;
  /** Cláusula ` AND f.id NOT IN (…)` a juntar ao WHERE (alias `f` obrigatório). */
  clause: string;
  /** Parâmetros da CTE — vão SEMPRE antes dos parâmetros próprios da query. */
  params: unknown[];
}

export function fileVisibility(user: AuthUser): Visibility {
  if (hasPermission(user, 'files:manage')) return { cte: '', clause: '', params: [] };
  const cte = `WITH RECURSIVE gates(id) AS (
      SELECT id FROM files WHERE private = 1
        AND (owner_id IS NULL OR owner_id != ?)
        AND id NOT IN (SELECT file_id FROM file_shares WHERE user_id = ?)
        AND id NOT IN (SELECT file_id FROM file_shares WHERE role_id = ?)
    ),
    blocked(id) AS (
      SELECT id FROM gates
      UNION ALL
      SELECT f.id FROM files f JOIN blocked b ON f.parent_id = b.id
    ) `;
  return {
    cte,
    clause: ' AND f.id NOT IN (SELECT id FROM blocked)',
    params: [user.id, user.id, user.roleId],
  };
}

/**
 * Um item concreto é visível para o utilizador? Usa a mesma CTE `blocked`: o id
 * é visível se NÃO estiver bloqueado. `== null` (não `!== undefined`) porque o
 * bun:sqlite do sidecar devolve null e o better-sqlite3 devolve undefined
 * quando a .get() não encontra linha (ver nota no CLAUDE.md).
 */
export function canSeeFile(db: DB, user: AuthUser, id: string): boolean {
  if (hasPermission(user, 'files:manage')) return true;
  const vis = fileVisibility(user);
  return db.prepare(`${vis.cte}SELECT 1 FROM blocked WHERE id = ?`).get(...vis.params, id) == null;
}
