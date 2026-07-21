import { ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, serviceProxyUrl } from '../api';
import { AppLogo } from '../appLogos';
import { openExternal } from '../desktop/tauri';
import { formatBytes } from '../format';
import { DeskCard } from '../shell/desk/DeskCard';
import { requestNavigate } from '../shell/navigation';

/**
 * Dashboard — o que o servidor Pocketme custa à máquina, e o seu estado
 * (GET /system).
 *
 * O consumo é o do processo do servidor, não o da máquina: saber que o
 * computador está a 40% de CPU nada diz sobre o Pocketme. Os totais da máquina
 * aparecem só como escala.
 *
 * Sem nada vindo da internet: não há IP público nem teste de ligação, porque o
 * Pocketme funciona offline (docs/01_Visao.md) e um cartão que falha sem rede
 * contraria isso.
 *
 * O terceiro cartão mostra os SERVIÇOS que estão a correr — as apps instaladas
 * no módulo Services com a integração "Dashboard" ligada. É o que dá sentido a
 * essa integração: ligá-la faz a app aparecer aqui.
 */

interface Usage {
  used: number;
  total: number;
}

/** Subconjunto de uma instância do módulo Services (ver ServicesView). */
interface DashService {
  id: string;
  slug: string;
  name: string;
  status: 'running' | 'stopped' | 'installing' | 'updating' | 'error';
  version: string;
  /** Caminho do reverse-proxy autenticado (`/services/<id>/app/`); null sem container. */
  openPath: string | null;
  integrations: string[];
  stats: { uptime: number };
}

const STATUS_LABEL: Record<DashService['status'], string> = {
  running: 'Running',
  stopped: 'Stopped',
  installing: 'Installing…',
  updating: 'Updating…',
  error: 'Error',
};

interface SystemInfo {
  cpu: { usage: number; cores: number; model: string };
  memory: Usage;
  storage: Usage | null;
  network: { hostname: string; interfaces: { name: string; address: string }[] };
  server: {
    edition: string;
    uptime: number;
    address: string;
    modules: string[];
    online: number;
    platform: string;
  };
}

/** De quanto em quanto tempo se refresca. O pedido mede o CPU durante 150ms. */
const POLL_MS = 5000;

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** O Pocketme gasta frações de 1% da máquina: sem casa decimal seria só "0%". */
function formatPercent(fraction: number): string {
  const pct = fraction * 100;
  if (pct > 0 && pct < 0.1) return '<0.1%';
  return `${pct.toFixed(pct < 10 ? 1 : 0)}%`;
}

function Meter({ label, usage }: { label: string; usage: Usage }): JSX.Element {
  const fraction = usage.total > 0 ? usage.used / usage.total : 0;
  // A barra mede o Pocketme contra a máquina toda, por isso o traço é sempre
  // fino; sem um mínimo visível, "pouco" e "nada" ficariam iguais.
  const width = fraction > 0 ? `max(3px, ${fraction * 100}%)` : '0';
  return (
    <div className="meter">
      <div className="meter-head">
        <span>{label}</span>
        <strong>
          {formatBytes(usage.used)}
          <span className="meter-total"> of {formatBytes(usage.total)}</span>
        </strong>
      </div>
      <div
        className="meter-track"
        role="meter"
        aria-label={label}
        aria-valuenow={usage.used}
        aria-valuemin={0}
        aria-valuemax={usage.total}
        aria-valuetext={`${formatBytes(usage.used)} of ${formatBytes(usage.total)}`}
      >
        <span className="meter-fill storage" style={{ width }} />
      </div>
    </div>
  );
}

const Row = ({ label, value, ok }: { label: string; value: string; ok?: boolean }): JSX.Element => (
  <div className="stat-row">
    <span>{label}</span>
    <strong className={`stat-value ${ok ? 'ok' : ''}`}>{value}</strong>
  </div>
);

