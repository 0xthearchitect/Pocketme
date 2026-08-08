import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * O que o servidor Pocketme custa à máquina onde corre, para o dashboard.
 *
 * Mede-se o *processo do servidor*, não a máquina: saber que o computador está
 * a 40% de CPU não diz nada sobre o Pocketme, e é isso que interessa a quem o
 * aloja. Os totais da máquina entram só como escala — sem eles "124 MB" não se
 * lê como muito nem pouco.
 *
 * Tudo é lido localmente (node:os, node:fs, process). Não há aqui nenhuma
 * chamada à internet — nem para IP público, nem para testar ligação: o Pocketme
 * funciona sem rede (docs/01_Visao.md) e um dashboard que falha offline
 * contraria isso.
 */

/** Bytes, como todos os tamanhos daqui — quem mostra é que escolhe a unidade. */
export interface Usage {
  used: number;
  total: number;
}

export interface SystemInfo {
  cpu: {
    /** Fração de 0 a 1 da capacidade total da máquina gasta pelo servidor. */
    usage: number;
    cores: number;
    model: string;
  };
  /** Memória residente do servidor, sobre a RAM da máquina. */
  memory: Usage;
  /** Dados do Pocketme no disco, sobre o tamanho desse disco. */
  storage: Usage | null;
  network: {
    hostname: string;
    /** O nome por onde o servidor se anuncia na LAN (mDNS): `<mdnsName>.local`. */
    mdnsName: string;
    /** IPv4 por onde a máquina é alcançável (sem pontes de contentores). */
    interfaces: { name: string; address: string }[];
    /** HTTPS local ligado? (terminador TLS em 127.0.0.1:httpsPort, para apps
     * como o Vaultwarden que exigem https). */
    httpsEnabled: boolean;
    httpsPort: number;
    /** A app é servida a browsers? (acesso pelo browser em http://<host>:<porta>
     * — ver core/web.ts). Desligado por omissão. */
    webEnabled: boolean;
  };
  server: {
    edition: string;
    /** Segundos desde o arranque do processo do servidor. */
    uptime: number;
    address: string;
    modules: string[];
    /** Utilizadores com ligação WebSocket ativa. */
    online: number;
    platform: string;
  };
}

/**
 * CPU gasto pelo processo do servidor, como fração da máquina inteira.
 *
 * process.cpuUsage() dá tempo de CPU acumulado, por isso mede-se o que ele
 * cresce durante uma janela e compara-se com o tempo de relógio dessa janela
 * vezes o número de núcleos — a capacidade que a máquina tinha para dar.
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

/** A pasta de dados toda, e não só a BD: é lá que os anexos virão parar. */
export function dataSize(dbPath: string): number {
  if (dbPath === ':memory:') return 0;
  try {
    return dirSize(path.dirname(dbPath));
  } catch {
    return 0;
  }
}

/** Espaço do disco onde os dados vivem — a escala do que o Pocketme lá ocupa. */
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
 * Pontes e túneis de contentores/VMs: existem na máquina mas não são por onde
 * se lhe chega. O nome é o único sinal portável — não há API que diga "esta é a
 * placa de rede de verdade" —, por isso a lista é conservadora: `br-<hash>` e
 * `docker0` são do Docker, `virbr` do libvirt, `vmnet`/`vboxnet` de VMs, `veth`
 * são as pontas dentro dos contentores. Um `br0` feito à mão não entra aqui, e
 * VPNs (wg, tun) também não: por essas chega-se mesmo ao servidor.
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
