// Cloudflare Worker + Durable Object: one GameRoom per online game.
// The room is the only place that runs the real game; each player gets a redacted copy.
import { DurableObject } from 'cloudflare:workers';
import '../src/cards';
import { DECKS, unbuilt, withBasics } from '../src/decks';
import { deckRevision, type DeckCatalog, type CatalogResponse } from '../src/deck-catalog';
import { CatalogCache } from './catalog';
import { bothReady, isBasic, validateDeck, type PreparedSeat, type WaitingRoom } from '../src/preparation';
import { COMPANION_PREFIX, type Action } from '../src/engine/engine';
import { getDef, hasDef } from '../src/engine/registry';
import { Session, type SessionData } from '../src/engine/session';
import type { GameState, PlayerId } from '../src/engine/types';
import { redact } from '../src/engine/view';
import { clearSkips, runAutoPass, type AutoPass } from '../src/client/autopass';
import { BOT_CHOICES, botToAct, chooseAction, defaultPolicyFor, getPolicy, mulberry, POLICIES } from '../src/bot';
import { cubeOfCards } from '../src/cubes';
import { recordKey, reportKey, toRecord, type BotReport } from '../src/gamelog';
import type { DraftLobbyEntry } from '../src/draft';
import { DeckStore } from './deck-store';
import { DraftRoom } from './draft-room';
import { SealedRoom } from './sealed-room';
import type { SealedLobbyEntry } from '../src/fds';

export { DeckStore, DraftRoom, SealedRoom };

/** How long the bot waits before each move it makes (passes happen at once). */
const BOT_DELAY_MS = 800;

export interface Env {
  ROOMS: DurableObjectNamespace<GameRoom>;
  LOBBY: DurableObjectNamespace<Lobby>;
  /** One draft table each (vintage cube). */
  DRAFTS: DurableObjectNamespace<DraftRoom>;
  /** One Four Deck Sealed event each (vintage cube). */
  SEALED: DurableObjectNamespace<SealedRoom>;
  /** Saved decks (one store, named "main"). */
  DECKS: DurableObjectNamespace<DeckStore>;
  ASSETS: Fetcher;
  /** Game records for training bots (one gzipped JSON file per game). Optional: without it nothing is logged. */
  GAME_LOGS?: R2Bucket;
  /** Secret that lets scripts/pull-logs.mjs list and download the records. Unset = the endpoint is off. */
  LOGS_TOKEN?: string;
}

/** A player who has taken a seat: who they are and the deck they brought. */
type Seated = PreparedSeat;

interface Meta {
  /** Set once both seats are taken and the game has started. */
  opts?: SessionData['opts'];
  seats: [string, string];   // secret tokens in each player's join link
  created: string;
  players?: [Seated | null, Seated | null]; // missing in games made before the lobby
  over?: boolean;
  cancelled?: boolean;
  cancelBy?: PlayerId;
  ended?: string;
  /** A computer player in this seat, and the policy that decides its moves. */
  bot?: { seat: PlayerId; policy: string; seed: number };
  /** A game of a Four Deck Sealed event (the SealedRoom's id): told when this game ends or is cancelled. */
  event?: string;
  /** The event closed this game itself (its result was recorded by hand): don't tell it again. */
  eventClosed?: boolean;
  /**
   * Players get the preparation table (sideboarding) before this game starts. Only a rematch ("Next game")
   * has it: a first game starts with the decks as brought. Rooms made before this flag kept their table.
   */
  sideboarding?: boolean;
  /** Who plays first (a match's later games: the loser of the one before). Random when unset. */
  first?: PlayerId;
  /** The rematch made from this game, if any: its id and each seat's link (null for a bot). */
  next?: { id: string; seats: [string | null, string | null] };
  /** A game between two bots, made to be watched: `bot` plays seat 1 and this one seat 0. */
  bot0?: { policy: string; seed: number };
  /** Bot games: the secret in the creator's watch link, which may pause, play and step the game. */
  director?: string;
  /** Bot games: held still by the director (Pause or Step). */
  paused?: boolean;
}

type BotSeat = { seat: PlayerId; policy: string; seed: number };
/** Every seat a bot plays: seat 1 in a game against a person, both in a game between bots. */
const botSeats = (m: Meta | null | undefined): BotSeat[] => [...(m?.bot0 ? [{ seat: 0 as PlayerId, ...m.bot0 }] : []), ...(m?.bot ? [m.bot] : [])];

/** What the lobby lists about a game. */
export interface LobbyEntry {
  id: string;
  created: string;
  players: [{ name: string; deckName: string } | null, { name: string; deckName: string } | null];
  status: 'open' | 'playing' | 'over';
  /** Who is connected right now (a bot always is). */
  online?: [boolean, boolean];
  /** The seat a bot plays, if any. */
  bot?: PlayerId;
  /** Both seats are bots: a game to watch. */
  bots?: true;
  /** When it's over: the winner (null = draw) and final life totals. */
  result?: { winner: PlayerId | null; life: [number, number]; ended: string };
}

/** A request to go back to the state just before action `to`; the other player must agree. */
export interface Proposal {
  by: PlayerId;
  to: number;
  label: string;
}

export type ClientMsg =
  | { t: 'cancelGame'; request: 'propose' | 'accept' | 'decline' | 'withdraw' }
  | { t: 'deck'; deck: string[]; ready: boolean }
  | { t: 'act'; action: Action; auto?: boolean }
  | { t: 'rewind'; to: number; label?: string }
  | { t: 'rewindReply'; ok: boolean }
  | { t: 'rewindCancel' }
  | { t: 'freeUndo' }
  /** After the game: make (or get) the rematch, where both players may sideboard. */
  | { t: 'nextGame' }
  | { t: 'freeUntap'; obj: number }
  | { t: 'auto'; cfg: AutoPass }
  /** "Am I up to date?" sent while waiting on the other side: `actions` is how many the client has seen. */
  | { t: 'sync'; actions: number }
  /** "This bot move looks wrong": `at` is the move's index in the game's actions. */
  | { t: 'report'; at: number; note?: string }
  /** The director of a game between bots: run it, hold it, or play just the next move. */
  | { t: 'playback'; cmd: 'play' | 'pause' | 'step' | 'back' }
  /** Attackers or blocks picked so far (not yet confirmed), shown live to the other side. */
  | { t: 'draft'; attackers?: number[]; blocks?: { blocker: number; attacker: number }[] };

export type ServerMsg =
  | {
    t: 'state'; seat: PlayerId; state: GameState; actions: number; undoTo: number | null; freeUndo: boolean;
    proposal: Proposal | null; rev: number; online: [boolean, boolean]; cancelBy: PlayerId | null;
    /** The seat a bot plays, if any (its moves can be reported). */
    bot: PlayerId | null;
    /** A game of a Four Deck Sealed event (its next game is started by the event, not here). */
    event: boolean;
    /** The rematch, once someone asked for it: its id and your seat's link. */
    next: { id: string; token: string } | null;
    /** Sent to spectators only (they have no seat; `seat` is just the side shown at the bottom). */
    watching?: { director: boolean; paused: boolean; bots: boolean };
  }
  | { t: 'reported'; at: number }
  | ({ t: 'waiting' } & WaitingRoom)
  | { t: 'cancelled' }
  /** Reply to sync when the client is already up to date. */
  | { t: 'pong' }
  /** The other player's attackers or blocks picked so far (relayed as they click; not part of the game). */
  | { t: 'draft'; seat: PlayerId; attackers: number[]; blocks: { blocker: number; attacker: number }[] }
  | { t: 'error'; msg: string };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const token = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
const pad = (n: number) => String(n).padStart(6, '0');

