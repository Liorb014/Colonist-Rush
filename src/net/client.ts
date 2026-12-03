import type { ClientMsg, ServerMsg } from './protocol';

export type NetStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export function defaultServerUrl(): string {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

/** A WebSocket to the game server that reconnects by itself and puts you back in your seat. */
export class NetClient {
  status: NetStatus = 'connecting';
  /** Message to send after a reconnect so the server restores our seat. */
  rejoin: (() => ClientMsg | null) | null = null;

  private ws: WebSocket | null = null;
  private readonly listeners = new Set<(m: ServerMsg) => void>();
  private readonly statusListeners = new Set<(s: NetStatus) => void>();
  private readonly outbox: ClientMsg[] = [];
  private everOpened = false;
  private stopped = false;
  private retryTimer: number | null = null;

  constructor(private readonly url = defaultServerUrl()) {
    this.connect();
  }

  private connect(): void {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      const again = this.everOpened;
      this.everOpened = true;
      this.setStatus('open');
      if (again) {
        const msg = this.rejoin?.();
        if (msg) ws.send(JSON.stringify(msg));
      }
      for (const m of this.outbox.splice(0)) ws.send(JSON.stringify(m));
    };
    ws.onmessage = (e) => {
      let msg: ServerMsg;
      try {
        msg = JSON.parse(String(e.data));
      } catch {
        return;
      }
      for (const fn of this.listeners) fn(msg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.stopped) return;
      this.setStatus('reconnecting');
      this.retryTimer = window.setTimeout(() => this.connect(), 1500);
    };
  }

  send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    else if (!this.stopped) this.outbox.push(msg);
  }

  on(fn: (m: ServerMsg) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onStatus(fn: (s: NetStatus) => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  close(): void {
    this.stopped = true;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.ws?.close();
    this.ws = null;
    this.setStatus('closed');
  }

  private setStatus(s: NetStatus): void {
    this.status = s;
    for (const fn of this.statusListeners) fn(s);
  }
}
