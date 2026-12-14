import type { WaitingRoom } from '../preparation';
// Where a game lives: on this screen (LocalController) or in a server room (OnlineController).
// The UI talks only to this interface.
import { apply, type Action, type NewGameOpts } from '../engine/engine';
import { Session, type SessionData } from '../engine/session';
import type { GameState, PlayerId } from '../engine/types';
import { clearSkips, runAutoPass, type AutoPass } from './autopass';
export type { AutoPass } from './autopass';

export interface Proposal {
  by: PlayerId;
  to: number;
  label: string;
}

/** Watching a game instead of playing it (online only). */
export interface Watching {
  /** May run, hold and step this game between bots (its creator). */
  director: boolean;
  /** Held still by its director. */
  paused: boolean;
  /** Both seats are bots (both hands are shown). */
  bots: boolean;
}

export interface Controller {
  readonly kind: 'local' | 'online';
  /** Your seat online; null on a shared screen (you act for whoever is deciding). */
  readonly seat: PlayerId | null;
  /** Set when you're only watching: you can look and leave, nothing else (seat is just the side shown below). */
  readonly watching?: Watching | null;
  state: GameState | null;
  /** Online, before the game starts: our seat and who has sat down. */
  waiting?: WaitingRoom | null;
  /** Online: a Four Deck Sealed game (the event makes the next game). */
  event?: boolean;
  /** Online, after the game: the rematch (sideboarding first), once someone asked for it. */
  next?: { id: string; token: string } | null;
  /** Ask for the rematch. */
  requestNextGame?(): void;
  prepareDeck?(deck: string[], ready: boolean): void;
  undoTo: number | null;
  proposal: Proposal | null;
  /** Bumps on each rewind; the UI pauses auto-pass once when it changes. */
  rev: number;
  online: [boolean, boolean];
  status: 'connecting' | 'open' | 'closed';
  act(p: PlayerId, a: Action, auto?: boolean): string | undefined;
  /** Ask to go back to just before action `to`. */
  propose(to: number, label: string): void;
  /** Can `p` undo their last action without asking (e.g. tapping a land for mana)? */
  canFreeUndo(p: PlayerId): boolean;
  /** Undo it right away. */
  freeUndo(p: PlayerId): void;
  /** Untap a land you just tapped for mana (no agreement needed). Returns an error if it can't. */
  freeUntap(p: PlayerId, obj: number): string | undefined;
  /** The other player's attackers or blocks picked so far, while they choose (online only). */
  draft: Draft | null;
  /** Share my picks so far with the other side (online only; a no-op locally). */
  sendDraft(d: Omit<Draft, 'seat'>): void;
  /** Tell the game how player p auto-passes (their stops, and skip-to-next-turn). */
  setAutoPass(p: PlayerId, cfg: AutoPass): void;
  reply(ok: boolean): void;
  cancelProposal(): void;
  subscribe(fn: () => void): () => void;
  onError?: (msg: string) => void;
  close(): void;
}

/** Attackers or blocks a player has picked but not yet confirmed. */
export interface Draft { seat: PlayerId; attackers: number[]; blocks: { blocker: number; attacker: number }[] }

abstract class Base {
  draft: Draft | null = null;
  sendDraft(_d: Omit<Draft, 'seat'>): void { /* online only */ }
  private subs = new Set<() => void>();
  onError?: (msg: string) => void;
  subscribe(fn: () => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }
  protected emit(): void {
    this.subs.forEach((f) => f());
  }
}

const SAVE_KEY = 'hobbit-game-v1';

export function loadLocal(): SessionData | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? (JSON.parse(raw) as SessionData) : null;
  } catch {
    return null;
  }
}

export function clearLocal(): void {
  try { localStorage.removeItem(SAVE_KEY); } catch { /* storage unavailable */ }
}

