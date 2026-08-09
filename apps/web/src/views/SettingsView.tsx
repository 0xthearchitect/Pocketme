import { Check, Copy, Globe, Monitor, Smartphone, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, can, getServerUrl, type Me } from '../api';
import { isTauri, trustLocalCa, untrustLocalCa } from '../desktop/tauri';
import { formatBytes, GIB } from '../format';

/**
 * App settings — distinct from the profile: this is about the client and the
 * machine, not who you are (name, avatar and password live in ProfileView).
 *
 * It holds only what actually does something. Theme, language and notifications
 * are the obvious missing sections, but today there'd be nothing behind them:
 * the app is dark-only, English-only and doesn't notify. They arrive when they
 * exist.
 */

interface StorageStatus {
  used: number;
  /** null = no limit. */
  limit: number | null;
  disk: number | null;
  full: boolean;
}

/** Must match the server's MIN_LIMIT (core/routes/storage.ts). */
const MIN_LIMIT = 64 * 1024 * 1024;

/** Past this point it warns, so the limit surprises nobody. */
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

/** The ceiling in GB, as typed into a field: without excess decimals. */
const toGb = (bytes: number): string => String(Math.round((bytes / GIB) * 10) / 10);

/**
 * How much of the computer Pocketme may take up.
 *
 * The ceiling isn't decorative: once full, the server refuses writes and the app
 * can only read and delete. So the state on screen is the server's — what's here
 * is what it will do.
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

/** mDNS name rule, mirroring the server (core/routes/settings.ts). */
const MDNS_NAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Como se chega a este servidor a partir de outro dispositivo. O nome mDNS
 * (`<nome>.local`) evita ter de saber o IP; os IPs da LAN ficam como recurso
 * for networks where mDNS doesn't get through. Editing the name belongs to the
 * machine (storage:manage).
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
  // One address per resolution route — there's no single name every OS resolves:
  // Windows resolves the plain name via LLMNR, Apple and mobile the `.local` via
  // mDNS, and
  // o IP funciona sempre. Cada dispositivo escolhe o que lhe serve.
  // Sem `:8722`: o campo Server assume a porta do sidecar (normalizeServerUrl em
  // the IP always works. The panel is for pasting into the login field, so it
  // shows only the name or IP.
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
 * Optional local HTTPS. Some Services apps only work
 * sobre https — este interruptor arranca um terminador TLS em 127.0.0.1, e essas
 * those apps open in the browser at that https address. A machine setting.
 */
function HttpsSection(): JSX.Element {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [port, setPort] = useState(8723);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Trusting the local CA in the browser (only meaningful on the desktop).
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
 * Browser access. Pocketme is a desktop app; this opens a second
 * porta de entrada — a mesma UI, servida por HTTP, para se abrir num browser
 * from a phone or another laptop, with nothing to install. Off by default, and
 * a machine setting like HTTPS.
 *
 * It opens no new port: the server already listens on the LAN, which is how
 * another device connects today. What changes is that there's now a page for the
 * browser to fetch; the API stays behind the same login as always.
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
        // `address` arrives as "host:port"; only the port matters, since the
        // server's bind host isn't an address to paste anywhere.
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

  // One address per resolution route, as in the "This server" panel, but as a
  // full URL here, since it's pasted into the browser's bar rather than the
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
      {/* The disk belongs to the machine, not the account: whoever doesn't
          control it doesn't see the section. */}
      {can(me, 'storage:read') && <StorageSection me={me} />}

      {/* Server addresses: the admin is who configures other devices. */}
      {can(me, 'dashboard:read') && <ServerAddressSection me={me} />}

      {/* Local HTTPS, for apps that require it: a machine setting. */}
      {can(me, 'storage:manage') && <HttpsSection />}

      {/* Browser access: opens the app to devices without the desktop installed. */}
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
