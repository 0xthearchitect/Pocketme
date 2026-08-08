import {
  Activity,
  ArrowLeft,
  Bot,
  Boxes,
  Check,
  Cloud,
  Clapperboard,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Gamepad2,
  Globe,
  House,
  Image as ImageIcon,
  type LucideIcon,
  Mail,
  Play,
  RotateCw,
  Search,
  ShieldCheck,
  Square,
  Star,
  Terminal,
  Trash2,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  api,
  can,
  serviceConnectAddress,
  serviceDirectUrl,
  serviceProxyUrl,
  serviceSecureUrl,
  type Me,
} from '../api';
import { AppLogo } from '../appLogos';
import {
  difficultyLabel,
  TERRARIA_DEFAULTS,
  TerrariaFields,
  type TerrariaConfig,
  worldSizeLabel,
} from '../game/terraria';
import { openExternal } from '../desktop/tauri';
import { formatBytes } from '../format';
import { DeskCard } from '../shell/desk/DeskCard';

/**
 * Services — o centro de aplicações do Pocketme. Uma App Store para o servidor:
 * instalar uma app é tão simples como no telemóvel; o Docker/volumes/networks
 * ficam escondidos. Só quem gere (services:manage) vê o Runtime avançado.
 *
 * Vista larga com abas, no espírito da SecurityView. O detalhe de uma app e o
 * assistente de instalação abrem como camadas por cima do painel — ver
 * styles/services.css.
 */

// ── Tipos (espelham present() em server/src/modules/services.ts) ─────────────

interface Stats {
  /** Segundos desde que a instância arrancou; 0 se parada. */
  uptime: number;
  /** Métricas reais do container Docker; null/ausente sem motor real. */
  cpu?: number | null;
  ram?: number | null;
  storage?: number | null;
}
interface Installed {
  id: string;
  slug: string;
  name: string;
  icon: string;
  category: string;
  tagline: string;
  author: string;
  license: string;
  website: string | null;
  /** Caminho do reverse-proxy autenticado (`/services/<id>/app/`); null sem container. */
  openPath: string | null;
  /** 'web' = app HTTP (botão Open pelo proxy); 'game' = servidor TCP alcançável
   *  por endereço host:porta direto (Terraria). Ver o campo `network` no servidor. */
  network: 'web' | 'game';
  /** Web app que se abre pelo URL direto (http://host:porta), não pelo proxy —
   *  serve os assets na raiz e não corre em sub-path (Open WebUI). O Open usa
   *  serviceDirectUrl e o toggle reverse-proxy fica escondido. */
  directAccess: boolean;
  /** A app exige HTTPS (Vaultwarden) — o Open abre numa janela segura da app e
   *  só está disponível com o HTTPS ligado nas Definições. */
  requiresHttps: boolean;
  /** Alcançável pelo proxy autenticado do Pocketme (integração reverse-proxy). */
  reverseProxy: boolean;
  /** Exposto diretamente na LAN (0.0.0.0), sem login (integração public-access). */
  publicAccess: boolean;
  /** A app suporta uma pasta partilhada com o Files (declara filesMount). */
  supportsFilesShare: boolean;
  /** A pasta partilhada com o Files está ligada nesta instância. */
  filesShare: boolean;
  port: number | null;
  status: 'running' | 'stopped' | 'installing' | 'updating' | 'error';
  version: string;
  latestVersion: string;
  updateAvailable: boolean;
  changelog: string | null;
  favorite: boolean;
  integrations: string[];
  /** Config do servidor de jogo (Terraria); null nas apps que não são de jogo. */
  terraria: TerrariaConfig | null;
  addsPage: { label: string; icon: string } | null;
  installedAt: string;
  stats: Stats;
}
interface CatalogApp {
  slug: string;
  name: string;
  icon: string;
  category: string;
  tagline: string;
  description: string;
  author: string;
  license: string;
  version: string;
  website?: string;
  featured?: boolean;
  /** 'game' = servidor TCP (Terraria): o wizard ganha um passo de config do mundo. */
  network?: 'web' | 'game';
  port?: number;
  singleton?: boolean;
  tags: string[];
  integrations: string[];
  addsPage?: { label: string; icon: string };
  changelog?: string;
}
interface Category {
  id: string;
  label: string;
  icon: string;
}
interface Catalog {
  featured: CatalogApp[];
  categories: Category[];
  apps: CatalogApp[];
}
interface Runtime {
  containers: { id: string; name: string; image: string; status: string }[];
  images: { ref: string }[];
  volumes: { name: string; service: string }[];
  networks: { name: string; driver: string; services: number }[];
}

type Tab = 'store' | 'installed' | 'updates' | 'categories' | 'runtime';

/** Estado do HTTPS local (GET /system) — para o Open das apps que o exigem. */
interface HttpsInfo {
  enabled: boolean;
  port: number;
}

// Só as integrações reais — cada uma tem efeito de verdade no código (ver o
// comentário de INTEGRATIONS_ALL no servidor). As decorativas (AI, Search,
// Backups, Notifications, Mobile) foram removidas: eram checkboxes sem
// nenhum código a lê-los.
const INTEGRATION_LABELS: Record<string, string> = {
  files: 'Files',
  dashboard: 'Dashboard',
  'reverse-proxy': 'Reverse Proxy',
  'public-access': 'Public Access',
};

// ── Ícones de categoria (sem emojis — ícones lucide) ──────────────────────────

/** Ícone de cada categoria (lucide). Fallback: Boxes. */
const CATEGORY_ICONS: Record<string, LucideIcon> = {
  ai: Bot,
  development: Code2,
  productivity: Mail,
  photos: ImageIcon,
  media: Clapperboard,
  games: Gamepad2,
  security: ShieldCheck,
  networking: Globe,
  'smart-home': House,
  documents: FileText,
  monitoring: Activity,
  automation: Workflow,
  cloud: Cloud,
  utilities: Wrench,
};

function CategoryIcon({ id, size = 16 }: { id: string; size?: number }): JSX.Element {
  const Icon = CATEGORY_ICONS[id] ?? Boxes;
  return <Icon size={size} aria-hidden />;
}

// ── Vista raiz ───────────────────────────────────────────────────────────────