async function gzip(text: string): Promise<ArrayBuffer> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}
async function gunzip(buf: ArrayBuffer): Promise<string> {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

/** A deck entry's card (a `companion:<key>` entry names its companion). */
const cardOf = (k: unknown) => (typeof k === 'string' && k.startsWith(COMPANION_PREFIX) ? k.slice(COMPANION_PREFIX.length) : k);

/** Validate a player taking a seat: their name and their deck. */
function parseSeat(body: unknown, decks: DeckCatalog): { error: string } | Seated {
  const b = body as { name?: unknown; deckName?: unknown; deck?: unknown; deckKey?: unknown; deckRevision?: unknown; pool?: unknown };
  const preset = typeof b?.deckKey === 'string' && Object.hasOwn(decks, b.deckKey) ? decks[b.deckKey] : null;
  if (b?.deckKey !== undefined && !preset) return { error: 'unknown deck' };
  if (preset && b.deckRevision !== undefined && b.deckRevision !== deckRevision(preset)) return { error: 'This deck changed. Refresh the deck list and try again.' };
  if (preset && unbuilt([...preset.cards, ...preset.sideboard]).length) return { error: 'That draft pool has cards the game cannot play yet.' };
  const d = preset ? withBasics(preset.cards) : b?.deck;
  if (!Array.isArray(d) || d.length < 30 || d.length > 81) return { error: 'decks must have 30-80 cards' };
  if (d.filter((k) => typeof k === 'string' && k.startsWith(COMPANION_PREFIX)).length > 1) return { error: 'a deck has at most one companion' };
  for (const k of d.map(cardOf)) if (typeof k !== 'string' || !hasDef(k) || getDef(k).token) return { error: `unknown card ${String(k).slice(0, 40)}` };
  const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 24) : '';
  if (!name) return { error: 'enter your name' };
  const deckName = preset?.name ?? (typeof b.deckName === 'string' ? b.deckName.slice(0, 60) : 'Deck');
  // An imported deck (drafted on CubeCobra) brings its own pool: deck + sideboard, without basics.
  const imported = !preset && Array.isArray(b.pool) ? b.pool : null;
  if (imported && (imported.length > 600 || imported.some(k => typeof k !== 'string'))) return { error: 'bad draft pool' };
  const pool = preset ? [...preset.cards, ...preset.sideboard] : imported ? imported as string[] : d as string[];
  if (pool.some(k => !hasDef(k) || getDef(k).token)) return { error: 'draft pool contains unavailable cards' };
  if (imported) {
    const rest = [...pool];
    for (const k of (d as string[]).map(cardOf) as string[]) {
      if (isBasic(k)) continue;
      const i = rest.indexOf(k);
      if (i < 0) return { error: 'the deck has cards that are not in its pool' };
      rest.splice(i, 1);
    }
  }
  return { name, deckName, deck: d as string[], pool, ready: false };
}

const lobbyView = (id: string, m: Meta, extra: Partial<LobbyEntry> = {}): LobbyEntry => ({
  ...extra,
  id, created: m.created,
  players: (m.players ?? [null, null]).map((p, i) => (p ? { name: p.name, deckName: p.deckName } : m.opts ? { name: m.opts.names?.[i] ?? `Player ${i + 1}`, deckName: '' } : null)) as LobbyEntry['players'],
  status: m.over ? 'over' : m.opts ? 'playing' : 'open',
  ...(m.bot ? { bot: m.bot.seat } : {}),
  ...(m.bot0 ? { bots: true as const } : {}),
});

/** A bot's seat: a preset deck (with its sideboard as pool), already confirmed. */
function botSeat(body: unknown, decks: DeckCatalog): { error: string } | { seat: Seated; policy: string } {
  const b = body as { deckKey?: unknown; deckRevision?: unknown; policy?: unknown; deck?: unknown; deckName?: unknown } | null;
  // Only the bots on offer (BOT_CHOICES); anything else gets the default for the deck's cube.
  const policyFor = (deck: string[]) => (typeof b?.policy === 'string' && BOT_CHOICES.some((c) => c.id === b.policy) ? b.policy : defaultPolicyFor(cubeOfCards(deck)));
  // A saved deck: the client sends its cards.
  if (Array.isArray(b?.deck)) {
    const deck = b.deck as unknown[];
    if (deck.length < 30 || deck.length > 80) return { error: 'the bot\'s deck must have 30-80 cards' };
    if (deck.map(cardOf).some(k => typeof k !== 'string' || !hasDef(k) || getDef(k).token)) return { error: 'the bot\'s deck has unknown cards' };
    const deckName = typeof b.deckName === 'string' ? b.deckName.slice(0, 60) : 'Saved deck';
    const policy = policyFor(deck.map(cardOf) as string[]);
    return { policy, seat: { name: `${POLICIES[policy].label} bot`, deckName, deck: deck as string[], pool: [...deck as string[]], ready: true } };
  }
  const key = typeof b?.deckKey === 'string' && Object.hasOwn(decks, b.deckKey) ? b.deckKey : null;
  if (!key) return { error: 'choose a deck for the bot' };
  const preset = decks[key];
  const policy = policyFor(preset.cards);
  if (b?.deckRevision !== undefined && b.deckRevision !== deckRevision(preset)) return { error: 'The bot deck changed. Refresh the deck list and try again.' };
  if (unbuilt([...preset.cards, ...preset.sideboard]).length) return { error: 'That draft pool has cards the game cannot play yet.' };
  const deck = withBasics(preset.cards);
  if (deck.length !== 40 || deck.some(k => !hasDef(k) || getDef(k).token)) return { error: 'that deck has cards the game cannot play yet' };
  return { policy, seat: { name: `${POLICIES[policy].label} bot`, deckName: preset.name, deck, pool: [...deck], ready: true } };
}

export class GameRoom extends DurableObject<Env> {
  private sess: Session | null = null;
  private meta: Meta | null = null;
  private proposal: Proposal | null = null;
  private rev = 0; // bumps on every rewind so clients pause auto-pass once
  private lastLog: SessionData['actions'] = [];
  /** The turn (and whether the game was over) when this room last saved its record. */
  private logged: { turn: number; over: boolean } | null = null;
  /** Each seat's auto-pass settings (phase stops, skip to next turn), sent by that player's client. */
  private auto: [AutoPass | null, AutoPass | null] = [null, null];

  /** Load the game into memory (after creation, or when the room wakes from hibernation). */
  private async load(): Promise<boolean> {
    if (this.meta?.cancelled) return false;
    if (this.meta && (this.sess || !this.meta.opts)) return true;
    const meta = await this.ctx.storage.get<Meta>('meta');
    if (!meta || meta.cancelled) return false;
    this.meta = meta;
    if (!meta.opts) {
      // Upgrade waiting rooms made before preparation, without touching ongoing games.
      for (const player of meta.players ?? []) {
        if (!player || player.pool) continue;
        const spells = player.deck.filter(k => !isBasic(k)).sort().join(',');
        const preset = Object.entries(DECKS).find(([, d]) => `${d.name} (${d.pilot})` === player.deckName && [...d.cards].filter(k => !isBasic(k)).sort().join(',') === spells);
        player.pool = [...player.deck, ...(preset?.[1].sideboard ?? [])];
        player.ready = false;
      }
      await this.ctx.storage.put('meta', meta);
      return true;
    }
    const rows = await this.ctx.storage.list<SessionData['actions'][number]>({ prefix: 'a:' });
    const actions = [...rows.values()];
    const snap = await this.ctx.storage.get<ArrayBuffer>('state');
    const state = snap ? (JSON.parse(await gunzip(snap)) as GameState) : undefined;
    this.sess = new Session({ opts: meta.opts, actions }, state);
    this.proposal = (await this.ctx.storage.get<Proposal | null>('proposal')) ?? null;
    this.rev = (await this.ctx.storage.get<number>('rev')) ?? 0;
    this.auto = [(await this.ctx.storage.get<AutoPass>('auto0')) ?? null, (await this.ctx.storage.get<AutoPass>('auto1')) ?? null];
    return true;
  }

