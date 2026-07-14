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
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const edition = env.ATLAS_EDITION ?? 'personal';
  if (edition !== 'personal' && edition !== 'business') {
    throw new Error(`ATLAS_EDITION inválida: "${edition}" (personal | business)`);
  }
  return {
    host: env.ATLAS_HOST ?? '127.0.0.1',
    port: Number(env.ATLAS_PORT ?? 8080),
    dbPath: env.ATLAS_DB ?? path.join(process.cwd(), 'data', 'atlas.db'),
    edition,
    logLevel: env.ATLAS_LOG_LEVEL ?? 'info',
    sessionTtlHours: Number(env.ATLAS_SESSION_TTL_HOURS ?? 720),
    rateLimit: env.ATLAS_RATE_LIMIT !== 'off',
  };
}
