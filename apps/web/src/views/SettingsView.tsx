import { useEffect, useState } from 'react';
import { api, can, getServerUrl, type Me } from '../api';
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

export function SettingsView({ me }: { me: Me }): JSX.Element {
  return (
    <div className="settings">
      {/* O disco é da máquina, não da conta: quem não manda nele não vê a secção. */}
      {can(me, 'storage:read') && <StorageSection me={me} />}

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
