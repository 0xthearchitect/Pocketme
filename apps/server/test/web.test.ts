import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { auth, bootstrapAdmin, createUserAs, makeApp } from './helpers.js';

/**
 * Acesso pelo browser: servir a UI por HTTP, opt-in nas definições. O que
 * interessa garantir aqui não é o conteúdo do bundle (isso é o build do Vite) —
 * é que o interruptor manda, que ligá-lo não abre nada da API a quem não tem
 * sessão, e que esta camada nunca rouba um caminho a uma rota real.
 */
describe('acesso pelo browser', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  it('desligado por omissão: a raiz responde 404, como se não existisse', async () => {
    app = await makeApp();
    await bootstrapAdmin(app);
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe('Not Found');
  });

  it('ligado, serve o index.html na raiz — sem exigir sessão (é só o bundle)', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const on = await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: true } });
    expect(on.statusCode).toBe(200);
    expect(on.json().enabled).toBe(true);

    // Sem cabeçalho de autenticação nenhum: é o browser a pedir a página.
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('<div id="root">');
  });

  it('desligar volta a fechar, sem reiniciar o servidor', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: true } });
    expect((await app.inject({ method: 'GET', url: '/' })).statusCode).toBe(200);

    await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: false } });
    // Mesmíssima instância do servidor — a setting lê-se a cada pedido.
    expect((await app.inject({ method: 'GET', url: '/' })).statusCode).toBe(404);
  });

  it('nunca sombreia a API: uma rota real continua a ser a rota real', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: true } });

    // Rota que existe: responde ela, não o index.html.
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json().status).toBe('ok');

    // Rota protegida continua protegida — servir o bundle não abre dados.
    const files = await app.inject({ method: 'GET', url: '/files' });
    expect(files.statusCode).toBe(401);

    // Um caminho de API que não existe continua a dar 404 JSON, não uma página.
    const missing = await app.inject({ method: 'GET', url: '/nao-existe', headers: { accept: 'application/json' } });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe('Not Found');
  });

  it('rota da SPA: navegação de browser recebe o index.html; um asset em falta dá 404', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: true } });

    // O browser a abrir uma rota interna da app (sem ficheiro correspondente).
    const deep = await app.inject({ method: 'GET', url: '/qualquer/rota', headers: { accept: 'text/html' } });
    expect(deep.statusCode).toBe(200);
    expect(deep.headers['content-type']).toContain('text/html');

    // Um ficheiro que não existe é um erro, não a página — senão um <script>
    // partido chegava ao browser como HTML e o erro só aparecia lá dentro.
    const asset = await app.inject({ method: 'GET', url: '/assets/nao-existe.js', headers: { accept: 'text/html' } });
    expect(asset.statusCode).toBe(404);
  });

  it('não serve nada fora do bundle (path traversal)', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: true } });
    const index = (await app.inject({ method: 'GET', url: '/' })).body;

    // O que se garante NÃO é um 404 a cada tentativa — é que nunca sai um byte
    // de fora do bundle. Um `/../../../etc/passwd` normaliza para o RELATIVO
    // `etc/passwd`, que é juntado por baixo da pasta do bundle e por isso nunca
    // chega ao ficheiro do sistema; não existindo lá, é só mais uma rota
    // desconhecida e o browser recebe o index.html, como em qualquer outra.
    for (const url of [
      '/../../../etc/passwd',
      '/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
      '/assets/../../../../etc/passwd',
      '/..%2f..%2f..%2fetc%2fshadow',
    ]) {
      const res = await app.inject({ method: 'GET', url, headers: { accept: 'text/html' } });
      expect(res.body).not.toContain('root:');
      expect([200, 404]).toContain(res.statusCode);
      if (res.statusCode === 200) expect(res.body).toBe(index); // a app, nada mais
    }

    // Com extensão de ficheiro não há sequer fallback: é 404 seco.
    const asset = await app.inject({
      method: 'GET',
      url: '/assets/../../../../etc/hosts.css',
      headers: { accept: 'text/html' },
    });
    expect(asset.statusCode).toBe(404);
  });

  it('só o dono da máquina liga isto: um member leva 403', async () => {
    app = await makeApp();
    const adminToken = await bootstrapAdmin(app);
    const memberToken = await createUserAs(app, adminToken, 'membro', 'member');
    const res = await app.inject({
      method: 'PUT',
      url: '/settings/web',
      headers: auth(memberToken),
      payload: { enabled: true },
    });
    expect(res.statusCode).toBe(403);
    // E continua desligado.
    expect((await app.inject({ method: 'GET', url: '/' })).statusCode).toBe(404);
  });

  it('o estado aparece no /system, para a UI o poder mostrar', async () => {
    app = await makeApp();
    const token = await bootstrapAdmin(app);
    const before = await app.inject({ method: 'GET', url: '/system', headers: auth(token) });
    expect(before.json().network.webEnabled).toBe(false);

    await app.inject({ method: 'PUT', url: '/settings/web', headers: auth(token), payload: { enabled: true } });
    const after = await app.inject({ method: 'GET', url: '/system', headers: auth(token) });
    expect(after.json().network.webEnabled).toBe(true);
  });
});