export function ServicesView({ focusId }: { focusId?: string } = {}): JSX.Element {
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<Tab>('store');
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [installed, setInstalled] = useState<Installed[]>([]);
  // HTTPS local (para apps como o Vaultwarden que o exigem) — de GET /system.
  const [https, setHttps] = useState<HttpsInfo>({ enabled: false, port: 8723 });
  const [query, setQuery] = useState('');
  const [storeCategory, setStoreCategory] = useState<string | null>(null);
  const [error, setError] = useState('');

  // Camadas por cima: detalhe de uma instância, detalhe da loja, wizard.
  const [openInstalledId, setOpenInstalledId] = useState<string | null>(null);
  const [openStoreSlug, setOpenStoreSlug] = useState<string | null>(null);
  const [wizardApp, setWizardApp] = useState<CatalogApp | null>(null);

  const canWrite = me ? can(me, 'services:write') : false;
  const canManage = me ? can(me, 'services:manage') : false;

  const loadInstalled = async (): Promise<void> => {
    setInstalled(await api<Installed[]>('GET', '/services'));
  };

  useEffect(() => {
    Promise.all([
      api<Me>('GET', '/auth/me'),
      api<Catalog>('GET', '/services/catalog'),
      api<Installed[]>('GET', '/services'),
      api<{ network: { httpsEnabled: boolean; httpsPort: number } }>('GET', '/system'),
    ])
      .then(([m, c, inst, sys]) => {
        setMe(m);
        setCatalog(c);
        setInstalled(inst);
        setHttps({ enabled: sys.network.httpsEnabled, port: sys.network.httpsPort });
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  // Aberto a partir de fora (Dashboard, acordeão da sidebar). Um focusId
  // 'store:<slug>' abre a ficha da loja (para instalar); qualquer outro é o id
  // de uma instância instalada e abre a ficha dela.
  useEffect(() => {
    if (!focusId) return;
    if (focusId.startsWith('store:')) {
      setOpenStoreSlug(focusId.slice('store:'.length));
      setTab('store');
    } else {
      setOpenInstalledId(focusId);
    }
  }, [focusId]);

  // Enquanto algo está a instalar/atualizar (container a provisionar em segundo
  // plano no servidor), refresca a lista para a UI passar de installing→running
  // sozinha, sem o utilizador ter de reabrir.
  useEffect(() => {
    const transitional = installed.some((s) => s.status === 'installing' || s.status === 'updating');
    if (!transitional) return;
    const t = window.setInterval(() => void loadInstalled(), 2500);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [installed]);

  const installedBySlug = useMemo(() => {
    const map = new Map<string, Installed[]>();
    for (const s of installed) {
      const list = map.get(s.slug) ?? [];
      list.push(s);
      map.set(s.slug, list);
    }
    return map;
  }, [installed]);

  const updates = installed.filter((s) => s.updateAvailable);

  const openStoreCategory = (id: string): void => {
    setStoreCategory(id);
    setQuery('');
    setTab('store');
  };

  const TABS: { key: Tab; label: string; show: boolean }[] = [
    { key: 'store', label: 'Store', show: true },
    { key: 'installed', label: `Installed${installed.length ? ` · ${installed.length}` : ''}`, show: true },
    { key: 'updates', label: `Updates${updates.length ? ` · ${updates.length}` : ''}`, show: true },
    { key: 'categories', label: 'Categories', show: true },
    { key: 'runtime', label: 'Runtime', show: canManage },
  ];

  if (error) return <p className="error-text" role="alert">{error}</p>;
  if (!catalog || !me) return <p className="empty-state">Loading store…</p>;

  return (
    <div className="svc">
      <div className="svc-tabbar">
        <div className="svc-tabs" role="tablist">
          {TABS.filter((t) => t.show).map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={`btn ${tab === t.key ? '' : 'ghost'}`}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>
        {(tab === 'store' || tab === 'categories') && (
          <label className="svc-search">
            <Search size={15} aria-hidden />
            <input
              className="input"
              placeholder="Search apps…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (e.target.value) {
                  setStoreCategory(null);
                  setTab('store');
                }
              }}
            />
          </label>
        )}
      </div>

      <div className="svc-scroll">
        {tab === 'store' && (
          <StoreTab
            catalog={catalog}
            query={query}
            category={storeCategory}
            installedBySlug={installedBySlug}
            onClearCategory={() => setStoreCategory(null)}
            onOpenApp={(slug) => {
              // App já instalada abre a instância (Open/Manage), não a ficha de
              // instalação — não se instala a mesma app duas vezes.
              const inst = installedBySlug.get(slug)?.[0];
              if (inst) setOpenInstalledId(inst.id);
              else setOpenStoreSlug(slug);
            }}
            onPickCategory={openStoreCategory}
          />
        )}
        {tab === 'installed' && (
          <InstalledTab
            installed={installed}
            canWrite={canWrite}
            https={https}
            onOpen={(id) => setOpenInstalledId(id)}
            onGotoStore={() => setTab('store')}
            onChanged={loadInstalled}
          />
        )}
        {tab === 'updates' && (
          <UpdatesTab updates={updates} canWrite={canWrite} onChanged={loadInstalled} />
        )}
        {tab === 'categories' && (
          <CategoriesTab
            categories={catalog.categories}
            apps={catalog.apps}
            onPick={openStoreCategory}
          />
        )}
        {tab === 'runtime' && canManage && <RuntimeTab />}
      </div>

      {openInstalledId && (
        <ServiceDetail
          id={openInstalledId}
          canWrite={canWrite}
          canManage={canManage}
          https={https}
          onClose={() => setOpenInstalledId(null)}
          onChanged={loadInstalled}
          onUninstalled={() => {
            setOpenInstalledId(null);
            void loadInstalled();
          }}
        />
      )}

      {openStoreSlug && (
        <StoreDetail
          app={catalog.apps.find((a) => a.slug === openStoreSlug)!}
          instances={installedBySlug.get(openStoreSlug) ?? []}
          canWrite={canWrite}
          onClose={() => setOpenStoreSlug(null)}
          onInstall={(app) => {
            setOpenStoreSlug(null);
            setWizardApp(app);
          }}
          onOpenInstance={(id) => {
            setOpenStoreSlug(null);
            setOpenInstalledId(id);
          }}
        />
      )}

      {wizardApp && (
        <InstallWizard
          app={wizardApp}
          onClose={() => setWizardApp(null)}
          onInstalled={(created) => {
            setWizardApp(null);
            void loadInstalled().then(() => {
              setTab('installed');
              setOpenInstalledId(created.id);
            });
          }}
        />
      )}
    </div>
  );
}

// ── Store ────────────────────────────────────────────────────────────────────

function StoreTab({
  catalog,
  query,
  category,
  installedBySlug,
  onClearCategory,
  onOpenApp,
  onPickCategory,
}: {
  catalog: Catalog;
  query: string;
  category: string | null;
  installedBySlug: Map<string, Installed[]>;
  onClearCategory: () => void;
  onOpenApp: (slug: string) => void;
  onPickCategory: (id: string) => void;
}): JSX.Element {
  const q = query.trim().toLowerCase();
  const matches = (a: CatalogApp): boolean =>
    !q ||
    a.name.toLowerCase().includes(q) ||
    a.tagline.toLowerCase().includes(q) ||
    a.author.toLowerCase().includes(q) ||
    a.category.includes(q) ||
    a.tags.some((t) => t.includes(q));

  const card = (a: CatalogApp): JSX.Element => (
    <AppCard key={a.slug} app={a} installedCount={installedBySlug.get(a.slug)?.length ?? 0} onClick={() => onOpenApp(a.slug)} />
  );

  // Pesquisa: uma grelha só, sem destaques nem secções.
  if (q) {
    const results = catalog.apps.filter(matches);
    return (
      <div>
        <h3 className="svc-h">{results.length} result{results.length === 1 ? '' : 's'}</h3>
        {results.length === 0 ? (
          <p className="empty-state">No results found for "{query}".</p>
        ) : (
          <div className="svc-grid">{results.map(card)}</div>
        )}
      </div>
    );
  }

  // Filtrada por categoria.
  if (category) {
    const cat = catalog.categories.find((c) => c.id === category);
    const apps = catalog.apps.filter((a) => a.category === category);
    return (
      <div>
        <div className="svc-cat-head">
          <button type="button" className="btn ghost" onClick={onClearCategory}>
            <ArrowLeft size={15} aria-hidden /> Store
          </button>
          <h3 className="svc-h svc-h-icon">{cat ? <><CategoryIcon id={cat.id} /> {cat.label}</> : category}</h3>
        </div>
        <div className="svc-grid">{apps.map(card)}</div>
      </div>
    );
  }

  // Vista principal: destaques + secções por categoria.
  return (
    <div className="svc-store">
      <section>
        <h3 className="svc-h">Featured</h3>
        <div className="svc-grid featured">{catalog.featured.map(card)}</div>
      </section>
      {catalog.categories.map((cat) => {
        const apps = catalog.apps.filter((a) => a.category === cat.id);
        if (apps.length === 0) return null;
        return (
          <section key={cat.id}>
            <div className="svc-section-head">
              <h3 className="svc-h svc-h-icon"><CategoryIcon id={cat.id} /> {cat.label}</h3>
              {apps.length > 4 && (
                <button type="button" className="btn ghost sm" onClick={() => onPickCategory(cat.id)}>
                  View all ({apps.length})
                </button>
              )}
            </div>
            <div className="svc-grid">{apps.slice(0, 4).map(card)}</div>
          </section>
        );
      })}
    </div>
  );
}

function AppCard({
  app,
  installedCount,
  onClick,
}: {
  app: CatalogApp;
  installedCount: number;
  onClick: () => void;
}): JSX.Element {
  return (
    <button type="button" className="svc-app-card" onClick={onClick}>
      <AppLogo slug={app.slug} name={app.name} />
      <span className="svc-app-body">
        <span className="svc-app-name">
          {app.name}
          {installedCount > 0 && <span className="badge ok">installed</span>}
        </span>
        <span className="svc-app-tagline">{app.tagline}</span>
      </span>
    </button>
  );
}

// ── Installed ────────────────────────────────────────────────────────────────

/**
 * Como abrir uma app do Services, sempre no browser do sistema. Normal (web) →
 * URL http do proxy autenticado. Exige HTTPS (Vaultwarden) → URL https do
 * terminador TLS local (o browser mostra o aviso do certificado auto-assinado
 * uma vez — é localhost/a máquina do dono), mas só com o HTTPS ligado nas
 * Definições; desligado devolve `needsHttps` para a UI mostrar a dica em vez do
 * botão Open. (O vault do Bitwarden é uma SPA pesada que o webview embebido
 * WebKitGTK não renderiza de forma fiável — o Chrome/Blink abre-a bem.)
 */
function openHandler(
  svc: Pick<Installed, 'openPath' | 'name' | 'requiresHttps' | 'directAccess' | 'port'>,
  https: HttpsInfo,
): { run: () => void; needsHttps: false } | { run: null; needsHttps: true } {
  if (svc.requiresHttps) {
    if (!https.enabled) return { run: null, needsHttps: true };
    const secure = serviceSecureUrl(svc.openPath, https.port);
    return {
      run: () => {
        if (secure) void openExternal(secure);
      },
      needsHttps: false,
    };
  }
  // Acesso direto (Open WebUI): abre o URL da própria app (loopback na máquina
  // do servidor, LAN com public-access), não o proxy. Login é o da app.
  if (svc.directAccess) {
    const direct = serviceDirectUrl(svc.port);
    return {
      run: () => {
        if (direct) void openExternal(direct);
      },
      needsHttps: false,
    };
  }
  const url = serviceProxyUrl(svc.openPath);
  return {
    run: () => {
      if (url) void openExternal(url);
    },
    needsHttps: false,
  };
}

function InstalledTab({
  installed,
  canWrite,
  https,
  onOpen,
  onGotoStore,
  onChanged,
}: {
  installed: Installed[];
  canWrite: boolean;
  https: HttpsInfo;
  onOpen: (id: string) => void;
  onGotoStore: () => void;
  onChanged: () => Promise<void>;
}): JSX.Element {
  if (installed.length === 0) {
    return (
      <div className="empty-state svc-empty">
        <Boxes size={32} aria-hidden />
        <p>You haven't installed any apps yet.</p>
        <button type="button" className="btn primary" onClick={onGotoStore}>Go to Store</button>
      </div>
    );
  }
  return (
    <div className="svc-grid installed">
      {installed.map((s) => (
        <InstalledCard key={s.id} svc={s} canWrite={canWrite} https={https} onOpen={() => onOpen(s.id)} onChanged={onChanged} />
      ))}
    </div>
  );
}

function InstalledCard({
  svc,
  canWrite,
  https,
  onOpen,
  onChanged,
}: {
  svc: Installed;
  canWrite: boolean;
  https: HttpsInfo;
  onOpen: () => void;
  onChanged: () => Promise<void>;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  const running = svc.status === 'running';
  const transitional = svc.status === 'installing' || svc.status === 'updating';
  // Apps que exigem HTTPS (Vaultwarden): o Open abre numa janela segura da app
  // pelo terminador TLS local, e só existe com o HTTPS ligado nas Definições.
  const secureOpen = openHandler(svc, https);
  // Serviço de jogo: em vez do Open HTTP, o que interessa é o endereço TCP para
  // colar no cliente — só quando corre E está exposto na LAN (public-access).
  const connectAddr = svc.network === 'game' && running && svc.publicAccess ? serviceConnectAddress(svc.port) : null;

  const act = async (action: 'start' | 'stop' | 'restart' | 'update' | 'repair'): Promise<void> => {
    setBusy(true);
    try {
      await api('POST', `/services/${svc.id}/action`, { action });
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="svc-inst">
      <button type="button" className="svc-inst-head" onClick={onOpen}>
        <AppLogo slug={svc.slug} name={svc.name} size="lg" />
        <span className="svc-inst-id">
          <span className="svc-app-name">{svc.name}{svc.favorite && <Star size={13} className="svc-fav" aria-hidden />}</span>
          <StatusPill status={svc.status} />
        </span>
      </button>

      <div className="svc-inst-stats">
        <Stat label="Version" value={svc.version} />
        <Stat label="Uptime" value={running ? formatUptime(svc.stats.uptime) : '—'} />
      </div>

      {transitional && (
        <p className="svc-provisioning sm">
          <span className="svc-spinner" aria-hidden />
          {svc.status === 'installing' ? 'Installing…' : 'Updating…'}
        </p>
      )}
      {!transitional && svc.updateAvailable && (
        <p className="svc-update-note">Update available → {svc.latestVersion}</p>
      )}

      <div className="svc-inst-actions">
        {(svc.openPath || svc.directAccess) && svc.network !== 'game' && !secureOpen.needsHttps && (
          <button
            type="button"
            className="btn sm primary"
            disabled={!running}
            title={
              !running
                ? 'Start the app to open it'
                : svc.directAccess
                  ? 'Open the app (its own login; enable Public Access to reach it from other devices)'
                  : 'Open the app (protected — through Pocketme)'
            }
            onClick={() => secureOpen.run?.()}
          >
            <ExternalLink size={13} aria-hidden /> Open
          </button>
        )}
        {svc.network !== 'game' && secureOpen.needsHttps && (
          <span className="svc-https-hint" title="This app needs HTTPS. Turn it on in Settings.">
            <ShieldCheck size={13} aria-hidden /> Enable HTTPS in Settings
          </span>
        )}
        {connectAddr && (
          <button
            type="button"
            className="btn sm primary"
            title={`Copy the connection address (${connectAddr}) — paste it in the game`}
            onClick={() => void navigator.clipboard?.writeText(connectAddr)}
          >
            <Copy size={13} aria-hidden /> Copy IP
          </button>
        )}
        {canWrite &&
          (running ? (
            <button type="button" className="btn sm" disabled={busy || transitional} onClick={() => void act('stop')}>
              <Square size={13} aria-hidden /> Stop
            </button>
          ) : (
            <button type="button" className="btn sm" disabled={busy || transitional} onClick={() => void act('start')}>
              <Play size={13} aria-hidden /> Start
            </button>
          ))}
        {canWrite && (
          <button type="button" className="btn sm ghost" disabled={busy || transitional} onClick={() => void act('restart')}>
            <RotateCw size={13} aria-hidden /> Restart
          </button>
        )}
        {canWrite && svc.status === 'error' && (
          <button
            type="button"
            className="btn sm ghost"
            disabled={busy}
            title="Recreate the container at the same version, keeping your data"
            onClick={() => void act('repair')}
          >
            <Wrench size={13} aria-hidden /> Repair
          </button>
        )}
        {canWrite && !transitional && svc.updateAvailable && (
          <button type="button" className="btn sm primary" disabled={busy} onClick={() => void act('update')}>
            <Download size={13} aria-hidden /> Update
          </button>
        )}
      </div>
    </section>
  );
}

// ── Updates ──────────────────────────────────────────────────────────────────

function UpdatesTab({
  updates,
  canWrite,
  onChanged,
}: {
  updates: Installed[];
  canWrite: boolean;
  onChanged: () => Promise<void>;
}): JSX.Element {
  const [busy, setBusy] = useState<string | null>(null);

  const update = async (id: string): Promise<void> => {
    setBusy(id);
    try {
      await api('POST', `/services/${id}/action`, { action: 'update' });
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const updateAll = async (): Promise<void> => {
    setBusy('all');
    try {
      for (const s of updates) await api('POST', `/services/${s.id}/action`, { action: 'update' });
      await onChanged();
    } finally {
      setBusy(null);
    }
  };

  if (updates.length === 0) {
    return (
      <div className="empty-state svc-empty">
        <Download size={32} aria-hidden />
        <p>Everything is up to date.</p>
      </div>
    );
  }

  return (
    <div>
      <div className="svc-section-head">
        <h3 className="svc-h">{updates.length} update{updates.length === 1 ? '' : 's'} available</h3>
        {canWrite && (
          <button type="button" className="btn primary sm" disabled={busy !== null} onClick={() => void updateAll()}>
            Update All
          </button>
        )}
      </div>
      <div className="svc-updates">
        {updates.map((s) => (
          <section key={s.id} className="svc-update-row">
            <AppLogo slug={s.slug} name={s.name} />
            <div className="svc-update-body">
              <span className="svc-app-name">{s.name}</span>
              <span className="svc-update-ver">
                <span className="svc-ver-old">{s.version}</span> → <span className="svc-ver-new">{s.latestVersion}</span>
              </span>
              {s.changelog && <p className="svc-changelog">{s.changelog}</p>}
            </div>
            {canWrite && (
              <button type="button" className="btn sm primary" disabled={busy !== null} onClick={() => void update(s.id)}>
                {busy === s.id ? 'Updating…' : 'Update'}
              </button>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

// ── Categories ───────────────────────────────────────────────────────────────

function CategoriesTab({
  categories,
  apps,
  onPick,
}: {
  categories: Category[];
  apps: CatalogApp[];
  onPick: (id: string) => void;
}): JSX.Element {
  const countBy = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of apps) map.set(a.category, (map.get(a.category) ?? 0) + 1);
    return map;
  }, [apps]);

  return (
    <div className="svc-cats">
      {categories.map((c) => (
        <button key={c.id} type="button" className="svc-cat" onClick={() => onPick(c.id)}>
          <span className="svc-cat-icon" aria-hidden><CategoryIcon id={c.id} size={24} /></span>
          <span className="svc-cat-label">{c.label}</span>
          <span className="svc-cat-count">{countBy.get(c.id) ?? 0} apps</span>
        </button>
      ))}
    </div>
  );
}

// ── Runtime (avançado) ───────────────────────────────────────────────────────

function RuntimeTab(): JSX.Element {
  const [rt, setRt] = useState<Runtime | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api<Runtime>('GET', '/services/runtime').then(setRt).catch((e) => setError((e as Error).message));
  }, []);

  if (error) return <p className="error-text" role="alert">{error}</p>;
  if (!rt) return <p className="empty-state">Loading…</p>;

  return (
    <div className="svc-runtime">
      <p className="svc-runtime-note">
        <Terminal size={14} aria-hidden /> Advanced area — a snapshot of the infrastructure underneath the apps. Read-only.
      </p>
      <DeskCard title="Containers" className="desk-card-full">
        <table className="table">
          <thead><tr><th>Name</th><th>Image</th><th>Status</th></tr></thead>
          <tbody>
            {rt.containers.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td>
                <td style={{ color: 'var(--text-dim)' }}>{c.image}</td>
                <td><span className={`badge ${c.status === 'Up' ? 'ok' : ''}`}>{c.status}</span></td>
              </tr>
            ))}
            {rt.containers.length === 0 && <tr><td colSpan={3}><span className="empty-state">No containers.</span></td></tr>}
          </tbody>
        </table>
      </DeskCard>
      <div className="svc-runtime-grid">
        <DeskCard title="Images">
          {rt.images.length === 0 ? <p className="empty-state">—</p> : rt.images.map((i) => (
            <div key={i.ref} className="svc-rt-line">{i.ref}</div>
          ))}
        </DeskCard>
        <DeskCard title="Volumes">
          {rt.volumes.length === 0 ? <p className="empty-state">—</p> : rt.volumes.map((v) => (
            <div key={v.name} className="svc-rt-line">{v.name}<span style={{ color: 'var(--text-dim)' }}> · {v.service}</span></div>
          ))}
        </DeskCard>
        <DeskCard title="Networks">
          {rt.networks.map((n) => (
            <div key={n.name} className="svc-rt-line">{n.name}<span style={{ color: 'var(--text-dim)' }}> · {n.driver} · {n.services} services</span></div>
          ))}
        </DeskCard>
      </div>
    </div>
  );
}

// ── Detalhe de uma instância instalada ───────────────────────────────────────

function ServiceDetail({
  id,
  canWrite,
  canManage,
  https,
  onClose,
  onChanged,
  onUninstalled,
}: {
  id: string;
  canWrite: boolean;
  canManage: boolean;
  https: HttpsInfo;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onUninstalled: () => void;
}): JSX.Element {
  const [svc, setSvc] = useState<Installed | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = async (): Promise<void> => {
    setSvc(await api<Installed>('GET', `/services/${id}`));
  };
  useEffect(() => {
    load().catch((e) => setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Enquanto o container provisiona (installing/updating), refresca até estabilizar.
  const transitional = svc?.status === 'installing' || svc?.status === 'updating';
  useEffect(() => {
    if (!transitional) return;
    const t = window.setInterval(() => {
      void load();
      void onChanged();
    }, 2500);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transitional]);

  const act = async (action: 'start' | 'stop' | 'restart' | 'update' | 'repair'): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await api('POST', `/services/${id}/action`, { action });
      await Promise.all([load(), onChanged()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const toggleFav = async (): Promise<void> => {
    if (!svc) return;
    await api('PATCH', `/services/${id}/favorite`, { favorite: !svc.favorite });
    await Promise.all([load(), onChanged()]);
  };
  // Alternar uma integração de rede. Ligar o public-access expõe a app sem
  // login, por isso pede confirmação; desligar o reverse-proxy corta o Open,
  // por isso avisa também. Recriar o container (public-access) pode demorar um
  // instante — daí o busy.
  const toggleIntegration = async (key: 'reverse-proxy' | 'public-access' | 'files'): Promise<void> => {
    if (!svc) return;
    const turningOn = !svc.integrations.includes(key);
    if (key === 'public-access' && turningOn) {
      if (!confirm(
        `Expose "${svc.name}" directly on the network?\n\n` +
          'Anyone who can reach this computer\'s IP and port will open the app WITHOUT signing in to Pocketme. ' +
          'Only do this if the app has its own login or is meant to be public.',
      )) return;
    }
    if (key === 'reverse-proxy' && !turningOn) {
      if (!confirm(
        `Stop serving "${svc.name}" through Pocketme?\n\n` +
          'The "Open" button will stop working. The app will only be reachable if Public Access is on, ' +
          'or directly from this computer.',
      )) return;
    }
    const next = turningOn
      ? [...svc.integrations, key]
      : svc.integrations.filter((k) => k !== key);
    setBusy(true);
    setError('');
    try {
      await api('PATCH', `/services/${id}/integrations`, { integrations: next });
      await Promise.all([load(), onChanged()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const uninstall = async (): Promise<void> => {
    if (!svc) return;
    if (!confirm(`Uninstall "${svc.name}"? This instance's data will be removed.`)) return;
    setBusy(true);
    try {
      await api('DELETE', `/services/${id}`);
      onUninstalled();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const running = svc ? svc.status === 'running' || svc.status === 'updating' : false;
  const url = serviceProxyUrl(svc?.openPath ?? null);
  const directUrl = svc?.publicAccess ? serviceDirectUrl(svc.port) : null;
  // Serviço de jogo (Terraria): TCP, não HTTP. Sem "Open" de browser — mostra-se
  // um endereço host:porta para o cliente do jogo. Só faz sentido com o servidor
  // a correr E exposto na LAN (public-access).
  const isGame = svc?.network === 'game';
  const connectAddr = svc && isGame && running && svc.publicAccess ? serviceConnectAddress(svc.port) : null;
  // Apps que exigem HTTPS (Vaultwarden): janela segura da app, só com o HTTPS
  // ligado nas Definições; senão a UI mostra a dica em vez do Open.
  const secureOpen = svc ? openHandler(svc, https) : null;

  return (
    <Overlay onClose={onClose}>
      {!svc ? (
        error ? <p className="error-text" role="alert">{error}</p> : <p className="empty-state">A carregar…</p>
      ) : (
        <div className="svc-detail">
          <header className="svc-detail-head">
            <AppLogo slug={svc.slug} name={svc.name} size="xl" />
            <div className="svc-detail-id">
              <h2>{svc.name}</h2>
              <span className="svc-detail-sub">{svc.tagline}</span>
              <div className="svc-detail-meta">
                <StatusPill status={svc.status} />
                <span className="badge">v{svc.version}</span>
                <span className="badge">{svc.category}</span>
                <span className="badge">{svc.license}</span>
                <span style={{ color: 'var(--text-dim)' }}>by {svc.author}</span>
              </div>
            </div>
            <button type="button" className="btn ghost icon" title={svc.favorite ? 'Unpin' : 'Pin as favorite'} onClick={() => void toggleFav()}>
              <Star size={17} className={svc.favorite ? 'svc-fav' : ''} />
            </button>
          </header>

          {error && <p className="error-text" role="alert">{error}</p>}

          {svc.updateAvailable && (
            <div className="svc-detail-update">
              <div>
                <strong>Update available: {svc.latestVersion}</strong>
                {svc.changelog && <p className="svc-changelog">{svc.changelog}</p>}
              </div>
              {canWrite && <button type="button" className="btn primary sm" disabled={busy} onClick={() => void act('update')}>Update</button>}
            </div>
          )}

          {transitional && (
            <p className="svc-provisioning">
              <span className="svc-spinner" aria-hidden />
              {svc.status === 'installing' ? 'Installing — pulling the image and starting the container…' : 'Updating the container…'}
            </p>
          )}

          <div className="svc-detail-stats">
            <Stat label="Status" value={svc.status} />
            <Stat label="Version" value={svc.version} />
            <Stat label="Uptime" value={running ? formatUptime(svc.stats.uptime) : '—'} />
            {svc.stats.cpu != null && <Stat label="CPU" value={`${svc.stats.cpu}%`} />}
            {svc.stats.ram != null && <Stat label="RAM" value={formatBytes(svc.stats.ram)} />}
            {svc.stats.storage != null && <Stat label="Storage" value={formatBytes(svc.stats.storage)} />}
          </div>
          {running && svc.stats.cpu == null && (
            <p className="svc-metrics-note">
              No runtime metrics — this instance isn't connected to a container engine.
            </p>
          )}

          <div className="svc-detail-actions">
            {(svc?.openPath || svc?.directAccess) && !isGame && secureOpen && !secureOpen.needsHttps && (
              <button
                type="button"
                className="btn primary"
                disabled={!running}
                title={
                  !running
                    ? 'Start the app to open it'
                    : svc?.directAccess
                      ? 'Open the app (its own login; enable Public Access to reach it from other devices)'
                      : 'Open the app (protected — through Pocketme)'
                }
                onClick={() => secureOpen.run?.()}
              >
                <ExternalLink size={14} aria-hidden /> Open
              </button>
            )}
            {!isGame && secureOpen?.needsHttps && (
              <span className="svc-https-hint" title="This app needs HTTPS. Turn it on in Settings.">
                <ShieldCheck size={14} aria-hidden /> Enable HTTPS in Settings
              </span>
            )}
            {directUrl && !url && !isGame && !svc?.directAccess && !svc?.requiresHttps && (
              <button
                type="button"
                className="btn primary"
                disabled={!running}
                title={running ? 'Open the app directly (public — no sign-in)' : 'Start the app to open it'}
                onClick={() => void openExternal(directUrl)}
              >
                <ExternalLink size={14} aria-hidden /> Open
              </button>
            )}
            {connectAddr && (
              <button
                type="button"
                className="btn primary"
                title={`Copy the connection address (${connectAddr}) — paste it in the game`}
                onClick={() => void navigator.clipboard?.writeText(connectAddr)}
              >
                <Copy size={14} aria-hidden /> Copy address
              </button>
            )}
            {canWrite &&
              (svc.status === 'running' ? (
                <button type="button" className="btn" disabled={busy || transitional} onClick={() => void act('stop')}><Square size={14} aria-hidden /> Stop</button>
              ) : (
                <button type="button" className="btn" disabled={busy || transitional} onClick={() => void act('start')}><Play size={14} aria-hidden /> Start</button>
              ))}
            {canWrite && (
              <button type="button" className="btn ghost" disabled={busy || transitional} onClick={() => void act('restart')}><RotateCw size={14} aria-hidden /> Restart</button>
            )}
            {canWrite && (
              <button
                type="button"
                className="btn ghost"
                disabled={busy || transitional}
                title="Recreate the container at the same version, keeping your data — for a broken or unreachable app"
                onClick={() => void act('repair')}
              >
                <Wrench size={14} aria-hidden /> Repair
              </button>
            )}
            {canManage && (
              <button type="button" className="btn ghost danger" disabled={busy || transitional} onClick={() => void uninstall()} style={{ marginLeft: 'auto' }}>
                <Trash2 size={14} aria-hidden /> Uninstall
              </button>
            )}
          </div>

          {isGame && (
            <section className="svc-detail-section">
              <h3>Connection address</h3>
              {connectAddr ? (
                <div className="svc-connect">
                  <code className="svc-connect-addr">{connectAddr}</code>
                  <button
                    type="button"
                    className="btn sm"
                    title="Copy the connection address"
                    onClick={() => void navigator.clipboard?.writeText(connectAddr)}
                  >
                    <Copy size={13} aria-hidden /> Copy
                  </button>
                  <p className="svc-net-note">
                    In Terraria: <strong>Multiplayer → Join via IP</strong>, then enter this address.
                  </p>
                </div>
              ) : (
                <p className="svc-net-note warn" role="note">
                  {!svc.publicAccess
                    ? 'Turn on Public Access below so players on your network can connect.'
                    : 'Start the server to get a connection address.'}
                </p>
              )}
            </section>
          )}

          <section className="svc-detail-section">
            <h3>Network access</h3>
            <NetworkNote reverseProxy={svc.reverseProxy} publicAccess={svc.publicAccess} directUrl={directUrl} game={isGame} directAccess={svc.directAccess} />
            <div className="svc-net-toggles">
              {/* Reverse-proxy é HTTP — não serve um jogo TCP (escondido nos jogos)
                  nem uma SPA de acesso direto que não corre em sub-path (Open WebUI). */}
              {!isGame && !svc.directAccess && (
                <NetToggle
                  label="Reverse Proxy"
                  desc="Reachable through Pocketme at the Open button, behind sign-in."
                  on={svc.reverseProxy}
                  disabled={!canWrite || busy || transitional}
                  onToggle={() => void toggleIntegration('reverse-proxy')}
                />
              )}
              <NetToggle
                label="Public Access"
                desc={
                  isGame
                    ? 'Open port on your network so players can connect. Required for a game server.'
                    : 'Exposed directly on the network (IP:port), without signing in.'
                }
                on={svc.publicAccess}
                disabled={!canWrite || busy || transitional}
                onToggle={() => void toggleIntegration('public-access')}
                danger={!isGame}
              />
            </div>
          </section>

          {svc.supportsFilesShare && (
            <section className="svc-detail-section">
              <h3>Files</h3>
              <div className="svc-net-toggles">
                <NetToggle
                  label="Files library"
                  desc="Share a folder with the Files app — it shows up under Services in Files, both sides see the same files."
                  on={svc.filesShare}
                  disabled={!canWrite || busy || transitional}
                  onToggle={() => void toggleIntegration('files')}
                />
              </div>
            </section>
          )}

          {(() => {
            // Files/Reverse Proxy/Public Access já têm secção própria com
            // toggle (a de Files só quando a app a suporta) — não faz sentido
            // repeti-las aqui como badge cinzento e sem ação. O que sobra
            // (Dashboard) mostra-se só se a instância a tiver, para a secção
            // não aparecer vazia numa app sem nenhuma integração genérica.
            const generic = Object.entries(INTEGRATION_LABELS).filter(
              ([key]) => key !== 'files' && key !== 'reverse-proxy' && key !== 'public-access' && svc.integrations.includes(key),
            );
            if (generic.length === 0) return null;
            return (
              <section className="svc-detail-section">
                <h3>Integrations</h3>
                <div className="svc-integrations">
                  {generic.map(([key, label]) => (
                    <span key={key} className="svc-integ on">
                      <span className="svc-integ-box" aria-hidden><Check size={12} strokeWidth={3} /></span> {label}
                    </span>
                  ))}
                </div>
              </section>
            );
          })()}

          {svc.addsPage && (
            <p className="svc-detail-adds">
              This app added <strong>{svc.addsPage.label}</strong> to your sidebar.
            </p>
          )}
        </div>
      )}
    </Overlay>
  );
}

// ── Detalhe de uma app da loja ───────────────────────────────────────────────

function StoreDetail({
  app,
  instances,
  canWrite,
  onClose,
  onInstall,
  onOpenInstance,
}: {
  app: CatalogApp;
  instances: Installed[];
  canWrite: boolean;
  onClose: () => void;
  onInstall: (app: CatalogApp) => void;
  onOpenInstance: (id: string) => void;
}): JSX.Element {
  return (
    <Overlay onClose={onClose}>
      <div className="svc-detail">
        <header className="svc-detail-head">
          <AppLogo slug={app.slug} name={app.name} size="xl" />
          <div className="svc-detail-id">
            <h2>{app.name}</h2>
            <span className="svc-detail-sub">{app.tagline}</span>
            <div className="svc-detail-meta">
              <span className="badge">v{app.version}</span>
              <span className="badge">{app.category}</span>
              <span className="badge">{app.license}</span>
              <span style={{ color: 'var(--text-dim)' }}>by {app.author}</span>
            </div>
          </div>
          {instances.length > 0 ? (
            <button type="button" className="btn primary" onClick={() => onOpenInstance(instances[0]!.id)}>
              <Boxes size={15} aria-hidden /> Manage
            </button>
          ) : (
            canWrite && (
              <button type="button" className="btn primary" onClick={() => onInstall(app)}>
                <Download size={15} aria-hidden /> Install
              </button>
            )
          )}
        </header>

        {instances.length > 0 && (
          <p className="svc-detail-adds">Already installed — use <strong>Manage</strong> to open and control it.</p>
        )}

        <p className="svc-detail-desc">{app.description}</p>

        {app.addsPage && (
          <p className="svc-detail-adds">
            Installing adds <strong>{app.addsPage.label}</strong> to your sidebar.
          </p>
        )}

        <section className="svc-detail-section">
          <h3>Integrates with</h3>
          <div className="svc-integrations">
            {app.integrations.map((key) => (
              <span key={key} className="svc-integ on">
                <span className="svc-integ-box" aria-hidden><Check size={12} strokeWidth={3} /></span> {INTEGRATION_LABELS[key] ?? key}
              </span>
            ))}
          </div>
        </section>

        {app.tags.length > 0 && (
          <div className="svc-tags">
            {app.tags.map((t) => <span key={t} className="badge">#{t}</span>)}
          </div>
        )}

        {instances.length > 0 && (
          <section className="svc-detail-section">
            <h3>Already installed ({instances.length})</h3>
            {instances.map((inst) => (
              <button key={inst.id} type="button" className="svc-inst-link" onClick={() => onOpenInstance(inst.id)}>
                <StatusPill status={inst.status} /> {inst.name} — v{inst.version}
              </button>
            ))}
          </section>
        )}
      </div>
    </Overlay>
  );
}

// ── Assistente de instalação ─────────────────────────────────────────────────

function InstallWizard({
  app,
  onClose,
  onInstalled,
}: {
  app: CatalogApp;
  onClose: () => void;
  onInstalled: (created: Installed) => void;
}): JSX.Element {
  // Apps de jogo (Terraria) ganham um passo "World" para a config do mundo.
  const isGame = app.network === 'game';
  const steps = isGame ? ['Name', 'World', 'Integrations', 'Confirm'] : ['Name', 'Integrations', 'Confirm'];
  const [step, setStep] = useState(0);
  const [name, setName] = useState(app.name);
  const [integrations, setIntegrations] = useState<string[]>(app.integrations);
  const [terraria, setTerraria] = useState<TerrariaConfig>(TERRARIA_DEFAULTS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const toggle = (key: string): void =>
    setIntegrations((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));

  const install = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      const body: { slug: string; name: string; integrations: string[]; terraria?: TerrariaConfig } = {
        slug: app.slug,
        name: name.trim(),
        integrations,
      };
      if (isGame) body.terraria = terraria;
      const created = await api<Installed>('POST', '/services', body);
      onInstalled(created);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const label = steps[step];
  const canNext =
    label === 'Name'
      ? name.trim().length > 0
      : label === 'World'
        ? terraria.worldName.trim().length > 0
        : true;
  const isLast = step === steps.length - 1;

  return (
    <Overlay onClose={onClose}>
      <div className="svc-wizard">
        <header className="svc-wizard-head">
          <AppLogo slug={app.slug} name={app.name} size="lg" />
          <div>
            <h2>Install {app.name}</h2>
            <span className="svc-detail-sub">{app.tagline}</span>
          </div>
        </header>

        <ol className="svc-steps">
          {steps.map((s, i) => (
            <li key={s} className={i === step ? 'active' : i < step ? 'done' : ''}>
              <span className="svc-step-n">{i < step ? <Check size={12} strokeWidth={3} /> : i + 1}</span> {s}
            </li>
          ))}
        </ol>

        <div className="svc-wizard-body">
          {label === 'Name' && (
            <label className="field">
              <span className="label-text">Instance name</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
              <span className="svc-hint">The name shown in the store and sidebar. Must be unique.</span>
            </label>
          )}
          {label === 'World' && (
            <div>
              <p className="svc-hint" style={{ marginBottom: 12 }}>
                Set up the world. Size, difficulty and name are fixed once the world is created — you can
                change max players, password and MOTD anytime later.
              </p>
              <TerrariaFields value={terraria} onChange={setTerraria} />
            </div>
          )}
          {label === 'Integrations' && (
            <div>
              <p className="svc-hint" style={{ marginBottom: 12 }}>Connect this app to the rest of Pocketme:</p>
              <div className="svc-integrations pick">
                {app.integrations.map((key) => {
                  const on = integrations.includes(key);
                  return (
                    <button key={key} type="button" className={`svc-integ pick ${on ? 'on' : ''}`} onClick={() => toggle(key)}>
                      <span className="svc-integ-box" aria-hidden>{on && <Check size={12} strokeWidth={3} />}</span> {INTEGRATION_LABELS[key] ?? key}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {label === 'Confirm' && (
            <div className="svc-confirm">
              <div className="svc-confirm-row"><span>App</span><strong>{app.name} v{app.version}</strong></div>
              <div className="svc-confirm-row"><span>Name</span><strong>{name}</strong></div>
              {isGame && (
                <div className="svc-confirm-row">
                  <span>World</span>
                  <strong>
                    {terraria.worldName} · {worldSizeLabel(terraria.worldSize)} · {difficultyLabel(terraria.difficulty)} ·{' '}
                    {terraria.maxPlayers} players{terraria.password ? ' · password' : ''}
                  </strong>
                </div>
              )}
              <div className="svc-confirm-row">
                <span>Integrations</span>
                <strong>{integrations.length ? integrations.map((k) => INTEGRATION_LABELS[k] ?? k).join(', ') : 'none'}</strong>
              </div>
              <p className="svc-hint" style={{ marginTop: 12 }}>
                Pocketme handles installation automatically — no Docker, no commands. The app stores its
                own data on disk, managed separately from the Pocketme app-data limit in Settings.
              </p>
            </div>
          )}
        </div>

        {error && <p className="error-text" role="alert">{error}</p>}

        <footer className="svc-wizard-foot">
          {step > 0 ? (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setStep((s) => s - 1)}>Back</button>
          ) : (
            <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
          )}
          {isLast ? (
            <button type="button" className="btn primary" disabled={busy} onClick={() => void install()}>
              {busy ? 'Installing…' : 'Install'}
            </button>
          ) : (
            <button type="button" className="btn primary" disabled={!canNext} onClick={() => setStep((s) => s + 1)}>Continue</button>
          )}
        </footer>
      </div>
    </Overlay>
  );
}

// ── Acesso à rede (reverse-proxy / public-access) ────────────────────────────

/** Uma frase que descreve, sem rodeios, quem chega à app com o modo atual. */
function NetworkNote({
  reverseProxy,
  publicAccess,
  directUrl,
  game = false,
  directAccess = false,
}: {
  reverseProxy: boolean;
  publicAccess: boolean;
  directUrl: string | null;
  game?: boolean;
  directAccess?: boolean;
}): JSX.Element {
  // Acesso direto (Open WebUI): não passa pelo proxy — abre-se pelo URL próprio,
  // com o login da própria app. Público na LAN quando public-access, senão só
  // desta máquina (loopback). Nunca "sem login" — a app tem a sua conta.
  if (directAccess) {
    return publicAccess ? (
      <p className="svc-net-note ok" role="note">
        <Globe size={14} aria-hidden /> Reachable on your network
        {directUrl ? <> at <code>{directUrl.replace(/^https?:\/\//, '')}</code></> : ''} — everyone signs in with the
        app's own account.
      </p>
    ) : (
      <p className="svc-net-note" role="note">
        <ShieldCheck size={14} aria-hidden /> Reachable only from this computer, with the app's own login. Turn on
        Public Access for other devices on your network.
      </p>
    );
  }
  // Um jogo (TCP) não passa pelo reverse-proxy: ou está exposto na LAN
  // (public-access) e os jogadores ligam-se, ou é privado e ninguém chega.
  if (game) {
    return publicAccess ? (
      <p className="svc-net-note ok" role="note">
        <Globe size={14} aria-hidden /> Players on your network can connect
        {directUrl ? <> at <code>{directUrl.replace(/^https?:\/\//, '')}</code></> : ''}. No Pocketme sign-in — the
        game has its own optional password.
      </p>
    ) : (
      <p className="svc-net-note warn" role="note">
        <ShieldCheck size={14} aria-hidden /> Private — reachable only from this computer. Turn on Public Access for
        players to join.
      </p>
    );
  }
  if (publicAccess) {
    return (
      <p className="svc-net-note warn" role="note">
        <Globe size={14} aria-hidden /> Exposed on the network — anyone who reaches{' '}
        {directUrl ? <code>{directUrl.replace(/^https?:\/\//, '')}</code> : "this computer's IP and port"} opens it{' '}
        <strong>without signing in</strong>.
        {reverseProxy && ' It is also reachable through Pocketme, with sign-in.'}
      </p>
    );
  }
  if (reverseProxy) {
    return (
      <p className="svc-net-note ok" role="note">
        <ShieldCheck size={14} aria-hidden /> Protected — reachable only through Pocketme, after signing in. Not exposed on the network.
      </p>
    );
  }
  return (
    <p className="svc-net-note" role="note">
      <ShieldCheck size={14} aria-hidden /> Private — reachable only from this computer. Not through Pocketme, not on the network.
    </p>
  );
}

function NetToggle({
  label,
  desc,
  on,
  disabled,
  onToggle,
  danger,
}: {
  label: string;
  desc: string;
  on: boolean;
  disabled: boolean;
  onToggle: () => void;
  danger?: boolean;
}): JSX.Element {
  return (
    <button
      type="button"
      className={`svc-net-toggle ${on ? 'on' : ''} ${danger && on ? 'danger' : ''}`}
      disabled={disabled}
      onClick={onToggle}
      aria-pressed={on}
    >
      <span className="svc-integ-box" aria-hidden>{on && <Check size={12} strokeWidth={3} />}</span>
      <span className="svc-net-toggle-text">
        <span className="svc-net-toggle-label">{label}</span>
        <span className="svc-net-toggle-desc">{desc}</span>
      </span>
    </button>
  );
}

// ── Peças partilhadas ────────────────────────────────────────────────────────

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }): JSX.Element {
  return (
    <div className="svc-overlay">
      <button type="button" className="btn ghost icon svc-overlay-close" onClick={onClose} title="Close">
        <X size={18} />
      </button>
      <div className="svc-overlay-inner">{children}</div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="svc-stat">
      <span className="svc-stat-label">{label}</span>
      <strong className="svc-stat-value">{value}</strong>
    </div>
  );
}

function StatusPill({ status }: { status: string }): JSX.Element {
  const running = status === 'running';
  const cls = running ? 'ok' : status === 'stopped' ? '' : status === 'error' ? 'err' : 'warn';
  const label =
    status === 'running' ? 'Running' :
    status === 'stopped' ? 'Stopped' :
    status === 'updating' ? 'Updating' :
    status === 'installing' ? 'Installing' : 'Error';
  return <span className={`svc-pill ${cls}`}><span className="svc-dot" aria-hidden /> {label}</span>;
}

function formatUptime(seconds: number): string {
  if (seconds <= 0) return '—';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}
