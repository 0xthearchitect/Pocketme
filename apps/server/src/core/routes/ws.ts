import type { FastifyInstance } from 'fastify';
import { hasPermission, resolveToken } from '../auth.js';
import { canSeeFile } from '../file-visibility.js';

/**
 * Canal de tempo real (docs/08_API.md). Autenticação por token no query
 * string (browsers não enviam headers em WebSocket); eventos filtrados pela
 * permissão exigida por cada evento.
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
      // Um evento sobre um item privado só chega a quem o pode ver — senão o
      // nome/existência de uma pasta privada vazava pelo tempo real.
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
