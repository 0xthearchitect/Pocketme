import fs from 'node:fs';
import path from 'node:path';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { hasPermission, requirePermission } from '../core/auth.js';
import { newId, now, type DB } from '../core/db.js';
import type { AtlasModule } from '../core/modules.js';
import { localInterfaces } from '../core/system.js';
import { HTTPS_PORT, isHttpsEnabled } from '../core/tls.js';
import {
  containerStats,
  dockerAvailable,
  dockerHasGpu,
  findFreePort,
  inspectContainer,
  pullImage,
  removeContainer,
  removeVolume,
  restartContainer,
  runContainer,
  runInVolume,
  startContainer,
  stopContainer,
  volumeSize,
} from './docker.js';
import { registerServiceProxy } from './service-proxy.js';

/**
 * Services: o centro de aplicações do Pocketme — uma App Store para o servidor.
 * O utilizador instala apps; o Pocketme trata da infraestrutura. Ninguém aqui
 * fala de Docker, volumes ou compose — isso fica escondido (e, por agora,
 * modelado: ver migrations/0012_services.sql para o porquê de não haver ainda
 * uma camada de orquestração real).
 *
 * Duas metades: o CATÁLOGO (constante, as apps oficiais que a loja mostra) e as
 * INSTÂNCIAS (tabela `services`, o que está instalado). Instalar é criar uma
 * instância que aponta para uma entrada do catálogo.
 */

// ── Catálogo ─────────────────────────────────────────────────────────────────

export interface Category {
  id: string;
  label: string;
  icon: string;
}

/**
 * As categorias da loja. Reduzidas a Development enquanto refinamos o ciclo de
 * vida com uma só app (Forgejo). As restantes 12 voltam quando o catálogo
 * crescer — ver git para a lista completa que já existiu aqui.
 */
export const CATEGORIES: Category[] = [
  { id: 'development', label: 'Development', icon: '💻' },
  { id: 'ai', label: 'AI', icon: '🤖' },
  { id: 'media', label: 'Media', icon: '🎬' },
  { id: 'games', label: 'Games', icon: '🎮' },
  { id: 'productivity', label: 'Productivity', icon: '✉️' },
  { id: 'automation', label: 'Automation', icon: '⚡' },
  { id: 'security', label: 'Security', icon: '🔒' },
];

export interface CatalogApp {
  slug: string;
  name: string;
  /** Ícone emoji — a loja é visual e não carrega imagens externas. */
  icon: string;
  category: string;
  tagline: string;
  description: string;
  author: string;
  license: string;
  version: string;
  website?: string;
  featured?: boolean;
  /**
   * Como se chega à app depois de instalada. 'web' (por omissão) — uma app HTTP,
   * servida pelo reverse-proxy autenticado no botão "Open" (o modelo do Forgejo/
   * Jellyfin). 'game' — um servidor de rede que fala um protocolo próprio, não
   * HTTP (ex.: Terraria, TCP na 7777): o proxy não o consegue carregar, por isso
   * a UI mostra um endereço de ligação (host:porta) para o cliente do jogo em
   * vez do "Open", e exige a integração public-access para ser alcançável.
   */
  network?: 'web' | 'game';
  /**
   * Manter o prefixo `/services/:id/app` no caminho reenviado ao container, em
   * vez de o remover (o default). Só para apps que montam as rotas DEBAIXO do
   * sub-path quando recebem o caminho completo — o Vaultwarden (DOMAIN com
   * sub-path) devolve 404 em `/` se o prefixo for removido. Ver keepPrefix em
   * service-proxy.ts.
   */
  proxyKeepsPrefix?: boolean;
  /**
   * Sub-caminho onde o botão "Open" deve aterrar, em vez da raiz da app.
   *
   * Existe por causa de um bug de sub-path do próprio n8n (confirmado na 2.33.7,
   * num browser real): aberto na raiz sem sessão, o guarda de autenticação
   * redireciona para `/signin?redirect=<location.pathname>` — e o pathname JÁ
   * inclui o prefixo do proxy. Depois do login, o router do n8n prefixa-o outra
   * vez e o utilizador cai em `/services/<id>/app/services/<id>/app/` → 404 no
   * primeiro acesso. Aterrar direto no `/signin` não gera o parâmetro `redirect`,
   * por isso o login segue para a home certa; e com sessão já iniciada o próprio
   * n8n manda o /signin para a home. Um caminho, os dois estados corretos.
   */
  openSubPath?: string;
  /**
   * As variáveis de ambiente desta app dependem de o reverse-proxy estar ligado
   * ou não — logo, alternar essa integração exige RECRIAR o container (as env
   * estão baked nele), como já acontecia com o public-access por causa do bind.
   *
   * Para as outras apps atrás do proxy (Forgejo, Roundcube, Vaultwarden) o
   * sub-path vai na env sempre, ligado ou desligado, e o valor não muda com o
   * toggle — por isso não precisam disto. O n8n precisa: com proxy, leva
   * N8N_PATH; sem proxy, o N8N_PATH tem de sair de lá (senão os assets saem
   * prefixados com um caminho que no acesso direto não existe). Ver provision().
   */
  envFollowsProxy?: boolean;
  /**
   * A app exige HTTPS para funcionar (o web vault do Vaultwarden: o SDK do
   * Bitwarden recusa URLs http). O "Open" destas só está disponível com o HTTPS
   * ligado nas Definições, e abre numa janela segura da app (ver open_secure_window
   * no desktop) em vez do browser do sistema. Sem HTTPS a UI mostra uma dica.
   */
  requiresHttps?: boolean;
  /**
   * A app é uma web app que NÃO consegue correr atrás do reverse-proxy num
   * sub-path — serve os assets em caminhos absolutos da raiz (ex.: o Open WebUI,
   * uma SPA SvelteKit com o base path fixado em build-time). O "Open" abre o URL
   * DIRETO da app (http://<host>:<porta>) em vez do proxy: por loopback na
   * máquina do servidor, ou pela LAN quando a integração public-access está
   * ligada. A camada de login passa a ser a da própria app. Sem reverse-proxy
   * (é inútil aqui) — a UI esconde esse toggle, como faz para os jogos.
   */
  directAccess?: boolean;
  /** Porta que a app serve no host — de onde se compõe o URL para o botão Open.
   *  Modelado por agora (sem container real à escuta); ver 0012_services.sql. */
  port?: number;
  /** Uma instância só por servidor (o comum em apps self-hosted). Quando true,
   *  a loja mostra Open/Manage em vez de deixar instalar de novo. */
  singleton?: boolean;
  /** Como correr a app num container real (módulo docker.ts). Sem isto, a app
   *  fica no modelo de controlo (estado em BD, sem container). */
  docker?: {
    /** Imagem sem tag — a tag é a `version` do catálogo. */
    image: string;
    /** Porta web dentro do container. */
    port: number;
    /** Caminho de dados a persistir num volume. */
    volumePath: string;
    /** Variáveis de ambiente fixas (as dinâmicas são injetadas na instalação). */
    env?: Record<string, string>;
    /**
     * A app tira partido de GPU (modelos de IA, transcodificação). Quando true,
     * o provision passa `--gpus all` ao container SÓ SE o host tiver o
     * nvidia-container-toolkit (dockerHasGpu()) — senão corre em CPU, sem falhar.
     */
    gpu?: boolean;
  };
  /**
   * Ponto de montagem dos ficheiros do utilizador dentro do container. Quando a
   * app declara isto E a integração `files` está ligada, o Pocketme monta uma
   * pasta partilhada (data/services/<id>) neste caminho — os ficheiros que lá
   * pões no módulo Files aparecem dentro da app, e vice-versa (ver a view
   * "Services" em files.ts). Só faz sentido para apps com um conceito de "pasta
   * de ficheiros do utilizador" (media server, gestor de ficheiros), não para
   * apps cujos dados são tripas internas (o Forgejo não o declara).
   */
  filesMount?: { containerPath: string };
  tags: string[];
  /** Integrações que o wizard oferece ligar, por omissão sugeridas. */
  integrations: string[];
  /** Página que a app pode acrescentar à sidebar quando instalada (sidebar
   *  dinâmica) — o frontend usa-o para o "vais também ganhar 📷 Photos". */
  addsPage?: { label: string; icon: string };
  changelog?: string;
}

/**
 * As integrações reais — cada uma muda mesmo alguma coisa no código (ver
 * isProxied/isPublic/isFilesShared acima, e o filtro por 'dashboard' em
 * DashboardView.tsx). Chegou a haver mais (ai/search/backups/notifications/
 * mobile): eram só checkboxes decorativos, sem nenhum código a lê-los — foram
 * removidas para a UI não prometer o que não faz. Uma integração nova só entra
 * aqui quando tiver efeito real, não antes.
 */
const INTEGRATIONS_ALL = ['files', 'dashboard', 'reverse-proxy', 'public-access'];

/** Catálogo de apps oficiais. Emoji em vez de logótipos para a loja ser 100%
 *  offline (sem pedidos a hosts externos, como o resto do cliente). */