export function DashboardView(): JSX.Element {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [services, setServices] = useState<DashService[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const load = async (): Promise<void> => {
      try {
        const data = await api<SystemInfo>('GET', '/system');
        if (!alive) return;
        setInfo(data);
        setError('');
      } catch (err) {
        if (alive) setError((err as Error).message);
      }
      // Serviços é best-effort: sem services:read (403) o dashboard continua a
      // mostrar o resto, só não mostra o cartão de serviços.
      try {
        const all = await api<DashService[]>('GET', '/services');
        if (!alive) return;
        setServices(all.filter((s) => s.integrations.includes('dashboard')));
      } catch {
        if (alive) setServices([]);
      }
    };
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (error && !info) {
    return (
      <div className="dashboard">
        <DeskCard title="Status" className="desk-card-full">
          <p className="error-text" role="alert">
            {error}
          </p>
        </DeskCard>
      </div>
    );
  }

  if (!info) {
    return (
      <div className="dashboard">
        <DeskCard title="Status" className="desk-card-full">
          <p className="empty-state">Reading server status…</p>
        </DeskCard>
      </div>
    );
  }

  const { cpu, memory, storage, network } = info;

  return (
    <div className="dashboard">
      <DeskCard title="Pocketme usage" className="dash-server">
        <div className="stat-row">
          <span title={`${cpu.model} · ${cpu.cores} cores`}>CPU</span>
          <strong className="stat-value">{formatPercent(cpu.usage)}</strong>
        </div>
        <div className="stat-row">
          <span title={`${formatBytes(memory.used)} of ${formatBytes(memory.total)}`}>RAM</span>
          <strong className="stat-value">
            {formatPercent(memory.total > 0 ? memory.used / memory.total : 0)}
          </strong>
        </div>
        {storage ? (
          <Meter label="Disk" usage={storage} />
        ) : (
          <Row label="Disk" value="unavailable" />
        )}
      </DeskCard>

      <DeskCard title="Network" className="dash-network">
        <Row label="Hostname" value={network.hostname} />
        {network.interfaces.map((entry) => (
          <Row key={entry.name} label={entry.name} value={entry.address} />
        ))}
        {network.interfaces.length === 0 && <Row label="Local IP" value="no network" />}
      </DeskCard>

      <DeskCard title="Services" className="dash-services">
        {services === null ? (
          <p className="empty-state">Reading services…</p>
        ) : services.length === 0 ? (
          <p className="empty-state" style={{ textAlign: 'left' }}>
            No app has the Dashboard integration enabled. Enable <strong>Dashboard</strong> in an app's integrations in Services.
          </p>
        ) : (
          <div className="service-grid">
            {services.map((s) => {
              const running = s.status === 'running';
              const url = serviceProxyUrl(s.openPath);
              const openService = (): void => requestNavigate({ view: 'services', focusId: s.id });
              return (
                <article
                  className="service service-clickable"
                  key={s.id}
                  role="button"
                  tabIndex={0}
                  title={`Manage ${s.name}`}
                  onClick={openService}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openService();
                    }
                  }}
                >
                  <header>
                    <span className="service-title">
                      <AppLogo slug={s.slug} name={s.name} />
                      <span className="service-name">{s.name}</span>
                    </span>
                    <span className="badge">v{s.version}</span>
                  </header>
                  <span className={`service-status ${running ? '' : 'off'}`}>
                    <span className="dot" aria-hidden />
                    {STATUS_LABEL[s.status]}
                    {running && s.stats.uptime > 0 ? ` · ${formatUptime(s.stats.uptime)}` : ''}
                  </span>
                  <footer>
                    {running && url ? (
                      <button
                        type="button"
                        className="dash-open"
                        title="Open the app (through Pocketme)"
                        onClick={(e) => {
                          e.stopPropagation();
                          void openExternal(url);
                        }}
                      >
                        <ExternalLink size={13} aria-hidden /> Open
                      </button>
                    ) : (
                      <span>—</span>
                    )}
                  </footer>
                </article>
              );
            })}
          </div>
        )}
      </DeskCard>
    </div>
  );
}
