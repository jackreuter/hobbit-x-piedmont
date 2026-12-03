// The online controller notices a lost update or a dead connection while waiting on the other side.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OnlineController } from '../src/client/controller';

class FakeSocket {
  static all: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 1;
  sent: { t: string; actions?: number }[] = [];
  onopen?: () => void; onmessage?: ((e: { data: string }) => void) | null; onclose?: (() => void) | null;
  constructor(readonly url: string) { FakeSocket.all.push(this); }
  send(s: string) { this.sent.push(JSON.parse(s)); }
  close() { this.readyState = 3; }
  receive(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
}

const stateMsg = (actions: number) => ({
  t: 'state', seat: 0, actions, undoTo: null, freeUndo: false, proposal: null, rev: 0, online: [true, true], cancelBy: null,
  state: { pending: { kind: 'priority', player: 1 }, players: [], over: false },
});

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); FakeSocket.all = []; });

describe('online watchdog', () => {
  it('checks in while the opponent decides, and reconnects when nothing answers', () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('location', { protocol: 'https:', host: 'example.test' });
    const ctl = new OnlineController('g', 't');
    const ws = FakeSocket.all[0];
    ws.onopen!();
    ws.receive(stateMsg(42));

    vi.advanceTimersByTime(4000);
    expect(ws.sent.filter((m) => m.t === 'sync')).toEqual([]);
    vi.advanceTimersByTime(2000);
    expect(ws.sent.filter((m) => m.t === 'sync')).toEqual([{ t: 'sync', actions: 42 }]);

    // An answer resets the clock: no reconnect.
    ws.receive({ t: 'pong' });
    vi.advanceTimersByTime(4000);
    expect(FakeSocket.all.length).toBe(1);

    // Silence after the next check-in: open a fresh connection.
    vi.advanceTimersByTime(10000);
    expect(FakeSocket.all.length).toBe(2);
    expect(ws.readyState).toBe(3);
    ctl.close();
  });

  it('stays quiet while it is our decision', () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('location', { protocol: 'https:', host: 'example.test' });
    const ctl = new OnlineController('g', 't');
    const ws = FakeSocket.all[0];
    ws.onopen!();
    const mine = stateMsg(5);
    mine.state.pending.player = 0;
    ws.receive(mine);
    vi.advanceTimersByTime(60000);
    expect(ws.sent.filter((m) => m.t === 'sync')).toEqual([]);
    ctl.close();
  });

  it('checks in when a move we sent gets no answer (e.g. after Done blocking)', () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('location', { protocol: 'https:', host: 'example.test' });
    const ctl = new OnlineController('g', 't');
    const ws = FakeSocket.all[0];
    ws.onopen!();
    const mine = stateMsg(7);
    mine.state.pending.player = 0;
    ws.receive(mine);
    vi.advanceTimersByTime(60000); // we think for a minute: no check-ins
    ctl.act(0, { type: 'pass' });
    vi.advanceTimersByTime(4000);
    expect(ws.sent.filter((m) => m.t === 'sync')).toEqual([]);
    vi.advanceTimersByTime(2000);
    expect(ws.sent.filter((m) => m.t === 'sync')).toEqual([{ t: 'sync', actions: 7 }]);
    vi.advanceTimersByTime(6000);
    expect(FakeSocket.all.length).toBe(2); // still nothing: reconnect, which sends the current board
    ctl.close();
  });
});
