import { Check, Copy, Globe, Monitor, Smartphone, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, can, getServerUrl, type Me } from '../api';
import { isTauri, trustLocalCa, untrustLocalCa } from '../desktop/tauri';
import { formatBytes, GIB } from '../format';

/**
 * Definições da app — distintas do perfil: aqui trata-se do cliente e da
 * máquina, não de quem tu és (nome, avatar, password vivem no ProfileView).
 *
 * Só tem o que faz alguma coisa. Tema, idioma e notificações são as secções
 * óbvias que faltam, mas hoje não haveria nada por trás delas: a app é só
 * escura, só inglesa e não notifica. Entram quando existirem.
 */

interface StorageStatus {
  used: number;
  /** null = sem limite. */
  limit: number | null;
  disk: number | null;
  full: boolean;
}

/** Tem de casar com o MIN_LIMIT do servidor (core/routes/storage.ts). */
const MIN_LIMIT = 64 * 1024 * 1024;

/** A partir daqui avisa-se, para o limite não apanhar ninguém de surpresa. */
const WARN_AT = 0.8;

const PRESETS: { label: string; bytes: number | null }[] = [
  { label: '1 GB', bytes: GIB },
  { label: '5 GB', bytes: 5 * GIB },
  { label: '20 GB', bytes: 20 * GIB },
  { label: 'No limit', bytes: null },
];

const Section = ({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}): JSX.Element => (
  <section className="settings-section">
    <h3>{title}</h3>
    {hint && <p className="settings-hint">{hint}</p>}
    {children}
  </section>
);

/** O teto em GB, como se escreve num campo: sem casas decimais a mais. */
const toGb = (bytes: number): string => String(Math.round((bytes / GIB) * 10) / 10);

/**
 * Quanto do computador o Pocketme pode ocupar.
 *
 * O teto não é decorativo: cheio, o servidor recusa gravar (507) e a app
 * passa a só ler e apagar. Por isso o estado à vista é o do servidor — o que
 * está aqui é o que ele vai fazer.
 */
