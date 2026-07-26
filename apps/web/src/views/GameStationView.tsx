import {
  Copy,
  Gamepad2,
  Globe,
  Play,
  RotateCw,
  ShieldCheck,
  Square,
  Users,
  Wrench,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, can, serviceConnectAddress, type Me } from '../api';
import { AppLogo } from '../appLogos';
import {
  difficultyLabel,
  TERRARIA_DEFAULTS,
  TerrariaFields,
  type TerrariaConfig,
  worldSizeLabel,
} from '../game/terraria';
import { requestNavigate } from '../shell/navigation';

/**
 * Game Station — o "Gaming Hub" do Pocketme. Uma secção própria que agrega os
 * servidores de jogo instalados (as apps `network: 'game'` do módulo Services) e
 * dá-lhes uma casa dedicada: estado, ligar/desligar, endereço para colar no
 * jogo, e as definições do servidor (mundo, jogadores, palavra-passe).
 *
 * NÃO instala nem desinstala — isso é a loja (Services, a "Play Store"). Aqui só
 * se joga e se gere o que já está instalado. Contagem de jogadores ao vivo fica
 * para um próximo incremento (a imagem vanilla do Terraria não tem query).
 */

// Espelha o essencial de present() no servidor, só o que a Game Station usa.
interface GameService {
  id: string;
  slug: string;
  name: string;
  status: 'running' | 'stopped' | 'installing' | 'updating' | 'error';
  network: 'web' | 'game';
  publicAccess: boolean;
  reverseProxy: boolean;
  integrations: string[];
  port: number | null;
  favorite: boolean;
  terraria: TerrariaConfig | null;
  stats: { uptime: number };
}

// Resposta de GET /services/:id/players (contagem ao vivo via TShock REST).
interface Players {
  available: boolean;
  online: number;
  max: number;
  players: string[];
}

