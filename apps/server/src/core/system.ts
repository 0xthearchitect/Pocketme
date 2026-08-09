import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * What the Pocketme server costs the machine it runs on, for the dashboard.
 *
 * Measures the server *process*, not the machine — the host's own CPU load says
 * nothing about Pocketme. Machine totals are included only as scale.
 *
 * Everything is read locally (node:os, node:fs, process); there are no network
 * calls here, since Pocketme works offline and a dashboard that fails without
 * internet would contradict that.
 */

/** Bytes, like every size here — the caller picks the unit to display. */
export interface Usage {
  used: number;
  total: number;
}

export interface SystemInfo {
  cpu: {
    /** 0-1 fraction of the machine's total capacity used by the server. */
    usage: number;
    cores: number;
    model: string;
  };
  /** The server's resident memory, against the machine's RAM. */
  memory: Usage;
  /** Pocketme's data on disk, against that disk's size. */
  storage: Usage | null;
  network: {
    hostname: string;
    /** The name the server announces itself as on the LAN: `<mdnsName>.local`. */
    mdnsName: string;
    /** IPv4 addresses the machine is reachable on (container bridges excluded). */
    interfaces: { name: string; address: string }[];
    /** Local HTTPS on? (TLS terminator for apps that require https.) */
    httpsEnabled: boolean;
    httpsPort: number;
    /** Is the app served to browsers? (see core/web.ts). Off by default. */
    webEnabled: boolean;
  };
  server: {
    edition: string;
    /** Seconds since the server process started. */
    uptime: number;
    address: string;
    modules: string[];
    /** Users with an active WebSocket connection. */
    online: number;
    platform: string;
  };
}

/**
 * CPU used by the server process, as a fraction of the whole machine.
 *
 * process.cpuUsage() gives cumulative CPU time, so this measures its growth over
 * a window and compares it against that window's wall time times the core count
 * — the capacity the machine had to give.
 */
export async function processCpuUsage(ms: number): Promise<number> {
  const startCpu = process.cpuUsage();
  const startedAt = process.hrtime.bigint();
  await new Promise((resolve) => setTimeout(resolve, ms));
  const spent = process.cpuUsage(startCpu);
  const elapsed = Number(process.hrtime.bigint() - startedAt) / 1000;
  const capacity = elapsed * os.cpus().length;
  if (capacity <= 0) return 0;
  const share = (spent.user + spent.system) / capacity;
  return Math.min(1, Math.max(0, share));
}

const fileSize = (target: string): number => {
  try {
    return fs.statSync(target).size;
  } catch {
    return 0;
  }
};

function dirSize(target: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) total += dirSize(full);
    else if (entry.isFile()) total += fileSize(full);
  }
  return total;
}

/** The whole data folder, not just the DB — attachments land there too. */
export function dataSize(dbPath: string): number {
  if (dbPath === ':memory:') return 0;
  try {
    return dirSize(path.dirname(dbPath));
  } catch {
    return 0;
  }
}

/** Size of the disk the data lives on — the scale for what Pocketme uses. */
export function diskTotal(dbPath: string): number | null {
  const target = dbPath === ':memory:' ? process.cwd() : path.dirname(dbPath);
  try {
    const stat = fs.statfsSync(target);
    return stat.blocks * stat.bsize;
  } catch {
    return null;
  }
}

/**
 * Container and VM bridges: present on the machine, but not how anyone reaches
 * it. The interface name is the only portable signal — no API says "this is the
 * real NIC" — so the list stays conservative. A hand-made `br0` is not matched,
 * and neither are VPNs (wg, tun), which do reach the server.
 */
const CONTAINER_IFACE = /^(br-|docker|veth|virbr|vmnet|vboxnet)/;

export function localInterfaces(): { name: string; address: string }[] {
  return Object.entries(os.networkInterfaces())
    .filter(([name]) => !CONTAINER_IFACE.test(name))
    .flatMap(([name, addresses]) =>
      (addresses ?? [])
        .filter((entry) => entry.family === 'IPv4' && !entry.internal)
        .map((entry) => ({ name, address: entry.address })),
    );
}
