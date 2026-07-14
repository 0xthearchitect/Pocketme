import { EventEmitter } from 'node:events';

/**
 * Evento de domínio difundido em tempo real. `permission` controla quem o
 * recebe: só sessões cujo RBAC inclui essa permissão (docs/14_Seguranca.md).
 */
export interface AtlasEvent {
  type: string;
  permission: string;
  data: unknown;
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