export class LocalController extends Base implements Controller {
  readonly kind = 'local';
  readonly seat = null;
  proposal: Proposal | null = null;
  rev = 0;
  online: [boolean, boolean] = [true, true];
  status = 'open' as const;
  constructor(private sess: Session) {
    super();
  }
  static start(opts: NewGameOpts): LocalController {
    const c = new LocalController(Session.start(opts));
    c.save();
    return c;
  }
  static resume(): LocalController | null {
    const d = loadLocal();
    if (!d) return null;
    try {
      return new LocalController(new Session(d));
    } catch {
      return null;
    }
  }
  get state(): GameState {
    return this.sess.state;
  }
  get undoTo(): number | null {
    return this.sess.undoTarget();
  }
  private save(): void {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.sess.data)); } catch { /* storage unavailable */ }
  }
  private auto: [AutoPass | null, AutoPass | null] = [null, null];
  setAutoPass(p: PlayerId, cfg: AutoPass): void {
    this.auto[p] = { stops: cfg.stops, skipTurn: cfg.skipTurn };
  }
  act(p: PlayerId, a: Action, auto = false): string | undefined {
    const err = this.sess.act(p, a, auto);
    if (!err) {
      runAutoPass(this.sess, this.auto); // straight to the next stop
      this.save();
      this.emit();
    }
    return err;
  }
  propose(to: number, label: string): void {
    if (!confirm(`Both players agree to go back to before:\n\n${label}`)) return;
    const err = this.sess.rewindTo(to);
    if (err) { this.onError?.(err); return; }
    clearSkips(this.auto);
    this.rev++;
    this.save();
    this.emit();
  }
  canFreeUndo(p: PlayerId): boolean {
    return this.sess.freeUndoTarget(p) !== null;
  }
  freeUndo(p: PlayerId): void {
    const n = this.sess.freeUndoTarget(p);
    if (n === null) return;
    this.sess.rewindTo(n);
    this.save();
    this.emit();
  }
  freeUntap(p: PlayerId, obj: number): string | undefined {
    const err = this.sess.freeUntap(p, obj);
    if (!err) { this.save(); this.emit(); }
    return err;
  }
  reply(): void { /* no-op on a shared screen */ }
  cancelProposal(): void { /* no-op */ }
  close(): void { /* nothing to close */ }
}

/** Create an online game; returns its id and the two seat tokens. */
/** A player taking a seat: who they are and the deck they bring. */
export interface SeatRequest {
  name: string; deckName: string; deck: string[]; deckKey?: string; deckRevision?: string;
  /** An imported deck's draft pool (deck + sideboard, no basics); preset decks use the server's copy. */
  pool?: string[];
}
export interface LobbyGame {
  id: string;
  created: string;
  players: [{ name: string; deckName: string } | null, { name: string; deckName: string } | null];
  status: 'open' | 'playing' | 'over';
  online?: [boolean, boolean];
  /** The seat a bot plays, if any. */
  bot?: PlayerId;
  /** Both seats are bots: a game to watch. */
  bots?: true;
  result?: { winner: PlayerId | null; life: [number, number]; ended: string };
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((out as { error?: string }).error ?? `server error ${res.status}`);
  return out as T;
}

/** Create an online game, taking its first seat. It starts after both players confirm their decks. */
/** The bot's deck: one of the drafted decks by key, or a saved deck's cards. */
export type BotRequest = { policy?: string } & ({ deckKey: string; deckRevision?: string } | { deck: string[]; deckName: string });
export const createOnlineGame = (me: SeatRequest & { bot?: BotRequest }) => post<{ id: string; seat: string }>('/api/games', me);
/** Start a game between two bots to watch; returns its id and the creator's watch token (for playback). */
export const createBotGame = (bots: BotRequest[]) => post<{ id: string; watch: string }>('/api/games', { watch: { bots } });
/** Join an open game's second seat. */
export const cancelWaitingGame = (id: string) => post<{ ok: boolean }>(`/api/games/${id}/cancel`, {});
export const joinOnlineGame = (id: string, me: SeatRequest) => post<{ seat: string }>(`/api/games/${id}/join`, me);
/** Rejoin a game as a player who already has a seat. */
export const joinAsSeat = (id: string, seat: PlayerId) => post<{ seat: string }>(`/api/games/${id}/seat`, { seat });
/** Games that are open or being played, and recently finished ones. */
export async function fetchLobby(): Promise<{ games: LobbyGame[]; past: LobbyGame[]; morePast: boolean }> {
  const res = await fetch('/api/lobby');
  if (!res.ok) throw new Error(`server error ${res.status}`);
  const body = (await res.json()) as { games: LobbyGame[]; past?: LobbyGame[]; morePast?: boolean };
  return { games: body.games, past: body.past ?? [], morePast: !!body.morePast };
}
/** One page of every finished game, most recent first (they're kept a month). */
export async function fetchPast(page: number): Promise<{ games: LobbyGame[]; page: number; pages: number }> {
  const res = await fetch(`/api/past?page=${page}`);
  if (!res.ok) throw new Error(`server error ${res.status}`);
  return (await res.json()) as { games: LobbyGame[]; page: number; pages: number };
}