  private async saveState(): Promise<void> {
    await this.ctx.storage.put('state', await gzip(JSON.stringify(this.sess!.state)));
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/init' && req.method === 'POST') {
      // A new game: the creator takes seat 1; both players prepare before it starts.
      if (await this.ctx.storage.get('meta')) return json({ error: 'room already exists' }, 409);
      const body: unknown = await req.json().catch(() => null);
      const catalog = await currentCatalog(this.env);
      const watchReq = (body as { watch?: { bots?: unknown } } | null)?.watch;
      if (watchReq) return this.initBotGame(watchReq.bots, catalog.decks);
      const p = parseSeat(body, catalog.decks);
      if ('error' in p) return json(p, 400);
      const meta: Meta = { seats: [token(), token()], created: new Date().toISOString(), players: [p, null] };
      const event = (body as { event?: unknown } | null)?.event;
      if (typeof event === 'string' && /^[0-9a-f]{64}$/.test(event)) meta.event = event;
      // A rematch ("Next game", makeNextGame) sideboards first; every other game starts with the decks as brought.
      if ((body as { sideboard?: unknown } | null)?.sideboard === true) meta.sideboarding = true;
      const first = (body as { first?: unknown } | null)?.first;
      if (first === 0 || first === 1) meta.first = first;
      p.ready = !meta.sideboarding;
      const botReq = (body as { bot?: unknown } | null)?.bot;
      if (botReq) {
        const b = botSeat(botReq, catalog.decks);
        if ('error' in b) return json(b, 400);
        meta.players = [p, b.seat];
        meta.bot = { seat: 1, policy: b.policy, seed: crypto.getRandomValues(new Uint32Array(1))[0] };
      }
      this.meta = meta;
      await this.startIfReady();
      await this.ctx.storage.put('meta', meta);
      await this.tellLobby();
      return json({ seat: meta.seats[0] });
    }
    if (url.pathname === '/cancel' && req.method === 'POST') {
      // Close a game from the lobby: a waiting room, or a game in progress that nobody is in (a bot
      // doesn't count). Its record is saved first, like a finished game's.
      if (!(await this.load())) return json({ error: 'no such game' }, 404);
      if (this.connected().some(Boolean)) return json({ error: 'Someone is in this game. Wait until the players have left.' }, 409);
      if (this.sess) { try { await this.logGame(true); } catch { /* logging is best-effort */ } }
      await this.cancelNow();
      return json({ ok: true });
    }
    if (url.pathname === '/event-close' && req.method === 'POST') {
      // From this game's Four Deck Sealed event: the game no longer counts (recorded by hand, or replayed).
      if (!(await this.load()) || this.meta!.over) return json({ ok: true });
      this.meta!.eventClosed = true;
      await this.cancelNow();
      return json({ ok: true });
    }
    if (url.pathname === '/log' && req.method === 'POST') {
      // Save this game's record now (the one-time backfill of games played before logging existed).
      if (!(await this.load()) || !this.sess) return json({ logged: false });
      return json({ logged: await this.logGame(true) });
    }
    if (url.pathname === '/seat' && req.method === 'POST') {
      // "Join as <player>": the link for a seat someone has already taken (friends trust each other).
      if (!(await this.load())) return json({ error: 'no such game' }, 404);
      const { seat } = (await req.json().catch(() => ({}))) as { seat?: unknown };
      if (seat !== 0 && seat !== 1) return json({ error: 'which seat?' }, 400);
      if (botSeats(this.meta).some((b) => b.seat === seat)) return json({ error: 'the bot plays that seat' }, 409);
      const taken = this.meta!.players ? this.meta!.players[seat] : this.meta!.opts;
      if (!taken) return json({ error: 'nobody has that seat yet' }, 409);
      if (this.connected()[seat]) return json({ error: 'that player is already in the game' }, 409);
      return json({ seat: this.meta!.seats[seat] });
    }
    if (url.pathname === '/join' && req.method === 'POST') {
      if (!(await this.load())) return json({ error: 'no such game' }, 404);
      const m = this.meta!;
      if (m.opts || !m.players || m.players[1]) return json({ error: 'that game is full' }, 409);
      const p = parseSeat(await req.json().catch(() => null), (await currentCatalog(this.env)).decks);
      // Another join may complete while the catalog request is in flight.
      if (m.cancelled || m.opts || m.players[1]) return json({ error: 'that game is no longer open' }, 409);
      if ('error' in p) return json(p, 400);
      p.ready = !m.sideboarding;
      m.players = [m.players[0], p];
      await this.startIfReady();
      await this.ctx.storage.put('meta', m);
      await this.tellLobby();
      this.broadcast(); // Both players now prepare their decks.
      return json({ seat: m.seats[1] });
    }

