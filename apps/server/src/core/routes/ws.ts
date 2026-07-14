import type { FastifyInstance } from 'fastify';
import { hasPermission, resolveToken } from '../auth.js';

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
      socket.close(4401, 'Autenticação necessária');
      return;
    }

    socket.send(
      JSON.stringify({
        type: 'hello',
        data: { username: user.username, role: user.role },
      }),
    );

    const unsubscribe = app.events.subscribe((event) => {
      if (!hasPermission(user, event.permission)) return;
      if (socket.readyState !== socket.OPEN) return;
      socket.send(JSON.stringify({ type: event.type, data: event.data }));
    });

    socket.on('close', unsubscribe);
    socket.on('error', unsubscribe);
  });
}
