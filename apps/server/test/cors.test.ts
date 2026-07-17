import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';

/**
 * O cliente desktop fala de tauri://localhost para o servidor local, portanto
 * atravessa CORS — e um preflight que não anuncie o método faz o webview
 * recusar o pedido antes de o enviar. O browser não apanha isto: a SPA é
 * servida por este mesmo servidor, logo same-origin.
 */
describe('CORS para o cliente desktop', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await makeApp();
  });
  afterEach(async () => {
    await app.close();
  });

  const preflight = (method: string) =>
    app.inject({
      method: 'OPTIONS',
      url: '/auth/me',
      headers: {
        origin: 'tauri://localhost',
        'access-control-request-method': method,
        'access-control-request-headers': 'content-type,authorization',
      },
    });

  // Todas as escritas da app: perfil (PATCH), ficheiros (POST/DELETE) e sessões
  // (DELETE). O default do @fastify/cors só traz GET,HEAD,POST.
  it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])('o preflight aceita %s', async (method) => {
    const res = await preflight(method);
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-methods']).toContain(method);
  });

  it('devolve a origem do pedido, para o webview aceitar a resposta', async () => {
    const res = await preflight('PATCH');
    expect(res.headers['access-control-allow-origin']).toBe('tauri://localhost');
  });
});
