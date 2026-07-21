import path from 'node:path';

export type Edition = 'personal' | 'business';

export interface Config {
  host: string;
  port: number;
  dbPath: string;
  edition: Edition;
  logLevel: string;
  sessionTtlHours: number;
  rateLimit: boolean;
  /**
   * Ligar apps a containers Docker reais (módulo Services). Desligado por
   * omissão — os testes e o dev correm no modelo de controlo (sem containers).
   * O sidecar do desktop liga-o (POCKETME_DOCKER=on, ver src-tauri/src/lib.rs).
   */
  dockerEnabled: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const edition = env.POCKETME_EDITION ?? 'personal';
  if (edition !== 'personal' && edition !== 'business') {
    throw new Error(`Invalid POCKETME_EDITION: "${edition}" (personal | business)`);
  }
  return {
    host: env.POCKETME_HOST ?? '127.0.0.1',
    port: Number(env.POCKETME_PORT ?? 8080),
    dbPath: env.POCKETME_DB ?? path.join(process.cwd(), 'data', 'pocketme.db'),
    edition,
    logLevel: env.POCKETME_LOG_LEVEL ?? 'info',
    sessionTtlHours: Number(env.POCKETME_SESSION_TTL_HOURS ?? 720),
    rateLimit: env.POCKETME_RATE_LIMIT !== 'off',
    dockerEnabled: env.POCKETME_DOCKER === 'on',
  };
}