    if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'expected a websocket' }, 426);
    if (!(await this.load())) return json({ error: 'no such game' }, 404);
    const watch = url.searchParams.get('watch');
    if (watch !== null) {
      // A spectator: sees the game (no hidden cards, except both hands in a game between bots) and can
      // only leave. The creator of a game between bots also gets play, pause and step.
      if (!this.sess) return json({ error: 'That game has not started yet.' }, 409);
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], ['watch', ...(this.meta!.director && watch === this.meta!.director ? ['director'] : [])]);
      this.sendWatch(pair[1]);
      await this.scheduleBot(0, true); // a game between bots plays while someone watches
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    const seat = this.meta!.seats.indexOf(url.searchParams.get('seat') ?? '') as PlayerId | -1;
    if (seat === -1 || botSeats(this.meta).some((b) => b.seat === seat)) return json({ error: 'bad seat link' }, 403);
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [`seat${seat}`]);
    this.sendState(pair[1], seat);
    this.broadcast();
    await this.tellLobby(); // who's connected changed
    await this.scheduleBot(0, true); // a bot that stalled picks up again when its opponent comes back
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  private seatOf(ws: WebSocket): PlayerId | null {
    const tag = this.ctx.getTags(ws).find((t) => t.startsWith('seat'));
    return tag ? (Number(tag.slice(4)) as PlayerId) : null;
  }

  /** Seats with a player's browser connected. */
  private connected(): [boolean, boolean] {
    const seats = this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN).map((ws) => this.seatOf(ws));
    return [seats.includes(0), seats.includes(1)];
  }

  /** Who is present, as players see it: a bot is always there. */
  private online(): [boolean, boolean] {
    const on = this.connected();
    for (const b of botSeats(this.meta)) on[b.seat] = true;
    return on;
  }

  /** Spectators connected right now. */
  private watchers(): WebSocket[] {
    return this.ctx.getWebSockets('watch').filter((ws) => ws.readyState === WebSocket.OPEN);
  }

  /** A new game between two bots, started at once; the creator watches with the returned link. */
  private async initBotGame(reqs: unknown, decks: DeckCatalog): Promise<Response> {
    if (!Array.isArray(reqs) || reqs.length !== 2) return json({ error: 'choose a deck for each bot' }, 400);
    const seats = reqs.map((r) => botSeat(r, decks));
    for (const b of seats) if ('error' in b) return json(b, 400);
    const [a, b] = seats as { seat: Seated; policy: string }[];
    // Name each bot after its deck's pilot, so the log says whose deck is doing what.
    // (A saved deck has no pilot here: its own name does.)
    const pilot = (r: unknown, seat: Seated) => decks[(r as { deckKey: string }).deckKey]?.pilot ?? seat.deckName;
    a.seat.name = `${pilot(reqs[0], a.seat)} (bot)`;
    b.seat.name = `${pilot(reqs[1], b.seat)} (bot)`;
    if (a.seat.name === b.seat.name) { a.seat.name = a.seat.name.replace(' (bot)', ' (bot 1)'); b.seat.name = b.seat.name.replace(' (bot)', ' (bot 2)'); }
    const rnd = crypto.getRandomValues(new Uint32Array(4));
    const meta: Meta = {
      seats: [token(), token()], created: new Date().toISOString(), players: [a.seat, b.seat],
      bot0: { policy: a.policy, seed: rnd[2] }, bot: { seat: 1, policy: b.policy, seed: rnd[3] }, director: token(),
      opts: { decks: [a.seat.deck, b.seat.deck], names: [a.seat.name, b.seat.name], seed: rnd[0] & 0x7fffffff, first: (rnd[1] & 1) as PlayerId, autoPay: false, autoPayFor: [0, 1] },
    };
    this.meta = meta;
    this.sess = new Session({ opts: meta.opts!, actions: [] });
    await this.ctx.storage.put('meta', meta);
    await this.saveState();
    await this.tellLobby();
    return json({ watch: meta.director });
  }

  /** Store actions from index `from` onward and the latest state snapshot. */
  private async persistFrom(from: number): Promise<void> {
    const s = this.sess!;
    // Storage takes at most 128 keys per put.
    for (let start = from; start < s.data.actions.length; start += 128) {
      const rows: Record<string, unknown> = {};
      for (let i = start; i < Math.min(start + 128, s.data.actions.length); i++) rows[`a:${pad(i)}`] = s.data.actions[i];
      await this.ctx.storage.put(rows);
    }
    await this.saveState();
  }

  /** Go back to just before action `to` (after both players agreed, or a bot game's request). */
  private async rewind(to: number): Promise<string | undefined> {
    const s = this.sess!;
    const before = s.data.actions.length;
    const err = s.rewindTo(to);
    if (err) return err;
    clearSkips(this.auto);
    await this.ctx.storage.put({ auto0: this.auto[0], auto1: this.auto[1] });
    const keys: string[] = [];
    for (let i = to; i < before; i++) keys.push(`a:${pad(i)}`);
    for (let i = 0; i < keys.length; i += 128) await this.ctx.storage.delete(keys.slice(i, i + 128));
    this.rev++;
    await this.ctx.storage.put('rev', this.rev);
    await this.saveState();
    return;
  }

  /** End the game by agreement: tell everyone and drop it from the lobby. */
  private async cancelNow(): Promise<void> {
    this.meta!.cancelled = true;
    await this.ctx.storage.put('meta', this.meta);
    await this.ctx.storage.deleteAlarm();
    if (!this.meta!.over && !this.meta!.eventClosed) await this.tellEvent({ cancelled: true });
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName('main'));
    await lobby.fetch('https://lobby/remove', { method: 'POST', body: JSON.stringify({ id: this.ctx.id.toString() }) });
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(JSON.stringify({ t: 'cancelled' } satisfies ServerMsg)); socket.close(1000, 'Game cancelled by agreement'); } catch { /* already closing */ }
    }
  }

  /** After the game changed: record the result if it just ended, then show everyone. */
  private async settle(): Promise<void> {
    if (this.sess?.state.over && !this.meta!.over) {
      this.meta!.over = true;
      this.meta!.ended = new Date().toISOString();
      await this.ctx.storage.put('meta', this.meta);
      await this.tellLobby();
      const st = this.sess.state;
      await this.tellEvent({ winner: st.pending?.kind === 'gameOver' ? st.pending.winner : null });
    }
    this.broadcast();
    await this.logGame();
  }

  /**
   * Save the game's record to the log bucket: at the end of each turn and when the game ends (or always,
   * with `force`). Logging is a convenience for training bots: a failure never affects the game.
   */
  private async logGame(force = false): Promise<boolean> {
    const bucket = this.env.GAME_LOGS, s = this.sess, m = this.meta;
    // Games between bots aren't logged: the records are for learning from games against people.
    if (!bucket || !s || !m?.opts || m.bot0) return false;
    const st = s.state;
    if (!force && this.logged && this.logged.turn === st.turn && this.logged.over === st.over) return false;
    try {
      const id = this.ctx.id.toString();
      const players = m.players ?? [null, null];
      const rec = toRecord(id, m.created, m.opts, s.data.actions, st, {
        ended: m.ended,
        deckNames: [players[0]?.deckName ?? '', players[1]?.deckName ?? ''],
        bot: m.bot ? { seat: m.bot.seat, policy: m.bot.policy } : undefined,
      });
      if (!(await r2Allowed(this.env))) return false; // this month's write allowance is used up
      await bucket.put(recordKey(id, m.created), await gzip(JSON.stringify(rec)), {
        httpMetadata: { contentType: 'application/gzip' },
        customMetadata: { over: String(st.over), turn: String(st.turn), actions: String(s.data.actions.length), bot: m.bot ? m.bot.policy : '' },
      });
      this.logged = { turn: st.turn, over: st.over };
      return true;
    } catch (e) {
      console.warn(`game log failed: ${(e as Error).message}`);
      return false;
    }
  }

  /** Save a player's report of a bad-looking bot move (with the whole game so far) for training. */
  /** A player's (or a spectator's, `seat` null) report that a bot move looked wrong. */
  private async report(seat: PlayerId | null, at: number, note: string): Promise<string | undefined> {
    const s = this.sess, m = this.meta, bucket = this.env.GAME_LOGS;
    const bots = botSeats(m);
    if (!s || !m?.opts || !bots.length) return 'Only bot moves can be reported.';
    if (!bucket) return 'Reports are not set up on this server.';
    const bot = Number.isInteger(at) && at >= 0 && at < s.data.actions.length ? bots.find((b) => b.seat === s.data.actions[at].player && b.seat !== seat) : undefined;
    if (!bot) return "That wasn't one of the bot's moves.";
    if ((this.reports = (this.reports ?? 0) + 1) > 50) return 'That is enough reports for one game.';
    const id = this.ctx.id.toString(), reported = new Date().toISOString();
    const players = m.players ?? [null, null];
    const rep: BotReport = {
      game: id, at, note: note.slice(0, 1000), reported,
      record: toRecord(id, m.created, m.opts, s.data.actions, s.state, {
        ended: m.ended, deckNames: [players[0]?.deckName ?? '', players[1]?.deckName ?? ''], bot: { seat: bot.seat, policy: bot.policy },
      }),
    };
    if (!(await r2Allowed(this.env))) return 'Reports are paused until next month (storage limit).';
    try {
      await bucket.put(reportKey(id, at, reported), await gzip(JSON.stringify(rep)), { httpMetadata: { contentType: 'application/gzip' }, customMetadata: { policy: bot.policy } });
    } catch (e) {
      console.error(`report failed: ${(e as Error).message}`);
      return 'Could not save the report; try again.';
    }
    return;
  }
  private reports?: number;

  /**
   * If a bot has a decision to make, wake up shortly to make it. A game between bots plays only while
   * someone watches, and not while its director has paused it.
   */
  private async scheduleBot(delay = BOT_DELAY_MS, keepExisting = false): Promise<void> {
    const m = this.meta, s = this.sess;
    if (!m || !s || !botSeats(m).some((b) => botToAct(s.state, b.seat))) return;
    if (m.bot0 && (m.paused || !this.watchers().length)) return;
    if (keepExisting && (await this.ctx.storage.getAlarm()) !== null) return;
    await this.ctx.storage.setAlarm(Date.now() + delay);
  }

  async alarm(): Promise<void> {
    if (!(await this.load()) || !this.sess || !this.meta) return;
    if (this.meta.bot0 && this.meta.paused) return;
    await this.botMove();
  }

  /**
   * The bots' turn to act: play until one visible move is made (passes are instant), with a person's
   * auto-pass running in between, then wait again so the table can follow along.
   */
  private async botMove(): Promise<void> {
    const s = this.sess!;
    const bots = botSeats(this.meta);
    if (!bots.length) return;
    const from = s.data.actions.length;
    const t0 = Date.now();
    let policy = getPolicy(bots[0].policy);
    try {
    for (let i = 0; i < 300; i++) {
      const bot = bots.find((b) => botToAct(s.state, b.seat));
      if (!bot) break;
      policy = getPolicy(bot.policy);
      const rnd = mulberry((bot.seed ^ Math.imul(s.data.actions.length + 1, 0x9e3779b1)) >>> 0);
      let choice;
      try {
        choice = await chooseAction(s.state, bot.seat, policy, rnd);
      } catch (e) {
        console.error(`bot ${policy.id} stuck: ${(e as Error).message}`);
        break;
      }
      if (choice.fallback) console.warn(`bot ${policy.id} fell back: ${choice.fallback}`);
      const err = s.act(bot.seat, choice.action);
      if (err) { console.error(`bot ${policy.id} action refused: ${err}`); break; }
      this.proposal = null;
      runAutoPass(s, this.auto);
      if (choice.action.type !== 'pass') break;
    }
    if (s.data.actions.length > from) {
      await this.persistFrom(from);
      await this.ctx.storage.put('proposal', null);
    }
    } finally {
      // Whatever happened, show everyone where the game is now (a failed save must not leave a player
      // looking at an old board), and come back if the bot still has something to decide.
      const ms = Date.now() - t0;
      if (ms > 2000) console.warn(`bot ${policy.id}: ${s.data.actions.length - from} actions took ${ms} ms`);
      await this.settle();
      if (s.data.actions.length > from) await this.scheduleBot();
    }
  }

  private sendState(ws: WebSocket, seat: PlayerId): void {
    const s = this.sess;
    if (!s) {
      const players = (this.meta?.players ?? [null, null]).map((p) => (p ? { name: p.name, deckName: p.deckName, ready: !!p.ready } : null));
      const me = this.meta?.players?.[seat];
      try { ws.send(JSON.stringify({ t: 'waiting', seat, players, deck: me?.deck ?? [], pool: me?.pool ?? me?.deck ?? [] } satisfies ServerMsg)); } catch { /* socket closing */ }
      return;
    }
    const msg: ServerMsg = {
      t: 'state', seat, state: redact(s.state, seat), actions: s.data.actions.length, undoTo: s.undoTarget(), freeUndo: s.freeUndoTarget(seat) !== null,
      proposal: this.proposal, rev: this.rev, online: this.online(), cancelBy: this.meta?.cancelBy ?? null, bot: this.meta?.bot?.seat ?? null,
      event: !!this.meta?.event,
      next: this.meta?.next && this.meta.next.seats[seat] ? { id: this.meta.next.id, token: this.meta.next.seats[seat]! } : null,
    };
    try { ws.send(JSON.stringify(msg)); } catch { /* socket closing */ }
  }

  /** A spectator's view: no seat, no hidden cards (but both hands in a game between bots). */
  private sendWatch(ws: WebSocket): void {
    const s = this.sess, m = this.meta!;
    if (!s) return;
    const msg: ServerMsg = {
      t: 'state', seat: 0, state: redact(s.state, null, m.bot0 ? [0, 1] : []), actions: s.data.actions.length, undoTo: null, freeUndo: false,
      proposal: null, rev: this.rev, online: this.online(), cancelBy: null, bot: m.bot?.seat ?? null, event: false, next: null,
      watching: { director: this.ctx.getTags(ws).includes('director'), paused: !!m.paused, bots: !!m.bot0 },
    };
    try { ws.send(JSON.stringify(msg)); } catch { /* socket closing */ }
  }

  private broadcast(): void {
    for (const ws of this.ctx.getWebSockets()) {
      const seat = this.seatOf(ws);
      if (seat !== null) this.sendState(ws, seat);
      else if (this.ctx.getTags(ws).includes('watch')) this.sendWatch(ws);
    }
  }

  /** From a spectator: keeping up to date, and (the director of a game between bots) playback. */
  private async watcherMessage(ws: WebSocket, msg: ClientMsg): Promise<void> {
    if (msg.t === 'sync') {
      if (!this.sess || msg.actions !== this.sess.data.actions.length) this.sendWatch(ws);
      else try { ws.send(JSON.stringify({ t: 'pong' } satisfies ServerMsg)); } catch { /* closing */ }
      await this.scheduleBot(0, true);
      return;
    }
    const m = this.meta!;
    if (msg.t === 'report' && this.sess) {
      const err = await this.report(null, Number(msg.at), String(msg.note ?? ''));
      try { ws.send(JSON.stringify(err ? { t: 'error', msg: err } : { t: 'reported', at: Number(msg.at) } satisfies ServerMsg)); } catch { /* closing */ }
      return;
    }
    if (msg.t !== 'playback' || !m.bot0 || !this.sess || !this.ctx.getTags(ws).includes('director')) return;
    if (msg.cmd === 'back') {
      // Hold the game and go back to just before the last move that wasn't a pass. The bots' choices are
      // seeded by the move number, so stepping forward again replays the same move.
      m.paused = true;
      await this.ctx.storage.put('meta', m);
      await this.ctx.storage.deleteAlarm();
      const acts = this.sess.data.actions;
      let to = acts.length - 1;
      while (to >= 0 && acts[to].action.type === 'pass') to--;
      if (to >= 0) await this.rewind(to);
      this.broadcast();
      return;
    }
    if (msg.cmd === 'play') {
      m.paused = false;
      await this.ctx.storage.put('meta', m);
      this.broadcast();
      await this.scheduleBot(0);
    } else {
      // Pause holds the game; Step holds it too, after playing the next move.
      m.paused = true;
      await this.ctx.storage.put('meta', m);
      await this.ctx.storage.deleteAlarm();
      if (msg.cmd === 'step') await this.botMove();
      else this.broadcast();
    }
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const seat = this.seatOf(ws);
    if (typeof raw !== 'string' || raw.length > 20000) return;
    if (!(await this.load())) return;
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw) as ClientMsg;
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (seat === null) return this.watcherMessage(ws, msg);
    if (msg.t === 'deck') {
      const fail = (error: string) => ws.send(JSON.stringify({ t: 'error', msg: error }));
      if (this.sess || this.meta?.opts) return fail('The game has already started.');
      const me = this.meta?.players?.[seat];
      if (!me || typeof msg.ready !== 'boolean') return fail('Invalid deck request.');
      if (msg.ready) {
        const error = validateDeck(msg.deck, me.pool ?? me.deck);
        if (error) return fail(error);
        me.deck = [...msg.deck];
      }
      me.ready = msg.ready;
      await this.startIfReady();
      await this.ctx.storage.put('meta', this.meta!);
      this.broadcast();
      await this.tellLobby();
      await this.scheduleBot();
      return;
    }
    if (msg.t === 'nextGame') {
      const m = this.meta!;
      if (!m.over || !m.opts) return;
      if (m.event) { try { ws.send(JSON.stringify({ t: 'error', msg: 'The event starts its next game itself.' })); } catch { /* closing */ } return; }
      if (!m.next) { await this.makeNextGame(); await this.ctx.storage.put('meta', m); }
      this.broadcast();
      return;
    }
    if (msg.t === 'sync') {
      // A client waiting on the other side checks in: catch it up if it fell behind, and make sure a bot
      // that should be moving is scheduled.
      if (!this.sess || msg.actions !== this.sess.data.actions.length) this.sendState(ws, seat);
      else try { ws.send(JSON.stringify({ t: 'pong' } satisfies ServerMsg)); } catch { /* closing */ }
      await this.scheduleBot(0, true);
      return;
    }
    if (!this.sess) return;
    const s = this.sess!;
    if (msg.t === 'draft') {
      // Relay only, nothing saved: picks while this seat is choosing attackers or blockers.
      const d = s.state.pending;
      if ((d?.kind !== 'attackers' && d?.kind !== 'blockers') || d.player !== seat) return;
      const ids = (a: unknown) => (Array.isArray(a) ? a.filter((x) => Number.isInteger(x)).slice(0, 64) as number[] : []);
      const blocks = (Array.isArray(msg.blocks) ? msg.blocks : []).slice(0, 64)
        .filter((b) => b && Number.isInteger(b.blocker) && Number.isInteger(b.attacker)).map((b) => ({ blocker: b.blocker, attacker: b.attacker }));
      const out = JSON.stringify({ t: 'draft', seat, attackers: ids(msg.attackers), blocks } satisfies ServerMsg);
      for (const other of this.ctx.getWebSockets()) if (other !== ws && other.readyState === WebSocket.OPEN) try { other.send(out); } catch { /* closing */ }
      return;
    }
    if (msg.t === 'report') {
      const err = await this.report(seat, Number(msg.at), String(msg.note ?? ''));
      try { ws.send(JSON.stringify(err ? { t: 'error', msg: err } : { t: 'reported', at: Number(msg.at) } satisfies ServerMsg)); } catch { /* closing */ }
      return;
    }
    if (msg.t === 'cancelGame') {
      if (s.state.over || this.meta!.over) return;
      const by = this.meta!.cancelBy;
      if (msg.request === 'propose' && this.meta!.bot) return this.cancelNow(); // the bot always agrees
      if (msg.request === 'propose' && by === undefined) this.meta!.cancelBy = seat;
      else if (msg.request === 'accept' && by !== undefined && by !== seat) {
        return this.cancelNow();
      } else if ((msg.request === 'decline' && by !== undefined && by !== seat) || (msg.request === 'withdraw' && by === seat)) delete this.meta!.cancelBy;
      else return;
      await this.ctx.storage.put('meta', this.meta);
      this.broadcast();
      return;
    }
    this.lastLog = s.data.actions.map((a) => ({ ...a }));
    const fail = (m: string) => ws.send(JSON.stringify({ t: 'error', msg: m } satisfies ServerMsg));
    const before = s.data.actions.length;
    try {
      if (msg.t === 'act') {
        const n = s.data.actions.length;
        const err = s.act(seat, msg.action, !!msg.auto);
        if (err) return fail(err);
        this.proposal = null; // playing on cancels a pending rewind request
        // Then pass for whoever has priority until someone reaches one of their stops.
        runAutoPass(s, this.auto);
        await this.ctx.storage.put('proposal', null);
        await this.persistFrom(n);
      } else if (msg.t === 'auto') {
        const c = msg.cfg as AutoPass | undefined;
        const ok = (a: unknown) => Array.isArray(a) && a.length <= 20 && a.every((x) => typeof x === 'string');
        if (!c || !c.stops || !ok(c.stops.mine) || !ok(c.stops.theirs) || !(c.skipTurn === null || Number.isInteger(c.skipTurn))) return;
        this.auto[seat] = { stops: { mine: c.stops.mine, theirs: c.stops.theirs }, skipTurn: c.skipTurn };
        await this.ctx.storage.put(`auto${seat}`, this.auto[seat]);
        return; // nothing visible changed
      } else if (msg.t === 'rewind') {
        if (!Number.isInteger(msg.to) || msg.to < 0 || msg.to >= s.data.actions.length) return fail('no such point in the game');
        if (this.meta!.bot) {
          // The bot always agrees to go back.
          const err = await this.rewind(msg.to);
          if (err) return fail(err);
          this.proposal = null;
          await this.ctx.storage.put('proposal', null);
        } else {
          this.proposal = { by: seat, to: msg.to, label: String(msg.label ?? '').slice(0, 200) };
          await this.ctx.storage.put('proposal', this.proposal);
        }
      } else if (msg.t === 'freeUndo') {
        // Undoing your own mana tap needs no agreement: it hid nothing and touched nothing else.
        const n = s.freeUndoTarget(seat);
        if (n === null) return fail("That can't be undone without asking your opponent.");
        s.rewindTo(n);
        await this.ctx.storage.delete(`a:${pad(n)}`);
        await this.saveState();
      } else if (msg.t === 'freeUntap') {
        const before = s.data.actions.length;
        const err = s.freeUntap(seat, Number(msg.obj));
        if (err) return fail(err);
        // The action log changed from the removed tap onward: rewrite those rows.
        const first = s.data.actions.findIndex((a, i) => JSON.stringify(a) !== JSON.stringify(this.lastLog[i]));
        const from = first < 0 ? s.data.actions.length : first;
        const keys: string[] = [];
        for (let i = from; i < before; i++) keys.push(`a:${pad(i)}`);
        for (let i = 0; i < keys.length; i += 128) await this.ctx.storage.delete(keys.slice(i, i + 128));
        const rows: Record<string, unknown> = {};
        for (let i = from; i < s.data.actions.length; i++) rows[`a:${pad(i)}`] = s.data.actions[i];
        if (Object.keys(rows).length) await this.ctx.storage.put(rows);
        await this.saveState();
      } else if (msg.t === 'rewindCancel') {
        if (this.proposal?.by !== seat) return;
        this.proposal = null;
        await this.ctx.storage.put('proposal', null);
      } else if (msg.t === 'rewindReply') {
        const prop = this.proposal;
        if (!prop || prop.by === seat) return;
        if (msg.ok) {
          const err = await this.rewind(prop.to);
          if (err) return fail(err);
        }
        this.proposal = null;
        await this.ctx.storage.put('proposal', null);
      } else {
        return;
      }
    } catch (e) {
      // Something threw after the game may already have moved on (e.g. inside the auto-passes after a
      // move). Report it, but still save and show the real board: a player left looking at a stale
      // prompt can't continue without reloading.
      console.error(`room ${msg.t} failed: ${(e as Error).stack ?? (e as Error).message}`);
      fail(`server error: ${(e as Error).message}`);
      if (s.data.actions.length > before) {
        try { await this.persistFrom(before); } catch (e2) { console.error(`room save failed: ${(e2 as Error).message}`); }
      }
    }
    await this.settle();
    await this.scheduleBot();
  }

  /** Start the game once both seats are filled and ready (without sideboarding, as soon as they sit down). */
  private async startIfReady(): Promise<void> {
    const m = this.meta!;
    if (m.opts || !m.players || !bothReady(m.players)) return;
    const [a, b] = m.players as [Seated, Seated];
    const rnd = crypto.getRandomValues(new Uint32Array(2));
    m.opts = {
      decks: [a.deck, b.deck], names: [a.name, b.name], seed: rnd[0] & 0x7fffffff, first: m.first ?? ((rnd[1] & 1) as PlayerId), autoPay: false,
      ...(m.bot ? { autoPayFor: [m.bot.seat] } : {}),
    };
    this.sess = new Session({ opts: m.opts, actions: [] });
    await this.saveState();
  }

  /** "Next game": a rematch between the same players and decks, where everyone may sideboard first. */
  private async makeNextGame(): Promise<void> {
    const m = this.meta!, players = m.players;
    if (!players?.[0] || !players[1] || !m.opts) return;
    const seat = (i: 0 | 1) => {
      const p = players[i]!;
      return { name: p.name, deckName: p.deckName, deck: m.opts!.decks[i], pool: p.pool ?? p.deck.filter((k) => !isBasic(k)) };
    };
    const id = this.env.ROOMS.newUniqueId();
    const room = this.env.ROOMS.get(id);
    const botSeat = m.bot?.seat ?? null;
    if (botSeat === 0) return; // bots only ever take seat 1
    const bot = m.bot ? { deck: m.opts.decks[1], deckName: players[1].deckName, policy: m.bot.policy } : undefined;
    // The loser of this game plays first in the next (after a draw, it's random).
    const end = this.sess?.state.pending;
    const first = end?.kind === 'gameOver' && (end.winner === 0 || end.winner === 1) ? (1 - end.winner) as PlayerId : undefined;
    const res = await room.fetch('https://room/init', { method: 'POST', body: JSON.stringify({ ...seat(0), sideboard: true, ...(first !== undefined ? { first } : {}), ...(bot ? { bot } : {}) }) });
    if (!res.ok) { console.warn(`next game init failed: ${await res.text()}`); return; }
    const t0 = ((await res.json()) as { seat: string }).seat;
    let t1: string | null = null;
    if (!bot) {
      const j = await room.fetch('https://room/join', { method: 'POST', body: JSON.stringify(seat(1)) });
      if (!j.ok) { console.warn(`next game join failed: ${await j.text()}`); return; }
      t1 = ((await j.json()) as { seat: string }).seat;
    }
    m.next = { id: id.toString(), seats: [t0, t1] };
  }

  /** A Four Deck Sealed game: tell the event it ended (or was cancelled). */
  private async tellEvent(body: { winner?: PlayerId | null; cancelled?: boolean }): Promise<void> {
    const ev = this.meta?.event;
    if (!ev) return;
    try {
      await this.env.SEALED.get(this.env.SEALED.idFromString(ev)).fetch('https://sealed/game-over', { method: 'POST', body: JSON.stringify({ game: this.ctx.id.toString(), ...body }) });
    } catch (e) { console.warn(`telling the event failed: ${(e as Error).message}`); }
  }

  /** Keep the lobby's listing of this game up to date. */
  private async tellLobby(): Promise<void> {
    try {
      const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName('main'));
      const st = this.sess?.state;
      const result = this.meta!.over && st
        ? { winner: st.pending?.kind === 'gameOver' ? st.pending.winner : null, life: [st.players[0].life, st.players[1].life] as [number, number], ended: this.meta!.ended ?? new Date().toISOString() }
        : undefined;
      await lobby.fetch('https://lobby/put', { method: 'POST', body: JSON.stringify(lobbyView(this.ctx.id.toString(), this.meta!, { online: this.online(), ...(result ? { result } : {}) })) });
    } catch { /* the listing is a convenience; the game works without it */ }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try { ws.close(code === 1005 ? 1000 : code); } catch { /* already closed */ }
    if (await this.load()) { this.broadcast(); await this.tellLobby(); }
  }
}

