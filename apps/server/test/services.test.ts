import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { legacyGetsReverseProxy, proxyOpenPath, SERVICE_CATALOG } from '../src/modules/services.js';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

describe('Services — the app centre', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  it('serves the catalogue with featured apps and categories', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const res = await app.inject({ method: 'GET', url: '/services/catalog', headers: auth(token) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const slugs = body.apps.map((a: { slug: string }) => a.slug);
    expect(slugs).toContain('forgejo');
    expect(slugs).toContain('jellyfin');
    expect(body.featured.every((a: { featured?: boolean }) => a.featured)).toBe(true);
    expect(body.categories.some((c: { id: string }) => c.id === 'development')).toBe(true);
    expect(body.categories.some((c: { id: string }) => c.id === 'media')).toBe(true);
    // Jellyfin declares a user file folder; Forgejo doesn't.
    const jelly = body.apps.find((a: { slug: string }) => a.slug === 'jellyfin');
    expect(jelly.filesMount.containerPath).toBe('/media');
    // Terraria is a game service (TCP): Games category, network 'game', and it
    // offers no reverse-proxy since the proxy is HTTP.
    expect(slugs).toContain('terraria');
    expect(body.categories.some((c: { id: string }) => c.id === 'games')).toBe(true);
    const terraria = body.apps.find((a: { slug: string }) => a.slug === 'terraria');
    expect(terraria.network).toBe('game');
    expect(terraria.docker.port).toBe(7777);
    expect(terraria.integrations).not.toContain('reverse-proxy');
    expect(terraria.integrations).toContain('public-access');
  });

  it('installing Terraria yields network:"game" and no reverse-proxy', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const install = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: { slug: 'terraria', name: 'My World' },
    });
    expect(install.statusCode).toBe(201);
    const svc = install.json();
    expect(svc.network).toBe('game');
    expect(svc.port).toBe(7777); // host port; the game client connects to host:7777
    // Without the reverse-proxy there's no HTTP "Open" path for a TCP game.
    expect(svc.reverseProxy).toBe(false);
    expect(svc.openPath).toBeNull();
  });

  it('the legacy network-integration migration never grants reverse-proxy to a game app', () => {
    // Regression: installing a game and restarting the server made the "legacy
    // instances were always loopback+proxy" migration catch the new instance by
    // mistake, so an HTTP Open button reappeared on a TCP app. The migration
    // only runs with Docker on, which Node tests never enable, so this tests the
    // decision itself rather than the whole flow.
    const terraria = SERVICE_CATALOG.find((a) => a.slug === 'terraria')!;
    const forgejo = SERVICE_CATALOG.find((a) => a.slug === 'forgejo')!;
    expect(legacyGetsReverseProxy(terraria)).toBe(false);
    expect(legacyGetsReverseProxy(forgejo)).toBe(true);
    expect(legacyGetsReverseProxy(undefined)).toBe(false);
  });

  it('n8n is in the store as an automation app behind the authenticated proxy', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const body = (await app.inject({ method: 'GET', url: '/services/catalog', headers: auth(token) })).json();
    expect(body.categories.some((c: { id: string }) => c.id === 'automation')).toBe(true);
    const n8n = body.apps.find((a: { slug: string }) => a.slug === 'n8n');
    expect(n8n.category).toBe('automation');
    expect(n8n.docker.port).toBe(5678);
    // A web app behind the authenticated proxy (neither a game nor direct
    // access), and the proxy *strips* the prefix: N8N_PATH only makes n8n
    // generate prefixed URLs, it still serves at the root.
    expect(n8n.network ?? 'web').toBe('web');
    expect(n8n.integrations).toContain('reverse-proxy');
    expect(n8n.directAccess).toBeUndefined();
    expect(n8n.proxyKeepsPrefix).toBeUndefined();
  });

  it("n8n's Open lands on /signin, working around its sub-path bug", () => {
    // Regression: opened at the root without a session, n8n redirects to
    // /signin?redirect=<pathname that already carries the proxy prefix>, and
    // after login its router prefixes it again, giving a doubled path that 404s.
    // Landing straight on /signin produces no redirect parameter. Only instances
    // with real Docker get an openPath, and Node tests never enable Docker, so
    // this tests the path composition instead.
    const n8n = SERVICE_CATALOG.find((a) => a.slug === 'n8n')!;
    const forgejo = SERVICE_CATALOG.find((a) => a.slug === 'forgejo')!;
    expect(proxyOpenPath('abc', n8n)).toBe('/services/abc/app/signin');
    expect(proxyOpenPath('abc', forgejo)).toBe('/services/abc/app/');
    expect(proxyOpenPath('abc', undefined)).toBe('/services/abc/app/');
    // n8n's env depends on the reverse-proxy, so toggling that integration must
    // recreate the container (see envFollowsProxy); other apps don't.
    expect(n8n.envFollowsProxy).toBe(true);
    expect(forgejo.envFollowsProxy).toBeUndefined();
  });

  it('installing Terraria with a config stores and returns it', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const custom = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: {
        slug: 'terraria',
        name: 'Big World',
        terraria: { worldSize: 3, difficulty: 1, worldName: 'Adventure', maxPlayers: 16, password: 'secret', motd: 'Hello!' },
      },
    });
    expect(custom.statusCode).toBe(201);
    expect(custom.json().terraria).toEqual({
      worldSize: 3,
      difficulty: 1,
      worldName: 'Adventure',
      maxPlayers: 16,
      password: 'secret',
      motd: 'Hello!',
    });
  });

  it('Terraria defaults appear when installing without a config', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const install = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: { slug: 'terraria', name: 'Default' },
    });
    expect(install.statusCode).toBe(201);
    expect(install.json().terraria).toEqual({
      worldSize: 2,
      difficulty: 0,
      worldName: 'Pocketme',
      maxPlayers: 8,
      password: '',
      motd: 'Welcome to a Pocketme Terraria server!',
    });
  });

  it('PATCH /game updates the config and it shows up on GET', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const id = (
      await app.inject({
        method: 'POST',
        url: '/services',
        headers: auth(token),
        payload: { slug: 'terraria', name: 'My World' },
      })
    ).json().id;

    const patch = await app.inject({
      method: 'PATCH',
      url: `/services/${id}/game`,
      headers: auth(token),
      payload: { worldSize: 1, difficulty: 2, worldName: 'New', maxPlayers: 4, password: 'pw', motd: 'MOTD' },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().terraria.maxPlayers).toBe(4);

    const got = (await app.inject({ method: 'GET', url: `/services/${id}`, headers: auth(token) })).json();
    expect(got.terraria).toEqual({
      worldSize: 1,
      difficulty: 2,
      worldName: 'New',
      maxPlayers: 4,
      password: 'pw',
      motd: 'MOTD',
    });
  });

  it('PATCH /game validates (out-of-range worldSize -> 400) and rejects non-game apps', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const terrariaId = (
      await app.inject({ method: 'POST', url: '/services', headers: auth(token), payload: { slug: 'terraria', name: 'T' } })
    ).json().id;
    const forgejoId = (
      await app.inject({ method: 'POST', url: '/services', headers: auth(token), payload: { slug: 'forgejo', name: 'F' } })
    ).json().id;

    const bad = await app.inject({
      method: 'PATCH',
      url: `/services/${terrariaId}/game`,
      headers: auth(token),
      payload: { worldSize: 5, difficulty: 0, worldName: 'x', maxPlayers: 8, password: '', motd: '' },
    });
    expect(bad.statusCode).toBe(400);

    const notGame = await app.inject({
      method: 'PATCH',
      url: `/services/${forgejoId}/game`,
      headers: auth(token),
      payload: { worldSize: 2, difficulty: 0, worldName: 'x', maxPlayers: 8, password: '', motd: '' },
    });
    expect(notGame.statusCode).toBe(400);
  });

  it('reset-world answers the admin and refuses services:read only', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const id = (
      await app.inject({ method: 'POST', url: '/services', headers: auth(token), payload: { slug: 'terraria', name: 'T' } })
    ).json().id;

    const ok = await app.inject({ method: 'POST', url: `/services/${id}/reset-world`, headers: auth(token) });
    expect(ok.statusCode).toBe(200);

    // A member only has services:read: neither editing config nor a new world.
    const memberToken = await createUserAs(app, token, 'jogador', 'member');
    const denyPatch = await app.inject({
      method: 'PATCH',
      url: `/services/${id}/game`,
      headers: auth(memberToken),
      payload: { worldSize: 2, difficulty: 0, worldName: 'x', maxPlayers: 8, password: '', motd: '' },
    });
    expect(denyPatch.statusCode).toBe(403);
    const denyReset = await app.inject({ method: 'POST', url: `/services/${id}/reset-world`, headers: auth(memberToken) });
    expect(denyReset.statusCode).toBe(403);
  });

  it('players: without Docker reports unavailable, with max from config', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const id = (
      await app.inject({
        method: 'POST',
        url: '/services',
        headers: auth(token),
        payload: { slug: 'terraria', name: 'T', terraria: { worldSize: 2, difficulty: 0, worldName: 'W', maxPlayers: 12, password: '', motd: '' } },
      })
    ).json().id;

    const res = await app.inject({ method: 'GET', url: `/services/${id}/players`, headers: auth(token) });
    expect(res.statusCode).toBe(200);
    // Without Docker there's no REST API to query: unavailable, but max still
    // comes from config so the UI can show "— / 12".
    expect(res.json()).toEqual({ available: false, online: 0, max: 12, players: [] });
  });

  it('players: rejects non-game apps (400) and a missing instance (404)', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const forgejoId = (
      await app.inject({ method: 'POST', url: '/services', headers: auth(token), payload: { slug: 'forgejo', name: 'F' } })
    ).json().id;
    const notGame = await app.inject({ method: 'GET', url: `/services/${forgejoId}/players`, headers: auth(token) });
    expect(notGame.statusCode).toBe(400);
    const missing = await app.inject({ method: 'GET', url: '/services/nope/players', headers: auth(token) });
    expect(missing.statusCode).toBe(404);
  });

  it('starts with no instances — the store opens empty', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const res = await app.inject({ method: 'GET', url: '/services', headers: auth(token) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveLength(0);
  });

  it('a freshly installed instance has metrics and the catalogue version', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const install = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: { slug: 'forgejo', name: 'Forgejo' },
    });
    const forgejo = install.json();
    expect(forgejo.status).toBe('running');
    expect(forgejo.version).toBe('10.0'); // catalogue version
    expect(forgejo.updateAvailable).toBe(false);
    expect(forgejo.port).toBe(3000); // host port; the URL is composed client-side
    expect(forgejo.stats.uptime).toBeGreaterThanOrEqual(0);
    // With no real engine, no metrics are invented: only uptime is exposed.
    expect(forgejo.stats.cpu).toBeUndefined();
    expect(forgejo.stats.storage).toBeUndefined();
  });

  it('a singleton app cannot be installed twice', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const first = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: { slug: 'forgejo', name: 'Forgejo A' },
    });
    expect(first.statusCode).toBe(201);
    const second = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: { slug: 'forgejo', name: 'Forgejo B' }, // different name, same app
    });
    expect(second.statusCode).toBe(409);
  });

  it('installs, acts on and uninstalls an instance', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);

    const install = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: { slug: 'forgejo', name: 'Forgejo Interno' },
    });
    expect(install.statusCode).toBe(201);
    const svc = install.json();
    expect(svc.status).toBe('running');

    const stop = await app.inject({
      method: 'POST',
      url: `/services/${svc.id}/action`,
      headers: auth(token),
      payload: { action: 'stop' },
    });
    expect(stop.json().status).toBe('stopped');

    const fav = await app.inject({
      method: 'PATCH',
      url: `/services/${svc.id}/favorite`,
      headers: auth(token),
      payload: { favorite: true },
    });
    expect(fav.json().favorite).toBe(true);

    const del = await app.inject({ method: 'DELETE', url: `/services/${svc.id}`, headers: auth(token) });
    expect(del.statusCode).toBe(204);
    const gone = await app.inject({ method: 'GET', url: `/services/${svc.id}`, headers: auth(token) });
    expect(gone.statusCode).toBe(404);
  });

  it('repair brings a stopped instance back to running (modelled, no Docker)', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const install = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: { slug: 'forgejo', name: 'Forgejo' },
    });
    const svc = install.json();

    await app.inject({ method: 'POST', url: `/services/${svc.id}/action`, headers: auth(token), payload: { action: 'stop' } });
    const repair = await app.inject({
      method: 'POST',
      url: `/services/${svc.id}/action`,
      headers: auth(token),
      payload: { action: 'repair' },
    });
    expect(repair.statusCode).toBe(200);
    expect(repair.json().status).toBe('running');
  });

  it('rejects a duplicate name and a slug outside the catalogue', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: { slug: 'forgejo', name: 'Forgejo' },
    });
    const dup = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: { slug: 'forgejo', name: 'Forgejo' }, // same name
    });
    expect(dup.statusCode).toBe(409);
    const bogus = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: { slug: 'immich' }, // no longer in the catalogue
    });
    expect(bogus.statusCode).toBe(404);
  });

  it("an app's reverse-proxy requires a session: no token gives 401", async () => {
    app = await makeApp();
    await bootstrapAdmin(app);
    // With no credential at all: a stranger on the network who knows the path.
    const root = await app.inject({ method: 'GET', url: '/services/anything/app/' });
    expect(root.statusCode).toBe(401);
    // A sub-resource (an asset) is barred too, not only the root.
    const asset = await app.inject({ method: 'GET', url: '/services/qualquer/app/assets/css/index.css' });
    expect(asset.statusCode).toBe(401);
    // An invalid token doesn't get in either.
    const bogus = await app.inject({ method: 'GET', url: '/services/qualquer/app/?token=nope' });
    expect(bogus.statusCode).toBe(401);
  });

  it('network integrations: reverse-proxy comes on from the catalogue, and both toggle', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const inst = (
      await app.inject({ method: 'POST', url: '/services', headers: auth(token), payload: { slug: 'forgejo', name: 'Fj' } })
    ).json();
    expect(inst.reverseProxy).toBe(true); // the catalogue enables it by default
    expect(inst.publicAccess).toBe(false);

    // Turn public-access on.
    const pub = await app.inject({
      method: 'PATCH',
      url: `/services/${inst.id}/integrations`,
      headers: auth(token),
      payload: { integrations: [...inst.integrations, 'public-access'] },
    });
    expect(pub.statusCode).toBe(200);
    expect(pub.json().publicAccess).toBe(true);
    expect(pub.json().reverseProxy).toBe(true); // continua ligada

    // Desligar reverse-proxy (mantendo public-access).
    const noproxy = await app.inject({
      method: 'PATCH',
      url: `/services/${inst.id}/integrations`,
      headers: auth(token),
      payload: { integrations: ['public-access'] },
    });
    expect(noproxy.json().reverseProxy).toBe(false);
    expect(noproxy.json().publicAccess).toBe(true);
  });

  it("Files' Services view lists only apps with filesMount plus the files integration, and blocks path traversal", async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    // Forgejo has no filesMount so it doesn't appear; Jellyfin does, with files on.
    await app.inject({ method: 'POST', url: '/services', headers: auth(token), payload: { slug: 'forgejo', name: 'Fj' } });
    const jelly = (
      await app.inject({ method: 'POST', url: '/services', headers: auth(token), payload: { slug: 'jellyfin', name: 'Media' } })
    ).json();

    const list = await app.inject({ method: 'GET', url: '/files/services', headers: auth(token) });
    expect(list.statusCode).toBe(200);
    const shares = list.json() as { id: string; slug: string }[];
    expect(shares.map((s) => s.slug)).toEqual(['jellyfin']);
    expect(shares[0]!.id).toBe(jelly.id);

    // Listing the folder (empty, no container in test mode) answers 200 [].
    const ls = await app.inject({ method: 'GET', url: `/files/services/${jelly.id}`, headers: auth(token) });
    expect(ls.statusCode).toBe(200);
    expect(ls.json().entries).toEqual([]);

    // Path traversal blocked (400); never serves outside the service folder.
    const bad = await app.inject({
      method: 'GET',
      url: `/files/services/${jelly.id}?path=${encodeURIComponent('../../etc')}`,
      headers: auth(token),
    });
    expect(bad.statusCode).toBe(400);

    // Turning the files integration off removes the service from the view.
    await app.inject({
      method: 'PATCH',
      url: `/services/${jelly.id}/integrations`,
      headers: auth(token),
      payload: { integrations: ['dashboard'] },
    });
    const list2 = await app.inject({ method: 'GET', url: '/files/services', headers: auth(token) });
    expect(list2.json()).toHaveLength(0);
  });

  it('changing integrations requires services:write — a member gets 403', async () => {
    app = await makeApp();
    const adminToken = await bootstrapAdmin(app);
    const memberToken = await createUserAs(app, adminToken, 'member1', 'member');
    const inst = (
      await app.inject({ method: 'POST', url: '/services', headers: auth(adminToken), payload: { slug: 'forgejo', name: 'Fj' } })
    ).json();
    const res = await app.inject({
      method: 'PATCH',
      url: `/services/${inst.id}/integrations`,
      headers: auth(memberToken),
      payload: { integrations: ['public-access'] },
    });
    expect(res.statusCode).toBe(403);
  });

  it('the reverse-proxy authenticates before looking at the target: with a session but no container, 404', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    // Authenticated, but in test mode there's no Docker: no instance is
    // forwardable, so 404 rather than the 401 an outsider would get.
    const res = await app.inject({
      method: 'GET',
      url: '/services/inexistente/app/',
      headers: auth(token),
    });
    expect(res.statusCode).toBe(404);
  });

  it('respects RBAC: a member reads but cannot install, and cannot see Runtime', async () => {
    app = await makeApp();
    const adminToken = await bootstrapAdmin(app);
    const memberToken = await createUserAs(app, adminToken, 'member1', 'member');

    const read = await app.inject({ method: 'GET', url: '/services', headers: auth(memberToken) });
    expect(read.statusCode).toBe(200);

    const install = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(memberToken),
      payload: { slug: 'forgejo', name: 'Nope' },
    });
    expect(install.statusCode).toBe(403);

    const runtime = await app.inject({ method: 'GET', url: '/services/runtime', headers: auth(memberToken) });
    expect(runtime.statusCode).toBe(403);

    // The admin installs and sees Runtime with the matching container.
    await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(adminToken),
      payload: { slug: 'forgejo', name: 'Forgejo' },
    });
    const adminRuntime = await app.inject({ method: 'GET', url: '/services/runtime', headers: auth(adminToken) });
    expect(adminRuntime.statusCode).toBe(200);
    expect(adminRuntime.json().containers.length).toBeGreaterThan(0);
  });
});