export class OnlineController extends Base implements Controller {
  readonly kind = 'online';
  seat: PlayerId | null = null;
  state: GameState | null = null;
  undoTo: number | null = null;
  freeUndoFor: PlayerId | null = null;
  proposal: Proposal | null = null;
  rev = 0;
  online: [boolean, boolean] = [false, false];
  status: 'connecting' | 'open' | 'closed' = 'connecting';
  /** Before the game starts: our seat and who has sat down so far. */
  waiting: WaitingRoom | null = null;
  cancelBy: PlayerId | null = null;
  /** The seat a bot plays in this game, if any. */
  bot: PlayerId | null = null;
  event = false;
  next: { id: string; token: string } | null = null;
  requestNextGame(): void { this.send({ t: 'nextGame' }); }
  watching: Watching | null = null;
  /** The director of a game between bots: run it, hold it, or play just the next move. */
  playback(cmd: 'play' | 'pause' | 'step' | 'back'): void { this.send({ t: 'playback', cmd }); }
  override sendDraft(d: Omit<Draft, 'seat'>): void { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'draft', ...d })); } // best effort: no error if offline
  /** Called when the room has saved a report of a bot move. */
  onReported?: (at: number) => void;
  /** Report the bot's move number `at` (an index into the game's actions) as looking wrong. */
  reportBotMove(at: number, note: string): void { this.send({ t: 'report', at, note }); }
  requestCancellation(request: 'propose' | 'accept' | 'decline' | 'withdraw'): void { this.send({ t: 'cancelGame', request }); }
  private ws: WebSocket | null = null;
  private closed = false;
  private retry = 0;
  /** Actions in the game as of the last state we got, and when we last heard from the room. */
  private actions = -1;
  private heardAt = Date.now();
  private syncSentAt = 0;
  /** When we last sent a move the room hasn't answered yet (0 = none outstanding). */
  private actSentAt = 0;
  private watchdog: ReturnType<typeof setInterval>;

  /** `watch`: connect as a spectator; the token is then a watch token ('1' for anyone, or a director's). */
  constructor(readonly gameId: string, readonly token: string, readonly watch = false) {
    super();
    this.connect();
    this.watchdog = setInterval(() => this.checkIn(), 2000);
  }

  /**
   * While the other side is deciding, check in now and then: the room catches us up if an update was
   * lost (and restarts a bot that stalled). No answer at all means the connection died without telling
   * us, so reconnect.
   */
  private checkIn(): void {
    const s = this.state, d = s?.pending;
    if (this.closed || this.status !== 'open' || !s || !d || d.kind === 'gameOver') return;
    // Our own decision: nothing to wait for, unless we sent a move and the room hasn't answered.
    if (!this.watch && d.player === this.seat && !this.actSentAt) return;
    // A paused game between bots: nothing happens until its director says so.
    if (this.watching?.paused) return;
    const now = Date.now();
    if (this.syncSentAt && now - this.syncSentAt > 5000) {
      this.syncSentAt = 0;
      this.reconnect();
      return;
    }
    if (!this.syncSentAt && now - this.heardAt > 5000) {
      this.syncSentAt = now;
      this.ws?.send(JSON.stringify({ t: 'sync', actions: this.actions }));
    }
  }

  private reconnect(): void {
    const old = this.ws;
    if (old) { old.onclose = null; old.onmessage = null; try { old.close(); } catch { /* already gone */ } }
    this.connect();
  }

  private connect(): void {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/games/${this.gameId}/ws?${this.watch ? 'watch' : 'seat'}=${encodeURIComponent(this.token)}`);
    this.ws = ws;
    this.status = 'connecting';
    this.emit();
    ws.onopen = () => {
      this.retry = 0;
      this.heardAt = Date.now();
      this.status = 'open';
      this.autoSent = ''; // the room needs our auto-pass settings again
      this.emit();
    };
    ws.onmessage = (ev) => {
      this.heardAt = Date.now();
      this.syncSentAt = 0;
      this.actSentAt = 0;
      let msg: { t: string; [k: string]: unknown };
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.t === 'cancelled') {
        this.close();
        location.hash = 'play';
        return;
      }
      if (msg.t === 'waiting') {
        this.seat = msg.seat as PlayerId;
        this.waiting = { seat: msg.seat, players: msg.players, deck: msg.deck, pool: msg.pool } as WaitingRoom;
        this.emit();
      } else if (msg.t === 'state') {
        this.waiting = null;
        const first = this.seat === null || this.state === null;
        this.seat = msg.seat as PlayerId;
        if (first || !this.autoSent) { if (this.autoCfg) this.setAutoPass(this.seat, this.autoCfg); }
        this.state = msg.state as GameState;
        this.draft = null; // the picks were confirmed (or the game moved on)
        this.undoTo = msg.undoTo as number | null;
        this.freeUndoFor = msg.freeUndo ? (msg.seat as PlayerId) : null;
        this.proposal = msg.proposal as Proposal | null;
        this.cancelBy = (msg.cancelBy ?? null) as PlayerId | null;
        this.bot = (msg.bot ?? null) as PlayerId | null;
        this.event = !!msg.event;
        this.next = (msg.next ?? null) as { id: string; token: string } | null;
        this.watching = (msg.watching ?? null) as Watching | null;
        this.rev = msg.rev as number;
        this.online = msg.online as [boolean, boolean];
        this.actions = msg.actions as number;
        this.emit();
      } else if (msg.t === 'draft') {
        this.draft = { seat: msg.seat as PlayerId, attackers: (msg.attackers ?? []) as number[], blocks: (msg.blocks ?? []) as Draft['blocks'] };
        this.emit();
      } else if (msg.t === 'reported') {
        this.onReported?.(msg.at as number);
      } else if (msg.t === 'error') {
        this.onError?.(String(msg.msg));
      }
    };
    ws.onclose = () => {
      this.status = 'closed';
      this.emit();
      if (this.closed) return;
      const delay = Math.min(10000, 500 * 2 ** this.retry++);
      setTimeout(() => !this.closed && this.connect(), delay);
    };
  }

  private send(msg: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    else this.onError?.('Not connected — reconnecting…');
  }

  prepareDeck(deck: string[], ready: boolean): void { this.send({ t: 'deck', deck, ready }); }

  act(p: PlayerId, a: Action, auto = false): string | undefined {
    if (this.watch) return "You're watching this game.";
    if (p !== this.seat && a.type !== 'override') return "it's not your decision";
    // Catch obvious mistakes instantly using our copy of the state (the server has the final say).
    if (this.state && a.type !== 'pass' && a.type !== 'override') {
      try {
        const r = apply(this.state, p, a);
        if (r.error) return r.error;
      } catch { /* our copy lacks hidden cards; let the server decide */ }
    }
    this.send({ t: 'act', action: a, auto });
    if (!this.actSentAt) { this.actSentAt = Date.now(); this.heardAt = this.actSentAt; } // start the clock for an answer
    return;
  }
  propose(to: number, label: string): void {
    this.send({ t: 'rewind', to, label });
  }
  canFreeUndo(p: PlayerId): boolean {
    return this.freeUndoFor === p;
  }
  freeUndo(): void {
    this.send({ t: 'freeUndo' });
  }
  freeUntap(_p: PlayerId, obj: number): string | undefined {
    this.send({ t: 'freeUntap', obj });
    return;
  }
  private autoSent = '';
  private autoCfg: AutoPass | null = null;
  setAutoPass(p: PlayerId, cfg: AutoPass): void {
    if (p !== this.seat || this.watch) return;
    this.autoCfg = cfg;
    const key = JSON.stringify(cfg);
    if (key === this.autoSent || this.ws?.readyState !== WebSocket.OPEN) return;
    this.autoSent = key;
    this.ws.send(JSON.stringify({ t: 'auto', cfg }));
  }
  reply(ok: boolean): void {
    this.send({ t: 'rewindReply', ok });
  }
  cancelProposal(): void {
    this.send({ t: 'rewindCancel' });
  }
  close(): void {
    this.closed = true;
    clearInterval(this.watchdog);
    this.ws?.close();
  }
}
