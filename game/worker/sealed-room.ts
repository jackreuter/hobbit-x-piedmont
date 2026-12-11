// One Durable Object per Four Deck Sealed event (src/fds.ts has the rules). Two seats: the host,
// and a friend who sits down from the Draft page, or a bot. The event starts as soon as both seats
// are filled. Match games are ordinary GameRooms this room creates; each tells this room when it ends
// (or is cancelled), and the next game is created.
import { DurableObject } from 'cloudflare:workers';
import '../src/cards';
import {
  addGame, createFds, fdsView, gameSeat, liveGame, needsGame, pickShowdown, recordGame, runFdsBot, setDecks, setReady, submitSteal, unusedCards, voidGame,
  type FdsState, type SealedClientMsg, type SealedLobbyEntry, type SealedServerMsg, type Seat,
  nextGameFirst,
} from '../src/fds';
import { newDeckId, type SavedDeck } from '../src/saved-decks';
import { CUBES, cubeOf, isCubeId, type CubeId } from '../src/cubes';
import { isBasic } from '../src/preparation';
import { getPolicy } from '../src/bot';
import type { Env } from './index';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const token = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
const cleanName = (x: unknown, max = 24) => (typeof x === 'string' ? x.trim().slice(0, max) : '');

interface Meta {
  name: string;
  /** Missing on events made before there was a choice: vintage. */
  cube?: CubeId;
  created: string;
  tokens: [string, string];
  joined: [string, string | null];
  bot: boolean;
  state?: FdsState;
  /** Each game's seat links: game id → [seat 0 token, seat 1 token (null for a bot)]. */
  games: Record<string, [string, string | null]>;
  saved?: boolean;
  cancelled?: boolean;
}

export class SealedRoom extends DurableObject<Env> {
  private meta: Meta | null = null;

