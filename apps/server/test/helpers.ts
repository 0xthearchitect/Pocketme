import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { Config, Edition } from '../src/core/config.js';

/**
 * `dbPath` is only needed by tests that measure disk usage: with :memory:
 * there's no data folder to measure and the size is always 0.
 */
export async function makeApp(
  edition: Edition = 'personal',
  dbPath = ':memory:',
): Promise<FastifyInstance> {
  const config: Config = {
    host: '127.0.0.1',
    port: 0,
    dbPath,
    edition,
    logLevel: 'silent',
    sessionTtlHours: 1,
    rateLimit: false,
    dockerEnabled: false,
  };
  return buildApp(config);
}

export async function bootstrapAdmin(app: FastifyInstance): Promise<string> {
  const register = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { username: 'admin', password: 'admin-pass-123' },
  });
  if (register.statusCode !== 201) throw new Error(`bootstrap falhou: ${register.body}`);
  return login(app, 'admin', 'admin-pass-123');
}

export async function login(
  app: FastifyInstance,
  username: string,
  password: string,
): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { username, password, device_name: 'test' },
  });
  if (res.statusCode !== 200) throw new Error(`login falhou: ${res.body}`);
  return res.json().token as string;
}

export async function createUserAs(
  app: FastifyInstance,
  adminToken: string,
  username: string,
  role: string,
): Promise<string> {
  const password = `${username}-pass-123`;
  const res = await app.inject({
    method: 'POST',
    url: '/users',
    headers: { authorization: `Bearer ${adminToken}` },
    payload: { username, password, role },
  });
  if (res.statusCode !== 201) throw new Error(`creating the user failed: ${res.body}`);
  return login(app, username, password);
}

export const auth = (token: string) => ({ authorization: `Bearer ${token}` });
