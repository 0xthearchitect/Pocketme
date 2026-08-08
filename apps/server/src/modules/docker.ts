import { execFile } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import { promisify } from 'node:util';

/**
 * Driver Docker do módulo Services: fala com o daemon pela CLI `docker` (spawn),
 * não pela Engine API — a CLI é portável entre o Node (dev/testes) e o Bun do
 * sidecar compilado sem clientes de socket nem dependências nativas. O
 * utilizador tem de estar no grupo `docker` (ou rootless), como qualquer uso do
 * Docker. Cada função é fina de propósito: a orquestração vive em services.ts.
 */

const exec = promisify(execFile);

/** Timeout generoso: um `pull` de imagem pode demorar minutos à primeira. */
const PULL_TIMEOUT = 15 * 60 * 1000;
const CMD_TIMEOUT = 2 * 60 * 1000;

export async function dockerAvailable(): Promise<boolean> {
  try {
    await exec('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Há uma GPU utilizável pelo Docker? Verdadeiro só quando o daemon conhece o
 * runtime `nvidia` (nvidia-container-toolkit instalado) — a condição necessária
 * para `docker run --gpus all` não falhar. Best-effort: qualquer erro → false,
 * para uma app com aceleração cair graciosamente para CPU em vez de rebentar o
 * provisionamento. `docker info` lista os runtimes registados no daemon.
 */
export async function dockerHasGpu(): Promise<boolean> {
  try {
    const { stdout } = await exec('docker', ['info', '--format', '{{.Runtimes}}'], {
      timeout: 5000,
    });
    return /nvidia/i.test(stdout);
  } catch {
    return false;
  }
}

export interface ContainerSpec {
  name: string;
  image: string;
  /** [porta no host, porta no container] */
  ports: [number, number][];
  /**
   * Endereço do host a que as portas se ligam. 127.0.0.1 por omissão: o
   * container fica alcançável só da própria máquina, nunca da LAN — o acesso de
   * fora passa obrigatoriamente pelo reverse-proxy autenticado (service-proxy.ts).
   * Ligar a 0.0.0.0 expõe a app a quem souber IP:porta, sem login: só o fazer
   * de propósito (integração "public-access"), nunca por omissão.
   */
  bindAddress?: string;
  /**
   * Portas SEMPRE ligadas a 127.0.0.1, independentemente de bindAddress — para
   * serviços auxiliares que têm de ficar privados à máquina mesmo quando a app
   * está exposta na LAN (public-access). Ex.: a REST API do TShock, que serve
   * a contagem de jogadores ao Pocketme mas nunca deve ir para fora.
   */
  portsLoopback?: [number, number][];
  /** [nome do volume, caminho de montagem] */
  volumes: [string, string][];
  env: Record<string, string>;
  /** Argumentos de comando (CMD) a passar à imagem, depois do nome. Ex.: as
   *  flags de criação de mundo do servidor de Terraria (-autocreate, -worldname). */
  command?: string[];
  /**
   * Passa `--gpus <valor>` ao `docker run` (ex.: 'all') para dar acesso à(s)
   * GPU(s) à app — só faz sentido com o nvidia-container-toolkit instalado no
   * host. Nunca preencher às cegas: sem o toolkit o `docker run --gpus` FALHA.
   * Quem provisiona deve confirmar com dockerHasGpu() antes de o pôr.
   */
  gpus?: string;
}

export async function pullImage(image: string): Promise<void> {
  await exec('docker', ['pull', image], { timeout: PULL_TIMEOUT });
}

export async function runContainer(spec: ContainerSpec): Promise<void> {
  const args = ['run', '-d', '--name', spec.name, '--restart', 'unless-stopped'];
  const bind = spec.bindAddress ?? '127.0.0.1';
  // GPU antes das portas/volumes — a ordem das flags do `docker run` é livre, mas
  // mantém-se junto às outras opções do daemon, antes da imagem.
  if (spec.gpus) args.push('--gpus', spec.gpus);
  for (const [host, container] of spec.ports) args.push('-p', `${bind}:${host}:${container}`);
  // Portas privadas à máquina (sempre loopback), à parte do bindAddress da app.
  for (const [host, container] of spec.portsLoopback ?? []) args.push('-p', `127.0.0.1:${host}:${container}`);
  for (const [volume, mount] of spec.volumes) args.push('-v', `${volume}:${mount}`);
  for (const [key, value] of Object.entries(spec.env)) args.push('-e', `${key}=${value}`);
  args.push(spec.image);
  if (spec.command) args.push(...spec.command);
  await exec('docker', args, { timeout: CMD_TIMEOUT });
}

export async function startContainer(name: string): Promise<void> {
  await exec('docker', ['start', name], { timeout: CMD_TIMEOUT });
}

export async function stopContainer(name: string): Promise<void> {
  await exec('docker', ['stop', '-t', '10', name], { timeout: CMD_TIMEOUT });
}

export async function restartContainer(name: string): Promise<void> {
  await exec('docker', ['restart', '-t', '10', name], { timeout: CMD_TIMEOUT });
}

/** Remove o container (parando-o à força se preciso). Silencioso se não existe. */
export async function removeContainer(name: string): Promise<void> {
  try {
    await exec('docker', ['rm', '-f', name], { timeout: CMD_TIMEOUT });
  } catch {
    /* já não existe — objetivo cumprido */
  }
}

/** Apaga um volume (os dados da app). Silencioso se não existe / está em uso. */
export async function removeVolume(name: string): Promise<void> {
  try {
    await exec('docker', ['volume', 'rm', name], { timeout: CMD_TIMEOUT });
  } catch {
    /* volume inexistente ou ainda referenciado */
  }
}

/**
 * Corre um script `sh` num container Alpine descartável com um volume nomeado
 * montado — a única forma de preparar/corrigir um ficheiro dentro de um volume
 * Docker a partir daqui, já que (ao contrário de uma bind mount) não há um
 * caminho no filesystem do host para lhe mexer diretamente com `fs`. Usado
 * para semear config que uma app não aceita por env var (ver
 * seedJellyfinBaseUrl em services.ts).
 */
export async function runInVolume(volume: string, mountPath: string, script: string): Promise<void> {
  await exec('docker', ['run', '--rm', '-v', `${volume}:${mountPath}`, 'alpine', 'sh', '-c', script], {
    timeout: CMD_TIMEOUT,
  });
}

export interface Inspect {
  exists: boolean;
  running: boolean;
  /** ISO do arranque do processo do container (State.StartedAt). */
  startedAt: string | null;
  /** created | running | paused | restarting | removing | exited | dead | absent */
  status: string;
}

export async function inspectContainer(name: string): Promise<Inspect> {
  try {
    const { stdout } = await exec(
      'docker',
      ['inspect', name, '--format', '{{.State.Running}}|{{.State.StartedAt}}|{{.State.Status}}'],
      { timeout: 15000 },
    );
    const [running, startedAt, status] = stdout.trim().split('|');
    return {
      exists: true,
      running: running === 'true',
      startedAt: startedAt && startedAt !== '0001-01-01T00:00:00Z' ? startedAt : null,
      status: status ?? 'unknown',
    };
  } catch {
    return { exists: false, running: false, startedAt: null, status: 'absent' };
  }
}

export interface LiveStats {
  /**
   * Percentagem de CPU relativa ao host TODO (0–100, como o Gestor de Tarefas).
   * `docker stats` reporta por-núcleo-agregado (100% = 1 núcleo cheio, por isso
   * um processo que usa pouco mais de um núcleo aparece como "104%" mesmo num
   * host de 12 núcleos ocioso a 91%) — confuso para quem não lê `docker stats`
   * todos os dias, e parece um valor absurdo/inconsistente (aconteceu com o
   * Terraria: o loop de simulação do jogo ocupa ~1 núcleo mesmo sem jogadores,
   * mesmo dias depois de instalado — não é um pico do arranque). Dividimos pelo
   * nº de núcleos do host para dar um número que nunca "parece impossível".
   */
  cpu: number;
  /** Memória usada, em bytes. */
  memBytes: number;
}

const HOST_CPUS = Math.max(1, os.cpus().length);

export async function containerStats(name: string): Promise<LiveStats | null> {
  try {
    const { stdout } = await exec(
      'docker',
      ['stats', '--no-stream', '--format', '{{.CPUPerc}}|{{.MemUsage}}', name],
      { timeout: 12000 },
    );
    const [cpuPart = '', memPart = ''] = stdout.trim().split('|');
    const cpuPerCore = Number.parseFloat(cpuPart.replace('%', '').trim()) || 0;
    const cpu = cpuPerCore / HOST_CPUS;
    const used = (memPart.split('/')[0] ?? '').trim(); // "123.4MiB / 1.5GiB" → "123.4MiB"
    return { cpu: Math.round(cpu * 10) / 10, memBytes: parseSize(used) };
  } catch {
    return null;
  }
}

/** Uso de um volume em bytes (System.df -v). Best-effort — 0 se não der. */
export async function volumeSize(name: string): Promise<number> {
  try {
    const { stdout } = await exec(
      'docker',
      ['system', 'df', '-v', '--format', '{{json .Volumes}}'],
      { timeout: 15000 },
    );
    const volumes = JSON.parse(stdout.trim()) as { Name: string; Size: string }[];
    const found = volumes.find((v) => v.Name === name);
    return found ? parseSize(found.Size) : 0;
  } catch {
    return 0;
  }
}

/** Converte "123.4MiB", "1.5GB", "512kB", "0B" em bytes. Aceita SI e binário. */
function parseSize(text: string): number {
  const match = /([\d.]+)\s*([A-Za-z]*)/.exec(text.trim());
  if (!match) return 0;
  const value = Number.parseFloat(match[1] ?? '0');
  const unit = (match[2] ?? 'B').toLowerCase();
  const factors: Record<string, number> = {
    b: 1,
    kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12,
    kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4,
  };
  return Math.round(value * (factors[unit] ?? 1));
}

/**
 * Primeira porta TCP livre a partir de `base` (tenta abrir e fechar um servidor
 * — funciona igual em Node e Bun). Serve para não colidir com o que já escuta no
 * host (o 3000 costuma estar ocupado).
 */
export async function findFreePort(base: number, tries = 50): Promise<number> {
  // O sidecar corre sem root: um processo não-privilegiado NUNCA consegue fazer
  // bind a uma porta <1024 (EACCES), por isso mapear o host aí é impossível.
  // Se a porta-alvo do container for privilegiada (ex.: o Roundcube serve na 80),
  // arranca a procura na primeira porta não-privilegiada — senão a busca varria
  // só portas que dão sempre EACCES e rebentava com "No free port" (→ 500 no
  // install). Não afeta as apps com portas altas (3000/7777/7878).
  const start = Math.max(base, 1024);
  for (let port = start; port < start + tries; port++) {
    if (await isPortFree(port)) return port;
  }
  throw new Error(`No free port starting from ${start}`);
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '0.0.0.0');
  });
}
