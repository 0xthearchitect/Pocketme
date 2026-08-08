import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { legacyGetsReverseProxy, proxyOpenPath, SERVICE_CATALOG } from '../src/modules/services.js';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

describe('Services — centro de aplicações', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  it('serve o catálogo (Forgejo + Jellyfin) com destaques e categorias', async () => {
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
    // O Jellyfin declara uma pasta de ficheiros do utilizador; o Forgejo não.
    const jelly = body.apps.find((a: { slug: string }) => a.slug === 'jellyfin');
    expect(jelly.filesMount.containerPath).toBe('/media');
    // O Terraria é um serviço de jogo (TCP): categoria Games, network 'game', e
    // não oferece reverse-proxy (o proxy é HTTP) — só dashboard + public-access.
    expect(slugs).toContain('terraria');
    expect(body.categories.some((c: { id: string }) => c.id === 'games')).toBe(true);
    const terraria = body.apps.find((a: { slug: string }) => a.slug === 'terraria');
    expect(terraria.network).toBe('game');
    expect(terraria.docker.port).toBe(7777);
    expect(terraria.integrations).not.toContain('reverse-proxy');
    expect(terraria.integrations).toContain('public-access');
  });

  it('instalar o Terraria traz network:"game" e não fica atrás do reverse-proxy', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const install = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: { slug: 'terraria', name: 'Meu Mundo' },
    });
    expect(install.statusCode).toBe(201);
    const svc = install.json();
    expect(svc.network).toBe('game');
    expect(svc.port).toBe(7777); // porta do host; o cliente do jogo liga a host:7777
    // Sem reverse-proxy: não há caminho HTTP "Open" (openPath) para um jogo TCP.
    expect(svc.reverseProxy).toBe(false);
    expect(svc.openPath).toBeNull();
  });

  it('a migração de integrações de rede legadas nunca dá reverse-proxy a uma app de jogo', () => {
    // Regressão: instalar o Terraria e reiniciar o servidor (em modo Docker)
    // fazia a migração "instâncias antigas eram sempre loopback+proxy" apanhar
    // a instância nova por engano — o botão "Open" HTTP reaparecia sozinho
    // numa app TCP que nunca teve acesso pelo proxy. A migração só corre com
    // Docker ligado (useDocker), que os testes Node nunca ligam — por isso
    // testamos a decisão em si (legacyGetsReverseProxy), não o fluxo completo.
    const terraria = SERVICE_CATALOG.find((a) => a.slug === 'terraria')!;
    const forgejo = SERVICE_CATALOG.find((a) => a.slug === 'forgejo')!;
    expect(legacyGetsReverseProxy(terraria)).toBe(false);
    expect(legacyGetsReverseProxy(forgejo)).toBe(true);
    expect(legacyGetsReverseProxy(undefined)).toBe(false);
  });

  it('o n8n está na loja como app de automação atrás do proxy autenticado', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const body = (await app.inject({ method: 'GET', url: '/services/catalog', headers: auth(token) })).json();
    expect(body.categories.some((c: { id: string }) => c.id === 'automation')).toBe(true);
    const n8n = body.apps.find((a: { slug: string }) => a.slug === 'n8n');
    expect(n8n.category).toBe('automation');
    expect(n8n.docker.port).toBe(5678);
    // App web pelo proxy autenticado (não é jogo nem acesso direto), e o proxy
    // REMOVE o prefixo: o N8N_PATH só faz o n8n gerar URLs prefixados, ele
    // continua a servir na raiz (ao contrário do Vaultwarden).
    expect(n8n.network ?? 'web').toBe('web');
    expect(n8n.integrations).toContain('reverse-proxy');
    expect(n8n.directAccess).toBeUndefined();
    expect(n8n.proxyKeepsPrefix).toBeUndefined();
  });

  it('o "Open" do n8n aterra no /signin (contorna o bug de sub-path do n8n)', () => {
    // Regressão: aberto na raiz sem sessão, o n8n redireciona para
    // /signin?redirect=<pathname JÁ com o prefixo do proxy> e, depois do login,
    // o router prefixa outra vez → /services/<id>/app/services/<id>/app/ → 404.
    // Aterrar direto no /signin não gera o parâmetro redirect. Só instâncias com
    // Docker real ganham openPath, e os testes Node nunca ligam o Docker — por
    // isso testa-se a composição do caminho (como em legacyGetsReverseProxy).
    const n8n = SERVICE_CATALOG.find((a) => a.slug === 'n8n')!;
    const forgejo = SERVICE_CATALOG.find((a) => a.slug === 'forgejo')!;
    expect(proxyOpenPath('abc', n8n)).toBe('/services/abc/app/signin');
    expect(proxyOpenPath('abc', forgejo)).toBe('/services/abc/app/');
    expect(proxyOpenPath('abc', undefined)).toBe('/services/abc/app/');
    // As env do n8n dependem do reverse-proxy, por isso alternar essa integração
    // tem de recriar o container (ver envFollowsProxy); as outras apps não.
    expect(n8n.envFollowsProxy).toBe(true);
    expect(forgejo.envFollowsProxy).toBeUndefined();
  });

  it('instalar o Terraria com config guarda-a e devolve-a', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const custom = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: {
        slug: 'terraria',
        name: 'Mundo Grande',
        terraria: { worldSize: 3, difficulty: 1, worldName: 'Aventura', maxPlayers: 16, password: 'segredo', motd: 'Olá!' },
      },
    });
    expect(custom.statusCode).toBe(201);
    expect(custom.json().terraria).toEqual({
      worldSize: 3,
      difficulty: 1,
      worldName: 'Aventura',
      maxPlayers: 16,
      password: 'segredo',
      motd: 'Olá!',
    });
  });

  it('os defaults do Terraria aparecem quando se instala sem config', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const install = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: { slug: 'terraria', name: 'Padrão' },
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

  it('PATCH /game atualiza a config (em quente e do mundo) e reflete-se no GET', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const id = (
      await app.inject({
        method: 'POST',
        url: '/services',
        headers: auth(token),
        payload: { slug: 'terraria', name: 'Meu Mundo' },
      })
    ).json().id;

    const patch = await app.inject({
      method: 'PATCH',
      url: `/services/${id}/game`,
      headers: auth(token),
      payload: { worldSize: 1, difficulty: 2, worldName: 'Novo', maxPlayers: 4, password: 'pw', motd: 'MOTD' },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().terraria.maxPlayers).toBe(4);

    const got = (await app.inject({ method: 'GET', url: `/services/${id}`, headers: auth(token) })).json();
    expect(got.terraria).toEqual({
      worldSize: 1,
      difficulty: 2,
      worldName: 'Novo',
      maxPlayers: 4,
      password: 'pw',
      motd: 'MOTD',
    });
  });

  it('PATCH /game valida (worldSize fora do intervalo → 400) e recusa apps não-jogo', async () => {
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

  it('reset-world responde ao admin e recusa quem só tem services:read', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const id = (
      await app.inject({ method: 'POST', url: '/services', headers: auth(token), payload: { slug: 'terraria', name: 'T' } })
    ).json().id;

    const ok = await app.inject({ method: 'POST', url: `/services/${id}/reset-world`, headers: auth(token) });
    expect(ok.statusCode).toBe(200);

    // Um member só tem services:read: nem edita a config (write) nem cria mundo (manage).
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

  it('players: sem Docker devolve indisponível, com o max da config', async () => {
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
    // Sem Docker (modelo), não há REST para consultar: indisponível, mas o max
    // vem da config para a UI poder mostrar "— / 12".
    expect(res.json()).toEqual({ available: false, online: 0, max: 12, players: [] });
  });

  it('players: recusa apps não-jogo (400) e instância inexistente (404)', async () => {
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

  it('arranca sem instâncias — a loja abre limpa', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const res = await app.inject({ method: 'GET', url: '/services', headers: auth(token) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveLength(0);
  });

  it('uma instância recém-instalada traz métricas e fica na versão do catálogo', async () => {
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
    expect(forgejo.version).toBe('10.0'); // versão do catálogo
    expect(forgejo.updateAvailable).toBe(false);
    expect(forgejo.port).toBe(3000); // porta do host; o URL é composto no cliente
    expect(forgejo.stats.uptime).toBeGreaterThanOrEqual(0);
    // Sem motor real, não se inventam métricas: só uptime é exposto.
    expect(forgejo.stats.cpu).toBeUndefined();
    expect(forgejo.stats.storage).toBeUndefined();
  });

  it('app singleton não se instala duas vezes', async () => {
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
      payload: { slug: 'forgejo', name: 'Forgejo B' }, // nome diferente, mesma app
    });
    expect(second.statusCode).toBe(409);
  });

  it('instala, atua sobre e desinstala uma instância', async () => {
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

  it('repair recoloca uma instância parada em running (no modelo, sem Docker)', async () => {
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

  it('rejeita nome duplicado e slug fora do catálogo', async () => {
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
      payload: { slug: 'forgejo', name: 'Forgejo' }, // mesmo nome
    });
    expect(dup.statusCode).toBe(409);
    const bogus = await app.inject({
      method: 'POST',
      url: '/services',
      headers: auth(token),
      payload: { slug: 'immich' }, // já não está no catálogo
    });
    expect(bogus.statusCode).toBe(404);
  });

  it('o reverse-proxy de uma app exige sessão: sem token dá 401', async () => {
    app = await makeApp();
    await bootstrapAdmin(app);
    // Sem qualquer credencial — o estranho na rede que sabe o caminho.
    const root = await app.inject({ method: 'GET', url: '/services/qualquer/app/' });
    expect(root.statusCode).toBe(401);
    // Um sub-recurso (asset) é igualmente barrado, não só a raiz.
    const asset = await app.inject({ method: 'GET', url: '/services/qualquer/app/assets/css/index.css' });
    expect(asset.statusCode).toBe(401);
    // Token inválido também não entra.
    const bogus = await app.inject({ method: 'GET', url: '/services/qualquer/app/?token=nope' });
    expect(bogus.statusCode).toBe(401);
  });

  it('integrações de rede: reverse-proxy vem ligada do catálogo, e alternam-se', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const inst = (
      await app.inject({ method: 'POST', url: '/services', headers: auth(token), payload: { slug: 'forgejo', name: 'Fj' } })
    ).json();
    expect(inst.reverseProxy).toBe(true); // o catálogo liga-a por omissão
    expect(inst.publicAccess).toBe(false);

    // Ligar public-access.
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

  it('a view Services do Files lista só apps com filesMount + integração files, e barra path traversal', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    // Forgejo não tem filesMount → não aparece; Jellyfin tem e traz files ligada.
    await app.inject({ method: 'POST', url: '/services', headers: auth(token), payload: { slug: 'forgejo', name: 'Fj' } });
    const jelly = (
      await app.inject({ method: 'POST', url: '/services', headers: auth(token), payload: { slug: 'jellyfin', name: 'Media' } })
    ).json();

    const list = await app.inject({ method: 'GET', url: '/files/services', headers: auth(token) });
    expect(list.statusCode).toBe(200);
    const shares = list.json() as { id: string; slug: string }[];
    expect(shares.map((s) => s.slug)).toEqual(['jellyfin']);
    expect(shares[0]!.id).toBe(jelly.id);

    // Listar a pasta (vazia — sem container em modo de teste) responde 200 [].
    const ls = await app.inject({ method: 'GET', url: `/files/services/${jelly.id}`, headers: auth(token) });
    expect(ls.statusCode).toBe(200);
    expect(ls.json().entries).toEqual([]);

    // Path traversal barrado (400), nunca serve fora da pasta do serviço.
    const bad = await app.inject({
      method: 'GET',
      url: `/files/services/${jelly.id}?path=${encodeURIComponent('../../etc')}`,
      headers: auth(token),
    });
    expect(bad.statusCode).toBe(400);

    // Desligar a integração files → o serviço deixa de aparecer na view.
    await app.inject({
      method: 'PATCH',
      url: `/services/${jelly.id}/integrations`,
      headers: auth(token),
      payload: { integrations: ['dashboard'] },
    });
    const list2 = await app.inject({ method: 'GET', url: '/files/services', headers: auth(token) });
    expect(list2.json()).toHaveLength(0);
  });

  it('alterar integrações exige services:write — o member leva 403', async () => {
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

  it('o reverse-proxy autentica antes de olhar o alvo: com sessão mas sem container, 404 (não revela existência a quem não entra)', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    // Autenticado (services:read via admin), mas em modo de teste não há Docker:
    // nenhuma instância é reencaminhável → 404 (e não 401, que é o de fora).
    const res = await app.inject({
      method: 'GET',
      url: '/services/inexistente/app/',
      headers: auth(token),
    });
    expect(res.statusCode).toBe(404);
  });

  it('respeita o RBAC: member lê mas não instala, e não vê o Runtime', async () => {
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

    // admin instala e vê o Runtime com o container correspondente.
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
