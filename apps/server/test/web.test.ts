import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

/**
 * Browser access: serving the UI over HTTP, opt-in from settings. What matters
 * here isn't the bundle's contents (that's Vite's build) but that the toggle
 * rules, that turning it on opens no API to anyone without a session, and that
 * this layer never steals a path from a real route.
 */
describe('browser access', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  it('off by default: the root answers 404, as if it never existed', async () => {
    app = await makeApp();
    await bootstrapAdmin(app);
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe('Not Found');
  });

  it('on, serves index.html at the root without a session — it is only the bundle', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const on = await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: true } });
    expect(on.statusCode).toBe(200);
    expect(on.json().enabled).toBe(true);

    // No authentication header at all: this is a browser asking for the page.
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('<div id="root">');
  });

  it('turning it off closes it again, with no server restart', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: true } });
    expect((await app.inject({ method: 'GET', url: '/' })).statusCode).toBe(200);

    await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: false } });
    // The very same server instance — the setting is read per request.
    expect((await app.inject({ method: 'GET', url: '/' })).statusCode).toBe(404);
  });

  it('never shadows the API: a real route stays the real route', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: true } });

    // A route that exists answers itself, not index.html.
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json().status).toBe('ok');

    // A protected route stays protected: serving the bundle opens no data.
    const files = await app.inject({ method: 'GET', url: '/files' });
    expect(files.statusCode).toBe(401);

    // An API path that doesn't exist still gives a JSON 404, not a page.
    const missing = await app.inject({ method: 'GET', url: '/does-not-exist', headers: { accept: 'application/json' } });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe('Not Found');
  });

  it('SPA route: a browser navigation gets index.html; a missing asset gives 404', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: true } });

    // The browser opening an internal app route, with no matching file.
    const deep = await app.inject({ method: 'GET', url: '/some/route', headers: { accept: 'text/html' } });
    expect(deep.statusCode).toBe(200);
    expect(deep.headers['content-type']).toContain('text/html');

    // A missing file is an error, not the page — otherwise a broken <script>
    // would reach the browser as HTML and the error would surface only inside.
    const asset = await app.inject({ method: 'GET', url: '/assets/missing.js', headers: { accept: 'text/html' } });
    expect(asset.statusCode).toBe(404);
  });

  it('serves nothing outside the bundle (path traversal)', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: true } });
    const index = (await app.inject({ method: 'GET', url: '/' })).body;

    // What's guaranteed is not a 404 per attempt but that no byte from outside
    // the bundle ever leaves. A `/../../../etc/passwd` normalises to the
    // *relative* `etc/passwd`, which is joined under the bundle folder and so
    // never reaches
    // the system file; not existing there, it's just another unknown route and
    // the browser gets index.html, as with any other.
    for (const url of [
      '/../../../etc/passwd',
      '/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
      '/assets/../../../../etc/passwd',
      '/..%2f..%2f..%2fetc%2fshadow',
    ]) {
      const res = await app.inject({ method: 'GET', url, headers: { accept: 'text/html' } });
      expect(res.body).not.toContain('root:');
      expect([200, 404]).toContain(res.statusCode);
      if (res.statusCode === 200) expect(res.body).toBe(index); // the app, nothing else
    }

    // With a file extension there's no fallback at all: a plain 404.
    const asset = await app.inject({
      method: 'GET',
      url: '/assets/../../../../etc/hosts.css',
      headers: { accept: 'text/html' },
    });
    expect(asset.statusCode).toBe(404);
  });

  it('only the machine owner turns this on: a member gets 403', async () => {
    app = await makeApp();
    const adminToken = await bootstrapAdmin(app);
    const memberToken = await createUserAs(app, adminToken, 'member1', 'member');
    const res = await app.inject({
      method: 'PUT',
      url: '/settings/web',
      headers: auth(memberToken),
      payload: { enabled: true },
    });
    expect(res.statusCode).toBe(403);
    // And it stays off.
    expect((await app.inject({ method: 'GET', url: '/' })).statusCode).toBe(404);
  });

  it('the state appears in /system so the UI can show it', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const before = await app.inject({ method: 'GET', url: '/system', headers: auth(token) });
    expect(before.json().network.webEnabled).toBe(false);

    await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: true } });
    const after = await app.inject({ method: 'GET', url: '/system', headers: auth(token) });
    expect(after.json().network.webEnabled).toBe(true);
  });
});