  private async load(): Promise<Meta | null> {
    if (!this.meta) this.meta = (await this.ctx.storage.get<Meta>('meta')) ?? null;
    return this.meta?.cancelled ? null : this.meta;
  }
  private async save(): Promise<void> { await this.ctx.storage.put('meta', this.meta); }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/init' && req.method === 'POST') {
      if (await this.ctx.storage.get('meta')) return json({ error: 'event already exists' }, 409);
      const b = (await req.json().catch(() => ({}))) as { name?: unknown; host?: unknown; bot?: unknown; cube?: unknown };
      const host = cleanName(b.host);
      if (!host) return json({ error: 'enter your name' }, 400);
      if (b.cube !== undefined && !isCubeId(b.cube)) return json({ error: 'no such cube' }, 400);
      const created = new Date().toISOString();
      this.meta = {
        name: cleanName(b.name, 60) || `Four Deck Sealed ${created.slice(0, 10)}`, created, cube: cubeOf(b.cube),
        tokens: [token(), token()], joined: [host, b.bot ? 'Bot' : null], bot: !!b.bot, games: {},
      };
      if (this.meta.bot) this.begin();
      await this.afterChange();
      return json({ seat: this.meta.tokens[0] });
    }
    const m = await this.load();
    if (!m) return json({ error: 'no such event' }, 404);
    if (url.pathname === '/join' && req.method === 'POST') {
      const name = cleanName(((await req.json().catch(() => ({}))) as { name?: unknown }).name);
      if (!name) return json({ error: 'enter your name' }, 400);
      if (m.joined[1]) return json({ error: 'that event is full' }, 409);
      m.joined[1] = name;
      this.begin();
      await this.afterChange();
      return json({ seat: m.tokens[1] });
    }
    if (url.pathname === '/seat' && req.method === 'POST') {
      const { seat } = (await req.json().catch(() => ({}))) as { seat?: unknown };
      if ((seat !== 0 && seat !== 1) || !m.joined[seat] || (seat === 1 && m.bot)) return json({ error: 'nobody has that seat' }, 409);
      return json({ seat: m.tokens[seat] });
    }
    if (url.pathname === '/cancel' && req.method === 'POST') {
      if (m.state) return json({ error: 'only events that have not started can be cancelled' }, 409);
      m.cancelled = true;
      await this.save();
      await this.lobby('/remove-sealed', { id: this.ctx.id.toString() });
      for (const ws of this.ctx.getWebSockets()) { try { ws.close(1000, 'cancelled'); } catch { /* gone */ } }
      return json({ ok: true });
    }
    if (url.pathname === '/game-over' && req.method === 'POST') {
      // From a GameRoom of this event: it ended (winner, null = draw) or was cancelled.
      const b = (await req.json().catch(() => ({}))) as { game?: unknown; winner?: unknown; cancelled?: unknown };
      if (!m.state || typeof b.game !== 'string' || !m.games[b.game]) return json({ ok: false });
      if (b.cancelled) voidGame(m.state, b.game);
      else recordGame(m.state, b.game, b.winner === 0 || b.winner === 1 ? b.winner : null);
      await this.afterChange();
      return json({ ok: true });
    }

    if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'expected a websocket' }, 426);
    const seat = m.tokens.indexOf(url.searchParams.get('seat') ?? '');
    if (seat < 0 || (seat === 1 && m.bot)) return json({ error: 'bad seat link' }, 403);
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [`seat${seat}`]);
    // A game that couldn't be set up is tried again whenever someone opens the event.
    if (m.state && needsGame(m.state)) await this.afterChange(); else this.broadcast();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  /** Deal: both seats are filled. */
  private begin(): void {
    const m = this.meta!;
    if (m.state || !m.joined[1]) return;
    m.state = createFds([{ name: m.joined[0], bot: false }, { name: m.joined[1], bot: m.bot }], crypto.getRandomValues(new Uint32Array(1))[0], CUBES[cubeOf(m.cube)].keys);
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const m = await this.load();
    const seat = this.seatOf(ws);
    if (!m?.state || seat === null) return;
    if (typeof raw !== 'string' || raw.length > 60000) return;
    let msg: SealedClientMsg;
    try { msg = JSON.parse(raw); } catch { return; }
    const st = m.state;
    let e: string | null = null;
    if (msg.t === 'decks') e = setDecks(st, seat, msg.decks);
    else if (msg.t === 'retryGame') { /* afterChange sets up a game that's missing */ }
    else if (msg.t === 'ready') e = setReady(st, seat, !!msg.ready);
    else if (msg.t === 'steal') e = submitSteal(st, seat, msg.cards);
    else if (msg.t === 'showdown') e = pickShowdown(st, seat, msg.deck);
    else if (msg.t === 'result') {
      // Recorded by hand (a game that broke, or was played elsewhere). The game room is closed.
      const g = liveGame(st);
      if (!g || g.id !== msg.game) e = 'that game is already over';
      else { e = recordGame(st, g.id, msg.winner === 0 || msg.winner === 1 ? msg.winner : null); if (!e) await this.closeGame(g.id); }
    } else if (msg.t === 'restartGame') {
      const g = liveGame(st);
      if (!g || g.id !== msg.game) e = 'that game is already over';
      else { voidGame(st, g.id); await this.closeGame(g.id); }
    } else return;
    if (e) { this.send(ws, { t: 'error', msg: e }); if (msg.t === 'decks') return; }
    await this.afterChange();
  }

  async webSocketClose(): Promise<void> { this.broadcast(); }
  async webSocketError(): Promise<void> { this.broadcast(); }

  private async afterChange(): Promise<void> {
    const m = this.meta!;
    const st = m.state;
    if (st) {
      for (let guard = 0; guard < 10 && runFdsBot(st, 1); guard++) { /* the bot does what it has to */ }
      if (needsGame(st)) await this.startGame();
      if (st.phase === 'done' && !m.saved) { m.saved = true; await this.saveDecks(); }
    }
    await this.save();
    await this.tellLobby();
    this.broadcast();
  }

  /** Why the last try at setting up a game failed, and whether one is under way (two people may connect at once). */
  private problem: string | null = null;
  private starting = false;

  /** Set up the current match's next game. */
  private async startGame(): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    try { this.problem = await this.makeGame(); } catch (e) { this.problem = (e as Error).message; } finally { this.starting = false; }
    if (this.problem) console.warn(`sealed: setting up a game failed: ${this.problem}`);
  }

  /** Create the GameRoom for the current match's next game. Returns what went wrong, or null. */
  private async makeGame(): Promise<string | null> {
    const m = this.meta!, st = m.state!;
    const id = this.env.ROOMS.newUniqueId();
    const room = this.env.ROOMS.get(id);
    const event = this.ctx.id.toString();
    const a = gameSeat(st, 0), b = gameSeat(st, 1);
    const bot = m.bot ? { deck: b.deck, deckName: b.deckName, policy: getPolicy(undefined).id } : undefined;
    const first = nextGameFirst(st);
    const res = await room.fetch('https://room/init', { method: 'POST', body: JSON.stringify({ ...a, event, ...(first !== null ? { first } : {}), ...(bot ? { bot } : {}) }) });
    const why = async (r: Response) => ((await r.json().catch(() => ({}))) as { error?: string }).error ?? `error ${r.status}`;
    if (!res.ok) return why(res);
    const t0 = ((await res.json()) as { seat: string }).seat;
    let t1: string | null = null;
    if (!m.bot) {
      const j = await room.fetch('https://room/join', { method: 'POST', body: JSON.stringify(b) });
      if (!j.ok) return why(j);
      t1 = ((await j.json()) as { seat: string }).seat;
    }
    const gid = id.toString();
    m.games[gid] = [t0, t1];
    addGame(st, gid);
    return null;
  }

  /** Close a game room that no longer counts (its result was recorded by hand, or it's being replayed). */
  private async closeGame(id: string): Promise<void> {
    try { await this.env.ROOMS.get(this.env.ROOMS.idFromString(id)).fetch('https://room/event-close', { method: 'POST' }); } catch { /* gone */ }
  }

  /** At the end: every deck is saved on the site, like a draft's decks. */
  private async saveDecks(): Promise<void> {
    const m = this.meta!, st = m.state!;
    const now = new Date().toISOString();
    const decks: SavedDeck[] = [];
    for (const p of [0, 1] as const) {
      const unused = unusedCards(st, p);
      st.decks[p].forEach((d, i) => {
        const record = { w: 0, l: 0 };
        for (const x of st.matches) if (x.decks[p] === i && x.winner !== null) record[x.winner === p ? 'w' : 'l']++;
        decks.push({
          id: newDeckId() + p + i, name: `${d.name}`, owner: m.bot && p === 1 ? 'Bot' : st.players[p].name, source: 'draft', cube: cubeOf(m.cube),
          draft: { id: this.ctx.id.toString(), name: `${m.name} (Four Deck Sealed)`, seat: p, date: m.created.slice(0, 10) },
          main: d.main, side: [...(d.companion ? [d.companion] : []), ...unused.filter((k) => !isBasic(k))], ...(d.layout ? { layout: d.layout } : {}), companion: d.companion ?? null, notes: '', record,
          ...(m.bot && p === 1 ? { bot: true } : {}), created: now, updated: now,
        });
      });
    }
    try {
      await this.env.DECKS.get(this.env.DECKS.idFromName('main')).fetch('https://decks/save-many', { method: 'POST', body: JSON.stringify({ decks }) });
    } catch (e) { console.warn(`sealed: saving decks failed ${(e as Error).message}`); }
  }

  private seatOf(ws: WebSocket): Seat | null {
    const tag = this.ctx.getTags(ws).find((t) => t.startsWith('seat'));
    return tag ? (Number(tag.slice(4)) as Seat) : null;
  }

  private online(): [boolean, boolean] {
    const on = this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN).map((ws) => this.seatOf(ws));
    return [on.includes(0), on.includes(1) || this.meta!.bot];
  }

  private send(ws: WebSocket, msg: SealedServerMsg): void {
    try { ws.send(JSON.stringify(msg)); } catch { /* closed */ }
  }

  private broadcast(): void {
    const m = this.meta;
    if (!m) return;
    const online = this.online();
    const live = m.state ? liveGame(m.state) : null;
    for (const ws of this.ctx.getWebSockets()) {
      const seat = this.seatOf(ws);
      if (seat === null) continue;
      const tok = live ? m.games[live.id]?.[seat] : null;
      this.send(ws, {
        t: 'table', id: this.ctx.id.toString(), name: m.name, cube: cubeOf(m.cube), you: seat, joined: [...m.joined], bot: m.bot, online,
        view: m.state ? fdsView(m.state, seat) : null,
        problem: m.state && needsGame(m.state) ? this.problem : null,
        game: live && tok ? { id: live.id, token: tok } : null,
      });
    }
  }

  private entry(): SealedLobbyEntry {
    const m = this.meta!;
    return {
      id: this.ctx.id.toString(), name: m.name, created: m.created, cube: cubeOf(m.cube),
      humans: m.joined.filter((x, i): x is string => !!x && !(i === 1 && m.bot)), bot: m.bot,
      status: m.state ? m.state.phase : 'open',
      ...(m.state && m.state.matches.length ? { score: fdsView(m.state, 0).score } : {}),
    };
  }

  private told = '';
  private async tellLobby(): Promise<void> {
    const e = JSON.stringify(this.entry());
    if (e === this.told) return;
    this.told = e;
    await this.lobby('/put-sealed', this.entry());
  }

  private async lobby(path: string, body: unknown): Promise<void> {
    try {
      await this.env.LOBBY.get(this.env.LOBBY.idFromName('main')).fetch(`https://lobby${path}`, { method: 'POST', body: JSON.stringify(body) });
    } catch { /* the listing is a convenience */ }
  }
}
