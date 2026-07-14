import { getServerUrl, getToken } from './api';

export interface WsEvent {
  type: string;
  data: Record<string, unknown>;
}

type Listener = (event: WsEvent) => void;
type StatusListener = (connected: boolean) => void;

/** Ligação de tempo real com reconexão — o estado é visível na UI (docs/17). */
export class Realtime {
  private ws: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private statusListeners = new Set<StatusListener>();
  private retry = 0;
  private stopped = false;

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.ws?.close();
    this.ws = null;
  }

  private connect(): void {
    const token = getToken();
    if (!token || this.stopped) return;
    const server = getServerUrl();
    const wsBase = server
      ? server.replace(/^http/, 'ws')
      : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
    const ws = new WebSocket(`${wsBase}/ws?token=${token}`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.emitStatus(true);
    };
    ws.onmessage = (raw) => {
      const event = JSON.parse(raw.data as string) as WsEvent;
      this.listeners.forEach((listener) => listener(event));
    };
    ws.onclose = () => {
      this.emitStatus(false);
      if (this.stopped) return;
      const delay = Math.min(30_000, 1000 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }

  on(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private emitStatus(connected: boolean): void {
    this.statusListeners.forEach((listener) => listener(connected));
  }
}

export const realtime = new Realtime();
