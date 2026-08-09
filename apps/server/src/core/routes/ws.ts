import type { FastifyInstance } from 'fastify';
import { hasPermission, resolveToken } from '../auth.js';
import { canSeeFile } from '../file-visibility.js';

/**
 * Realtime channel. Authenticates by token in the query string (browsers can't
 * send headers on a WebSocket handshake); events are filtered by the permission
 * each one declares.
 */
export function registerWsRoute(app: FastifyInstance): void {
  app.get('/ws', { websocket: true }, (socket, req) => {
    const token = (req.query as { token?: string }).token;
    const user = req.user ?? (token ? resolveToken(app.db, token) : null);
    if (!user) {
      socket.close(4401, 'Authentication required');
      return;
    }

    socket.send(
      JSON.stringify({
        type: 'hello',
        data: { username: user.username, role: user.role, online: app.presence.online() },
      }),
    );

    app.presence.connect(user.id);

    const unsubscribe = app.events.subscribe((event) => {
      if (!hasPermission(user, event.permission)) return;
      // An event about a private item only reaches those who can see it, or the
      // name and existence of a private folder would leak through realtime.
      if (event.visibilityItemId && !canSeeFile(app.db, user, event.visibilityItemId)) return;
      if (socket.readyState !== socket.OPEN) return;
      socket.send(JSON.stringify({ type: event.type, data: event.data }));
    });

    let closed = false;
    const cleanup = (): void => {
      if (closed) return;
      closed = true;
      unsubscribe();
      app.presence.disconnect(user.id);
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });
}