export const SERVICE_CATALOG: CatalogApp[] = [
  // Enquanto refinamos o ciclo de vida, o catálogo tem uma app só: Forgejo —
  // git self-hosted, um container, um "Open" claro. As restantes ~40 apps
  // viviam aqui e voltam quando o fluxo estiver polido (ver git).
  {
    slug: 'forgejo',
    name: 'Forgejo',
    icon: '📦',
    category: 'development',
    featured: true,
    tagline: 'Git self-hosted',
    author: 'Forgejo',
    license: 'MIT',
    version: '10.0',
    website: 'https://forgejo.org',
    port: 3000,
    singleton: true,
    docker: {
      image: 'codeberg.org/forgejo/forgejo',
      port: 3000,
      volumePath: '/data',
      env: { USER_UID: '1000', USER_GID: '1000' },
    },
    description:
      'Git repositories, issues and CI on your own server — light, fast and independent. Your self-hosted alternative to GitHub.',
    tags: ['git', 'code', 'ci', 'forge'],
    // Sem 'files': o Forgejo não tem uma pasta de ficheiros do utilizador para
    // partilhar — os dados dele são git/BD internos (não declara filesMount).
    integrations: ['dashboard', 'reverse-proxy'],
    addsPage: { label: 'Git', icon: '💻' },
    changelog: 'Security fixes, improvements to the code editor and CI actions.',
  },
  {
    slug: 'open-webui',
    name: 'Open WebUI',
    icon: '🤖',
    category: 'ai',
    featured: true,
    tagline: 'Chat com IA local, no teu servidor',
    author: 'Open WebUI',
    license: 'BSD-3-Clause',
    // A tag `ollama` é a imagem bundle (Open WebUI + Ollama num só container).
    // O catálogo usa `version` como tag da imagem, por isso é 'ollama' e não um
    // semver — a UI mostra-o como "versão", limitação conhecida do tipo.
    version: 'ollama',
    website: 'https://openwebui.com',
    port: 8080,
    singleton: true,
    // Acesso direto: é uma SPA que serve os assets na raiz, não corre atrás do
    // sub-path do proxy — o Open abre http://<host>:8080 (loopback na máquina do
    // servidor; LAN com public-access ligado). Login: o do próprio Open WebUI.
    directAccess: true,
    docker: {
      image: 'ghcr.io/open-webui/open-webui',
      port: 8080,
      volumePath: '/app/backend/data',
      // Usa a GPU para inferência quando o host a tiver (senão, CPU).
      gpu: true,
    },
    description:
      'Uma interface de chat estilo ChatGPT que corre 100% no teu servidor. Traz o Ollama embutido — descarrega modelos abertos (Llama, Mistral, Gemma…) e fala com eles sem enviar nada para a nuvem. Sem subscrições, sem tracking. Abre no browser pelo endereço direto e cria a tua conta na primeira utilização.',
    tags: ['ai', 'llm', 'chat', 'ollama'],
    // Só 'dashboard' por omissão: a app fica presa ao loopback (abre na máquina
    // do servidor). Sem reverse-proxy (não corre em sub-path). O public-access é
    // opt-in — o toggle existe sempre no painel para a expor na LAN quando se
    // quiser, mas nunca exposta por omissão.
    integrations: ['dashboard'],
    changelog: 'Primeira versão no catálogo Pocketme.',
  },
  {
    slug: 'jellyfin',
    name: 'Jellyfin',
    icon: '🎬',
    category: 'media',
    featured: true,
    tagline: 'Your media, your server',
    author: 'Jellyfin',
    license: 'GPL-2.0',
    version: '10.10.7',
    website: 'https://jellyfin.org',
    port: 8096,
    singleton: true,
    docker: {
      image: 'jellyfin/jellyfin',
      port: 8096,
      volumePath: '/config',
    },
    // A biblioteca de media vive numa pasta partilhada com o módulo Files: pões
    // um filme na pasta "Services / Jellyfin" do Files e o Jellyfin serve-o.
    filesMount: { containerPath: '/media' },
    description:
      'Stream the movies, shows and music you own, from your own server — no subscriptions, no tracking. Point it at the media folder in Files and it just shows up.',
    tags: ['media', 'video', 'music', 'streaming'],
    integrations: ['files', 'dashboard', 'reverse-proxy'],
    changelog: 'Playback fixes and library scanning improvements.',
  },
  {
    slug: 'terraria',
    name: 'Terraria Server',
    icon: '🌳',
    category: 'games',
    featured: true,
    // Não é uma app web: é um servidor TCP na 7777. Ver o campo `network` e a
    // apresentação por endereço (host:porta) no frontend, em vez do "Open" HTTP.
    network: 'game',
    tagline: 'Host a world for your friends',
    author: 'Re-Logic / TShock / ryshe',
    license: 'Proprietary (server free to run)',
    // A `version` é a TAG da imagem. A imagem ryshe/terraria usa tags com
    // prefixo (vanilla-/tshock-). Usamos a TShock: além do servidor, traz uma
    // REST API (loopback, com token) de onde o Pocketme lê a contagem de
    // jogadores ao vivo — o vanilla não tem forma de a consultar.
    version: 'tshock-1.4.5.6-6.1.0',
    website: 'https://terraria.org',
    port: 7777,
    singleton: true,
    docker: {
      image: 'ryshe/terraria',
      port: 7777,
      // A variante TShock guarda o mundo E os seus ficheiros (config.json,
      // motd.txt, tshock.sqlite) todos em /root/.local/share/Terraria/Worlds
      // (hardcoded no tshock/bootstrap.sh, = CONFIGPATH). Montamos aí o volume,
      // num modelo de um-volume só. O mundo carrega-se via env WORLD_FILENAME +
      // flags -autocreate/-worldname/-difficulty (ver terrariaWorldArgs); a
      // config do TShock (REST, slots, password) e o motd semeiam-se no volume
      // (ver seedTShockFiles). NÃO usa serverconfig.txt (isso era a vanilla).
      volumePath: '/root/.local/share/Terraria/Worlds',
    },
    // Sem 'files' (o mundo é estado interno, não uma pasta de ficheiros do
    // utilizador) e sem 'reverse-proxy' (o proxy é HTTP, o jogo é TCP). O
    // public-access é o que expõe a porta 7777 na LAN — sem ele, ninguém liga.
    integrations: ['dashboard', 'public-access'],
    description:
      'Run a dedicated Terraria server for you and your friends — your own persistent world, always on. Turn on Public Access and share the connection address; players join from Multiplayer → Join via IP. The world lives on your server and survives restarts and updates. Powered by TShock, so the Game Station shows who is online in real time.',
    tags: ['game', 'multiplayer', 'sandbox', 'tshock'],
    changelog: 'TShock server 1.4.5.6 (TShock 6.1.0) — adds live player count in the Game Station.',
  },
  {
    slug: 'roundcube',
    name: 'Roundcube',
    icon: '✉️',
    category: 'productivity',
    featured: true,
    tagline: 'Your email, in your pocket',
    author: 'The Roundcube Dev Team',
    license: 'GPL-3.0',
    // A `version` é a TAG da imagem. Usamos a variante `-apache`: serve sozinha
    // na porta 80 (as `-fpm` precisavam de um servidor web à frente). Ver
    // roundcube/roundcubemail-docker.
    version: '1.7.2-apache',
    website: 'https://roundcube.net',
    port: 80,
    singleton: true,
    docker: {
      image: 'roundcube/roundcubemail',
      port: 80,
      // Só a BD SQLite (metadados de conta, contactos, preferências) precisa de
      // persistir — a app em si vem na imagem. Modelo de um-volume só, como as
      // outras apps. As credenciais de email NÃO ficam aqui: o Roundcube é um
      // cliente, autentica-se ao IMAP a cada sessão do utilizador.
      volumePath: '/var/roundcube/db',
      // Defaults para Gmail — o utilizador entra no ecrã de login do Roundcube
      // com o endereço Gmail + uma App Password do Google (o login por password
      // normal está bloqueado em contas com 2FA). Para outro fornecedor de
      // email, mudam-se estes hosts (por agora fixos; uma configuração por
      // instalação, ao estilo do Terraria, é uma extensão futura). O prefixo
      // ssl://tls:// liga IMAPS(993)/STARTTLS(587).
      env: {
        ROUNDCUBEMAIL_DB_TYPE: 'sqlite',
        ROUNDCUBEMAIL_DEFAULT_HOST: 'ssl://imap.gmail.com',
        ROUNDCUBEMAIL_DEFAULT_PORT: '993',
        ROUNDCUBEMAIL_SMTP_SERVER: 'tls://smtp.gmail.com',
        ROUNDCUBEMAIL_SMTP_PORT: '587',
      },
    },
    description:
      'A clean, fast webmail client for your existing email accounts — read, write and organize your Gmail (or any IMAP mailbox) right inside your pocket. Set up with a Google App Password and your inbox is one click away, no browser tab needed. Your messages stay on your provider; Roundcube just gives you a nicer window into them.',
    // Sem 'files': um cliente de webmail não tem uma pasta de ficheiros do
    // utilizador para partilhar (os anexos são estado interno). Atrás do
    // reverse-proxy autenticado, como o Forgejo — ver ROUNDCUBEMAIL_REQUEST_PATH
    // injetado em provision().
    tags: ['email', 'webmail', 'imap', 'gmail'],
    integrations: ['dashboard', 'reverse-proxy'],
    addsPage: { label: 'Mail', icon: '✉️' },
    changelog: 'Roundcube 1.7.2 — first release in the Pocketme store.',
  },
  {
    slug: 'vaultwarden',
    name: 'Vaultwarden',
    icon: '🔐',
    category: 'security',
    featured: true,
    tagline: 'Your passwords, on your server',
    author: 'dani-garcia',
    license: 'AGPL-3.0',
    version: '1.37.0',
    website: 'https://github.com/dani-garcia/vaultwarden',
    port: 80,
    singleton: true,
    // O Vaultwarden monta as rotas debaixo do sub-path do DOMAIN — o proxy tem
    // de lhe entregar o caminho completo, senão dá 404 em `/`.
    proxyKeepsPrefix: true,
    // O web vault não corre sobre http (SDK do Bitwarden + Web Crypto) — precisa
    // do HTTPS ligado e abre numa janela segura da app. Ver core/tls.ts.
    requiresHttps: true,
    docker: {
      image: 'vaultwarden/server',
      // O Vaultwarden serve HTTP na 80 dentro do container (Rocket, ROCKET_PORT
      // default 80). Como a 80 é privilegiada, o host-port cai em ≥1024 —
      // ver o clamp em findFreePort (docker.ts).
      port: 80,
      // Toda a base (db.sqlite3, anexos, rsa_key, config) vive em /data. Modelo
      // de um-volume só, como as outras apps.
      volumePath: '/data',
      env: {
        // Notificações em tempo real (sync entre dispositivos) via WebSocket —
        // o reverse-proxy do Services já faz bridge de upgrades WS.
        WEBSOCKET_ENABLED: 'true',
        // Deixa criar a primeira conta no ecrã de registo do Vaultwarden. É
        // seguro por omissão: o container está preso ao loopback e o único
        // caminho até ele é o proxy autenticado do Pocketme (services:read).
        SIGNUPS_ALLOWED: 'true',
      },
    },
    description:
      'A self-hosted Bitwarden-compatible password manager — your logins, cards and notes, encrypted on your own server instead of someone else\'s cloud. Works with the official Bitwarden browser extensions and mobile apps: point them at this server. Create your account on first open and your vault is yours alone.',
    tags: ['passwords', 'security', 'bitwarden', 'vault'],
    integrations: ['dashboard', 'reverse-proxy'],
    addsPage: { label: 'Vault', icon: '🔐' },
    changelog: 'Vaultwarden 1.37.0 — first release in the Pocketme store.',
  },
  {
    slug: 'n8n',
    name: 'n8n',
    icon: '⚡',
    category: 'automation',
    featured: true,
    tagline: 'Liga as tuas apps, sem código',
    author: 'n8n GmbH',
    // Fair-code, não open source: a Sustainable Use License permite uso
    // interno/pessoal sem limites, mas não revender o n8n como serviço.
    license: 'Sustainable Use License (fair-code)',
    version: '2.33.7',
    website: 'https://n8n.io',
    port: 5678,
    singleton: true,
    // O Open aterra no ecrã de login do n8n, não na raiz — ver openSubPath.
    openSubPath: 'signin',
    // O N8N_PATH entra/sai da env conforme o reverse-proxy — ver envFollowsProxy.
    envFollowsProxy: true,
    docker: {
      image: 'docker.n8n.io/n8nio/n8n',
      port: 5678,
      // Tudo (a BD SQLite dos workflows, as credenciais cifradas e a chave de
      // encriptação gerada no primeiro arranque) vive aqui. Modelo de um-volume
      // só, como as outras apps. O diretório já vem na imagem com o dono `node`
      // (uid 1000), por isso o volume novo herda esse dono e o container escreve.
      volumePath: '/home/node/.n8n',
      env: {
        // O cookie de sessão do n8n leva a flag Secure por omissão, e o browser
        // então não o guarda em http:// — o login ficava num ciclo infinito. O
        // Pocketme serve o proxy em http (o HTTPS local é opcional), por isso
        // desliga-se. Sem Secure o cookie continua a funcionar em https.
        N8N_SECURE_COOKIE: 'false',
        // Nada sai para casa: telemetria e o sino de "há versão nova" (que faz
        // pedidos periódicos à API do n8n) desligados, no espírito offline-first
        // do resto do Pocketme. As atualizações fazem-se pela loja.
        N8N_DIAGNOSTICS_ENABLED: 'false',
        N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
        N8N_HIRING_BANNER_ENABLED: 'false',
      },
    },
    description:
      'A visual automation studio for your server: drag nodes onto a canvas and wire your apps together — "when a file lands here, message me there", "every morning, fetch this and save that". Hundreds of built-in integrations, plus plain HTTP and schedule triggers for everything else. Workflows and credentials stay in your own database, and nothing runs in someone else\'s cloud. Turn on Public Access if you want external services to be able to call your webhooks.',
    // Sem 'files': os workflows e as credenciais são estado interno, não uma
    // pasta de ficheiros do utilizador. Atrás do reverse-proxy autenticado, como
    // o Forgejo — ver N8N_PATH injetado em provision().
    tags: ['automação', 'workflows', 'integrações', 'no-code'],
    integrations: ['dashboard', 'reverse-proxy'],
    changelog: 'n8n 2.33.7 — first release in the Pocketme store.',
  },
];

