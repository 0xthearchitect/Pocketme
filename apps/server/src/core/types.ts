import type { Config } from './config.js';
import type { DB } from './db.js';
import type { EventBus } from './events.js';
import type { MdnsHandle } from './mdns.js';
import type { ModuleManifest } from './modules.js';
import type { PresenceTracker } from './presence.js';
import type { StorageTracker } from './storage.js';
import type { TlsHandle } from './tls.js';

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
    /** Handle do anúncio mDNS. `current` é null nos testes e até main.ts o
     * preencher (o respondedor só arranca no servidor a sério, não em buildApp). */
    mdns: { current: MdnsHandle | null };
    /** Terminador TLS opcional (HTTPS para apps que o exigem). `current` é null
     * nos testes/buildApp; `refresh` só existe no servidor a sério (main.ts) e
     * (re)arranca/para o terminador conforme a setting https.enabled — em
     * buildApp é undefined, por isso o PUT /settings/https nunca abre um socket
     * TLS num teste. */
    https: { current: TlsHandle | null; refresh?: () => Promise<void> };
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
