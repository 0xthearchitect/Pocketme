import dgram from 'node:dgram';
import dnsPacket from 'dns-packet';
import type { FastifyInstance } from 'fastify';
import { effectiveMdnsName } from './mdns.js';
import { localInterfaces } from './system.js';

/**
 * Respondedor LLMNR (Link-Local Multicast Name Resolution, RFC 4795) — o
 * equivalente nativo do mDNS no mundo Windows, ligado por omissão em todas as
 * versões recentes. Faz o servidor resolver pelo nome SIMPLES (sem `.local`),
 * que é o que o Windows pergunta sozinho: um PC Windows na rede escreve
 * `pocketme` e chega aqui, sem instalar nada nem mexer em settings.
 *
 * Complementa o mDNS (core/mdns.ts): mDNS cobre Apple/telemóvel/Linux+Avahi por
 * `<nome>.local`; o LLMNR cobre Windows pelo nome simples. Juntos, cada SO
 * resolve pela linguagem que já fala nativamente.
 *
 * LLMNR é DNS no fio (reutilizamos dns-packet) sobre UDP multicast 224.0.0.252
 * na porta 5355. Ao contrário do mDNS, a RESPOSTA é unicast, de volta a quem
 * perguntou. Best-effort: se o socket não liga (a porta ocupada pelo próprio
 * serviço do SO), regista aviso e degrada para no-op.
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
    // Só loopback — nada de útil a resolver na LAN.
    return NOOP;
  }

  try {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    socket.on('error', (err) => {
      app.log.warn({ err }, 'LLMNR: erro no socket — resolução por nome (Windows) indisponível');
      try {
        socket.close();
      } catch {
        /* já fechado */
      }
    });

    socket.on('message', (msg, rinfo) => {
      let packet: dnsPacket.Packet;
      try {
        packet = dnsPacket.decode(msg);
      } catch {
        return; // não é DNS válido — ignora
      }
      // Só queries (QR=0). type 'query' no dns-packet.
      if (packet.type !== 'query' || !packet.questions?.length) return;

      const target = effectiveMdnsName(db).toLowerCase();
      const answers = [] as dnsPacket.Answer[];
      for (const q of packet.questions) {
        const type = q.type as string;
        // LLMNR pergunta o nome SIMPLES (uma etiqueta, sem `.local`).
        if ((type === 'A' || type === 'ANY') && q.name.toLowerCase() === target) {
          answers.push({ type: 'A', name: q.name, ttl: 30, data: bindIp });
        }
      }
      if (answers.length === 0) return;

      // Resposta unicast de volta a quem perguntou (o modelo do LLMNR, ao
      // contrário do mDNS que responde em multicast).
      const response = dnsPacket.encode({
        type: 'response',
        id: packet.id,
        flags: dnsPacket.AUTHORITATIVE_ANSWER,
        questions: packet.questions,
        answers,
      });
      socket.send(response, rinfo.port, rinfo.address, (err) => {
        if (err) app.log.warn({ err }, 'LLMNR: falha ao responder');
      });
    });

    socket.bind(LLMNR_PORT, () => {
      try {
        socket.addMembership(LLMNR_ADDR, bindIp);
        app.log.info(`LLMNR: a responder a "${effectiveMdnsName(db)}" (Windows) em ${bindIp}`);
      } catch (err) {
        app.log.warn({ err }, 'LLMNR: não conseguiu juntar-se ao grupo multicast — indisponível');
      }
    });

    return {
      stop() {
        try {
          socket.close();
        } catch {
          /* já fechado */
        }
      },
    };
  } catch (err) {
    app.log.warn({ err }, 'LLMNR: não arrancou (a porta 5355 pode estar ocupada) — a seguir sem resolução por nome no Windows');
    return NOOP;
  }
}
