import { MoreVertical } from 'lucide-react';
import { DeskCard } from '../shell/desk/DeskCard';

/**
 * Dashboard — por agora só o desenho (pocketme_content_dashboard.png).
 *
 * ATENÇÃO: os valores abaixo são inventados para se ver o layout. Não há
 * telemetria nenhuma por trás — o servidor ainda não expõe consumo da máquina,
 * rede nem serviços. Quando existirem endpoints, isto passa a dados reais e a
 * etiqueta "dados de exemplo" sai.
 */
const PLACEHOLDER = {
  cpu: 23,
  ram: { used: 6.1, total: 32, unit: 'GB' },
  storage: { used: 1.2, total: 4, unit: 'TB' },
  network: { localIp: '192.168.1.50', publicIp: '84.16.23.10', gateway: 'Online' },
  services: [
    { name: 'File Browser', status: 'Running', kind: 'HTTP', address: '192.168.1.50:8080' },
    { name: 'Gitea', status: 'Running', kind: 'Git Server', address: '3000' },
  ],
} as const;

const Demo = (): JSX.Element => <span className="badge demo-badge">dados de exemplo</span>;

function Meter({
  label,
  value,
  max,
  unit,
  tone,
}: {
  label: string;
  value: number;
  max: number;
  unit: string;
  tone: 'ram' | 'storage';
}): JSX.Element {
  const pct = Math.round((value / max) * 100);
  return (
    <div className="meter">
      <div className="meter-head">
        <span>{label}</span>
        <strong>
          {value}/{max}
          {unit}
        </strong>
      </div>
      <div
        className="meter-track"
        role="meter"
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={max}
      >
        <span className={`meter-fill ${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function DashboardView(): JSX.Element {
  const { cpu, ram, storage, network, services } = PLACEHOLDER;

  return (
    <div className="dashboard">
      <DeskCard title="Server Status" action={<Demo />} className="dash-server">
        <div className="stat-row">
          <span>CPU</span>
          <strong className="stat-value">{cpu}%</strong>
        </div>
        <Meter label="RAM" value={ram.used} max={ram.total} unit={ram.unit} tone="ram" />
        <Meter
          label="Storage"
          value={storage.used}
          max={storage.total}
          unit={storage.unit}
          tone="storage"
        />
      </DeskCard>

      <DeskCard title="Network Status" action={<Demo />} className="dash-network">
        <div className="stat-row">
          <span>IP local</span>
          <strong className="stat-value">{network.localIp}</strong>
        </div>
        <div className="stat-row">
          <span>IP público</span>
          <strong className="stat-value">{network.publicIp}</strong>
        </div>
        <div className="stat-row">
          <span>Gateway</span>
          <strong className="stat-value ok">{network.gateway}</strong>
        </div>
      </DeskCard>

      <DeskCard
        title="Services"
        action={
          <button type="button" className="btn ghost link-action">
            Ver todos
          </button>
        }
        className="dash-services"
      >
        <div className="service-grid">
          {services.map((service) => (
            <article className="service" key={service.name}>
              <header>
                <span className="service-name">{service.name}</span>
                <button type="button" className="pocket-ctrl" aria-label={`Opções de ${service.name}`}>
                  <MoreVertical size={14} />
                </button>
              </header>
              <span className="service-status">
                <span className="dot" aria-hidden />
                {service.status}
              </span>
              <footer>
                {service.kind} <span className="dot-sep" aria-hidden /> {service.address}
              </footer>
            </article>
          ))}
        </div>
      </DeskCard>
    </div>
  );
}
