import type { FastifyInstance } from 'fastify';
import { now, type DB } from './db.js';
import { dataSize, diskTotal } from './system.js';

/**
 * Quota de disco: quanto do computador o Pocketme pode ocupar.
 *
 * O Pocketme corre na máquina de quem o usa, e uma app que cresce sem teto na
 * pasta de outra pessoa é má educação. A quota é o teto que o dono escolhe, e
 * o servidor recusa escrever quando lá chega — sem isso seria um número
 * decorativo nas definições.
 *
 * Não é uma fronteira de segurança, é um orçamento, e assume duas folgas: a
 * medição vem de um cache com TTL, e o SQLite cresce por páginas. Passa-se
 * portanto do teto por uma margem pequena antes de o travão pegar. O que
 * importa é não haver crescimento indefinido às escondidas, não o byte exato.
 */

const LIMIT_KEY = 'storage.limit_bytes';

/** Os métodos que fazem os dados crescer. Ver EXEMPT e o DELETE em falta. */
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH']);

/**
 * Rotas que continuam a escrever com a quota cheia, porque são a saída dela:
 * /storage é onde se levanta o teto e /auth é como se entra na app para lá
 * chegar. Sem esta lista o limite trancava-te fora do que precisas para o
 * desfazer — um beco sem saída sem ser por linha de comandos.
 *
 * Casa o url cru do pedido, e por isso fecha em `/`, `?` ou fim: `/storage` e
 * `/storage?x=1` são a mesma rota, `/storageroom` não é.
 */
const EXEMPT = /^\/(auth|storage)([/?]|$)/;

/** Medir a pasta de dados percorre-a toda; fazê-lo a cada escrita seria absurdo. */
const USAGE_TTL_MS = 2000;

export interface StorageStatus {
  /** Bytes que os dados do Pocketme ocupam no disco. */
  used: number;
  /** Teto escolhido, em bytes. null = sem limite, que é o default. */
  limit: number | null;
  /** Tamanho do disco onde os dados vivem — a escala do teto; null se ilegível. */
  disk: number | null;
  /** true quando o servidor já está a recusar escritas. */
  full: boolean;
}

export interface StorageTracker {
  status(): StorageStatus;
  /** null remove o teto. */
  setLimit(bytes: number | null): void;
}

function readLimit(db: DB): number | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(LIMIT_KEY) as
    | { value: string }
    | undefined;
  if (!row) return null;
  const bytes = Number(row.value);
  // Um valor corrompido à mão na BD não pode virar um teto absurdo: sem limite
  // é o default seguro — falha para o lado de a app continuar a funcionar.
  return Number.isFinite(bytes) && bytes > 0 ? bytes : null;
}

function writeLimit(db: DB, bytes: number | null): void {
  if (bytes === null) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(LIMIT_KEY);
    return;
  }
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(LIMIT_KEY, String(Math.floor(bytes)), now());
}

/**
 * Decora a app com o tracker da quota e instala o travão das escritas.
 *
 * O travão é um hook global de preHandler: corre depois do onRequest que
 * resolve o token, e antes do handler da rota. Escritas sem sessão passam por
 * aqui e vão bater ao requirePermission da rota — o 401 é mais informativo do
 * que um 507 a quem nem sequer entrou.
 */
export function registerStorage(app: FastifyInstance): void {
  const { dbPath } = app.config;
  let cachedUsed = 0;
  let measuredAt = 0;

  const used = (): number => {
    const at = Date.now();
    if (at - measuredAt >= USAGE_TTL_MS) {
      cachedUsed = dataSize(dbPath);
      measuredAt = at;
    }
    return cachedUsed;
  };

  const tracker: StorageTracker = {
    status() {
      const limit = readLimit(app.db);
      const bytes = used();
      return {
        used: bytes,
        limit,
        disk: diskTotal(dbPath),
        full: limit !== null && bytes >= limit,
      };
    },
    setLimit(bytes) {
      writeLimit(app.db, bytes);
    },
  };
  app.decorate('storage', tracker);

  app.addHook('preHandler', async (req, reply) => {
    // DELETE fica de fora de propósito: recusar apagar a quem está cheio seria
    // ao contrário do que a pessoa precisa de fazer.
    if (!WRITE_METHODS.has(req.method)) return;
    if (!req.user) return;
    if (EXEMPT.test(req.url)) return;
    if (!tracker.status().full) return;
    return reply
      .code(507)
      .send({ error: 'Storage limit reached. Raise the limit in Settings to continue.' });
  });
}