/**
 * R2 bills writes past its free tier (1 million a month), unlike Workers and Durable Objects, which stop
 * at their free limits. Game logs and bot reports stop being saved for the month at half of that, so the
 * bucket can never cost money. Normal play uses a few dozen writes per game.
 */
const R2_WRITES_PER_MONTH = 500_000;

/** Ask the lobby for one R2 write from this month's allowance. */
async function r2Allowed(env: Env): Promise<boolean> {
  try {
    const r = await env.LOBBY.get(env.LOBBY.idFromName('main')).fetch('https://lobby/r2-write', { method: 'POST' });
    return ((await r.json()) as { ok: boolean }).ok;
  } catch { return false; }
}

/** Use the same authoritative catalog for the menu and room creation. */
async function currentCatalog(env: Env): Promise<CatalogResponse> {
  const res = await env.LOBBY.get(env.LOBBY.idFromName('main')).fetch('https://lobby/catalog');
  if (!res.ok) throw new Error('Deck catalog unavailable');
  return res.json<CatalogResponse>();
}

/** Finished games: how many the lobby shows, and how many a page of the full list has. */
const PAST_IN_LOBBY = 5;
const PAST_PER_PAGE = 20;

/** The list of games and shared deck cache (one instance, named "main"). */
export class Lobby extends DurableObject<Env> {
  private catalog = new CatalogCache({
    read: () => this.ctx.storage.get('deck-catalog'),
    write: value => this.ctx.storage.put('deck-catalog', value),
  });
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/catalog' && req.method === 'GET') return json(await this.catalog.get());
    if (url.pathname === '/r2-write' && req.method === 'POST') {
      // Count one R2 write against this month's allowance; refuse once it's used up (see R2_WRITES_PER_MONTH).
      const k = `r2:${new Date().toISOString().slice(0, 7)}`;
      const n = ((await this.ctx.storage.get<number>(k)) ?? 0) + 1;
      if (n > R2_WRITES_PER_MONTH) return json({ ok: false, used: n - 1 });
      await this.ctx.storage.put(k, n);
      return json({ ok: true, used: n });
    }
    if (url.pathname === '/remove' && req.method === 'POST') {
      const { id } = await req.json() as { id: string };
      await this.ctx.storage.delete(`g:${id}`);
      return json({ ok: true });
    }
    if (url.pathname === '/backfill' && req.method === 'POST') {
      // Once: save records of every game the lobby still knows about (played before logging existed).
      if (!this.env.GAME_LOGS) return json({ error: 'no log bucket bound' }, 503);
      if (await this.ctx.storage.get('backfilled')) return json({ skipped: 'already done' });
      const ids = [...(await this.ctx.storage.list<LobbyEntry>({ prefix: 'g:' })).values()].filter((e) => e.status !== 'open').map((e) => e.id);
      let logged = 0;
      for (const id of ids) {
        try {
          const res = await this.env.ROOMS.get(this.env.ROOMS.idFromString(id)).fetch('https://room/log', { method: 'POST' });
          if (((await res.json()) as { logged?: boolean }).logged) logged++;
        } catch { /* a broken room: skip it */ }
      }
      await this.ctx.storage.put('backfilled', new Date().toISOString());
      return json({ games: ids.length, logged });
    }
    if (url.pathname === '/put-draft' && req.method === 'POST') {
      const e = (await req.json()) as DraftLobbyEntry;
      await this.ctx.storage.put(`d:${e.id}`, e);
      return json({ ok: true });
    }
    if (url.pathname === '/remove-draft' && req.method === 'POST') {
      const { id } = await req.json() as { id: string };
      await this.ctx.storage.delete(`d:${id}`);
      return json({ ok: true });
    }
    if (url.pathname === '/drafts') {
      // Open and running tables, and finished ones from the last month (newest first).
      const all = [...(await this.ctx.storage.list<DraftLobbyEntry>({ prefix: 'd:' })).values()];
      const old = Date.now() - 30 * 24 * 3600 * 1000;
      const stale = all.filter((e) => Date.parse(e.created) < old || (e.status === 'open' && Date.parse(e.created) < Date.now() - 2 * 24 * 3600 * 1000));
      if (stale.length) await this.ctx.storage.delete(stale.map((e) => `d:${e.id}`).slice(0, 128));
      return json({ drafts: all.filter((e) => !stale.includes(e)).sort((a, b) => b.created.localeCompare(a.created)) });
    }
    if (url.pathname === '/put-sealed' && req.method === 'POST') {
      const e = (await req.json()) as SealedLobbyEntry;
      await this.ctx.storage.put(`s:${e.id}`, e);
      return json({ ok: true });
    }
    if (url.pathname === '/remove-sealed' && req.method === 'POST') {
      const { id } = await req.json() as { id: string };
      await this.ctx.storage.delete(`s:${id}`);
      return json({ ok: true });
    }
    if (url.pathname === '/sealed') {
      // Four Deck Sealed events: like draft tables, finished ones stay a month, unstarted ones two days.
      const all = [...(await this.ctx.storage.list<SealedLobbyEntry>({ prefix: 's:' })).values()];
      const old = Date.now() - 30 * 24 * 3600 * 1000;
      const stale = all.filter((e) => Date.parse(e.created) < old || (e.status === 'open' && Date.parse(e.created) < Date.now() - 2 * 24 * 3600 * 1000));
      if (stale.length) await this.ctx.storage.delete(stale.map((e) => `s:${e.id}`).slice(0, 128));
      return json({ events: all.filter((e) => !stale.includes(e)).sort((a, b) => b.created.localeCompare(a.created)) });
    }
    if (url.pathname === '/put' && req.method === 'POST') {
      const e = (await req.json()) as LobbyEntry;
      await this.ctx.storage.put(`g:${e.id}`, e);
      return json({ ok: true });
    }
    // Open or ongoing games (newest first), and finished ones (most recent first). Unfinished games drop
    // off after a week, finished ones after a month.
    const day = 24 * 3600 * 1000;
    const all = [...(await this.ctx.storage.list<LobbyEntry>({ prefix: 'g:' })).values()];
    const stale = all.filter((e) => Date.parse(e.result?.ended ?? e.created) < Date.now() - (e.status === 'over' ? 30 : 7) * day);
    if (stale.length) await this.ctx.storage.delete(stale.map((e) => `g:${e.id}`).slice(0, 128));
    const keep = all.filter((e) => !stale.includes(e));
    const live = keep.filter((e) => e.status !== 'over').sort((a, b) => b.created.localeCompare(a.created));
    const past = keep.filter((e) => e.status === 'over').sort((a, b) => (b.result?.ended ?? b.created).localeCompare(a.result?.ended ?? a.created));
    // The lobby shows the last few; /past has them all, a page at a time.
    if (url.pathname === '/past') {
      const pages = Math.max(1, Math.ceil(past.length / PAST_PER_PAGE));
      const page = Math.min(pages, Math.max(1, Math.floor(Number(url.searchParams.get('page'))) || 1));
      return json({ games: past.slice((page - 1) * PAST_PER_PAGE, page * PAST_PER_PAGE), page, pages });
    }
    return json({ games: live, past: past.slice(0, PAST_IN_LOBBY), morePast: past.length > PAST_IN_LOBBY });
  }
}

