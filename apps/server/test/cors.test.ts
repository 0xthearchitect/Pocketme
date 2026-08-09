import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';

/**
 * O cliente desktop fala de tauri://localhost para o servidor local, portanto
 * crosses CORS, and a preflight that doesn't advertise the method makes the
 * webview refuse the request before sending it. A browser doesn't catch this:
 * the SPA is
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

  // Every write the app makes: profile (PATCH), files (POST/DELETE) and sessions
  // (DELETE). @fastify/cors defaults to GET, HEAD and POST only.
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
