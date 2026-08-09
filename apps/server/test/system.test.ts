import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

describe('GET /system', () => {
  let app: FastifyInstance;
  let adminToken: string;

  beforeEach(async () => {
    app = await makeApp();
    adminToken = await bootstrapAdmin(app);
  });
  afterEach(async () => {
    await app.close();
  });

  it('requires dashboard:read — a member does not pass', async () => {
    const memberToken = await createUserAs(app, adminToken, 'membro-sys', 'member');
    const denied = await app.inject({ method: 'GET', url: '/system', headers: auth(memberToken) });
    expect(denied.statusCode).toBe(403);

    const anonymous = await app.inject({ method: 'GET', url: '/system' });
    expect(anonymous.statusCode).toBe(401);
  });

  it('reports the server\'s usage and state with plausible values', async () => {
    const res = await app.inject({ method: 'GET', url: '/system', headers: auth(adminToken) });
    expect(res.statusCode).toBe(200);
    const body = res.json();

    expect(body.cpu.usage).toBeGreaterThanOrEqual(0);
    expect(body.cpu.usage).toBeLessThanOrEqual(1);
    expect(body.cpu.cores).toBeGreaterThan(0);

    // Memory is the process's, so well below the machine's RAM.
    expect(body.memory.used).toBeGreaterThan(0);
    expect(body.memory.used).toBeLessThan(body.memory.total);

    expect(body.network.hostname).toBeTruthy();
    expect(Array.isArray(body.network.interfaces)).toBe(true);

    expect(body.server.edition).toBe('personal');
    expect(body.server.modules).toEqual(expect.arrayContaining(['chat', 'files']));
    expect(body.server.online).toBe(0);
    expect(body.server.uptime).toBeGreaterThanOrEqual(0);
  });

  it('does not advertise container bridges as a way to reach the server', async () => {
    const res = await app.inject({ method: 'GET', url: '/system', headers: auth(adminToken) });
    const names = res.json().network.interfaces.map((entry: { name: string }) => entry.name);
    expect(names.filter((name: string) => /^(br-|docker|veth|virbr)/.test(name))).toEqual([]);
  });

  it('handles an in-memory DB: with no file, there is no data on disk', async () => {
    const res = await app.inject({ method: 'GET', url: '/system', headers: auth(adminToken) });
    expect(res.json().storage?.used ?? 0).toBe(0);
  });

  it('with a ceiling set, usage is measured against it, not the whole disk', async () => {
    const limit = 5 * 1024 ** 3;
    await app.inject({
      method: 'PUT',
      url: '/storage',
      headers: auth(adminToken),
      payload: { limit },
    });
    const res = await app.inject({ method: 'GET', url: '/system', headers: auth(adminToken) });
    // Without the ceiling, "total" would be the physical disk, far above 5 GB.
    expect(res.json().storage.total).toBe(limit);
  });
});
