import { execFile } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import { promisify } from 'node:util';

/**
 * The Services module's Docker driver: talks to the daemon by spawning the
 * `docker` CLI rather than using the Engine API, since the CLI is portable
 * across Node (dev/tests) and the compiled Bun sidecar with no socket clients or
 * native dependencies. Each function is deliberately thin — orchestration lives
 * in services.ts.
 */

const exec = promisify(execFile);

/** Generous timeout: a first image pull can take minutes. */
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
 * Is a Docker-usable GPU present? True only when the daemon knows the
 * nvidia runtime, the necessary condition for `docker run --gpus all` not to
 * fail. Best-effort: any error means false, so an accelerated app degrades to
 * CPU instead of breaking provisioning.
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
  /** [host port, container port] */
  ports: [number, number][];
  /**
   * Host address the ports bind to. Loopback by default, so the container is
   * reachable only from the machine itself and access from outside must go
   * through the authenticated reverse-proxy. Binding 0.0.0.0 exposes the app to
   * anyone who knows IP:port, with no login — only ever on purpose, via the
   * public-access integration.
   */
  bindAddress?: string;
  /**
   * Ports always bound to loopback regardless of bindAddress, for auxiliary
   * services that must stay private to the machine even when the app itself is
   * exposed on the LAN.
   */
  portsLoopback?: [number, number][];
  /** [volume name, mount path] */
  volumes: [string, string][];
  env: Record<string, string>;
  /** Command arguments passed to the image after its name, such as a game
   *  server's world-creation flags. */
  command?: string[];
  /**
   * Passes `--gpus <value>` to `docker run` to give the app GPU access. Never
   * set this blindly: without the host toolkit, `docker run --gpus` fails
   * outright. Callers must confirm with dockerHasGpu() first.
   */
  gpus?: string;
}

export async function pullImage(image: string): Promise<void> {
  await exec('docker', ['pull', image], { timeout: PULL_TIMEOUT });
}

export async function runContainer(spec: ContainerSpec): Promise<void> {
  const args = ['run', '-d', '--name', spec.name, '--restart', 'unless-stopped'];
  const bind = spec.bindAddress ?? '127.0.0.1';
  // GPU before ports and volumes: flag order is free, but it belongs with the
  // other daemon options, ahead of the image.
  if (spec.gpus) args.push('--gpus', spec.gpus);
  for (const [host, container] of spec.ports) args.push('-p', `${bind}:${host}:${container}`);
  // Ports private to the machine (always loopback), apart from the app's bind.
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

/** Removes the container, forcing a stop if needed. Silent if it doesn't exist. */
export async function removeContainer(name: string): Promise<void> {
  try {
    await exec('docker', ['rm', '-f', name], { timeout: CMD_TIMEOUT });
  } catch {
    /* already gone — goal achieved */
  }
}

/** Deletes a volume (the app's data). Silent if absent or still in use. */
export async function removeVolume(name: string): Promise<void> {
  try {
    await exec('docker', ['volume', 'rm', name], { timeout: CMD_TIMEOUT });
  } catch {
    /* volume inexistente ou ainda referenciado */
  }
}

/**
 * Runs a shell script in a throwaway Alpine container with a named volume
 * mounted — the only way to prepare or fix a file inside a Docker volume from
 * here, since unlike a bind mount there's no host path to touch with `fs`. Used
 * to seed config an app won't accept through env vars.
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
   * CPU percentage relative to the *whole* host (0-100, like a task manager).
   * `docker stats` reports per-core-aggregated, where 100% means one full core,
   * so a process using slightly more than one core reads as "104%" on an
   * otherwise idle many-core host — confusing, and it looks impossible. Dividing
   * by the host's core count gives a number that never does.
   */
  cpu: number;
  /** Memory used, in bytes. */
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

/** A volume's usage in bytes. Best-effort — 0 if unavailable. */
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

/** Converts "123.4MiB", "1.5GB", "512kB", "0B" into bytes. SI and binary. */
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
 * First free TCP port from `base` upwards, found by opening and closing a
 * server (which behaves the same in Node and Bun), so we don't collide with
 * whatever already listens on the host.
 */
export async function findFreePort(base: number, tries = 50): Promise<number> {
  // The sidecar runs without root, and an unprivileged process can never bind
  // below 1024, so mapping the host there is impossible. When the container's
  // target port is privileged, the search starts at the first unprivileged port
  // — otherwise it would sweep only ports that always fail and give up with
  // "No free port".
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