const BY_SLUG = new Map(SERVICE_CATALOG.map((a) => [a.slug, a]));

// ── Instâncias ───────────────────────────────────────────────────────────────

interface ServiceRow {
  id: string;
  slug: string;
  name: string;
  status: 'running' | 'stopped' | 'installing' | 'updating' | 'error';
  version: string;
  favorite: number;
  config: string;
  installed_by: string | null;
  installed_at: string;
  updated_at: string;
}

interface Stats {
  /** Segundos desde que a instância arrancou; 0 se parada. */
  uptime: number;
  /** Métricas reais do container (null quando não há Docker ou não corre). */
  cpu?: number | null;
  ram?: number | null;
  storage?: number | null;
}

interface InstanceConfig {
  integrations?: string[];
  /** Porta do host alocada na instalação (para o URL e o mapeamento -p). */
  hostPort?: number;
  /** Marca que a instância já passou pela migração das integrações de rede
   *  (reverse-proxy/public-access). Ver a migração no register(). */
  netMigrated?: boolean;
  /** Config do servidor de jogo, só para instâncias 'game' (Terraria). */
  terraria?: TerrariaConfig;
  /**
   * Porta do host (SEMPRE loopback) mapeada para a REST API do TShock (7878 no
   * container) e o token que a protege. Só instâncias de Terraria as têm; são
   * alocadas na primeira provisão (ver provision) e servem a contagem de
   * jogadores ao vivo. A REST nunca vai para a LAN, mesmo com public-access.
   */
  restPort?: number;
  restToken?: string;
}

// ── Config do servidor de Terraria (serviço de jogo) ─────────────────────────

/**
 * As definições do servidor de Terraria que o utilizador controla. Vivem na
 * config da instância (JSON na coluna `config`) e materializam-se no
 * serverconfig.txt do volume a cada provision() — a BD é a fonte da verdade, o
 * ficheiro é derivado. (Uma edição à mão do serverconfig.txt no volume é, por
 * isso, sobreposta no arranque seguinte, agora que tudo isto se controla pela UI.)
 *
 * Dois grupos, por QUANDO se aplicam:
 *  - **só à criação** (worldSize, difficulty, worldName): o `autocreate` do
 *    Terraria só dispara se o ficheiro do mundo ainda não existe; mudá-las num
 *    mundo já criado não tem efeito — é preciso um mundo novo (reset-world,
 *    destrutivo).
 *  - **em quente** (maxPlayers, password, motd): reescrevem-se no serverconfig e
 *    valem no arranque seguinte, sem perder o mundo (um PATCH reinicia o servidor).
 */
export interface TerrariaConfig {
  /** Tamanho do mundo a criar: 1=pequeno, 2=médio, 3=grande (autocreate). */
  worldSize: 1 | 2 | 3;
  /** Dificuldade do mundo: 0=clássico, 1=expert, 2=master, 3=journey. */
  difficulty: 0 | 1 | 2 | 3;
  /** Nome do mundo mostrado no jogo (fixado à criação). */
  worldName: string;
  /** Jogadores em simultâneo, 1–255. */
  maxPlayers: number;
  /** Palavra-passe do servidor; vazio = sem palavra-passe. */
  password: string;
  /** Mensagem do dia, mostrada ao entrar. */
  motd: string;
}

export const TERRARIA_DEFAULTS: TerrariaConfig = {
  worldSize: 2,
  difficulty: 0,
  worldName: 'Pocketme',
  maxPlayers: 8,
  password: '',
  motd: 'Welcome to a Pocketme Terraria server!',
};

/** O serverconfig.txt é `chave=valor` por linha, e o heredoc que o escreve
 *  partir-se-ia com um valor multi-linha — por isso nada de quebras de linha. */
const oneLine = z.string().regex(/^[^\n\r]*$/, 'no line breaks');

/** Validação da config do Terraria (usada no install e no PATCH). */
export const terrariaConfigSchema = z.object({
  worldSize: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  difficulty: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  worldName: oneLine.trim().min(1).max(32),
  maxPlayers: z.number().int().min(1).max(255),
  password: oneLine.max(64),
  motd: oneLine.max(200),
});

/** Config parcial e/ou com campos `undefined` — a forma do body inferido pela
 *  rota (o fastify-type-provider-zod dá os campos como `T | undefined`). */
type PartialTerraria = { [K in keyof TerrariaConfig]?: TerrariaConfig[K] | undefined };

/** Preenche uma config parcial com os defaults, devolvendo uma completa. `??`
 *  (não spread) para não reintroduzir `undefined` no resultado; `''` (password/
 *  motd vazios) não é nullish, por isso é preservado. */
function fillTerraria(t: PartialTerraria | undefined): TerrariaConfig {
  return {
    worldSize: t?.worldSize ?? TERRARIA_DEFAULTS.worldSize,
    difficulty: t?.difficulty ?? TERRARIA_DEFAULTS.difficulty,
    worldName: t?.worldName ?? TERRARIA_DEFAULTS.worldName,
    maxPlayers: t?.maxPlayers ?? TERRARIA_DEFAULTS.maxPlayers,
    password: t?.password ?? TERRARIA_DEFAULTS.password,
    motd: t?.motd ?? TERRARIA_DEFAULTS.motd,
  };
}

/** Ficheiro do mundo (fixo) dentro do volume/CONFIGPATH do TShock. worldName só
 *  define o nome mostrado no jogo (-worldname); o ficheiro é sempre este, para o
 *  WORLD_FILENAME e o reset saberem sempre o que carregar/apagar. */
const TERRARIA_WORLD_FILE = 'Pocketme.wld';

/**
 * Flags de linha de comando (CMD) do servidor de Terraria/TShock — a forma de
 * criar o mundo sem cair no prompt interativo "Choose World". Só valem à
 * CRIAÇÃO (`-autocreate` é ignorado quando o mundo já existe); num mundo já
 * criado, o servidor carrega-o pelo WORLD_FILENAME e estas são inertes. O
 * bootstrap acrescenta `-world <path>` por si; nós passamos o resto.
 */
function terrariaWorldArgs(cfg: TerrariaConfig): string[] {
  return [
    '-autocreate', String(cfg.worldSize),
    '-worldname', cfg.worldName,
    '-difficulty', String(cfg.difficulty),
  ];
}

function parseConfig(raw: string): InstanceConfig {
  try {
    return JSON.parse(raw) as InstanceConfig;
  } catch {
    return {};
  }
}

/**
 * As duas integrações de rede, que decidem COMO se chega à app:
 *
 * - `reverse-proxy` (por omissão ligada): a app é servida pelo proxy
 *   autenticado do Pocketme (service-proxy.ts) em /services/:id/app/*, atrás do
 *   login. É o que faz o botão Open funcionar.
 * - `public-access` (por omissão desligada): o container liga-se a 0.0.0.0 em
 *   vez de 127.0.0.1 — fica alcançável diretamente na LAN por IP:porta, SEM
 *   passar pelo login do Pocketme. Sem ela, o container fica preso ao loopback.
 *
 * As restantes integrações da lista são, por agora, decorativas: têm efeito no
 * código só estas duas, a `files` (pasta partilhada, ver abaixo) e a `dashboard`.
 */