export function GameStationView(): JSX.Element {
  const [me, setMe] = useState<Me | null>(null);
  const [games, setGames] = useState<GameService[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = async (): Promise<void> => {
    const all = await api<GameService[]>('GET', '/services');
    setGames(all.filter((s) => s.network === 'game'));
  };

  useEffect(() => {
    Promise.all([api<Me>('GET', '/auth/me'), api<GameService[]>('GET', '/services')])
      .then(([m, all]) => {
        setMe(m);
        setGames(all.filter((s) => s.network === 'game'));
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, []);

  // Auto-seleciona o primeiro jogo (o comum: um só servidor). Mantém a seleção
  // se ainda existir; senão cai no primeiro.
  useEffect(() => {
    if (games.length === 0) {
      setSelectedId(null);
      return;
    }
    setSelectedId((cur) => (cur && games.some((g) => g.id === cur) ? cur : games[0]!.id));
  }, [games]);

  // Enquanto algo provisiona/atualiza, refresca até estabilizar (como o Services).
  useEffect(() => {
    const transitional = games.some((g) => g.status === 'installing' || g.status === 'updating');
    if (!transitional) return;
    const t = window.setInterval(() => void load(), 2500);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [games]);

  const canWrite = me ? can(me, 'services:write') : false;
  const canManage = me ? can(me, 'services:manage') : false;
  const selected = useMemo(() => games.find((g) => g.id === selectedId) ?? null, [games, selectedId]);

  if (error) return <p className="error-text" role="alert">{error}</p>;
  if (loading || !me) return <p className="empty-state">Loading…</p>;

  return (
    <div className="gs">
      <header className="gs-head">
        <span className="gs-head-icon" aria-hidden><Gamepad2 size={22} /></span>
        <div>
          <h2 className="gs-title">Game Station</h2>
          <span className="gs-sub">Your game servers — always on, ready to join.</span>
        </div>
      </header>

      {games.length === 0 ? (
        <div className="empty-state gs-empty">
          <Gamepad2 size={36} aria-hidden />
          <p>No game servers installed yet.</p>
          <button
            type="button"
            className="btn primary"
            onClick={() => requestNavigate({ view: 'services', focusId: 'store:terraria' })}
          >
            Browse games
          </button>
        </div>
      ) : (
        <div className="gs-body">
          {games.length > 1 && (
            <div className="gs-rail">
              {games.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className={`gs-rail-item ${g.id === selectedId ? 'active' : ''}`}
                  onClick={() => setSelectedId(g.id)}
                >
                  <AppLogo slug={g.slug} name={g.name} size="lg" />
                  <span className="gs-rail-name">{g.name}</span>
                  <StatusDot status={g.status} />
                </button>
              ))}
            </div>
          )}
          {selected && (
            <GameControl
              key={selected.id}
              svc={selected}
              canWrite={canWrite}
              canManage={canManage}
              onChanged={load}
            />
          )}
        </div>
      )}
    </div>
  );
}

// ── Painel de controlo de um servidor de jogo ────────────────────────────────

function GameControl({
  svc,
  canWrite,
  canManage,
  onChanged,
}: {
  svc: GameService;
  canWrite: boolean;
  canManage: boolean;
  onChanged: () => Promise<void>;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [players, setPlayers] = useState<Players | null>(null);

  const running = svc.status === 'running' || svc.status === 'updating';
  const transitional = svc.status === 'installing' || svc.status === 'updating';
  const cfg = svc.terraria ?? TERRARIA_DEFAULTS;
  const connectAddr = running && svc.publicAccess ? serviceConnectAddress(svc.port) : null;
  const busyAll = busy || transitional;

  // Contagem de jogadores ao vivo: enquanto o servidor corre, sonda a REST do
  // TShock a cada 5s. `available:false` (servidor a arrancar, REST em baixo) só
  // significa "sem contagem" — a UI cai para "Up to N", nunca dá erro.
  useEffect(() => {
    if (!running) {
      setPlayers(null);
      return;
    }
    let cancelled = false;
    const poll = async (): Promise<void> => {
      try {
        const p = await api<Players>('GET', `/services/${svc.id}/players`);
        if (!cancelled) setPlayers(p);
      } catch {
        /* transitório — mantém o último valor */
      }
    };
    void poll();
    const t = window.setInterval(() => void poll(), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, [svc.id, running]);

  const act = async (action: 'start' | 'stop' | 'restart' | 'repair'): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await api('POST', `/services/${svc.id}/action`, { action });
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Tornar jogável = expor a porta na LAN (integração public-access). É o que
  // deixa alguém ligar-se de fora; sem ela, o servidor só vive no loopback.
  // Mesmo aviso que a loja dá, porque salta o login do Pocketme.
  const makeJoinable = async (): Promise<void> => {
    if (
      !confirm(
        `Let players on your network join "${svc.name}"?\n\n` +
          'This opens the game port so anyone who can reach this computer can connect. ' +
          "The game has its own optional password — it does not use Pocketme's sign-in.",
      )
    )
      return;
    setBusy(true);
    setError('');
    try {
      await api('PATCH', `/services/${svc.id}/integrations`, {
        integrations: [...new Set([...svc.integrations, 'public-access'])],
      });
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gs-control">
      <header className="gs-hero">
        <AppLogo slug={svc.slug} name={svc.name} size="xl" />
        <div className="gs-hero-id">
          <h3>{svc.name}</h3>
          <div className="gs-hero-meta">
            <StatusPill status={svc.status} />
            {players?.available ? (
              <span className="gs-chip live" title="Players online now">
                <Users size={13} aria-hidden /> {players.online} / {players.max} online
              </span>
            ) : (
              <span className="gs-chip"><Users size={13} aria-hidden /> Up to {cfg.maxPlayers}</span>
            )}
            <span className="gs-chip">{worldSizeLabel(cfg.worldSize)} · {difficultyLabel(cfg.difficulty)}</span>
            {cfg.password && <span className="gs-chip"><ShieldCheck size={13} aria-hidden /> Password</span>}
          </div>
        </div>
        <div className="gs-hero-actions">
          {canWrite &&
            (running ? (
              <button type="button" className="btn" disabled={busyAll} onClick={() => void act('stop')}>
                <Square size={14} aria-hidden /> Stop
              </button>
            ) : (
              <button type="button" className="btn primary" disabled={busyAll} onClick={() => void act('start')}>
                <Play size={14} aria-hidden /> Start
              </button>
            ))}
          {canWrite && (
            <button type="button" className="btn ghost" disabled={busyAll} onClick={() => void act('restart')}>
              <RotateCw size={14} aria-hidden /> Restart
            </button>
          )}
          {canWrite && svc.status === 'error' && (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => void act('repair')}>
              <Wrench size={14} aria-hidden /> Repair
            </button>
          )}
        </div>
      </header>

      {error && <p className="error-text" role="alert">{error}</p>}

      {transitional && (
        <p className="svc-provisioning">
          <span className="svc-spinner" aria-hidden />
          {svc.status === 'installing' ? 'Setting up…' : 'Updating…'}
        </p>
      )}

      {/* Como ligar-se ao servidor */}
      <section className="svc-detail-section">
        <h3>Join address</h3>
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
        ) : !svc.publicAccess ? (
          <div>
            <p className="svc-net-note warn" role="note">
              <ShieldCheck size={14} aria-hidden /> Private — reachable only from this computer. Make it joinable so
              friends on your network can connect.
            </p>
            {canWrite && (
              <button type="button" className="btn primary sm" disabled={busyAll} onClick={() => void makeJoinable()}>
                <Globe size={13} aria-hidden /> Make joinable
              </button>
            )}
          </div>
        ) : (
          <p className="svc-net-note warn" role="note">Start the server to get a join address.</p>
        )}
      </section>

      {players?.available && players.online > 0 && (
        <section className="svc-detail-section">
          <h3>Players online ({players.online})</h3>
          {players.players.length > 0 ? (
            <div className="gs-players">
              {players.players.map((name) => (
                <span key={name} className="gs-chip"><Users size={12} aria-hidden /> {name}</span>
              ))}
            </div>
          ) : (
            <p className="svc-net-note">{players.online} online.</p>
          )}
        </section>
      )}

      <GameSettings svc={svc} canWrite={canWrite} canManage={canManage} disabled={busyAll} onChanged={onChanged} />
    </div>
  );
}

// ── Definições do servidor (config em quente + mundo novo) ────────────────────

function GameSettings({
  svc,
  canWrite,
  canManage,
  disabled,
  onChanged,
}: {
  svc: GameService;
  canWrite: boolean;
  canManage: boolean;
  disabled: boolean;
  onChanged: () => Promise<void>;
}): JSX.Element {
  const cfg = svc.terraria ?? TERRARIA_DEFAULTS;
  const [live, setLive] = useState<TerrariaConfig>(cfg);
  const [creating, setCreating] = useState(false);
  const [world, setWorld] = useState<TerrariaConfig>(cfg);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Re-sincroniza os campos "em quente" quando a config muda (após guardar/recarregar).
  useEffect(() => {
    setLive(svc.terraria ?? TERRARIA_DEFAULTS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc.terraria]);

  const liveDirty =
    live.maxPlayers !== cfg.maxPlayers || live.password !== cfg.password || live.motd !== cfg.motd;
  const busyAll = busy || disabled;

  const saveLive = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await api('PATCH', `/services/${svc.id}/game`, {
        ...cfg,
        maxPlayers: live.maxPlayers,
        password: live.password,
        motd: live.motd,
      });
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const createWorld = async (): Promise<void> => {
    if (!world.worldName.trim()) return;
    if (
      !confirm(
        `Create a new world for "${svc.name}"?\n\n` +
          `The current world is permanently deleted and replaced with a fresh ` +
          `${worldSizeLabel(world.worldSize)} · ${difficultyLabel(world.difficulty)} world.`,
      )
    )
      return;
    setBusy(true);
    setError('');
    try {
      // Guarda a config do novo mundo (tamanho/dificuldade/nome) e regenera.
      await api('PATCH', `/services/${svc.id}/game`, {
        ...world,
        maxPlayers: live.maxPlayers,
        password: live.password,
        motd: live.motd,
      });
      await api('POST', `/services/${svc.id}/reset-world`);
      setCreating(false);
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="svc-detail-section">
      <h3>Server settings</h3>
      {error && <p className="error-text" role="alert">{error}</p>}
      <TerrariaFields value={live} onChange={setLive} liveOnly disabled={!canWrite || busyAll} />
      {canWrite && (
        <div className="svc-form-actions">
          <button type="button" className="btn primary sm" disabled={!liveDirty || busyAll} onClick={() => void saveLive()}>
            {busy && !creating ? 'Saving…' : 'Save'}
          </button>
          <span className="svc-hint">Saving restarts the server — players are briefly disconnected.</span>
        </div>
      )}

      <div className="svc-world">
        <div className="svc-world-facts">
          <GsStat label="World" value={cfg.worldName} />
          <GsStat label="Size" value={worldSizeLabel(cfg.worldSize)} />
          <GsStat label="Difficulty" value={difficultyLabel(cfg.difficulty)} />
        </div>
        {canManage && !creating && (
          <button
            type="button"
            className="btn ghost sm danger"
            disabled={busyAll}
            title="Generate a fresh world — deletes the current one"
            onClick={() => {
              setWorld(cfg);
              setCreating(true);
            }}
          >
            <RotateCw size={13} aria-hidden /> New world…
          </button>
        )}
      </div>

      {creating && (
        <div className="svc-new-world">
          <p className="svc-net-note warn" role="note">
            <ShieldCheck size={14} aria-hidden /> A new world <strong>permanently deletes</strong> the current one. Size,
            difficulty and name are fixed once it's created.
          </p>
          <TerrariaFields value={world} onChange={setWorld} worldOnly disabled={busyAll} />
          <div className="svc-form-actions">
            <button type="button" className="btn ghost sm" disabled={busyAll} onClick={() => setCreating(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn danger sm"
              disabled={busyAll || !world.worldName.trim()}
              onClick={() => void createWorld()}
            >
              {busy ? 'Creating…' : 'Create new world'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

// ── Peças pequenas ───────────────────────────────────────────────────────────

function GsStat({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="svc-stat">
      <span className="svc-stat-label">{label}</span>
      <strong className="svc-stat-value">{value}</strong>
    </div>
  );
}

function StatusPill({ status }: { status: string }): JSX.Element {
  const cls = status === 'running' ? 'ok' : status === 'stopped' ? '' : status === 'error' ? 'err' : 'warn';
  const label =
    status === 'running' ? 'Running' :
    status === 'stopped' ? 'Stopped' :
    status === 'updating' ? 'Updating' :
    status === 'installing' ? 'Installing' : 'Error';
  return <span className={`svc-pill ${cls}`}><span className="svc-dot" aria-hidden /> {label}</span>;
}

function StatusDot({ status }: { status: string }): JSX.Element {
  const cls = status === 'running' ? 'ok' : status === 'error' ? 'err' : '';
  return <span className={`gs-dot ${cls}`} aria-hidden title={status} />;
}
