import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A WebSocket stand-in the tests move through its states by hand. */
class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static all: FakeSocket[] = [];
  readyState = FakeSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.readyState = FakeSocket.CLOSING;
  }
  open(): void {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
    this.onmessage?.({ data: JSON.stringify({ t: 'pong' }) });
  }
}

describe('NetClient', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('window', globalThis);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const move = { t: 'action', action: { type: 'moveStorm', hex: 3 } } as const;

  it('opens a new connection when the old one hangs while closing, and sends the waiting move there', async () => {
    const { NetClient } = await import('../src/net/client');
    const net = new NetClient('ws://test/ws');
    FakeSocket.all[0].open();
    FakeSocket.all[0].readyState = FakeSocket.CLOSING; // the network died: no close event comes
    net.send(move as never);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(2500);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1].open();
    expect(FakeSocket.all[1].sent.map((m) => JSON.parse(m).t)).toContain('action');
    net.close();
  });

  it('reconnects when a move gets no answer', async () => {
    const { NetClient } = await import('../src/net/client');
    const net = new NetClient('ws://test/ws');
    const ws = FakeSocket.all[0];
    ws.open();
    net.send(move as never);
    // Other messages keep coming (bots playing), but nothing answers the move.
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(500);
      ws.onmessage?.({ data: JSON.stringify({ t: 'react', seat: 1, emoji: '👍' }) });
    }
    expect(FakeSocket.all).toHaveLength(2);
    net.close();
  });

  it('keeps a connection whose moves are answered', async () => {
    const { NetClient } = await import('../src/net/client');
    const net = new NetClient('ws://test/ws');
    const ws = FakeSocket.all[0];
    ws.open();
    for (let i = 0; i < 10; i++) {
      net.send(move as never);
      vi.advanceTimersByTime(500);
      ws.onmessage?.({ data: JSON.stringify({ t: 'error', message: 'nope' }) });
    }
    expect(FakeSocket.all).toHaveLength(1);
    net.close();
  });
});