const isProxied = (cfg: InstanceConfig): boolean => (cfg.integrations ?? []).includes('reverse-proxy');
const isPublic = (cfg: InstanceConfig): boolean => (cfg.integrations ?? []).includes('public-access');
const isFilesShared = (cfg: InstanceConfig): boolean => (cfg.integrations ?? []).includes('files');
const bindAddressFor = (cfg: InstanceConfig): string => (isPublic(cfg) ? '0.0.0.0' : '127.0.0.1');

/**
 * Verdade quando a migração de integrações de rede legadas (ver register())
 * deve dar reverse-proxy de graça a uma instância. Só apps 'web' (com docker):
 * antes das integrações de rede existirem, um container web era SEMPRE
 * loopback + proxy, por isso preservamos esse acesso ao introduzir o toggle.
 * Uma app 'game' nunca teve esse acesso implícito (o proxy é HTTP, o jogo é
 * TCP) — extraído à parte para se poder testar sem precisar de Docker real
 * (a migração só corre com useDocker, que os testes Node nunca ligam).
 */
export function legacyGetsReverseProxy(appMeta: Pick<CatalogApp, 'docker' | 'network'> | undefined): boolean {
  return !!appMeta?.docker && appMeta.network !== 'game';
}

/**
 * Pasta partilhada de uma instância com o módulo Files. Vive em
 * data/services/<id> — fora de data/files/ de propósito (é um espaço à parte,
 * montado no container, não a árvore do Files), mas ainda debaixo de data/, por
 * isso conta para a quota (core/storage.ts percorre data/). O módulo Files
 * mostra-a na view "Services"; o provision monta-a no filesMount da app.
 */
export const serviceSharesRoot = (dbPath: string): string => path.join(path.dirname(dbPath), 'services');
export const serviceShareDir = (dbPath: string, id: string): string =>
  path.join(serviceSharesRoot(dbPath), id);

export interface ServiceShare {
  id: string;
  name: string;
  slug: string;
  dir: string;
}

/** As instâncias partilháveis: app com filesMount E integração files ligada. */
export function listServiceShares(db: DB, dbPath: string): ServiceShare[] {
  const rows = db.prepare('SELECT id, slug, name, config FROM services ORDER BY name').all() as {
    id: string;
    slug: string;
    name: string;
    config: string;
  }[];
  const out: ServiceShare[] = [];
  for (const r of rows) {
    if (!BY_SLUG.get(r.slug)?.filesMount) continue;
    if (!isFilesShared(parseConfig(r.config))) continue;
    out.push({ id: r.id, name: r.name, slug: r.slug, dir: serviceShareDir(dbPath, r.id) });
  }
  return out;
}

/** Uma instância partilhável por id, ou null se não existe / não é partilhável. */
export function resolveServiceShare(db: DB, dbPath: string, id: string): ServiceShare | null {
  const row = db.prepare('SELECT id, slug, name, config FROM services WHERE id = ?').get(id) as
    | { id: string; slug: string; name: string; config: string }
    | undefined
    | null;
  if (row == null) return null;
  if (!BY_SLUG.get(row.slug)?.filesMount || !isFilesShared(parseConfig(row.config))) return null;
  return { id: row.id, name: row.name, slug: row.slug, dir: serviceShareDir(dbPath, row.id) };
}

const isTransitional = (status: string): boolean =>
  status === 'installing' || status === 'updating' || status === 'error';

/**
 * Caminho do reverse-proxy onde o botão "Open" aterra: a raiz da app, ou o
 * `openSubPath` do catálogo quando a app precisa de entrar por dentro (o n8n, ver
 * o campo). Extraído para se poder testar sem Docker real — como o
 * legacyGetsReverseProxy: só com useDocker é que uma instância ganha openPath, e
 * os testes Node nunca ligam o Docker.
 */
export function proxyOpenPath(id: string, appMeta: Pick<CatalogApp, 'openSubPath'> | undefined): string {
  return `/services/${id}/app/${appMeta?.openSubPath ?? ''}`;
}

/** Uptime modelado: tempo desde installed_at (reposto no start/restart). Usado
 *  quando não há container real de onde ler o State.StartedAt. */
function modeledUptime(row: ServiceRow): number {
  const running = row.status === 'running' || row.status === 'updating';
  if (!running) return 0;
  const t = Date.parse(row.installed_at);
  return Number.isNaN(t) ? 0 : Math.max(0, Math.floor((Date.now() - t) / 1000));
}

/**
 * Junta a linha da BD com a entrada do catálogo — a forma-base que a UI consome.
 * O estado/métricas aqui são os modelados (BD); o presenter com Docker
 * (view() em register) sobrepõe-lhes o estado real do container.
 * Uma instância cujo slug já não existe no catálogo ainda aparece (com o
 * mínimo), para não desaparecer da lista de instalados.
 */
function presentModeled(row: ServiceRow, proxied: boolean): Record<string, unknown> {
  const app = BY_SLUG.get(row.slug);
  const cfg = parseConfig(row.config);
  const latest = app?.version ?? row.version;
  // Só a PORTA do host — o URL é composto no cliente, com o host por onde ele
  // chegou ao servidor (localhost para o dono, IP do servidor pela LAN). Assim
  // o botão Open de um cliente remoto não abre o localhost dele.
  const port = cfg.hostPort ?? app?.port ?? null;
  // Caminho do reverse-proxy autenticado (service-proxy.ts). Quando a instância
  // corre num container real, o container está preso ao loopback e este é o
  // único caminho até ele — o cliente compõe o URL absoluto (base + este
  // caminho + ?token=). Sem container (modelo de controlo), não há app a abrir.
  const openPath = proxied ? proxyOpenPath(row.id, app) : null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    icon: app?.icon ?? '📦',
    category: app?.category ?? 'utilities',
    tagline: app?.tagline ?? '',
    author: app?.author ?? 'unknown',
    license: app?.license ?? 'unknown',
    website: app?.website ?? null,
    port,
    openPath,
    // 'web' (Open pelo proxy HTTP) ou 'game' (endereço TCP host:porta direto) —
    // o frontend usa-o para mostrar o cartão de ligação certo. Ver CatalogApp.
    network: app?.network ?? 'web',
    // Web app que se abre pelo URL direto (http://host:porta), não pelo proxy —
    // o frontend usa serviceDirectUrl no Open e esconde o toggle reverse-proxy.
    directAccess: !!app?.directAccess,
    // A app exige HTTPS (Vaultwarden) — o frontend gate o "Open" à setting
    // https.enabled e abre-a numa janela segura da app em vez do browser.
    requiresHttps: !!app?.requiresHttps,
    // Estado das duas integrações de rede, para a UI as mostrar e alternar.
    // publicAccess=true → o container está exposto na LAN (0.0.0.0), sem login;
    // reverseProxy=true → alcançável pelo proxy autenticado do Pocketme.
    reverseProxy: isProxied(cfg),
    publicAccess: isPublic(cfg),
    // Pasta partilhada com o Files: só as apps que a suportam (filesMount) a
    // podem ligar; filesShare diz se está ligada nesta instância.
    supportsFilesShare: !!app?.filesMount,
    filesShare: !!app?.filesMount && isFilesShared(cfg),
    status: row.status,
    version: row.version,
    latestVersion: latest,
    updateAvailable: latest !== row.version,
    changelog: app?.changelog ?? null,
    favorite: row.favorite === 1,
    integrations: cfg.integrations ?? [],
    // Config do servidor de jogo (Terraria), para a UI mostrar/editar; null nas
    // apps que não são de jogo. Instalações anteriores à config (sem cfg.terraria)
    // caem nos defaults, o mesmo que o servidor semeia.
    terraria: app?.slug === 'terraria' ? { ...TERRARIA_DEFAULTS, ...cfg.terraria } : null,
    addsPage: app?.addsPage ?? null,
    installedAt: row.installed_at,
    stats: { uptime: modeledUptime(row) } as Stats,
  };
}

/** Nome do container e do volume de uma instância (singleton → um por slug). */
const containerName = (row: { slug: string }): string => `pocketme-${row.slug}`;
const volumeName = (row: { slug: string }): string => `pocketme_${row.slug}_data`;

/**
 * O Jellyfin não tem um equivalente ao ROOT_URL do Forgejo (nenhuma env var
 * define o sub-path que o proxy usa) — só um ficheiro dentro do próprio volume
 * de dados, config/network.xml, com um elemento <BaseUrl>. Sem isto a app
 * carrega (os assets são relativos, por isso funcionam por si) mas o cliente
 * JS não sabe que está atrás de um sub-path: a app fica presa no ecrã
 * "Selecionar Servidor" a tentar ligar-se a si própria e falha sempre, porque
 * o único caminho até ela é o proxy e o Jellyfin não sabe que existe.
 * Referência: https://jellyfin.org/docs/general/post-install/networking/
 *
 * Corre-se em CADA provision() (instalação e atualização), não só na
 * primeira: é preciso escrever o ficheiro ANTES do Jellyfin arrancar a
 * primeira vez (senão ele próprio cria um network.xml sem BaseUrl), mas
 * também corrigir instâncias já instaladas antes desta função existir — daí
 * os dois ramos do script: cria do zero se o ficheiro não existe, ou
 * corrige só a linha do BaseUrl se já existe mas está errada/vazia. Nunca
 * mexe no resto do ficheiro (definições de rede feitas à mão sobrevivem).
 * Falha aqui não pode impedir a instalação — só faz o sub-path não
 * funcionar, o resto do Jellyfin continua bom — por isso quem chama isto
 * trata a rejeição como best-effort.
 */
