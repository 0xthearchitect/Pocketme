import type { FastifyInstance } from 'fastify';

export interface PresenceTracker {
  connect(userId: string): void;
  disconnect(userId: string): void;
  online(): string[];
  isOnline(userId: string): boolean;
}

/**
 * Presença em tempo real por contagem de ligações WebSocket. Publica
 * `presence.changed` na primeira ligação e na última desligação de cada
 * utilizador (permissão chat:read — é informação de equipa).
 */
export function registerPresence(app: FastifyInstance): void {
  const counts = new Map<string, number>();

  const publish = (userId: string, online: boolean): void =>
    app.events.publish({ type: 'presence.changed', permission: 'chat:read', data: { user_id: userId, online } });

  const tracker: PresenceTracker = {
    connect(userId) {
      const next = (counts.get(userId) ?? 0) + 1;
      counts.set(userId, next);
      if (next === 1) publish(userId, true);
    },
    disconnect(userId) {
      const next = (counts.get(userId) ?? 1) - 1;
      if (next <= 0) {
        counts.delete(userId);
        publish(userId, false);
      } else {
        counts.set(userId, next);
      }
    },
    online: () => [...counts.keys()],
    isOnline: (userId) => counts.has(userId),
  };

  app.decorate('presence', tracker);
}
