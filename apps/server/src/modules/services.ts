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
 * Services: Pocketme's app centre — an app store for the server. The user
 * installs apps and Pocketme handles the infrastructure; nothing here talks
 * about Docker, volumes or compose in the UI.
 *
 * Two halves: the CATALOGUE (constant, the official apps the store shows) and
 * the INSTANCES (the `services` table, what is installed). Installing means
 * creating an instance that points at a catalogue entry.
 */

// ── Catalogue ────────────────────────────────────────────────────────────────

export interface Category {
  id: string;
  label: string;
  icon: string;
}

/** The store's categories. */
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
  /** Emoji icon — the store is visual and loads no external images. */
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
   * How the app is reached once installed. 'web' (the default) is an HTTP app
   * served through the authenticated reverse-proxy behind the "Open" button.
   * 'game' is a network server speaking its own protocol, which the proxy can't
   * carry — the UI shows a host:port connection address instead of "Open", and
   * it needs the public-access integration to be reachable at all.
   */
  network?: 'web' | 'game';
  /**
   * Keep the `/services/:id/app` prefix on the path forwarded to the container
   * instead of stripping it (the default). Only for apps that mount their routes
   * *under* the sub-path when given the full path, and so 404 on `/` if the
   * prefix is removed. See keepPrefix in service-proxy.ts.
   */
  proxyKeepsPrefix?: boolean;
  /**
   * Sub-path the "Open" button should land on, instead of the app's root.
   *
   * This exists because of a sub-path bug in n8n itself: opened at the root
   * without a session, its auth guard redirects to
   * `/signin?redirect=<location.pathname>`, and that pathname already contains
   * the proxy prefix. After signing in, n8n's router prefixes it again and the
   * user lands on a doubled path that 404s. Landing straight on `/signin`
   * produces no `redirect` parameter, so login goes to the right home — and an
   * already-signed-in user is sent from /signin to the home by n8n itself.
   */
  openSubPath?: string;
  /**
   * This app's environment variables depend on whether the reverse-proxy is on,
   * so toggling that integration requires recreating the container (env is baked
   * into it), just as public-access already did because of the bind address.
   *
   * The other proxied apps don't need this: their sub-path env is set
   * unconditionally and doesn't change with the toggle. See provision().
   */
  envFollowsProxy?: boolean;
  /**
   * The app requires HTTPS to work at all (some web vaults refuse http URLs).
   * "Open" is only available with HTTPS enabled in Settings, and opens in a
   * secure app window rather than the system browser; without HTTPS the UI shows
   * a hint instead.
   */
  requiresHttps?: boolean;
  /**
   * A web app that *can't* run behind the reverse-proxy on a sub-path, because
   * it serves assets from absolute root paths. "Open" uses the app's direct URL
   * instead of the proxy — loopback on the server machine, or the LAN when
   * public-access is on — and the app's own login becomes the gate. The
   * reverse-proxy toggle is hidden for these, as it is for games.
   */
  directAccess?: boolean;
  /** Port the app serves on the host, used to compose the Open button's URL. */
  port?: number;
  /** One instance per server, the norm for self-hosted apps. When true the
   *  store shows Open/Manage instead of allowing a second install. */
  singleton?: boolean;
  /** How to run the app in a real container. Without this the app stays in the
   *  modelled control plane: state in the DB, no container. */
  docker?: {
    /** Image without a tag — the tag is the catalogue's `version`. */
    image: string;
    /** Web port inside the container. */
    port: number;
    /** Data path to persist in a volume. */
    volumePath: string;
    /** Fixed environment variables; dynamic ones are injected at install. */
    env?: Record<string, string>;
    /**
     * The app benefits from a GPU. When true, provision passes `--gpus all` only
     * if the host actually has the toolkit (dockerHasGpu()); otherwise it falls
     * back to CPU rather than failing.
     */
    gpu?: boolean;
  };
  /**
   * Where the user's files are mounted inside the container. When an app
   * declares this *and* the `files` integration is on, Pocketme mounts a shared
   * folder here, so files put there through the Files module appear inside the
   * app and vice versa. Only meaningful for apps with a real notion of a user
   * file folder, not for apps whose data is internal plumbing.
   */
  filesMount?: { containerPath: string };
  tags: string[];
  /** Integrations the install wizard offers, suggested by default. */
  integrations: string[];
  /** Page the app adds to the sidebar once installed; the frontend uses it to
   *  preview what installing will add. */
  addsPage?: { label: string; icon: string };
  changelog?: string;
}

/**
 * The real integrations — each one actually changes behaviour somewhere in the
 * code. Decorative checkboxes that nothing read were removed so the UI doesn't
 * promise what it can't do; a new integration only joins this list once it has
 * a real effect.
 */
const INTEGRATIONS_ALL = ['files', 'dashboard', 'reverse-proxy', 'public-access'];