async function seedJellyfinBaseUrl(volume: string, id: string): Promise<void> {
  const basePath = `/services/${id}/app`;
  const xml =
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<NetworkConfiguration>\n' +
    `  <BaseUrl>${basePath}</BaseUrl>\n` +
    '</NetworkConfiguration>\n';
  const script = [
    'set -e',
    'f=/config/config/network.xml',
    'mkdir -p /config/config',
    'if [ ! -f "$f" ]; then',
    "  cat > \"$f\" <<'POCKETME_EOF'",
    xml.trimEnd(),
    'POCKETME_EOF',
    `elif ! grep -qF '<BaseUrl>${basePath}</BaseUrl>' "$f"; then`,
    `  sed -i -E 's#<BaseUrl>[^<]*</BaseUrl>#<BaseUrl>${basePath}</BaseUrl>#' "$f"`,
    `  grep -qF '<BaseUrl>' "$f" || sed -i "s#<NetworkConfiguration>#<NetworkConfiguration><BaseUrl>${basePath}</BaseUrl>#" "$f"`,
    'fi',
  ].join('\n');
  await runInVolume(volume, '/config', script);
}

/**
 * Apaga o ficheiro do mundo (e os backups) do volume para forçar um mundo NOVO
 * no arranque seguinte — sem o ficheiro, o `-autocreate` volta a disparar e gera
 * um mundo com o tamanho/dificuldade/nome atuais. Destrutivo: o mundo atual
 * perde-se. Quem chama deve remover/parar o container ANTES (um servidor a
 * correr tem o mundo em memória e regrava-o na saída). `/data` = raiz do volume.
 */
async function resetTerrariaWorld(volume: string): Promise<void> {
  await runInVolume(
    volume,
    '/data',
    'rm -f /data/Pocketme.wld /data/Pocketme.wld.bak /data/Pocketme.wld.bak2',
  );
}

// ── TShock: REST API para a contagem de jogadores ao vivo ────────────────────

/** Porta da REST API do TShock DENTRO do container. Mapeamo-la para uma porta do
 *  host em loopback (cfg.restPort) — nunca vai para a LAN. */
const TSHOCK_REST_PORT = 7878;

/**
 * O config.json do TShock, lido pela imagem ryshe (CONFIGPATH=/config → o TShock
 * carrega /config/config.json). Liga a REST API num token fixo (o `restToken` da
 * instância) para o Pocketme poder consultar o estado do servidor. Espelha
 * também MaxSlots/ServerPassword da TerrariaConfig para o TShock e o
 * serverconfig.txt não divergirem. Schema TShock 5.x/6.x (envelope `Settings`);
 * chaves desconhecidas são ignoradas, por isso é seguro incluir só o essencial.
 */
function tshockConfigFile(cfg: TerrariaConfig, token: string): string {
  return JSON.stringify(
    {
      Settings: {
        RestApiEnabled: true,
        RestApiPort: TSHOCK_REST_PORT,
        EnableTokenEndpointAuthentication: false,
        LogRest: false,
        ApplicationRestTokens: {
          [token]: { Username: 'pocketme', UserGroupName: 'superadmin' },
        },
        MaxSlots: cfg.maxPlayers,
        ServerPassword: cfg.password,
      },
    },
    null,
    2,
  );
}

/**
 * Semeia os ficheiros do TShock na raiz do volume (= CONFIGPATH da imagem):
 * `config.json` (REST + MaxSlots + ServerPassword) e `motd.txt` (a mensagem do
 * dia — no TShock é um ficheiro à parte, não vai no config.json). Escreve sempre
 * (a BD é a fonte da verdade); o TShock lê o config.json ao arrancar, ativa a
 * REST e re-expande o ficheiro com os defaults dos campos que não pomos,
 * preservando os nossos. Best-effort para quem chama: sem isto o servidor joga
 * na mesma, só sem contagem de jogadores / com os defaults do TShock.
 */
async function seedTShockFiles(volume: string, cfg: TerrariaConfig, token: string): Promise<void> {
  const script = [
    'set -e',
    "cat > /data/config.json <<'POCKETME_EOF'",
    tshockConfigFile(cfg, token),
    'POCKETME_EOF',
    "cat > /data/motd.txt <<'POCKETME_EOF'",
    cfg.motd,
    'POCKETME_EOF',
  ].join('\n');
  await runInVolume(volume, '/data', script);
}

export interface PlayersInfo {
  online: number;
  max: number;
  players: string[];
}

/**
 * Consulta a REST API do TShock em 127.0.0.1:<restPort> pela contagem e nomes
 * dos jogadores online. Best-effort: devolve null a qualquer falha (servidor a
 * arrancar, REST ainda em baixo, token errado, timeout) — quem chama trata isso
 * como "indisponível", nunca como erro. Timeout curto: é loopback, é rápido.
 */
async function terrariaPlayers(restPort: number, token: string): Promise<PlayersInfo | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2000);
  try {
    const url = `http://127.0.0.1:${restPort}/v2/server/status?players=true&token=${encodeURIComponent(token)}`;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      status?: string;
      playercount?: number | string;
      maxplayers?: number | string;
      players?: { nickname?: string; username?: string }[];
    };
    // O TShock devolve status '200' (string) no corpo quando o token serve.
    if (body.status && String(body.status) !== '200') return null;
    const online = Number(body.playercount ?? 0) || 0;
    const max = Number(body.maxplayers ?? 0) || 0;
    const players = (body.players ?? [])
      .map((p) => p.nickname || p.username || '')
      .filter((n) => n.length > 0);
    return { online, max, players };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ── Módulo ───────────────────────────────────────────────────────────────────

const ACTIONS = ['start', 'stop', 'restart', 'update', 'repair'] as const;

