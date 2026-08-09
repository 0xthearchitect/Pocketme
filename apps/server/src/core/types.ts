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
    /** mDNS announcement handle. `current` is null in tests and until main.ts
     * fills it in — the responder only starts in the real server. */
    mdns: { current: MdnsHandle | null };
    /** Optional TLS terminator (HTTPS for apps that require it). `current` is
     * null in tests/buildApp; `refresh` only exists in the real server and
     * starts or stops the terminator according to the https.enabled setting. It
     * is undefined under buildApp, so PUT /settings/https never opens a TLS
     * socket in a test. */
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
