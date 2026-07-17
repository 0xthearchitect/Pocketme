import { useEffect, useState } from 'react';
import { api } from '../api';
import { DeskCard } from '../shell/desk/DeskCard';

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
 * O cartão de serviços do conceito (File Browser, Gitea…) não existe: falta o
 * registo de serviços que lhe daria dados. Até lá o lugar mostra o servidor.
 */

interface Usage {
  used: number;
  total: number;
}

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

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

/** Bytes em binário (1 KB = 1024 B), como o resto do sistema operativo conta. */
function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const power = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const value = bytes / 1024 ** power;
  return `${value.toFixed(value < 10 && power > 0 ? 1 : 0)} ${UNITS[power]}`;
}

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

  const { cpu, memory, storage, network, server } = info;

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

      <DeskCard title="Server" className="dash-services">
        <div className="service-grid">
          <article className="service">
            <header>
              <span className="service-name">Pocketme</span>
            </header>
            <span className="service-status">
              <span className="dot" aria-hidden />
              Up for {formatUptime(server.uptime)}
            </span>
            <footer>
              {server.edition} <span className="dot-sep" aria-hidden /> {server.address}
            </footer>
          </article>

          <article className="service">
            <header>
              <span className="service-name">Modules</span>
            </header>
            <span className="service-status">
              <span className="dot" aria-hidden />
              {server.modules.length} active
            </span>
            <footer>{server.modules.join(', ') || 'none'}</footer>
          </article>

          <article className="service">
            <header>
              <span className="service-name">Users</span>
            </header>
            <span className="service-status">
              <span className="dot" aria-hidden />
              {server.online} online
            </span>
            <footer>{server.platform}</footer>
          </article>
        </div>
      </DeskCard>
    </div>
  );
}
