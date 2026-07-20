import { EventEmitter } from 'node:events';

/**
 * Evento de domínio difundido em tempo real. `permission` controla quem o
 * recebe: só sessões cujo RBAC inclui essa permissão (docs/14_Seguranca.md).
 */
export interface AtlasEvent {
  type: string;
  permission: string;
  data: unknown;
  /**
   * Id de um item do módulo Files cuja visibilidade também limita a entrega:
   * mesmo que o utilizador tenha a `permission`, o evento só lhe chega se puder
   * ver esse item (core/file-visibility.ts). Serve para não vazar a existência
   * de uma pasta/ficheiro privado por via do canal em tempo real (ws.ts).
   */
  visibilityItemId?: string;
}

export class EventBus {
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  publish(event: AtlasEvent): void {
    this.emitter.emit('event', event);
  }

  subscribe(listener: (event: AtlasEvent) => void): () => void {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
  }
}
