import type { Config } from './config.js';
import type { DB } from './db.js';
import type { EventBus } from './events.js';
import type { ModuleManifest } from './modules.js';
import type { PresenceTracker } from './presence.js';
import type { StorageTracker } from './storage.js';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: string;
  /** O id do papel — os limites por papel (core/limits.ts) indexam por ele. */
  roleId: string;
  permissions: Set<string>;
  sessionId: string;
}

declare module 'fastify' {
  interface FastifyInstance {
    db: DB;
    config: Config;
    events: EventBus;
    presence: PresenceTracker;
    storage: StorageTracker;
    activeModules: ModuleManifest[];
    audit: (
      req: import('fastify').FastifyRequest,
      action: string,
      entity?: string,
      entityId?: string,
      details?: unknown,
    ) => void;
  }
  interface FastifyRequest {
    user: AuthUser | null;
  }
}