/**
 * Game records for training, behind the LOGS_TOKEN secret: GET /api/logs?cursor=… lists them,
 * GET /api/logs/<key> downloads one, POST /api/logs/backfill saves games played before logging (once).
 */
async function logsApi(req: Request, env: Env, url: URL): Promise<Response> {
  if (!env.LOGS_TOKEN || !env.GAME_LOGS) return json({ error: 'not found' }, 404);
  if (req.headers.get('authorization') !== `Bearer ${env.LOGS_TOKEN}`) return json({ error: 'unauthorized' }, 401);
  if (url.pathname === '/api/logs/backfill' && req.method === 'POST') {
    return env.LOBBY.get(env.LOBBY.idFromName('main')).fetch('https://lobby/backfill', { method: 'POST' });
  }
  if (url.pathname === '/api/logs' && req.method === 'GET') {
    const prefix = url.searchParams.get('prefix') === 'reports/' ? 'reports/' : 'games/';
    const list = await env.GAME_LOGS.list({ prefix, cursor: url.searchParams.get('cursor') ?? undefined, limit: 1000 });
    return json({
      objects: list.objects.map((o) => ({ key: o.key, size: o.size, etag: o.etag, uploaded: o.uploaded.toISOString() })),
      cursor: list.truncated ? list.cursor : null,
    });
  }
  const key = decodeURIComponent(url.pathname.slice('/api/logs/'.length));
  if (req.method === 'GET' && (key.startsWith('games/') || key.startsWith('reports/'))) {
    const obj = await env.GAME_LOGS.get(key);
    if (!obj) return json({ error: 'not found' }, 404);
    return new Response(obj.body, { headers: { 'content-type': 'application/gzip', etag: obj.etag } });
  }
  return json({ error: 'not found' }, 404);
}

