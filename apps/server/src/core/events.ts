import { EventEmitter } from 'node:events';

/**
 * A domain event broadcast in realtime. `permission` controls who receives it:
 * only sessions whose RBAC includes that permission.
 */
export interface AtlasEvent {
  type: string;
  permission: string;
  data: unknown;
  /**
   * Id of a Files item whose visibility also limits delivery: even with the
   * right `permission`, the event only reaches users who can see that item, so
   * a private folder or file never leaks through the realtime channel.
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
