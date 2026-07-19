import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetRateLimits } from '../src/core/ratelimit.js';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

/**
 * Secção de Segurança: acesso (matriz de papel + overrides por utilizador),
 * limites de uso e as suas fronteiras (auto-lockout, admin imune), sessões.
 *
 * Corre sobre uma BD em ficheiro (não :memory:) porque os testes de quota
 * carregam ficheiros a sério, que vão para data/files/ ao lado da BD.
 */
describe('segurança', () => {
  let app: FastifyInstance;
  let admin: string;
  let dir: string;

  beforeEach(async () => {
    resetRateLimits();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocketme-sec-'));
    app = await makeApp('personal', path.join(dir, 'pocketme.db'));
    admin = await bootstrapAdmin(app);
  });
  afterEach(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const meId = async (token: string): Promise<string> => {
    const res = await app.inject({ method: 'GET', url: '/auth/me', headers: auth(token) });
    return res.json().id as string;
  };

  async function uploadBody(filename: string, content: string) {
    const form = new FormData();
    form.append('file', new Blob([content], { type: 'text/plain' }), filename);
    const req = new Request('http://x/', { method: 'POST', body: form });
    return {
      contentType: req.headers.get('content-type')!,
      payload: Buffer.from(await req.arrayBuffer()),
    };
  }
  const upload = async (token: string, filename: string, content: string) => {
    const { contentType, payload } = await uploadBody(filename, content);
    return app.inject({
      method: 'POST',
      url: '/files/upload',
      headers: { ...auth(token), 'content-type': contentType },
      payload,
    });
  };

  // ── Acesso ────────────────────────────────────────────────────────────────

  it('override grant dá a um utilizador acesso que o papel não tinha', async () => {
    const member = await createUserAs(app, admin, 'ana', 'member');
    const anaId = await meId(member);
    // Um member não vê a secção de Segurança.
    expect((await app.inject({ method: 'GET', url: '/security/overview', headers: auth(member) })).statusCode).toBe(403);

    const put = await app.inject({
      method: 'PUT',
      url: `/users/${anaId}/permissions`,
      headers: auth(admin),
      payload: { overrides: [{ permission: 'security:read', effect: 'grant' }] },
    });
    expect(put.statusCode).toBe(200);

    // O MESMO token passa a valer: resolveToken recalcula as permissões a cada
    // pedido, não é preciso voltar a autenticar.
    expect((await app.inject({ method: 'GET', url: '/security/overview', headers: auth(member) })).statusCode).toBe(200);
  });

  it('override deny tira uma permissão que o papel dava', async () => {
    const member = await createUserAs(app, admin, 'rui', 'member');
    const ruiId = await meId(member);
    expect((await app.inject({ method: 'GET', url: '/chat/channels', headers: auth(member) })).statusCode).toBe(200);

    await app.inject({
      method: 'PUT',
      url: `/users/${ruiId}/permissions`,
      headers: auth(admin),
      payload: { overrides: [{ permission: 'chat:read', effect: 'deny' }] },
    });
    expect((await app.inject({ method: 'GET', url: '/chat/channels', headers: auth(member) })).statusCode).toBe(403);
  });

  it("o '*' do admin é imune a overrides", async () => {
    const adminId = await meId(admin);
    const res = await app.inject({
      method: 'PUT',
      url: `/users/${adminId}/permissions`,
      headers: auth(admin),
      payload: { overrides: [{ permission: 'chat:read', effect: 'deny' }] },
    });
    expect(res.statusCode).toBe(400);
  });

  it('a matriz do papel edita-se, mas o papel admin não', async () => {
    // Tirar files:manage ao moderator.
    const put = await app.inject({
      method: 'PUT',
      url: '/roles/moderator/permissions',
      headers: auth(admin),
      payload: { permissions: ['chat:read', 'chat:write', 'files:read'] },
    });
    expect(put.statusCode).toBe(200);
    const roles = (await app.inject({ method: 'GET', url: '/roles/detail', headers: auth(admin) })).json();
    const mod = roles.find((r: { name: string }) => r.name === 'moderator');
    expect(mod.permissions).toContain('files:read');
    expect(mod.permissions).not.toContain('files:manage');

    const adminRole = roles.find((r: { name: string }) => r.name === 'admin');
    expect(adminRole.wildcard).toBe(true);
    const blocked = await app.inject({
      method: 'PUT',
      url: '/roles/admin/permissions',
      headers: auth(admin),
      payload: { permissions: ['chat:read'] },
    });
    expect(blocked.statusCode).toBe(400);
  });

  it('rejeita permissões desconhecidas', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/roles/member/permissions',
      headers: auth(admin),
      payload: { permissions: ['chat:read', 'nonsense:hack'] },
    });
    expect(res.statusCode).toBe(400);
  });

  // ── Limites ─────────────────────────────────────────────────────────────────

  it('tamanho máximo de ficheiro por papel trava o upload (413)', async () => {
    const member = await createUserAs(app, admin, 'zip', 'member');
    await app.inject({
      method: 'PUT',
      url: '/roles/member/limits',
      headers: auth(admin),
      payload: { values: { 'files.max_file_bytes': 4 } },
    });
    expect((await upload(member, 'ok.txt', 'abc')).statusCode).toBe(201);
    expect((await upload(member, 'big.txt', 'abcdefgh')).statusCode).toBe(413);
  });

  it('quota de disco por utilizador enche (507)', async () => {
    const member = await createUserAs(app, admin, 'quo', 'member');
    const id = await meId(member);
    await app.inject({
      method: 'PUT',
      url: `/users/${id}/limits`,
      headers: auth(admin),
      payload: { values: { 'files.quota_bytes': 6 } },
    });
    expect((await upload(member, 'a.txt', 'abcd')).statusCode).toBe(201); // 4 usados
    expect((await upload(member, 'b.txt', 'efgh')).statusCode).toBe(507); // 4+4 > 6
  });

  it('override de limite por utilizador vence o do papel', async () => {
    const member = await createUserAs(app, admin, 'ovr', 'member');
    const id = await meId(member);
    await app.inject({
      method: 'PUT',
      url: '/roles/member/limits',
      headers: auth(admin),
      payload: { values: { 'files.max_file_bytes': 2 } },
    });
    await app.inject({
      method: 'PUT',
      url: `/users/${id}/limits`,
      headers: auth(admin),
      payload: { values: { 'files.max_file_bytes': 1000 } },
    });
    expect((await upload(member, 'ok.txt', 'conteúdo maior que dois bytes')).statusCode).toBe(201);
  });

  it('mensagem grande dá 413 e o flood dá 429', async () => {
    const member = await createUserAs(app, admin, 'flo', 'member');
    const ch = await app.inject({
      method: 'POST',
      url: '/chat/channels',
      headers: auth(admin),
      payload: { name: 'geral' },
    });
    const chId = ch.json().id;
    await app.inject({
      method: 'PUT',
      url: '/roles/member/limits',
      headers: auth(admin),
      payload: { values: { 'chat.max_message_bytes': 5, 'chat.rate_per_min': 2 } },
    });
    const send = (content: string) =>
      app.inject({
        method: 'POST',
        url: `/chat/channels/${chId}/messages`,
        headers: auth(member),
        payload: { content },
      });
    expect((await send('123456')).statusCode).toBe(413); // > 5 bytes
    expect((await send('oi')).statusCode).toBe(201);
    expect((await send('ok')).statusCode).toBe(201);
    expect((await send(' up')).statusCode).toBe(429); // 3ª mensagem no minuto
  });

  // ── Sessões e auditoria ─────────────────────────────────────────────────────

  it('o admin vê e revoga sessões de um utilizador', async () => {
    const member = await createUserAs(app, admin, 'ses', 'member');
    const id = await meId(member);
    const sessions = (await app.inject({ method: 'GET', url: `/users/${id}/sessions`, headers: auth(admin) })).json();
    expect(sessions.length).toBe(1);

    const del = await app.inject({
      method: 'DELETE',
      url: `/sessions/${sessions[0].id}`,
      headers: auth(admin),
    });
    expect(del.statusCode).toBe(200);
    // A sessão revogada deixa de valer.
    expect((await app.inject({ method: 'GET', url: '/auth/me', headers: auth(member) })).statusCode).toBe(401);
  });

  it('a auditoria devolve as ações com o nome do autor', async () => {
    await createUserAs(app, admin, 'aud', 'member');
    const res = await app.inject({ method: 'GET', url: '/audit?action=user.create', headers: auth(admin) });
    expect(res.statusCode).toBe(200);
    const rows = res.json();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].user_name).toBe('admin');
  });
});