/**
 * Saved decks: GET /api/decks (all, without notes), GET /api/decks/<id>, POST /api/decks (new),
 * POST /api/decks/<id> (replace), POST /api/decks/<id>/delete, POST /api/decks/<id>/restore.
 */
async function decksApi(req: Request, env: Env, url: URL): Promise<Response> {
  const store = env.DECKS.get(env.DECKS.idFromName('main'));
  const parts = url.pathname.split('/').slice(3); // after /api/decks
  if (!parts.length && req.method === 'GET') return store.fetch('https://decks/list');
  if (!parts.length && req.method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return store.fetch('https://decks/put', { method: 'POST', body: JSON.stringify({ ...body, id: undefined }) });
  }
  const id = parts[0];
  if (parts.length === 1 && req.method === 'GET') return store.fetch(`https://decks/get?id=${encodeURIComponent(id)}`);
  if (parts.length === 1 && req.method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return store.fetch('https://decks/put', { method: 'POST', body: JSON.stringify({ ...body, id }) });
  }
  if (parts.length === 2 && req.method === 'POST' && (parts[1] === 'delete' || parts[1] === 'restore')) {
    return store.fetch(`https://decks/${parts[1]}`, { method: 'POST', body: JSON.stringify({ id }) });
  }
  return json({ error: 'not found' }, 404);
}

