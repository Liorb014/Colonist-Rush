import type { ClientMsg, ServerMsg } from './protocol';

export type NetStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export function defaultServerUrl(): string {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

/** With nothing heard from the server for this long, ask it for a sign of life... */
const QUIET_MS = 2000;
/** ...and give it this long to answer before taking the connection for dead and opening a new one. */
const ANSWER_MS = 4000;

/** A connection still opening after this long is given up on and opened again. */
const CONNECT_MS = 8000;
/** A connection still closing after this long is dropped, and a new one opened. */
const CLOSING_MS = 1500;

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
  private lastHeard = 0;
  private asked = false;
  /** The server on this connection answers pings (it says so on connecting). Older servers don't, so they are never pinged. */
  private answers = false;
  private readonly heartbeat: number;
  /** When a move went out that the server has not answered yet (with a state or an error). */
  private moveSentAt: number | null = null;
  /** When the current connection was opened, or was first seen no longer open. */
  private since = { ws: null as WebSocket | null, state: -1, at: 0 };

  constructor(private readonly url = defaultServerUrl()) {
    this.connect();
    // A connection can die without closing: in a deploy, the host stops passing on the old
    // server's messages several seconds before it drops the connection. Noticing sooner
    // gets the player back into the game, on the new server, sooner.
    this.heartbeat = window.setInterval(() => this.checkAlive(), 500);
  }

  private checkAlive(): void {
    const ws = this.ws;
    if (!ws) return;
    // A connection that is closing (or never finished opening) can sit there for minutes on a dead
    // network before the browser gives up on it, and every move sent meanwhile only waits in the
    // outbox: clicks seem to do nothing until the page is reloaded. Open a new one instead.
    if (ws.readyState !== WebSocket.OPEN) {
      const limit = ws.readyState === WebSocket.CONNECTING ? CONNECT_MS : CLOSING_MS;
      if (Date.now() - this.stateSince(ws) >= limit) this.drop(ws);
      return;
    }
    // A move always gets an answer (the new state, or why not). None for a while: the connection is dead one way.
    if (this.moveSentAt !== null && Date.now() - this.moveSentAt >= ANSWER_MS) return this.drop(ws);
    if (!this.answers) return;
    const quiet = Date.now() - this.lastHeard;
    if (this.asked && quiet >= QUIET_MS + ANSWER_MS) return this.drop(ws);
    if (!this.asked && quiet >= QUIET_MS) {
      this.asked = true;
      ws.send(JSON.stringify({ t: 'ping' } satisfies ClientMsg));
    }
  }

  /** Since when `ws` has been in the state it is in now. */
  private stateSince(ws: WebSocket): number {
    if (this.since.ws !== ws || this.since.state !== ws.readyState) this.since = { ws, state: ws.readyState, at: Date.now() };
    return this.since.at;
  }

  /** Gives up on a connection that stopped answering, and opens a new one at once. */
  private drop(ws: WebSocket): void {
    this.moveSentAt = null;
    ws.onopen = ws.onmessage = ws.onclose = null;
    ws.close();
    if (this.ws !== ws || this.stopped) return;
    this.ws = null;
    this.setStatus('reconnecting');
    this.connect();
  }

  private connect(): void {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      const again = this.everOpened;
      this.everOpened = true;
      this.lastHeard = Date.now();
      this.asked = false;
      this.answers = false;
      this.moveSentAt = null;
      this.setStatus('open');
      if (again) {
        const msg = this.rejoin?.();
        if (msg) ws.send(JSON.stringify(msg));
      }
      for (const m of this.outbox.splice(0)) ws.send(JSON.stringify(m));
    };
    ws.onmessage = (e) => {
      this.lastHeard = Date.now();
      this.asked = false;
      let msg: ServerMsg;
      try {
        msg = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (msg.t === 'state' || msg.t === 'error') this.moveSentAt = null;
      if (msg.t === 'pong') {
        this.answers = true;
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
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      if (msg.t === 'action') this.moveSentAt ??= Date.now();
    } else if (!this.stopped) this.outbox.push(msg);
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
    clearInterval(this.heartbeat);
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