export const servicesModule: AtlasModule = {
  manifest: {
    name: 'services',
    edition: 'personal',
    description: 'App center — install apps on the server',
    permissions: ['services:read', 'services:write', 'services:manage'],
  },
  async register(app) {
    const r = app.withTypeProvider<ZodTypeProvider>();
    const db = app.db as DB;

    // Docker real só quando ligado na config E o daemon responde. Detetado uma
    // vez no arranque: sem ele, o módulo cai no modelo de controlo (estado em
    // BD, sem container) — é o que os testes e o dev usam.
    const useDocker = app.config.dockerEnabled && (await dockerAvailable());
    app.log.info({ useDocker }, 'services: modo de runtime');

    const getRow = (id: string): ServiceRow | null =>
      (db.prepare('SELECT * FROM services WHERE id = ?').get(id) as ServiceRow | undefined) ?? null;

    const setStatus = (id: string, status: string): void => {
      db.prepare('UPDATE services SET status = ?, updated_at = ? WHERE id = ?').run(status, now(), id);
    };

    const publish = (type: string, data: unknown): void => {
      app.events.publish({ type, permission: 'services:read', data });
    };

    /**
     * A forma que a UI consome. Sem Docker, é o modelo (BD). Com Docker,
     * sobrepõe o estado REAL do container: running/stopped por inspeção, uptime
     * do State.StartedAt, e — só quando `live` (na página de detalhe, não na
     * lista) — CPU/RAM/disco verdadeiros. Instâncias em estado transitório
     * (installing/updating/error) mostram o estado da BD, que é a verdade
     * enquanto o container ainda não existe.
     */
    const view = async (row: ServiceRow, live = false): Promise<Record<string, unknown>> => {
      const appMeta = BY_SLUG.get(row.slug);
      // "Proxied" (há um Open pelo Pocketme) exige runtime real E a integração
      // reverse-proxy ligada. Sem ela, a app não é servida pelo proxy.
      const proxied = useDocker && !!appMeta?.docker && isProxied(parseConfig(row.config));
      const base = presentModeled(row, proxied);
      if (!useDocker || !appMeta?.docker || isTransitional(row.status)) return base;

      const ins = await inspectContainer(containerName(row));
      const status = ins.exists ? (ins.running ? 'running' : 'stopped') : 'stopped';
      const uptime =
        ins.running && ins.startedAt
          ? Math.max(0, Math.floor((Date.now() - Date.parse(ins.startedAt)) / 1000))
          : 0;
      const stats: Stats = { uptime, cpu: null, ram: null, storage: null };
      if (live && ins.running) {
        const s = await containerStats(containerName(row));
        if (s) {
          stats.cpu = s.cpu;
          stats.ram = s.memBytes;
        }
        stats.storage = (await volumeSize(volumeName(row))) || null;
      }
      // Se a BD e o container divergem (ex.: o container caiu sozinho), o
      // container manda — e alinhamos a BD para o próximo arranque.
      if (status !== row.status) setStatus(row.id, status);
      return { ...base, status, stats };
    };

    /** Corre a imagem de uma instância (pull + run). Usada na instalação e na
     *  atualização. Repõe o container do zero, mantendo o volume de dados. */
    const provision = async (row: ServiceRow, version: string, hostPort: number): Promise<void> => {
      const appMeta = BY_SLUG.get(row.slug)!;
      const d = appMeta.docker!;
      const cfg = parseConfig(row.config);
      const image = `${d.image}:${version}`;
      await removeContainer(containerName(row)); // idempotente
      await pullImage(image);

      // Volume próprio da app (dados internos) + a pasta partilhada com o Files,
      // se a app a suporta e a integração está ligada. A pasta tem de existir
      // ANTES do `docker run`: se o Docker a criasse ele, ficava dona do root e
      // o sidecar (não-root) não lhe escrevia. mkdir cá torna-a do utilizador.
      const volumes: [string, string][] = [[volumeName(row), d.volumePath]];
      if (appMeta.filesMount && isFilesShared(cfg)) {
        const share = serviceShareDir(app.config.dbPath, row.id);
        fs.mkdirSync(share, { recursive: true });
        volumes.push([share, appMeta.filesMount.containerPath]);
      }

      // Ver seedJellyfinBaseUrl: tem de correr ANTES do container arrancar (a
      // primeira vez que o Jellyfin arranca sem isto, cria o próprio
      // network.xml sem BaseUrl e a função já não o consegue prevenir, só
      // corrigir na chamada seguinte). Best-effort: não pode impedir a
      // instalação/atualização de um Jellyfin que, de resto, funciona bem.
      if (row.slug === 'jellyfin') {
        await seedJellyfinBaseUrl(volumeName(row), row.id).catch((err) =>
          app.log.error({ err, id: row.id }, 'services: seed do network.xml do Jellyfin falhou'),
        );
      }

      // Porta e token da REST API do TShock (contagem de jogadores). Alocados de
      // forma preguiçosa na primeira provisão que precise deles — assim uma
      // instância antiga (do tempo do vanilla, sem estes campos) ganha-os ao
      // atualizar para o TShock, sem migração à parte. Persistem na config.
      const portsLoopback: [number, number][] = [];
      if (row.slug === 'terraria') {
        let changed = false;
        if (!cfg.restToken) {
          cfg.restToken = newId();
          changed = true;
        }
        if (!cfg.restPort) {
          cfg.restPort = await findFreePort(TSHOCK_REST_PORT);
          changed = true;
        }
        if (changed) {
          db.prepare('UPDATE services SET config = ? WHERE id = ?').run(JSON.stringify(cfg), row.id);
        }
        portsLoopback.push([cfg.restPort, TSHOCK_REST_PORT]);
      }

      // Config do TShock (config.json + motd.txt) no volume, ANTES do arranque —
      // o TShock lê-a ao arrancar. Best-effort: sem ela o servidor joga na
      // mesma, só sem contagem de jogadores / com os defaults do TShock.
      if (row.slug === 'terraria') {
        await seedTShockFiles(volumeName(row), cfg.terraria ?? TERRARIA_DEFAULTS, cfg.restToken ?? '').catch(
          (err) => app.log.error({ err, id: row.id }, 'services: seed dos ficheiros do TShock falhou'),
        );
      }

      // O Forgejo corre atrás do reverse-proxy, num sub-path por instância. O
      // ROOT_URL leva esse sub-path para gerar todos os links já prefixados
      // (assets, redirects, clone); o proxy remove o prefixo antes de
      // reencaminhar. A porta é a do servidor Pocketme, não a do container. O
      // host é 127.0.0.1 (o do dono); é cosmético para quem liga por outro host.
      const env: Record<string, string> = {
        ...(d.env ?? {}),
        GITEA__server__ROOT_URL: `http://127.0.0.1:${app.config.port}/services/${row.id}/app/`,
      };
      // O Roundcube também corre atrás do reverse-proxy num sub-path por
      // instância. Ao contrário do Jellyfin (que precisava de seeding no volume),
      // tem uma env var nativa para isto: gera todos os links já prefixados e o
      // proxy remove o prefixo antes de reencaminhar. Sem `git` ou ROOT_URL —
      // é só o caminho, não o URL completo (defaults a `/`).
      if (row.slug === 'roundcube') {
        env.ROUNDCUBEMAIL_REQUEST_PATH = `/services/${row.id}/app/`;
      }
      // O Vaultwarden usa o DOMAIN para compor URLs absolutos (o vault web, os
      // links de WebAuthn/anexos) — como o ROOT_URL do Forgejo, leva o sub-path.
      // Com o HTTPS ligado, aponta para o terminador TLS (https://127.0.0.1:8723)
      // — o único esquema que o SDK do Bitwarden aceita; senão fica em http (a
      // app só é utilizável com o HTTPS ligado, mas não rejeitamos a instalação).
      // Alternar o HTTPS obriga a reparar o Vaultwarden para reescrever o DOMAIN.
      if (row.slug === 'vaultwarden') {
        env.DOMAIN = isHttpsEnabled(db)
          ? `https://127.0.0.1:${HTTPS_PORT}/services/${row.id}/app`
          : `http://127.0.0.1:${app.config.port}/services/${row.id}/app`;
      }
      // Terraria/TShock: WORLD_FILENAME diz-lhe qual mundo carregar/criar (sem
      // isto cai no prompt interativo "Choose World" e nunca serve); as flags
      // -autocreate/-worldname/-difficulty criam o mundo na primeira vez.
      let command: string[] | undefined;
      if (row.slug === 'terraria') {
        env.WORLD_FILENAME = TERRARIA_WORLD_FILE;
        command = terrariaWorldArgs(cfg.terraria ?? TERRARIA_DEFAULTS);
      }
      // n8n: o endereço que a app anuncia de si própria SEGUE a forma como se
      // chega a ela — e são as duas integrações de rede que a decidem.
      //
      // Com reverse-proxy, o N8N_PATH dá-lhe o sub-path desta instância. Atenção
      // ao que o N8N_PATH faz e não faz (verificado na 2.33.7): NÃO muda onde o
      // n8n serve — continua a servir na raiz —, só lhe diz qual é o prefixo
      // PÚBLICO, para gerar os URLs dos assets/JS já prefixados. Por isso o proxy
      // remove o prefixo, como no Forgejo/Roundcube (e não o mantém, como o
      // Vaultwarden precisa). Precisa da barra final.
      //
      // SEM reverse-proxy, o N8N_PATH tem de ficar de fora: os assets sairiam
      // prefixados com um caminho que, no acesso direto, não existe — o editor
      // nem arrancava. Trocar qualquer das integrações recria o container (ver
      // PATCH .../integrations), por isso isto é sempre recalculado.
      if (row.slug === 'n8n') {
        const lanIp = localInterfaces()[0]?.address ?? '127.0.0.1';
        // Acesso direto ao container: pela LAN se está exposto (public-access),
        // senão só por loopback, da própria máquina do servidor.
        const directUrl = `http://${isPublic(cfg) ? lanIp : '127.0.0.1'}:${hostPort}/`;
        const proxyUrl = `http://127.0.0.1:${app.config.port}/services/${row.id}/app/`;
        if (isProxied(cfg)) {
          env.N8N_PATH = `/services/${row.id}/app/`;
        }
        // Base dos links que o n8n compõe por si (convites, emails). Como o
        // ROOT_URL do Forgejo, o 127.0.0.1 é o host do dono — cosmético para
        // quem liga de outra máquina.
        env.N8N_EDITOR_BASE_URL = isProxied(cfg) ? proxyUrl : directUrl;
        // O endereço dos webhooks é o que o utilizador copia do editor para colar
        // no serviço externo que os vai chamar — tem de ser um endereço que esse
        // serviço alcance. Pelo proxy não alcança: o proxy exige login no
        // Pocketme. Por isso, com public-access ligado, aponta-se ao IP da LAN
        // (como o link de partilha do Files) — é essa a razão de ligar o
        // public-access num n8n. Sem ele fica o endereço do editor, que ao menos
        // responde a quem tem sessão.
        env.WEBHOOK_URL = isPublic(cfg) || !isProxied(cfg) ? directUrl : proxyUrl;
        // Sem isto o n8n assume America/New_York e os gatilhos agendados (cron)
        // disparam às horas erradas. Vale também para o relógio do container.
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (tz) {
          env.GENERIC_TIMEZONE = tz;
          env.TZ = tz;
        }
      }
      // Open WebUI: força tudo local (só o Ollama embutido, sem APIs externas) e
      // desliga a telemetria — no espírito offline-first do resto do Pocketme.
      // Sem WEBUI_URL: a app abre-se pelo URL direto (host:porta variável por
      // cliente) e infere o seu URL do cabeçalho Host — fixá-lo só atrapalharia.
      if (row.slug === 'open-webui') {
        env.ENABLE_OPENAI_API = 'false';
        env.ANONYMIZED_TELEMETRY = 'false';
        env.DO_NOT_TRACK = 'true';
        env.SCARF_NO_ANALYTICS = 'true';
      }

      // GPU só quando a app o pede E o host tem o nvidia-container-toolkit —
      // dockerHasGpu() confirma antes, senão `--gpus` faria o `docker run` falhar.
      const gpus = d.gpu && (await dockerHasGpu()) ? 'all' : undefined;

      await runContainer({
        name: containerName(row),
        image,
        ports: [[hostPort, d.port]],
        portsLoopback,
        volumes,
        // Bind do container: 127.0.0.1 (privado, só pelo proxy) por omissão, ou
        // 0.0.0.0 quando a integração public-access está ligada — aí a app fica
        // exposta na LAN por IP:porta, sem login. Baked no container, por isso
        // mudar o public-access obriga a recriá-lo (ver PATCH .../integrations).
        bindAddress: bindAddressFor(cfg),
        env,
        ...(command ? { command } : {}),
        ...(gpus ? { gpus } : {}),
      });
    };

    // Migração das integrações de rede (uma vez por instância): antes destas
    // integrações, um container WEB era SEMPRE loopback + proxy. Marca-se essas
    // instâncias legadas com 'reverse-proxy' para o toggle refletir o que já
    // tinham, e com netMigrated para não voltar a mexer (senão desligar o
    // reverse-proxy seria desfeito no arranque seguinte). Só se aplica a apps
    // 'web' (por omissão) — uma app 'game' NUNCA teve acesso implícito pelo
    // proxy (é HTTP, o jogo é TCP), por isso nunca lhe acrescentamos
    // reverse-proxy aqui; senão qualquer instalação nova de um jogo apanhava a
    // integração por engano no arranque seguinte do servidor (aconteceu com o
    // Terraria — o botão "Open" HTTP reaparecia sozinho).
    if (useDocker) {
      const rows = db.prepare('SELECT id, slug, config FROM services').all() as {
        id: string;
        slug: string;
        config: string;
      }[];
      for (const r of rows) {
        const cfg = parseConfig(r.config);
        if (cfg.netMigrated) continue;
        const meta = BY_SLUG.get(r.slug);
        if (legacyGetsReverseProxy(meta)) {
          const ints = new Set(cfg.integrations ?? []);
          ints.add('reverse-proxy');
          cfg.integrations = [...ints];
        }
        cfg.netMigrated = true;
        db.prepare('UPDATE services SET config = ? WHERE id = ?').run(JSON.stringify(cfg), r.id);
      }
    }

    // Reverse-proxy autenticado: o caminho de fora até um container privado.
    // Mapeia a instância → porta de loopback; devolve null (→ 404 no proxy) sem
    // Docker, sem container, ou com a integração reverse-proxy desligada.
    registerServiceProxy(app, {
      targetPort: (id) => {
        const row = getRow(id);
        if (!row) return null;
        const appMeta = BY_SLUG.get(row.slug);
        if (!useDocker || !appMeta?.docker) return null;
        const cfg = parseConfig(row.config);
        if (!isProxied(cfg)) return null;
        return cfg.hostPort ?? null;
      },
      keepPrefix: (id) => {
        const row = getRow(id);
        return row ? BY_SLUG.get(row.slug)?.proxyKeepsPrefix === true : false;
      },
    });

    // Catálogo da loja: apps oficiais, categorias e destaques. Estático — não
    // toca na BD, mas exige services:read como tudo o resto do módulo.
    r.get(
      '/services/catalog',
      { schema: { tags: ['services'], summary: 'Store catalog' }, preHandler: requirePermission('services:read') },
      async () => ({
        featured: SERVICE_CATALOG.filter((a) => a.featured),
        categories: CATEGORIES,
        apps: SERVICE_CATALOG,
        dockerEnabled: useDocker,
      }),
    );

    // Instâncias instaladas, com estado real (inspeção) mas sem métricas vivas
    // (essas só no detalhe — `docker stats` é lento de mais para uma lista).
    r.get(
      '/services',
      { schema: { tags: ['services'], summary: 'Installed apps' }, preHandler: requirePermission('services:read') },
      async () => {
        const rows = db
          .prepare('SELECT * FROM services ORDER BY favorite DESC, name')
          .all() as ServiceRow[];
        return Promise.all(rows.map((row) => view(row)));
      },
    );

    r.get(
      '/services/:id',
      {
        schema: { tags: ['services'], summary: 'Instance detail', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('services:read'),
      },
      async (req, reply) => {
        const row = getRow(req.params.id);
        if (!row) return reply.code(404).send({ error: 'Service not found' });
        return view(row, true); // live: métricas reais de CPU/RAM/disco
      },
    );

    // Instalar: cria a instância e provisiona o container. Com Docker o pull da
    // imagem pode demorar, por isso responde já com status 'installing' e faz o
    // provisionamento em segundo plano — a UI acompanha por polling.
    r.post(
      '/services',
      {
        schema: {
          tags: ['services'],
          summary: 'Install an app',
          body: z.object({
            slug: z.string(),
            name: z.string().min(1).max(64).optional(),
            integrations: z.array(z.string()).optional(),
            // Config inicial de um servidor de jogo (Terraria). Parcial: o wizard
            // manda o que o utilizador tocou, o resto vem dos defaults.
            terraria: terrariaConfigSchema.partial().optional(),
          }),
        },
        preHandler: requirePermission('services:write'),
      },
      async (req, reply) => {
        const appMeta = BY_SLUG.get(req.body.slug);
        if (!appMeta) return reply.code(404).send({ error: 'App not in catalog' });
        // App singleton (o comum em self-hosted): uma instância por servidor.
        // `!= null`, não `!== undefined`: o bun:sqlite do sidecar devolve null
        // numa .get() sem linha e o `!== undefined` daria sempre "existe".
        if (appMeta.singleton) {
          const already = db.prepare('SELECT 1 FROM services WHERE slug = ?').get(req.body.slug);
          if (already != null) return reply.code(409).send({ error: 'This app is already installed' });
        }
        const name = (req.body.name ?? appMeta.name).trim();
        if (!name) return reply.code(400).send({ error: 'Name required' });
        const clash = db.prepare('SELECT 1 FROM services WHERE name = ?').get(name);
        if (clash != null) return reply.code(409).send({ error: 'A service with this name already exists' });
        const integrations = (req.body.integrations ?? appMeta.integrations).filter((i) =>
          INTEGRATIONS_ALL.includes(i),
        );

        const provisionable = useDocker && !!appMeta.docker;
        const hostPort = provisionable ? await findFreePort(appMeta.docker!.port) : (appMeta.port ?? 0);
        const config: InstanceConfig = { integrations, hostPort };
        // Config do servidor de jogo (só o Terraria a suporta): defaults + o que
        // o wizard mandou. Materializa-se no serverconfig.txt no provision().
        if (appMeta.slug === 'terraria') {
          config.terraria = fillTerraria(req.body.terraria);
        }
        const id = newId();
        const ts = now();
        db.prepare(
          `INSERT INTO services (id, slug, name, status, version, config, installed_by, installed_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          req.body.slug,
          name,
          provisionable ? 'installing' : 'running',
          appMeta.version,
          JSON.stringify(config),
          req.user!.id,
          ts,
          ts,
        );
        const created = getRow(id)!;
        const data = await view(created);
        publish('services.installed', data);

        if (provisionable) {
          // Fire-and-forget: puxa a imagem e arranca o container, depois marca
          // running (ou error). A UI está em 'installing' e faz polling.
          void (async () => {
            try {
              await provision(created, appMeta.version, hostPort);
              setStatus(id, 'running');
            } catch (err) {
              app.log.error({ err, id }, 'services: instalação falhou');
              setStatus(id, 'error');
            }
            publish('services.changed', await view(getRow(id)!));
          })();
        }
        return reply.code(201).send(data);
      },
    );

    // Ligar/desligar/reiniciar/atualizar. Com Docker, age no container real;
    // start/stop/restart são síncronos (segundos), o update é em segundo plano
    // (pull), com status 'updating' entretanto.
    r.post(
      '/services/:id/action',
      {
        schema: {
          tags: ['services'],
          summary: 'Action on an instance',
          params: z.object({ id: z.string() }),
          body: z.object({ action: z.enum(ACTIONS) }),
        },
        preHandler: requirePermission('services:write'),
      },
      async (req, reply) => {
        const row = getRow(req.params.id);
        if (!row) return reply.code(404).send({ error: 'Service not found' });
        const appMeta = BY_SLUG.get(row.slug);
        const real = useDocker && !!appMeta?.docker;
        const action = req.body.action;
        const ts = now();

        if (action === 'update') {
          const latest = appMeta?.version ?? row.version;
          if (real) {
            setStatus(row.id, 'updating');
            const cfg = parseConfig(row.config);
            const hostPort = cfg.hostPort ?? appMeta!.docker!.port;
            void (async () => {
              try {
                await provision(row, latest, hostPort);
                db.prepare('UPDATE services SET status = ?, version = ?, updated_at = ? WHERE id = ?').run(
                  'running', latest, now(), row.id,
                );
              } catch (err) {
                app.log.error({ err, id: row.id }, 'services: atualização falhou');
                setStatus(row.id, 'error');
              }
              publish('services.changed', await view(getRow(row.id)!));
            })();
          } else {
            db.prepare('UPDATE services SET status = ?, version = ?, installed_at = ?, updated_at = ? WHERE id = ?').run(
              'running', latest, ts, ts, row.id,
            );
          }
        } else if (action === 'repair') {
          // Recriar o container na MESMA versão, mantendo o volume de dados —
          // para um container corrompido (rede/porta perdidas, p.ex. quando a
          // porta de loopback foi ocupada por outro processo à hora do `run`) ou
          // apagado por fora. Ao contrário do 'start', recria SEMPRE, mesmo que
          // o container ainda exista mas esteja partido; ao contrário do
          // 'update', não muda de versão. provision faz removeContainer (só o
          // container, nunca o volume) + pull + run, por isso o setup sobrevive.
          if (real) {
            setStatus(row.id, 'updating');
            const cfg = parseConfig(row.config);
            const hostPort = cfg.hostPort ?? appMeta!.docker!.port;
            void (async () => {
              try {
                await provision(row, row.version, hostPort);
                setStatus(row.id, 'running');
              } catch (err) {
                app.log.error({ err, id: row.id }, 'services: reparação falhou');
                setStatus(row.id, 'error');
              }
              publish('services.changed', await view(getRow(row.id)!));
            })();
          } else {
            setStatus(row.id, 'running');
          }
        } else if (action === 'stop') {
          if (real) await stopContainer(containerName(row)).catch(() => {});
          setStatus(row.id, 'stopped');
        } else {
          // start e restart.
          if (real) {
            // Auto-recuperação: se o container já não existe (removido por fora,
            // `docker prune`, disco recriado…), `docker start` falharia sobre o
            // nada e o Start ficava sem efeito — a app presa em 'stopped'. Nesse
            // caso recria-se o container (mesmo volume de dados, mesma porta de
            // loopback e ROOT_URL), em vez de só tentar arrancá-lo.
            const cn = containerName(row);
            const ins = await inspectContainer(cn);
            if (!ins.exists) {
              const cfg = parseConfig(row.config);
              const hostPort = cfg.hostPort ?? appMeta!.docker!.port;
              await provision(row, row.version, hostPort).catch((err) =>
                app.log.error({ err, id: row.id }, 'services: recriação no start falhou'),
              );
            } else {
              const fn = action === 'restart' ? restartContainer : startContainer;
              await fn(cn).catch((err) => app.log.error({ err }, 'services: start/restart falhou'));
            }
          }
          const installedAt = action === 'restart' ? ts : row.installed_at;
          db.prepare('UPDATE services SET status = ?, installed_at = ?, updated_at = ? WHERE id = ?').run(
            'running', installedAt, ts, row.id,
          );
        }

        const data = await view(getRow(row.id)!);
        publish('services.changed', data);
        return data;
      },
    );

    r.patch(
      '/services/:id/favorite',
      {
        schema: {
          tags: ['services'],
          summary: 'Pin/unpin favorite',
          params: z.object({ id: z.string() }),
          body: z.object({ favorite: z.boolean() }),
        },
        preHandler: requirePermission('services:write'),
      },
      async (req, reply) => {
        const row = getRow(req.params.id);
        if (!row) return reply.code(404).send({ error: 'Service not found' });
        db.prepare('UPDATE services SET favorite = ?, updated_at = ? WHERE id = ?').run(
          req.body.favorite ? 1 : 0,
          now(),
          row.id,
        );
        return view(getRow(row.id)!);
      },
    );

    // Alternar as integrações de uma instância. Só as de rede (reverse-proxy,
    // public-access) têm efeito hoje; guardam-se todas, e mudar o public-access
    // recria o container (o bind 127.0.0.1↔0.0.0.0 é baked), preservando o
    // volume e repondo o estado running/stopped anterior. Mudar o reverse-proxy
    // é normalmente imediato (o proxy lê a config a cada pedido, ver
    // targetPort) — exceto nas apps com envFollowsProxy (n8n), que também têm
    // de recriar o container por lhe mudarem as env.
    r.patch(
      '/services/:id/integrations',
      {
        schema: {
          tags: ['services'],
          summary: 'Toggle an instance\'s integrations (network exposure)',
          params: z.object({ id: z.string() }),
          body: z.object({ integrations: z.array(z.string()) }),
        },
        preHandler: requirePermission('services:write'),
      },
      async (req, reply) => {
        const row = getRow(req.params.id);
        if (!row) return reply.code(404).send({ error: 'Service not found' });
        const appMeta = BY_SLUG.get(row.slug);
        const real = useDocker && !!appMeta?.docker;

        const cfg = parseConfig(row.config);
        const wasPublic = isPublic(cfg);
        const wasShared = isFilesShared(cfg);
        const wasProxied = isProxied(cfg);
        cfg.integrations = req.body.integrations.filter((i) => INTEGRATIONS_ALL.includes(i));
        db.prepare('UPDATE services SET config = ?, updated_at = ? WHERE id = ?').run(
          JSON.stringify(cfg),
          now(),
          row.id,
        );

        // Recriar o container quando muda algo que está baked nele: o bind
        // (public-access, 0.0.0.0 ↔ 127.0.0.1), a montagem da pasta partilhada
        // (files, só se a app tem filesMount) ou — nas apps que o declaram — as
        // env que seguem o reverse-proxy (n8n, ver envFollowsProxy). Só se já
        // existir container real.
        const bindChanged = wasPublic !== isPublic(cfg);
        const mountChanged = !!appMeta?.filesMount && wasShared !== isFilesShared(cfg);
        const proxyEnvChanged = !!appMeta?.envFollowsProxy && wasProxied !== isProxied(cfg);
        if (real && (bindChanged || mountChanged || proxyEnvChanged) && !isTransitional(row.status)) {
          const cn = containerName(row);
          const ins = await inspectContainer(cn);
          if (ins.exists) {
            const fresh = getRow(row.id)!; // config já atualizada → novo bind
            const hostPort = cfg.hostPort ?? appMeta!.docker!.port;
            await provision(fresh, row.version, hostPort).catch((err) =>
              app.log.error({ err, id: row.id }, 'services: rebind falhou'),
            );
            // provision recria E arranca; se estava parado, volta a parar.
            if (row.status === 'stopped') await stopContainer(cn).catch(() => {});
          }
        }

        const data = await view(getRow(row.id)!);
        publish('services.changed', data);
        return data;
      },
    );

    // Definições de um servidor de jogo (Terraria). Guarda a config na BD (a
    // fonte da verdade), materializa-a no serverconfig.txt do volume e reinicia
    // o container para o servidor a reler. As definições "em quente" (max
    // jogadores, password, motd) valem já; as "só à criação" (tamanho/dificuldade/
    // nome do mundo) só num mundo novo — ver reset-world. Sem Docker (modelo),
    // fica só guardada, e aplica-se quando houver runtime real.
    r.patch(
      '/services/:id/game',
      {
        schema: {
          tags: ['services'],
          summary: "Update a game server's settings",
          params: z.object({ id: z.string() }),
          body: terrariaConfigSchema,
        },
        preHandler: requirePermission('services:write'),
      },
      async (req, reply) => {
        const row = getRow(req.params.id);
        if (!row) return reply.code(404).send({ error: 'Service not found' });
        const appMeta = BY_SLUG.get(row.slug);
        if (appMeta?.network !== 'game') return reply.code(400).send({ error: 'Not a game service' });

        const cfg = parseConfig(row.config);
        // O body é uma TerrariaConfig completa (o schema exige todos os campos e
        // a UI manda sempre o conjunto todo), por isso substitui, não faz merge —
        // fillTerraria só normaliza o `T | undefined` que a rota infere.
        cfg.terraria = fillTerraria(req.body);
        db.prepare('UPDATE services SET config = ?, updated_at = ? WHERE id = ?').run(
          JSON.stringify(cfg),
          now(),
          row.id,
        );

        if (useDocker && appMeta.docker) {
          const cn = containerName(row);
          const ins = await inspectContainer(cn);
          if (ins.exists) {
            await seedTShockFiles(volumeName(row), cfg.terraria, cfg.restToken ?? '').catch((err) =>
              app.log.error({ err, id: row.id }, 'services: reseed dos ficheiros do TShock falhou'),
            );
            // Reiniciar para o TShock reler o config.json + motd.txt (lidos ao
            // arrancar). As definições "em quente" (max jogadores, password,
            // motd) valem já; o tamanho/dificuldade/nome do mundo só num mundo
            // novo (reset-world) — mas esses são baked nas flags do container.
            if (ins.running)
              await restartContainer(cn).catch((err) =>
                app.log.error({ err, id: row.id }, 'services: restart após reconfig falhou'),
              );
          }
        }

        const data = await view(getRow(row.id)!);
        publish('services.changed', data);
        return data;
      },
    );

    // Criar um mundo novo — apaga o mundo atual (destrutivo, daí services:manage,
    // como desinstalar) e provisiona de novo, para o container recriar com as
    // flags de mundo atuais (tamanho/dificuldade/nome novos, que são baked no
    // CMD) e o -autocreate gerar um mundo fresco. Remove o container ANTES de
    // apagar o mundo — um servidor a correr tem-no em memória e regrava-o na saída.
    r.post(
      '/services/:id/reset-world',
      {
        schema: {
          tags: ['services'],
          summary: 'Create a fresh world (destroys the current one)',
          params: z.object({ id: z.string() }),
        },
        preHandler: requirePermission('services:manage'),
      },
      async (req, reply) => {
        const row = getRow(req.params.id);
        if (!row) return reply.code(404).send({ error: 'Service not found' });
        const appMeta = BY_SLUG.get(row.slug);
        if (appMeta?.network !== 'game') return reply.code(400).send({ error: 'Not a game service' });

        if (useDocker && appMeta.docker) {
          const cfg = parseConfig(row.config);
          const hostPort = cfg.hostPort ?? appMeta.docker.port;
          await removeContainer(containerName(row)); // para + remove: liberta o mundo
          await resetTerrariaWorld(volumeName(row)).catch((err) =>
            app.log.error({ err, id: row.id }, 'services: reset do mundo falhou'),
          );
          try {
            await provision(row, row.version, hostPort);
            setStatus(row.id, 'running');
          } catch (err) {
            app.log.error({ err, id: row.id }, 'services: recriação após reset falhou');
            setStatus(row.id, 'error');
          }
        }

        const data = await view(getRow(row.id)!);
        publish('services.changed', data);
        return data;
      },
    );

    // Jogadores online de um servidor de jogo (Terraria/TShock). Lê a REST API
    // do TShock em loopback; best-effort — `available:false` quando não há Docker,
    // o servidor está parado, a REST ainda não subiu, ou a instância é antiga
    // (sem restPort/restToken, ainda por atualizar para o TShock). `max` vem
    // sempre da config, para a UI poder mostrar "— / 8" mesmo sem contagem viva.
    r.get(
      '/services/:id/players',
      {
        schema: {
          tags: ['services'],
          summary: 'Live player count of a game server',
          params: z.object({ id: z.string() }),
        },
        preHandler: requirePermission('services:read'),
      },
      async (req, reply) => {
        const row = getRow(req.params.id);
        if (!row) return reply.code(404).send({ error: 'Service not found' });
        const appMeta = BY_SLUG.get(row.slug);
        if (appMeta?.network !== 'game') return reply.code(400).send({ error: 'Not a game service' });

        const cfg = parseConfig(row.config);
        const max = cfg.terraria?.maxPlayers ?? TERRARIA_DEFAULTS.maxPlayers;
        const unavailable = { available: false, online: 0, max, players: [] as string[] };
        if (!useDocker || !appMeta.docker || row.status !== 'running' || !cfg.restPort || !cfg.restToken) {
          return unavailable;
        }
        const info = await terrariaPlayers(cfg.restPort, cfg.restToken);
        if (!info) return unavailable;
        return { available: true, online: info.online, max: info.max || max, players: info.players };
      },
    );

    // Remover uma app é destrutivo e estrutural: services:manage, como apagar
    // canais no chat exige chat:manage. Remove o container E o volume — o
    // frontend avisa que "os dados desta instância são removidos".
    r.delete(
      '/services/:id',
      {
        schema: { tags: ['services'], summary: 'Uninstall an app', params: z.object({ id: z.string() }) },
        preHandler: requirePermission('services:manage'),
      },
      async (req, reply) => {
        const row = getRow(req.params.id);
        if (!row) return reply.code(404).send({ error: 'Service not found' });
        if (useDocker && BY_SLUG.get(row.slug)?.docker) {
          await removeContainer(containerName(row));
          await removeVolume(volumeName(row));
        }
        // A pasta partilhada com o Files vive em data/services/<id> (conta para
        // a quota); desinstalar leva-a também, como o volume.
        fs.rmSync(serviceShareDir(app.config.dbPath, row.id), { recursive: true, force: true });
        db.prepare('DELETE FROM services WHERE id = ?').run(row.id);
        publish('services.uninstalled', { id: row.id, name: row.name });
        return reply.code(204).send();
      },
    );

    // Runtime avançado: retrato read-only da infraestrutura. Com Docker reflete
    // o estado real por inspeção; gated por services:manage.
    r.get(
      '/services/runtime',
      { schema: { tags: ['services'], summary: 'Advanced runtime (read-only)' }, preHandler: requirePermission('services:manage') },
      async () => {
        const rows = db.prepare('SELECT * FROM services ORDER BY name').all() as ServiceRow[];
        const containers = await Promise.all(
          rows.map(async (row) => {
            const appMeta = BY_SLUG.get(row.slug);
            let status = row.status === 'running' ? 'Up' : row.status === 'updating' ? 'Restarting' : 'Exited';
            if (useDocker && appMeta?.docker && !isTransitional(row.status)) {
              const ins = await inspectContainer(containerName(row));
              status = ins.running ? 'Up' : ins.exists ? 'Exited' : 'Absent';
            }
            return {
              id: row.id,
              name: containerName(row),
              image: `${appMeta?.docker?.image ?? row.slug}:${row.version}`,
              status,
            };
          }),
        );
        const images = [...new Set(containers.map((c) => c.image))].map((ref) => ({ ref }));
        const volumes = rows.map((row) => ({ name: volumeName(row), service: row.name }));
        return {
          containers,
          images,
          volumes,
          networks: [{ name: 'pocketme', driver: 'bridge', services: rows.length }],
          dockerEnabled: useDocker,
        };
      },
    );
  },
};