/** A cube page's Best / Worst cards: GET or POST /api/tiers/<cube>. */
async function tiersApi(req: Request, env: Env, url: URL): Promise<Response> {
  const cube = url.pathname.slice('/api/tiers/'.length);
  const to = `https://decks/tiers?cube=${encodeURIComponent(cube)}`;
  return env.DECKS.get(env.DECKS.idFromName('main')).fetch(to, req.method === 'POST' ? { method: 'POST', body: await req.text() } : undefined);
}

/** Draft tables: POST /api/drafts (new), GET /api/drafts (list), POST /api/drafts/<id>/(join|seat|cancel), /ws. */
async function draftsApi(req: Request, env: Env, url: URL): Promise<Response> {
  if (url.pathname === '/api/drafts' && req.method === 'POST') {
    const id = env.DRAFTS.newUniqueId();
    const res = await env.DRAFTS.get(id).fetch('https://draft/init', { method: 'POST', body: await req.text() });
    if (!res.ok) return res;
    const { seat } = (await res.json()) as { seat: string };
    return json({ id: id.toString(), seat });
  }
  if (url.pathname === '/api/drafts' && req.method === 'GET') {
    return env.LOBBY.get(env.LOBBY.idFromName('main')).fetch('https://lobby/drafts');
  }
  const m = url.pathname.match(/^\/api\/drafts\/([0-9a-f]{64})\/(join|seat|cancel|ws)$/);
  if (!m) return json({ error: 'not found' }, 404);
  let room: DurableObjectStub<DraftRoom>;
  try { room = env.DRAFTS.get(env.DRAFTS.idFromString(m[1])); } catch { return json({ error: 'no such draft' }, 404); }
  if (m[2] === 'ws') return room.fetch(req);
  if (req.method !== 'POST') return json({ error: 'not found' }, 404);
  return room.fetch(`https://draft/${m[2]}`, { method: 'POST', body: await req.text() });
}

/** Four Deck Sealed events: POST /api/sealed (new), GET /api/sealed (list), POST /api/sealed/<id>/(join|seat|cancel), /ws. */
async function sealedApi(req: Request, env: Env, url: URL): Promise<Response> {
  if (url.pathname === '/api/sealed' && req.method === 'POST') {
    const id = env.SEALED.newUniqueId();
    const res = await env.SEALED.get(id).fetch('https://sealed/init', { method: 'POST', body: await req.text() });
    if (!res.ok) return res;
    const { seat } = (await res.json()) as { seat: string };
    return json({ id: id.toString(), seat });
  }
  if (url.pathname === '/api/sealed' && req.method === 'GET') {
    return env.LOBBY.get(env.LOBBY.idFromName('main')).fetch('https://lobby/sealed');
  }
  const m = url.pathname.match(/^\/api\/sealed\/([0-9a-f]{64})\/(join|seat|cancel|ws)$/);
  if (!m) return json({ error: 'not found' }, 404);
  let room: DurableObjectStub<SealedRoom>;
  try { room = env.SEALED.get(env.SEALED.idFromString(m[1])); } catch { return json({ error: 'no such event' }, 404); }
  if (m[2] === 'ws') return room.fetch(req);
  if (req.method !== 'POST') return json({ error: 'not found' }, 404);
  return room.fetch(`https://sealed/${m[2]}`, { method: 'POST', body: await req.text() });
}

const roomFor = (env: Env, hex: string): DurableObjectStub<GameRoom> | null => {
  try { return env.ROOMS.get(env.ROOMS.idFromString(hex)); } catch { return null; }
};

const HOST = 'mtg.reuter.casa';
const OLD_HOST = 'hobbit.reuter.casa';

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    // The site moved from hobbit.reuter.casa: send old links to the same page on the new address.
    if (url.hostname === OLD_HOST) {
      url.hostname = HOST;
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname === '/api/catalog' && req.method === 'GET') {
      const res = json(await currentCatalog(env));
      res.headers.set('cache-control', 'no-store');
      return res;
    }
    if (url.pathname === '/api/games' && req.method === 'POST') {
      const id = env.ROOMS.newUniqueId();
      const res = await env.ROOMS.get(id).fetch('https://room/init', { method: 'POST', body: await req.text() });
      if (!res.ok) return res;
      // A seat token for a player, or a watch token for the creator of a game between bots.
      const out = (await res.json()) as { seat?: string; watch?: string };
      return json({ id: id.toString(), ...out });
    }
    if (url.pathname.startsWith('/api/logs')) return logsApi(req, env, url);
    if (url.pathname.startsWith('/api/decks')) return decksApi(req, env, url);
    if (url.pathname.startsWith('/api/tiers/')) return tiersApi(req, env, url);
    if (url.pathname.startsWith('/api/drafts')) return draftsApi(req, env, url);
    if (url.pathname.startsWith('/api/sealed')) return sealedApi(req, env, url);
    if (url.pathname === '/api/lobby' && req.method === 'GET') {
      return env.LOBBY.get(env.LOBBY.idFromName('main')).fetch('https://lobby/list');
    }
    if (url.pathname === '/api/past' && req.method === 'GET') {
      return env.LOBBY.get(env.LOBBY.idFromName('main')).fetch(`https://lobby/past${url.search}`);
    }
    const j = url.pathname.match(/^\/api\/games\/([0-9a-f]{64})\/(join|seat|cancel)$/);
    if (j && req.method === 'POST') {
      const room = roomFor(env, j[1]);
      if (!room) return json({ error: 'no such game' }, 404);
      const res = await room.fetch(`https://room/${j[2]}`, { method: 'POST', body: await req.text() });
      // A lobby entry whose room is gone (or already cancelled) can't be closed from the room: drop it here.
      if (j[2] === 'cancel' && res.status === 404) {
        await env.LOBBY.get(env.LOBBY.idFromName('main')).fetch('https://lobby/remove', { method: 'POST', body: JSON.stringify({ id: j[1] }) });
        return json({ ok: true });
      }
      return res;
    }
    const m = url.pathname.match(/^\/api\/games\/([0-9a-f]{64})\/ws$/);
    if (m) {
      let id: DurableObjectId;
      try {
        id = env.ROOMS.idFromString(m[1]);
      } catch {
        return json({ error: 'no such game' }, 404);
      }
      return env.ROOMS.get(id).fetch(req);
    }
    if (url.pathname.startsWith('/api/')) return json({ error: 'not found' }, 404);
    return env.ASSETS.fetch(req);
  },
};