function StorageSection({ me }: { me: Me }): JSX.Element {
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = (next: StorageStatus): void => {
    setStatus(next);
    setDraft(next.limit === null ? '' : toGb(next.limit));
    setError('');
  };

  useEffect(() => {
    void (async () => {
      try {
        apply(await api<StorageStatus>('GET', '/storage'));
      } catch (err) {
        setError((err as Error).message);
      }
    })();
  }, []);

  const save = async (limit: number | null): Promise<void> => {
    setBusy(true);
    try {
      apply(await api<StorageStatus>('PUT', '/storage', { limit }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = (): void => {
    const gb = Number(draft.replace(',', '.'));
    if (!Number.isFinite(gb) || gb <= 0) {
      setError('Enter a size in GB.');
      return;
    }
    const bytes = Math.round(gb * GIB);
    if (bytes < MIN_LIMIT) {
      setError(`The smallest limit is ${formatBytes(MIN_LIMIT)}.`);
      return;
    }
    void save(bytes);
  };

  if (!status) {
    return (
      <Section title="Storage">
        {error ? (
          <p className="error-text" role="alert">
            {error}
          </p>
        ) : (
          <p className="empty-state">Loading…</p>
        )}
      </Section>
    );
  }

  const editable = can(me, 'storage:manage');
  const fraction = status.limit ? Math.min(1, status.used / status.limit) : 0;
  const level = status.full ? 'full' : fraction >= WARN_AT ? 'warn' : 'ok';

  return (
    <Section title="Storage" hint="Disk budget for Pocketme's own data — its database and the Files you upload. Installed services keep their own data on disk, managed separately from this limit.">
      <div className="storage-meter">
        <div className="meter-head">
          <span>Used by Pocketme (app data)</span>
          <strong>
            {formatBytes(status.used)}
            {status.limit !== null && (
              <span className="meter-total"> of {formatBytes(status.limit)}</span>
            )}
          </strong>
        </div>
        {status.limit === null ? (
          <p className="settings-sub">
            No limit — Pocketme grows until the disk is full.
            {status.disk !== null && ` Disk: ${formatBytes(status.disk)}.`}
          </p>
        ) : (
          <>
            <div
              className="meter-track"
              role="meter"
              aria-label="Storage used"
              aria-valuenow={status.used}
              aria-valuemin={0}
              aria-valuemax={status.limit}
              aria-valuetext={`${formatBytes(status.used)} of ${formatBytes(status.limit)}`}
            >
              <span
                className={`meter-fill ${level}`}
                style={{ width: fraction > 0 ? `max(3px, ${fraction * 100}%)` : '0' }}
              />
            </div>
            <p className={`storage-note ${level}`} role={status.full ? 'alert' : undefined}>
              {status.full
                ? 'Limit reached — Pocketme has stopped saving new data. Raise the limit to continue.'
                : fraction >= WARN_AT
                  ? 'Getting close to the limit.'
                  : `${Math.round(fraction * 100)}% used${status.disk === null ? '' : ` · ${formatBytes(status.disk)} disk`}`}
            </p>
          </>
        )}
      </div>

      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}

      {editable ? (
        <>
          <div className="storage-presets">
            {PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={`chip ${status.limit === preset.bytes ? 'active' : ''}`}
                disabled={busy}
                onClick={() => void save(preset.bytes)}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="field storage-custom">
            <label className="label-text" htmlFor="storage-limit">
              Custom limit
            </label>
            <div className="storage-custom-row">
              <input
                id="storage-limit"
                className="input"
                type="number"
                min={MIN_LIMIT / GIB}
                step="0.5"
                placeholder="No limit"
                value={draft}
                disabled={busy}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => event.key === 'Enter' && saveDraft()}
              />
              <span className="storage-unit">GB</span>
              <button type="button" className="btn" disabled={busy} onClick={saveDraft}>
                Save
              </button>
            </div>
          </div>
        </>
      ) : (
        <p className="settings-sub">Only an admin can change this limit.</p>
      )}
    </Section>
  );
}

interface NetworkInfo {
  hostname: string;
  mdnsName: string;
  interfaces: { name: string; address: string }[];
}

/** Regra do nome mDNS, espelho do servidor (core/routes/settings.ts). */
const MDNS_NAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Como se chega a este servidor a partir de outro dispositivo. O nome mDNS
 * (`<nome>.local`) evita ter de saber o IP; os IPs da LAN ficam como recurso
 * para redes onde o mDNS não passa. Editar o nome é da máquina (storage:manage).
 */
function ServerAddressSection({ me }: { me: Me }): JSX.Element {
  const [net, setNet] = useState<NetworkInfo | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState('');

  useEffect(() => {
    void (async () => {
      try {
        const sys = await api<{ network: NetworkInfo }>('GET', '/system');
        setNet(sys.network);
        setName(sys.network.mdnsName);
      } catch (err) {
        setError((err as Error).message);
      }
    })();
  }, []);

  const copy = (value: string): void => {
    void navigator.clipboard?.writeText(value);
    setCopied(value);
  };

  const saveName = async (): Promise<void> => {
    if (!MDNS_NAME_RE.test(name)) {
      setError('Use only lowercase letters, numbers and hyphens.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await api<{ name: string }>('PUT', '/settings/mdns', { name });
      setName(res.name);
      setNet((prev) => (prev ? { ...prev, mdnsName: res.name } : prev));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!net) {
    return (
      <Section title="This server">
        {error ? (
          <p className="error-text" role="alert">
            {error}
          </p>
        ) : (
          <p className="empty-state">Loading…</p>
        )}
      </Section>
    );
  }

  const editable = can(me, 'storage:manage');
  // Um endereço por via de resolução — não há um nome único para todos os SOs:
  // Windows resolve o nome simples (LLMNR), Apple/telemóvel o `.local` (mDNS), e
  // o IP funciona sempre. Cada dispositivo escolhe o que lhe serve.
  // Sem `:8722`: o campo Server assume a porta do sidecar (normalizeServerUrl em
  // api.ts). O painel serve para colar no login, por isso mostra só nome/IP.
  const addresses: { addr: string; hint: string; icon: LucideIcon }[] = [
    { addr: net.mdnsName, hint: 'Windows', icon: Monitor },
    { addr: `${net.mdnsName}.local`, hint: 'Apple · mobile · Linux', icon: Smartphone },
    ...net.interfaces.map((i) => ({ addr: i.address, hint: 'any device', icon: Globe })),
  ];

  return (
    <Section title="This server" hint="How other devices on your network reach this server. Type one of these in the Server field when signing in from another device.">
      <div className="server-addr-list">
        {addresses.map(({ addr, hint, icon: Icon }) => {
          const isCopied = copied === addr;
          return (
            <button
              key={addr}
              type="button"
              className={`server-addr${isCopied ? ' copied' : ''}`}
              title={`Copy ${addr}`}
              onClick={() => copy(addr)}
            >
              <Icon className="server-addr-icon" size={16} aria-hidden />
              <div className="server-addr-main">
                <code>{addr}</code>
                <span className="server-addr-hint">{hint}</span>
              </div>
              <span className="server-addr-copy" aria-hidden>
                {isCopied ? <Check size={15} /> : <Copy size={15} />}
              </span>
            </button>
          );
        })}
      </div>

      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}

      {editable ? (
        <div className="field">
          <label className="label-text" htmlFor="mdns-name">
            Network name
          </label>
          <div className="storage-custom-row">
            <input
              id="mdns-name"
              className="input"
              value={name}
              disabled={busy}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && void saveName()}
            />
            <span className="storage-unit">.local</span>
            <button type="button" className="btn" disabled={busy} onClick={() => void saveName()}>
              Save
            </button>
          </div>
          <p className="settings-sub">The name this server is found by on your local network — as a plain name on Windows (LLMNR) and as <code>.local</code> on Apple/mobile (mDNS).</p>
        </div>
      ) : (
        <p className="settings-sub">Only an admin can change the network name.</p>
      )}
    </Section>
  );
}

/**
 * HTTPS local, opcional. Algumas apps do Services (Vaultwarden) só funcionam
 * sobre https — este interruptor arranca um terminador TLS em 127.0.0.1, e essas
 * apps abrem no browser por esse endereço https. É da máquina (storage:manage).
 */
function HttpsSection(): JSX.Element {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [port, setPort] = useState(8723);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Confiança da CA local no browser (só faz sentido no desktop/Tauri).
  const [caBusy, setCaBusy] = useState(false);
  const [caMsg, setCaMsg] = useState('');

  useEffect(() => {
    void (async () => {
      try {
        const sys = await api<{ network: { httpsEnabled: boolean; httpsPort: number } }>('GET', '/system');
        setEnabled(sys.network.httpsEnabled);
        setPort(sys.network.httpsPort);
      } catch (err) {
        setError((err as Error).message);
      }
    })();
  }, []);

  const toggle = async (): Promise<void> => {
    if (enabled === null) return;
    setBusy(true);
    setError('');
    try {
      const res = await api<{ enabled: boolean; port: number }>('PUT', '/settings/https', { enabled: !enabled });
      setEnabled(res.enabled);
      setPort(res.port);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const runCa = async (fn: () => Promise<string>): Promise<void> => {
    setCaBusy(true);
    setCaMsg('');
    setError('');
    try {
      setCaMsg(await fn());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCaBusy(false);
    }
  };

  return (
    <Section title="HTTPS" hint="Some apps (like Vaultwarden) require a secure connection. Turn this on to open them over local HTTPS in your browser.">
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="settings-row">
        <span>Local HTTPS{enabled ? ` · https://127.0.0.1:${port}` : ''}</span>
        <button
          type="button"
          className={`btn${enabled ? ' primary' : ''}`}
          disabled={busy || enabled === null}
          onClick={() => void toggle()}
        >
          {enabled === null ? '…' : enabled ? 'On' : 'Off'}
        </button>
      </div>
      <p className="settings-sub">
        Runs a local TLS endpoint on <code>127.0.0.1</code> so apps that need HTTPS (e.g. Vaultwarden's web
        vault) work — reachable only from this computer.
      </p>

      {enabled && isTauri() && (
        <>
          <div className="settings-row">
            <span>Trust certificate in your browser</span>
            <span className="settings-actions">
              <button type="button" className="btn primary" disabled={caBusy} onClick={() => void runCa(trustLocalCa)}>
                {caBusy ? '…' : 'Trust'}
              </button>
              <button type="button" className="btn" disabled={caBusy} onClick={() => void runCa(untrustLocalCa)}>
                Remove
              </button>
            </span>
          </div>
          {caMsg && <p className="settings-sub">{caMsg}</p>}
          <p className="settings-sub">
            Adds Pocketme's local certificate authority to your browser's trust store (just for you, no admin
            needed) so these apps open with no certificate warning. Removable any time. After trusting, fully quit
            and reopen your browser.
          </p>
        </>
      )}
    </Section>
  );
}

/**
 * Acesso pelo browser. O Pocketme é uma app de desktop; isto abre uma segunda
 * porta de entrada — a mesma UI, servida por HTTP, para se abrir num browser
 * (o telemóvel, outro portátil) sem instalar nada. Desligado por omissão, e é
 * da máquina (storage:manage), como o HTTPS.
 *
 * Não abre porta nenhuma nova: o servidor já escuta na LAN (é assim que outro
 * dispositivo se liga hoje). O que muda é passar a haver uma página para o
 * browser buscar — a API continua atrás do mesmo login de sempre.
 */
function BrowserAccessSection(): JSX.Element {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [net, setNet] = useState<{ mdnsName: string; interfaces: { address: string }[] } | null>(null);
  const [port, setPort] = useState(8722);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    void (async () => {
      try {
        const sys = await api<{
          network: { webEnabled: boolean; mdnsName: string; interfaces: { address: string }[] };
          server: { address: string };
        }>('GET', '/system');
        setEnabled(sys.network.webEnabled);
        setNet({ mdnsName: sys.network.mdnsName, interfaces: sys.network.interfaces });
        // `address` vem como "host:porta" — só a porta interessa, o host que o
        // servidor tem no bind (0.0.0.0) não é endereço para colar em lado nenhum.
        const parsed = Number(sys.server.address.split(':').pop());
        if (Number.isFinite(parsed) && parsed > 0) setPort(parsed);
      } catch (err) {
        setError((err as Error).message);
      }
    })();
  }, []);

  const toggle = async (): Promise<void> => {
    if (enabled === null) return;
    setBusy(true);
    setError('');
    try {
      const res = await api<{ enabled: boolean }>('PUT', '/settings/web', { enabled: !enabled });
      setEnabled(res.enabled);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const copy = (url: string): void => {
    void navigator.clipboard?.writeText(url);
    setCopied(url);
    setTimeout(() => setCopied(''), 1200);
  };

  // Um endereço por via de resolução, como no painel "This server" — aqui já
  // como URL completo, porque é para colar na barra do browser e não no campo
  // Server do login.
  const urls = net
    ? [
        { url: `http://${net.mdnsName}.local:${port}`, hint: 'Apple · mobile · Linux', icon: Smartphone },
        ...net.interfaces.map((i) => ({ url: `http://${i.address}:${port}`, hint: 'any device', icon: Globe })),
      ]
    : [];

  return (
    <Section
      title="Browser access"
      hint="Open Pocketme in a web browser — from your phone, or another computer — instead of only in the desktop app."
    >
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="settings-row">
        <span>Serve the app to browsers</span>
        <button
          type="button"
          className={`btn${enabled ? ' primary' : ''}`}
          disabled={busy || enabled === null}
          onClick={() => void toggle()}
        >
          {enabled === null ? '…' : enabled ? 'On' : 'Off'}
        </button>
      </div>

      {enabled ? (
        <>
          <div className="server-addr-list">
            {urls.map(({ url, hint, icon: Icon }) => {
              const isCopied = copied === url;
              return (
                <button
                  key={url}
                  type="button"
                  className={`server-addr${isCopied ? ' copied' : ''}`}
                  title={`Copy ${url}`}
                  onClick={() => copy(url)}
                >
                  <Icon className="server-addr-icon" size={16} aria-hidden />
                  <div className="server-addr-main">
                    <code>{url}</code>
                    <span className="server-addr-hint">{hint}</span>
                  </div>
                  <span className="server-addr-copy" aria-hidden>
                    {isCopied ? <Check size={15} /> : <Copy size={15} />}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="settings-sub">
            Open one of these in a browser on any device on your network. Everyone still signs in with their own
            account — this serves the app's pages, it doesn't give access to your data.
          </p>
        </>
      ) : (
        <p className="settings-sub">
          Off by default: the server answers the desktop app, but hands nothing to a browser. Turning this on
          serves the app's pages over plain HTTP on your local network — the sign-in and permissions are exactly
          the same as in the desktop app.
        </p>
      )}
    </Section>
  );
}

export function SettingsView({ me }: { me: Me }): JSX.Element {
  return (
    <div className="settings">
      {/* O disco é da máquina, não da conta: quem não manda nele não vê a secção. */}
      {can(me, 'storage:read') && <StorageSection me={me} />}

      {/* Endereços do servidor: quem configura outros dispositivos é o admin. */}
      {can(me, 'dashboard:read') && <ServerAddressSection me={me} />}

      {/* HTTPS local (para apps como o Vaultwarden): é da máquina (admin). */}
      {can(me, 'storage:manage') && <HttpsSection />}

      {/* Acesso pelo browser: abre a app a dispositivos sem o desktop instalado. */}
      {can(me, 'storage:manage') && <BrowserAccessSection />}

      <Section title="About">
        <div className="settings-row">
          <span>Server</span>
          <strong className="settings-value">{getServerUrl() || 'same origin'}</strong>
        </div>
        <div className="settings-row">
          <span>Signed in as</span>
          <strong className="settings-value">
            @{me.username} · {me.role}
          </strong>
        </div>
      </Section>
    </div>
  );
}