/** The official app catalogue. */
export const SERVICE_CATALOG: CatalogApp[] = [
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
    // No 'files': Forgejo has no user file folder to share — its data is git
    // and internal DB, so it declares no filesMount.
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
    tagline: 'Local AI chat, on your own server',
    author: 'Open WebUI',
    license: 'BSD-3-Clause',
    // The `ollama` tag is the bundled image (Open WebUI + Ollama in one
    // container). The catalogue uses `version` as the image tag, so this is a
    // tag name rather than a semver — a known limitation of the field.
    version: 'ollama',
    website: 'https://openwebui.com',
    port: 8080,
    singleton: true,
    // Direct access: a SPA that serves its assets from the root and won't run
    // behind the proxy's sub-path, so Open uses the app's own URL and its own
    // login.
    directAccess: true,
    docker: {
      image: 'ghcr.io/open-webui/open-webui',
      port: 8080,
      volumePath: '/app/backend/data',
      // Uses the GPU for inference when the host has one, else CPU.
      gpu: true,
    },
    description:
      'A ChatGPT-style chat interface that runs entirely on your own server. Ollama comes bundled, so you can download open models (Llama, Mistral, Gemma and others) and talk to them without sending anything to the cloud. No subscriptions, no tracking. Opens in your browser at its own address; create your account on first use.',
    tags: ['ai', 'llm', 'chat', 'ollama'],
    // Only 'dashboard' by default: the app stays on loopback. No reverse-proxy
    // (it can't run on a sub-path), and public-access stays opt-in — the toggle
    // is always in the panel, but nothing is exposed unless asked.
    integrations: ['dashboard'],
    changelog: 'First release in the Pocketme store.',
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
    // The media library lives in a folder shared with the Files module: drop a
    // film into "Services / Jellyfin" in Files and Jellyfin serves it.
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
    // Not a web app: a raw TCP game server. See the `network` field and the
    // host:port presentation in the frontend, instead of an HTTP "Open".
    network: 'game',
    tagline: 'Host a world for your friends',
    author: 'Re-Logic / TShock / ryshe',
    license: 'Proprietary (server free to run)',
    // `version` is the image TAG. This image uses prefixed tags; we take the
    // TShock one because, besides the server, it ships a token-protected REST
    // API on loopback that Pocketme reads the live player count from. Vanilla
    // has no way to query that.
    version: 'tshock-1.4.5.6-6.1.0',
    website: 'https://terraria.org',
    port: 7777,
    singleton: true,
    docker: {
      image: 'ryshe/terraria',
      port: 7777,
      // The TShock variant keeps the world *and* its own files together in this
      // one directory, hardcoded in its bootstrap. The world is loaded via the
      // WORLD_FILENAME env plus command args (see terrariaWorldArgs), and the
      // TShock config and motd are seeded into the volume (seedTShockFiles).
      // It does not use serverconfig.txt — that was the vanilla image.
      volumePath: '/root/.local/share/Terraria/Worlds',
    },
    // No 'files' (the world is internal state, not a user file folder) and no
    // 'reverse-proxy' (the proxy is HTTP, the game is TCP). public-access is
    // what exposes the port on the LAN; without it nobody can connect.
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
    // `version` is the image TAG. The `-apache` variant serves on its own; the
    // `-fpm` ones would need a web server in front.
    version: '1.7.2-apache',
    website: 'https://roundcube.net',
    port: 80,
    singleton: true,
    docker: {
      image: 'roundcube/roundcubemail',
      port: 80,
      // Only the SQLite DB (account metadata, contacts, preferences) needs to
      // persist; the app itself comes in the image. Email credentials are *not*
      // stored here — Roundcube is a client and authenticates to IMAP per
      // session.
      volumePath: '/var/roundcube/db',
      // Gmail defaults — the user signs in on Roundcube's own login screen with
      // their address and an app password (normal password login is blocked on
      // accounts with 2FA). For another
      // provider, change these hosts (fixed for now; a per-install setting like
      // Terraria's is a future extension). The ssl:// and tls:// prefixes select
      // IMAPS and STARTTLS.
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
    // No 'files': a webmail client has no user file folder to share
    // (attachments are internal state). Behind the authenticated reverse-proxy,
    // like Forgejo — see ROUNDCUBEMAIL_REQUEST_PATH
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
    // Vaultwarden mounts its routes under the DOMAIN's sub-path, so the proxy
    // must hand it the full path or it 404s on `/`.
    proxyKeepsPrefix: true,
    // The web vault won't run over http (its SDK plus Web Crypto), so it needs
    // HTTPS on and opens in a secure app window. See core/tls.ts.
    requiresHttps: true,
    docker: {
      image: 'vaultwarden/server',
      // Serves HTTP on 80 inside the container. Since 80 is privileged, the
      // host port lands at 1024 or above — see the clamp in findFreePort.
      port: 80,
      // The whole store (DB, attachments, keys, config) lives in /data.
      volumePath: '/data',
      env: {
        // Realtime device sync over WebSocket; the Services reverse-proxy
        // already bridges WS upgrades.
        WEBSOCKET_ENABLED: 'true',
        // Allows creating the first account on the app's own sign-up screen.
        // Safe by default: the container is loopback-only and the sole way in is
        // Pocketme's authenticated proxy.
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
    tagline: 'Connect your apps, no code needed',
    author: 'n8n GmbH',
    // Fair-code, not open source: the Sustainable Use License allows unlimited
    // internal and personal use, but not reselling n8n as a service.
    license: 'Sustainable Use License (fair-code)',
    version: '2.33.7',
    website: 'https://n8n.io',
    port: 5678,
    singleton: true,
    // Open lands on n8n's sign-in screen, not the root — see openSubPath.
    openSubPath: 'signin',
    // N8N_PATH enters or leaves the env with the reverse-proxy — see envFollowsProxy.
    envFollowsProxy: true,
    docker: {
      image: 'docker.n8n.io/n8nio/n8n',
      port: 5678,
      // Everything lives here: the workflow DB, the encrypted credentials and
      // the encryption key generated on first boot. The image already owns this
      // directory as a non-root user, so a fresh volume inherits that owner and
      // the container can write.
      volumePath: '/home/node/.n8n',
      env: {
        // n8n's session cookie carries the Secure flag by default, so a browser
        // drops it over http:// and login loops forever. Pocketme serves the
        // proxy over http (local HTTPS is optional), hence this. Without Secure
        // the cookie still works fine over https.
        N8N_SECURE_COOKIE: 'false',
        // Nothing phones home: telemetry and the "new version" check, which
        // polls n8n's API, are both off, in the offline-first spirit of the rest
        // of Pocketme. Updates go through the store.
        N8N_DIAGNOSTICS_ENABLED: 'false',
        N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
        N8N_HIRING_BANNER_ENABLED: 'false',
      },
    },
    description:
      'A visual automation studio for your server: drag nodes onto a canvas and wire your apps together — "when a file lands here, message me there", "every morning, fetch this and save that". Hundreds of built-in integrations, plus plain HTTP and schedule triggers for everything else. Workflows and credentials stay in your own database, and nothing runs in someone else\'s cloud. Turn on Public Access if you want external services to be able to call your webhooks.',
    // No 'files': workflows and credentials are internal state, not a user file
    // folder. Behind the authenticated reverse-proxy, like Forgejo — see the
    // N8N_PATH injected in provision().
    tags: ['automation', 'workflows', 'integrations', 'no-code'],
    integrations: ['dashboard', 'reverse-proxy'],
    changelog: 'n8n 2.33.7 — first release in the Pocketme store.',
  },
];

const BY_SLUG = new Map(SERVICE_CATALOG.map((a) => [a.slug, a]));

// ── Instances ────────────────────────────────────────────────────────────────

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
  /** Seconds since the instance started; 0 when stopped. */
  uptime: number;
  /** Real container metrics (null with no Docker, or when not running). */
  cpu?: number | null;
  ram?: number | null;
  storage?: number | null;
}

interface InstanceConfig {
  integrations?: string[];
  /** Host port allocated at install, for the URL and the port mapping. */
  hostPort?: number;
  /** Marks that the instance already went through the network-integration
   *  migration. See the migration in register(). */
  netMigrated?: boolean;
  /** Game server config, only for 'game' instances. */
  terraria?: TerrariaConfig;
  /**
   * Host port (always loopback) mapped to TShock's REST API, and the token
   * protecting it. Only Terraria instances have these; they're allocated on
   * first provision and serve the live player count. The REST API never reaches
   * the LAN, even with public-access on.
   */
  restPort?: number;
  restToken?: string;
}

// ── Terraria server config (game service) ────────────────────────────────────

/**
 * The Terraria server settings the user controls. They live in the instance's
 * config JSON and are materialised into the volume on every provision(), so the
 * DB is the source of truth and the files are derived.
 *
 * Two groups, split by *when* they apply:
 *  - **creation only** (worldSize, difficulty, worldName): Terraria's autocreate
 *    only fires when the world file is absent, so changing these on an existing
 *    world does nothing until the world is regenerated (reset-world).
 *  - **live** (maxPlayers, password, motd): rewritten into the config and applied
 *    on the next boot, without losing the world.
 */
export interface TerrariaConfig {
  /** World size to create: 1=small, 2=medium, 3=large (autocreate). */
  worldSize: 1 | 2 | 3;
  /** World difficulty: 0=classic, 1=expert, 2=master, 3=journey. */
  difficulty: 0 | 1 | 2 | 3;
  /** World name shown in game (fixed at creation). */
  worldName: string;
  /** Concurrent players, 1-255. */
  maxPlayers: number;
  /** Server password; empty means no password. */
  password: string;
  /** Message of the day, shown on join. */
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

/** The config file is one `key=value` per line, and the heredoc that writes it
 *  would break on a multi-line value — so no line breaks allowed. */
const oneLine = z.string().regex(/^[^\n\r]*$/, 'no line breaks');

/** Terraria config validation, used by both install and PATCH. */
export const terrariaConfigSchema = z.object({
  worldSize: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  difficulty: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  worldName: oneLine.trim().min(1).max(32),
  maxPlayers: z.number().int().min(1).max(255),
  password: oneLine.max(64),
  motd: oneLine.max(200),
});

/** Partial config, possibly with `undefined` fields — the shape the route's
 *  inferred body takes under exactOptionalPropertyTypes. */
type PartialTerraria = { [K in keyof TerrariaConfig]?: TerrariaConfig[K] | undefined };

/** Fills a partial config with defaults, returning a complete one. Uses `??`
 *  rather than spread so `undefined` isn't reintroduced; an empty password or
 *  motd isn't nullish and is therefore preserved. */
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

/** The world file name inside the volume. worldName only sets the in-game name;
 *  the file is always this, so load and reset always know what to act on. */
const TERRARIA_WORLD_FILE = 'Pocketme.wld';

/**
 * Command-line flags for the game server — how a world gets created without
 * dropping into the interactive "Choose World" prompt. Creation only:
 * `-autocreate` is ignored once the world exists, and the server then loads it
 * via WORLD_FILENAME instead.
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
 * The two network integrations, which decide *how* the app is reached:
 *
 * - `reverse-proxy` (on by default): the app is served through Pocketme's
 *   authenticated proxy, behind the login. This is what makes Open work.
 * - `public-access` (off by default): the container binds 0.0.0.0 instead of
 *   loopback, becoming reachable directly on the LAN by IP:port, *without*
 *   Pocketme's login. Without it the container stays on loopback.
 *
 * Only these two, plus `files` (the shared folder) and `dashboard`, have any
 * effect in code today.
 */
const isProxied = (cfg: InstanceConfig): boolean => (cfg.integrations ?? []).includes('reverse-proxy');
const isPublic = (cfg: InstanceConfig): boolean => (cfg.integrations ?? []).includes('public-access');
const isFilesShared = (cfg: InstanceConfig): boolean => (cfg.integrations ?? []).includes('files');
const bindAddressFor = (cfg: InstanceConfig): string => (isPublic(cfg) ? '0.0.0.0' : '127.0.0.1');

/**
 * True when the legacy network-integration migration should grant reverse-proxy
 * to an instance for free. Only 'web' apps: before these integrations existed a
 * web container was always loopback + proxy, so that access is preserved when
 * the toggle is introduced. A 'game' app never had it implicitly. Extracted so
 * it can be tested without real Docker, which Node tests never enable.
 */
export function legacyGetsReverseProxy(appMeta: Pick<CatalogApp, 'docker' | 'network'> | undefined): boolean {
  return !!appMeta?.docker && appMeta.network !== 'game';
}

/**
 * An instance's folder shared with the Files module. It sits outside the Files
 * tree on purpose — it's a separate space mounted into the container — but still
 * under the data directory, so it counts towards the disk quota. Files shows it
 * in its "Services" view; provision mounts it at the app's filesMount.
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

/** The shareable instances: an app with filesMount *and* files integration on. */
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

/** A shareable instance by id, or null if it doesn't exist or isn't shareable. */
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
 * The reverse-proxy path the "Open" button lands on: the app's root, or the
 * catalogue's `openSubPath` when the app needs to be entered further in.
 * Extracted so it can be tested without real Docker, since only useDocker gives
 * an instance an openPath and Node tests never enable Docker.
 */
export function proxyOpenPath(id: string, appMeta: Pick<CatalogApp, 'openSubPath'> | undefined): string {
  return `/services/${id}/app/${appMeta?.openSubPath ?? ''}`;
}

/** Modelled uptime: time since installed_at, reset on start/restart. Used when
 *  there's no real container to read the true start time from. */
function modeledUptime(row: ServiceRow): number {
  const running = row.status === 'running' || row.status === 'updating';
  if (!running) return 0;
  const t = Date.parse(row.installed_at);
  return Number.isNaN(t) ? 0 : Math.max(0, Math.floor((Date.now() - t) / 1000));
}

/**
 * Joins the DB row with its catalogue entry — the base shape the UI consumes.
 * State and metrics here are the modelled ones; the Docker-aware presenter in
 * register() overlays the container's real state on top. An instance whose slug
 * has left the catalogue still appears, with the minimum, so it doesn't vanish
 * from the installed list.
 */
function presentModeled(row: ServiceRow, proxied: boolean): Record<string, unknown> {
  const app = BY_SLUG.get(row.slug);
  const cfg = parseConfig(row.config);
  const latest = app?.version ?? row.version;
  // The host PORT only — the client composes the URL using whichever host it
  // reached the server on, so a remote client's Open button doesn't try to open
  // its own localhost.
  const port = cfg.hostPort ?? app?.port ?? null;
  // Path through the authenticated reverse-proxy. With a real container the
  // container is loopback-only and this is the sole way in; the client composes
  // the absolute URL from it. With no container there's nothing to open.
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
    // 'web' (Open via the HTTP proxy) or 'game' (a direct host:port address) —
    // the frontend picks the right connection card from this.
    network: app?.network ?? 'web',
    // Web app opened at its own URL rather than the proxy; the frontend uses
    // the direct URL for Open and hides the reverse-proxy toggle.
    directAccess: !!app?.directAccess,
    // The app requires HTTPS — the frontend gates Open on the https setting and
    // opens it in a secure app window instead of the browser.
    requiresHttps: !!app?.requiresHttps,
    // State of the two network integrations, for the UI to show and toggle.
    // publicAccess: the container is exposed on the LAN, with no login.
    // reverseProxy: reachable through Pocketme's authenticated proxy.
    reverseProxy: isProxied(cfg),
    publicAccess: isPublic(cfg),
    // Folder shared with Files: only apps declaring filesMount can enable it;
    // filesShare says whether it's on for this instance.
    supportsFilesShare: !!app?.filesMount,
    filesShare: !!app?.filesMount && isFilesShared(cfg),
    status: row.status,
    version: row.version,
    latestVersion: latest,
    updateAvailable: latest !== row.version,
    changelog: app?.changelog ?? null,
    favorite: row.favorite === 1,
    integrations: cfg.integrations ?? [],
    // Game server config, for the UI to show and edit; null for non-game apps.
    // Installs predating the config fall back to the same defaults the server
    // seeds.
    terraria: app?.slug === 'terraria' ? { ...TERRARIA_DEFAULTS, ...cfg.terraria } : null,
    addsPage: app?.addsPage ?? null,
    installedAt: row.installed_at,
    stats: { uptime: modeledUptime(row) } as Stats,
  };
}

/** Container and volume names for an instance (singleton, so one per slug). */
const containerName = (row: { slug: string }): string => `pocketme-${row.slug}`;
const volumeName = (row: { slug: string }): string => `pocketme_${row.slug}_data`;

/**
 * Jellyfin has no env var for the sub-path the proxy serves it on — only a
 * <BaseUrl> element in a file inside its own data volume. Without it the app
 * loads (its assets are relative) but the JS client doesn't know it sits behind
 * a sub-path and gets stuck trying to reach itself.
 *
 * Runs on *every* provision, not just the first: the file has to exist before
 * Jellyfin's first boot, or it writes its own without a BaseUrl. Hence the two
 * branches — create when missing, or fix just the BaseUrl line when present —
 * leaving the rest of the file alone so hand-made settings survive. A failure
 * here only breaks the sub-path, so callers treat it as best-effort.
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
 * Deletes the world file and its backups to force a *new* world on next boot:
 * without the file, autocreate fires again with the current size, difficulty and
 * name. Destructive — the existing world is lost. Callers must stop the
 * container first, since a running server holds the world in memory and rewrites
 * it on shutdown.
 */
async function resetTerrariaWorld(volume: string): Promise<void> {
  await runInVolume(
    volume,
    '/data',
    'rm -f /data/Pocketme.wld /data/Pocketme.wld.bak /data/Pocketme.wld.bak2',
  );
}

// ── TShock: REST API for the live player count ───────────────────────────────

/** TShock's REST API port *inside* the container. Mapped to a loopback host
 *  port; it never reaches the LAN. */
const TSHOCK_REST_PORT = 7878;

/**
 * TShock's config.json. Enables the REST API on a fixed token so Pocketme can
 * query server state, and mirrors max players and password from TerrariaConfig
 * so the two don't drift. Unknown keys are ignored by TShock, so including only
 * the essentials is safe.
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
 * Seeds TShock's files into the volume root: config.json (REST, max slots,
 * password) and motd.txt, which in TShock is a separate file rather than a
 * config key. Always overwrites, since the DB is the source of truth; TShock
 * reads the config at boot and re-expands it with its own defaults, preserving
 * ours. Best-effort — without it the server still plays, just without the player
 * count and on TShock's defaults.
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
 * Asks TShock's REST API on loopback for the online player count and names.
 * Best-effort: returns null on any failure — server still booting, REST not up,
 * wrong token, timeout — which callers treat as "unavailable", never an error.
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
    // TShock answers with status '200' (a string) in the body when the token is valid.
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

// ── Module ───────────────────────────────────────────────────────────────────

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

    // Real Docker only when enabled in config *and* the daemon answers.
    // Detected once at startup; without it the module falls back to the modelled
    // control plane, which is what tests and plain dev use.
    const useDocker = app.config.dockerEnabled && (await dockerAvailable());
    app.log.info({ useDocker }, 'services: runtime mode');

    const getRow = (id: string): ServiceRow | null =>
      (db.prepare('SELECT * FROM services WHERE id = ?').get(id) as ServiceRow | undefined) ?? null;

    const setStatus = (id: string, status: string): void => {
      db.prepare('UPDATE services SET status = ?, updated_at = ? WHERE id = ?').run(status, now(), id);
    };

    const publish = (type: string, data: unknown): void => {
      app.events.publish({ type, permission: 'services:read', data });
    };

    /**
     * The shape the UI consumes. Without Docker it's the model; with Docker it
     * overlays the container's real state, plus true CPU/RAM/disk when `live`
     * (the detail page, not the list). Instances in a transitional state show
     * the DB's state, which is the truth while no container exists yet.
     */
    const view = async (row: ServiceRow, live = false): Promise<Record<string, unknown>> => {
      const appMeta = BY_SLUG.get(row.slug);
      // "Proxied" (there's an Open through Pocketme) needs a real runtime *and*
      // the reverse-proxy integration on.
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
      // When DB and container disagree (the container died on its own, say),
      // the container wins, and we realign the DB for next time.
      if (status !== row.status) setStatus(row.id, status);
      return { ...base, status, stats };
    };

    /** Runs an instance's image (pull + run), used by install, update and
     *  repair. Recreates the container from scratch, keeping the data volume. */
    const provision = async (row: ServiceRow, version: string, hostPort: number): Promise<void> => {
      const appMeta = BY_SLUG.get(row.slug)!;
      const d = appMeta.docker!;
      const cfg = parseConfig(row.config);
      const image = `${d.image}:${version}`;
      await removeContainer(containerName(row)); // idempotent
      await pullImage(image);

      // The app's own volume, plus the folder shared with Files when the app
      // supports it and the integration is on. That folder must exist *before*
      // `docker run`: if Docker created it, it would be owned by root and the
      // non-root sidecar couldn't write to it.
      const volumes: [string, string][] = [[volumeName(row), d.volumePath]];
      if (appMeta.filesMount && isFilesShared(cfg)) {
        const share = serviceShareDir(app.config.dbPath, row.id);
        fs.mkdirSync(share, { recursive: true });
        volumes.push([share, appMeta.filesMount.containerPath]);
      }

      // See seedJellyfinBaseUrl: must run *before* the container starts, since
      // Jellyfin's first boot would otherwise write its own file without a
      // BaseUrl. Best-effort — it can't block an install that otherwise works.
      if (row.slug === 'jellyfin') {
        await seedJellyfinBaseUrl(volumeName(row), row.id).catch((err) =>
          app.log.error({ err, id: row.id }, "services: seeding Jellyfin's network.xml failed"),
        );
      }

      // Port and token for TShock's REST API (the player count). Allocated
      // lazily on the first provision that needs them, so an older instance
      // gains them on update without a separate migration.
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

      // TShock's config into the volume before boot, since it's read at start.
      // Best-effort: without it the server still plays, just without the player
      // count.
      if (row.slug === 'terraria') {
        await seedTShockFiles(volumeName(row), cfg.terraria ?? TERRARIA_DEFAULTS, cfg.restToken ?? '').catch(
          (err) => app.log.error({ err, id: row.id }, 'services: seeding TShock files failed'),
        );
      }

      // Forgejo runs behind the reverse-proxy on a per-instance sub-path.
      // ROOT_URL carries that sub-path so every generated link (assets,
      // redirects, clone URLs) comes out prefixed; the proxy strips the prefix
      // before forwarding. The port is Pocketme's, not the container's.
      const env: Record<string, string> = {
        ...(d.env ?? {}),
        GITEA__server__ROOT_URL: `http://127.0.0.1:${app.config.port}/services/${row.id}/app/`,
      };
      // Roundcube runs behind the proxy the same way but, unlike Jellyfin, has
      // a native env var for it. This one takes just the path, not a full URL.
      if (row.slug === 'roundcube') {
        env.ROUNDCUBEMAIL_REQUEST_PATH = `/services/${row.id}/app/`;
      }
      // Vaultwarden composes absolute URLs from DOMAIN, so like Forgejo's
      // ROOT_URL it carries the sub-path. With HTTPS on it points at the TLS
      // terminator, the only scheme its SDK accepts; otherwise it stays http.
      // Toggling HTTPS therefore requires repairing the app to rewrite DOMAIN.
      if (row.slug === 'vaultwarden') {
        env.DOMAIN = isHttpsEnabled(db)
          ? `https://127.0.0.1:${HTTPS_PORT}/services/${row.id}/app`
          : `http://127.0.0.1:${app.config.port}/services/${row.id}/app`;
      }
      // Terraria/TShock: WORLD_FILENAME tells it which world to load or create
      // — without it the server drops into the interactive "Choose World"
      // prompt and never serves. The -autocreate/-worldname/-difficulty flags
      // create the world the first time.
      let command: string[] | undefined;
      if (row.slug === 'terraria') {
        env.WORLD_FILENAME = TERRARIA_WORLD_FILE;
        command = terrariaWorldArgs(cfg.terraria ?? TERRARIA_DEFAULTS);
      }
      // n8n: the address the app advertises for itself follows how it's actually
      // reached, which the two network integrations decide.
      //
      // With the reverse-proxy on, N8N_PATH gives it this instance's sub-path.
      // Note what N8N_PATH does *not* do: it doesn't move where n8n serves, which
      // stays the root — it only declares the public prefix so generated asset
      // URLs come out prefixed. Hence the proxy strips the prefix here, unlike
      // the keep-prefix case. The trailing slash matters.
      //
      // Without the proxy, N8N_PATH must be left out entirely: assets would be
      // prefixed with a path that doesn't exist on the direct URL and the editor
      // wouldn't boot. Toggling either integration recreates the container, so
      // this is always recomputed.
      if (row.slug === 'n8n') {
        const lanIp = localInterfaces()[0]?.address ?? '127.0.0.1';
        // Direct access to the container: over the LAN when exposed, otherwise
        // loopback only, from the server machine itself.
        const directUrl = `http://${isPublic(cfg) ? lanIp : '127.0.0.1'}:${hostPort}/`;
        const proxyUrl = `http://127.0.0.1:${app.config.port}/services/${row.id}/app/`;
        if (isProxied(cfg)) {
          env.N8N_PATH = `/services/${row.id}/app/`;
        }
        // Base for links n8n composes itself (invites, emails). Like Forgejo's
        // ROOT_URL, the loopback host is the owner's and is cosmetic for anyone
        // connecting from another machine.
        env.N8N_EDITOR_BASE_URL = isProxied(cfg) ? proxyUrl : directUrl;
        // The webhook address is what the user copies out of the editor into
        // whatever external service will call it, so it has to be an address
        // that service can reach — which the proxy isn't, since it requires a
        // Pocketme login. With public-access on it therefore points at the LAN
        // IP; that is the reason to enable public-access for an n8n at all.
        env.WEBHOOK_URL = isPublic(cfg) || !isProxied(cfg) ? directUrl : proxyUrl;
        // Without this n8n assumes a US timezone and scheduled triggers fire at
        // the wrong hours. Also sets the container's own clock.
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (tz) {
          env.GENERIC_TIMEZONE = tz;
          env.TZ = tz;
        }
      }
      // Open WebUI: keeps everything local (only the bundled engine, no external
      // APIs) and turns telemetry off, in the offline-first spirit of the rest of
      // Pocketme. No WEBUI_URL: the app is opened at its direct address, which
      // varies per client, and infers its own URL from the Host header.
      if (row.slug === 'open-webui') {
        env.ENABLE_OPENAI_API = 'false';
        env.ANONYMIZED_TELEMETRY = 'false';
        env.DO_NOT_TRACK = 'true';
        env.SCARF_NO_ANALYTICS = 'true';
      }

      // GPU only when the app asks for it *and* the host has the toolkit;
      // dockerHasGpu() checks first, since `--gpus` would fail the run outright.
      const gpus = d.gpu && (await dockerHasGpu()) ? 'all' : undefined;

      await runContainer({
        name: containerName(row),
        image,
        ports: [[hostPort, d.port]],
        portsLoopback,
        volumes,
        // Container bind: loopback (private, proxy only) by default, or 0.0.0.0
        // when public-access is on, exposing the app on the LAN without a login.
        // Baked into the container, so changing it means recreating it.
        bindAddress: bindAddressFor(cfg),
        env,
        ...(command ? { command } : {}),
        ...(gpus ? { gpus } : {}),
      });
    };

    // Network-integration migration, once per instance: before these existed, a
    // web container was always loopback + proxy, so legacy instances are marked
    // 'reverse-proxy' to reflect the access they already had, and netMigrated so
    // this never runs again — otherwise turning the proxy off would be undone on
    // the next boot. Only for 'web' apps: a game never had implicit proxy
    // access, and adding it would make a fresh game install sprout an HTTP Open
    // button on the next restart.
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

    // Authenticated reverse-proxy: the way in to a private container. Maps an
    // instance to its loopback port, returning null (a 404 at the proxy) with no
    // Docker, no container, or the reverse-proxy integration off.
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

    // The store catalogue: official apps, categories and featured entries.
    // Static — it never touches the DB, but still requires services:read like
    // the rest of the module.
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

    // Installed instances, with real state from inspection but no live metrics
    // — those are detail-page only, since `docker stats` is too slow for a list.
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
        return view(row, true); // live: real CPU/RAM/disk metrics
      },
    );

    // Install: creates the instance and provisions the container. With Docker
    // the image pull can be slow, so this answers immediately as 'installing'
    // and provisions in the background, with the UI polling for progress.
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
            // Initial config for a game server. Partial: the wizard sends only
            // what was touched, the rest comes from the defaults.
            terraria: terrariaConfigSchema.partial().optional(),
          }),
        },
        preHandler: requirePermission('services:write'),
      },
      async (req, reply) => {
        const appMeta = BY_SLUG.get(req.body.slug);
        if (!appMeta) return reply.code(404).send({ error: 'App not in catalog' });
        // Singleton app (the norm for self-hosted): one instance per server.
        // `!= null`, not `!== undefined`: the sidecar's bun:sqlite returns null
        // from a .get() with no row, so `!== undefined` would always say "exists".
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
        // Game server config (only Terraria supports it): defaults plus whatever
        // the wizard sent. Materialised into the volume by provision().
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
          // Fire-and-forget: pull the image, start the container, then mark it
          // running or error. The UI sits on 'installing' and polls.
          void (async () => {
            try {
              await provision(created, appMeta.version, hostPort);
              setStatus(id, 'running');
            } catch (err) {
              app.log.error({ err, id }, 'services: install failed');
              setStatus(id, 'error');
            }
            publish('services.changed', await view(getRow(id)!));
          })();
        }
        return reply.code(201).send(data);
      },
    );

    // Start/stop/restart/update. With Docker these act on the real container:
    // start, stop and restart are synchronous, while update pulls in the
    // background and shows 'updating' meanwhile.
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
                app.log.error({ err, id: row.id }, 'services: update failed');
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
          // Recreate the container at the *same* version, keeping the data
          // volume — for a container that broke (lost network or port) or was
          // removed from outside. Unlike 'start' it always recreates, even if a
          // broken container still exists; unlike 'update' it doesn't change
          // version. provision removes only the container, never the volume, so
          // the app's setup survives.
          if (real) {
            setStatus(row.id, 'updating');
            const cfg = parseConfig(row.config);
            const hostPort = cfg.hostPort ?? appMeta!.docker!.port;
            void (async () => {
              try {
                await provision(row, row.version, hostPort);
                setStatus(row.id, 'running');
              } catch (err) {
                app.log.error({ err, id: row.id }, 'services: repair failed');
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
            // Self-healing: if the container no longer exists (removed
            // externally, pruned, disk recreated), `docker start` would fail on
            // nothing and Start would appear to do nothing, leaving the app
            // stuck as 'stopped'. So recreate it instead, on the same volume,
            // port and URL.
            const cn = containerName(row);
            const ins = await inspectContainer(cn);
            if (!ins.exists) {
              const cfg = parseConfig(row.config);
              const hostPort = cfg.hostPort ?? appMeta!.docker!.port;
              await provision(row, row.version, hostPort).catch((err) =>
                app.log.error({ err, id: row.id }, 'services: recreate on start failed'),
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

    // Toggle an instance's integrations. Only the network ones have an effect
    // today; all are stored. Changing public-access recreates the container,
    // since the bind address is baked in, preserving the volume and restoring
    // the previous running/stopped state. Changing the reverse-proxy is usually
    // immediate (the proxy reads config per request) except for apps with
    // envFollowsProxy, whose env changes with it.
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

        // Recreate the container when something baked into it changes: the bind
        // address (public-access, 0.0.0.0 ↔ 127.0.0.1), the shared folder mount
        // (files, only when the app has filesMount) or, for apps that declare
        // it, the env that follows the reverse-proxy. Only when a real
        // existir container real.
        const bindChanged = wasPublic !== isPublic(cfg);
        const mountChanged = !!appMeta?.filesMount && wasShared !== isFilesShared(cfg);
        const proxyEnvChanged = !!appMeta?.envFollowsProxy && wasProxied !== isProxied(cfg);
        if (real && (bindChanged || mountChanged || proxyEnvChanged) && !isTransitional(row.status)) {
          const cn = containerName(row);
          const ins = await inspectContainer(cn);
          if (ins.exists) {
            const fresh = getRow(row.id)!; // config already updated -> new bind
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

    // A game server's settings. Stores the config in the DB (the source of
    // truth), materialises it into the volume and restarts the container so the
    // server re-reads it. Live settings apply at once; creation-only ones only
    // on a new world — see reset-world. Without Docker it is merely stored, and
    // applies once there is a real runtime.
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
        // The body is a complete config (the schema requires every field and the
        // UI always sends the whole set), so this replaces rather than merges —
        // fillTerraria only normalises the `T | undefined` the route infers.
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
              app.log.error({ err, id: row.id }, 'services: reseeding the TShock files failed'),
            );
            // Restart so TShock re-reads its config, which it only loads at
            // boot. The live settings (max players, password, motd) apply at
            // once; world size, difficulty and name need a new world, and those
            // are baked into the container's flags.
            if (ins.running)
              await restartContainer(cn).catch((err) =>
                app.log.error({ err, id: row.id }, 'services: restart after reconfig failed'),
              );
          }
        }

        const data = await view(getRow(row.id)!);
        publish('services.changed', data);
        return data;
      },
    );

    // Create a new world — deletes the current one (destructive, hence
    // services:manage, like uninstall) and provisions again, so the container
    // is recreated with the current world flags (size, difficulty and name are
    // baked into the CMD) and -autocreate generates a fresh world. The
    // container is removed BEFORE
    // deleting the world — a running server holds it in memory and rewrites it on exit.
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
          await removeContainer(containerName(row)); // stop + remove: releases the world
          await resetTerrariaWorld(volumeName(row)).catch((err) =>
            app.log.error({ err, id: row.id }, 'services: world reset failed'),
          );
          try {
            await provision(row, row.version, hostPort);
            setStatus(row.id, 'running');
          } catch (err) {
            app.log.error({ err, id: row.id }, 'services: recreate after reset failed');
            setStatus(row.id, 'error');
          }
        }

        const data = await view(getRow(row.id)!);
        publish('services.changed', data);
        return data;
      },
    );

    // Online players on a game server. Reads TShock's REST API over loopback;
    // best-effort — `available:false` when there's no Docker, the server is
    // stopped, the REST API isn't up yet, or the instance predates it
    // (no restPort/restToken, not yet updated to TShock). `max` always comes
    // from the config, so the UI can show "— / 8" even with no live count.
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

    // Removing an app is destructive and structural: services:manage, like
    // deleting a chat channel requires chat:manage. Removes the container AND
    // the volume, and the frontend warns that the instance's data goes with it.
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
        // The folder shared with Files lives in data/services/<id> and counts
        // towards the quota; uninstalling takes it too, like the volume.
        fs.rmSync(serviceShareDir(app.config.dbPath, row.id), { recursive: true, force: true });
        db.prepare('DELETE FROM services WHERE id = ?').run(row.id);
        publish('services.uninstalled', { id: row.id, name: row.name });
        return reply.code(204).send();
      },
    );

    // Advanced runtime: a read-only picture of the infrastructure. With Docker
    // it reflects real state from inspection; gated on services:manage.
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
