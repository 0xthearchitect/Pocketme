import dgram from 'node:dgram';
import dnsPacket from 'dns-packet';
import type { FastifyInstance } from 'fastify';
import { effectiveMdnsName } from './mdns.js';
import { localInterfaces } from './system.js';

/**
 * LLMNR responder (RFC 4795) — the Windows-native equivalent of mDNS, on by
 * default there. It makes the server resolve by its *plain* name (no `.local`),
 * which is what Windows asks for on its own, with nothing to install.
 *
 * This complements core/mdns.ts: mDNS covers Apple/mobile/Linux+Avahi via
 * `<name>.local`, LLMNR covers Windows via the plain name, so each OS resolves
 * in the protocol it already speaks.
 *
 * LLMNR is DNS on the wire over UDP multicast, but unlike mDNS the *response* is
 * unicast back to the asker. Best-effort: if the socket won't bind it warns and
 * degrades to a no-op.
 */

const LLMNR_ADDR = '224.0.0.252';
const LLMNR_PORT = 5355;

export interface LlmnrHandle {
  stop(): void;
}

const NOOP: LlmnrHandle = { stop() {} };

export function startLlmnr(app: FastifyInstance): LlmnrHandle {
  const db = app.db;
  const bindIp = localInterfaces()[0]?.address ?? null;
  if (!bindIp) {
    // Loopback only — nothing useful to resolve on the LAN.
    return NOOP;
  }

  try {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    socket.on('error', (err) => {
      app.log.warn({ err }, 'LLMNR: socket error — Windows name resolution unavailable');
      try {
        socket.close();
      } catch {
        /* already closed */
      }
    });

    socket.on('message', (msg, rinfo) => {
      let packet: dnsPacket.Packet;
      try {
        packet = dnsPacket.decode(msg);
      } catch {
        return; // not valid DNS — ignore
      }
      // Queries only (QR=0).
      if (packet.type !== 'query' || !packet.questions?.length) return;

      const target = effectiveMdnsName(db).toLowerCase();
      const answers = [] as dnsPacket.Answer[];
      for (const q of packet.questions) {
        const type = q.type as string;
        // LLMNR asks for the plain name (a single label, no `.local`).
        if ((type === 'A' || type === 'ANY') && q.name.toLowerCase() === target) {
          answers.push({ type: 'A', name: q.name, ttl: 30, data: bindIp });
        }
      }
      if (answers.length === 0) return;

      // Unicast response back to the asker — the LLMNR model, unlike mDNS.
      const response = dnsPacket.encode({
        type: 'response',
        id: packet.id,
        flags: dnsPacket.AUTHORITATIVE_ANSWER,
        questions: packet.questions,
        answers,
      });
      socket.send(response, rinfo.port, rinfo.address, (err) => {
        if (err) app.log.warn({ err }, 'LLMNR: failed to respond');
      });
    });

    socket.bind(LLMNR_PORT, () => {
      try {
        socket.addMembership(LLMNR_ADDR, bindIp);
        app.log.info(`LLMNR: answering to "${effectiveMdnsName(db)}" (Windows) on ${bindIp}`);
      } catch (err) {
        app.log.warn({ err }, 'LLMNR: could not join the multicast group — unavailable');
      }
    });

    return {
      stop() {
        try {
          socket.close();
        } catch {
          /* already closed */
        }
      },
    };
  } catch (err) {
    app.log.warn({ err }, 'LLMNR: did not start (port 5355 may be taken) — continuing without Windows name resolution');
    return NOOP;
  }
}
