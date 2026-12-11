// One Durable Object per draft table. People sit down by link before the start; at the start the
// open seats get bots. Each seat's browser gets only what that seat may see (draftView).
// When the draft ends, every seat's pool is saved as a deck in the DeckStore (bots' decks built).
import { DurableObject } from 'cloudflare:workers';
import '../src/cards';
import {
  botPick, createDraft, draftView, makePick, MAX_SEATS, MIN_SEATS, runBots, suggestDeck,
  type DraftClientMsg, type DraftFormat, type DraftLobbyEntry, type DraftServerMsg, type DraftState,
} from '../src/draft';
import { newDeckId, type SavedDeck } from '../src/saved-decks';
import { arrange, type PileLayout } from '../src/pile-layout';
import {
  createWinston, runWinstonBots, WINSTON_DEFAULT_POOL, WINSTON_MAX_SEATS, WINSTON_MIN_POOL, WINSTON_MIN_SEATS, winstonPass, winstonTake, winstonView,
  type WinstonState,
} from '../src/winston';
import { CUBES, cubeOf, isCubeId, type CubeId } from '../src/cubes';
import type { Env } from './index';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const token = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
const cleanName = (x: unknown, max = 24) => (typeof x === 'string' ? x.trim().slice(0, max) : '');

/** Seconds per pick the host can choose (0 = no timer). */
export const TIMERS = [0, 30, 45, 60, 90, 120];

interface Meta {
  name: string;
  created: string;
  seats: number;
  timer: number;
  tokens: string[];
  joined: (string | null)[];
  /** Missing on tables made before Winston: booster. */
  format?: DraftFormat;
  /** Missing on tables made before there was a choice: vintage. */
  cube?: CubeId;
  /** Winston: the pool's size. */
  poolSize?: number;
  /** A booster draft once started. */
  state?: DraftState;
  /** A Winston draft once started. */
  winston?: WinstonState;
  decks?: (string | null)[];
  /** Each seat's arrangement of its picks (people only). */
  layouts?: (PileLayout | null)[];
  cancelled?: boolean;
}

/** The draft in progress, either format: who sits where and what they've picked. */
const game = (m: Meta): { seats: { name: string; bot: boolean }[]; picks: string[][]; done: boolean } | undefined => m.state ?? m.winston;

export class DraftRoom extends DurableObject<Env> {
  private meta: Meta | null = null;

  private async load(): Promise<Meta | null> {
    if (!this.meta) this.meta = (await this.ctx.storage.get<Meta>('meta')) ?? null;
    return this.meta?.cancelled ? null : this.meta;
  }
  private async save(): Promise<void> {
    await this.ctx.storage.put('meta', this.meta);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/init' && req.method === 'POST') {
      if (await this.ctx.storage.get('meta')) return json({ error: 'table already exists' }, 409);
      const b = (await req.json().catch(() => ({}))) as { name?: unknown; host?: unknown; seats?: unknown; timer?: unknown; format?: unknown; poolSize?: unknown; cube?: unknown };
      const host = cleanName(b.host);
      if (!host) return json({ error: 'enter your name' }, 400);
      const format: DraftFormat = b.format === 'winston' ? 'winston' : 'booster';
      if (b.cube !== undefined && !isCubeId(b.cube)) return json({ error: 'no such cube' }, 400);
      const cube = cubeOf(b.cube), cards = CUBES[cube].keys.length;
      const [lo, hi] = format === 'winston' ? [WINSTON_MIN_SEATS, WINSTON_MAX_SEATS] : [MIN_SEATS, MAX_SEATS];
      const seats = Number(b.seats);
      if (!Number.isInteger(seats) || seats < lo || seats > hi) return json({ error: `a table has ${lo}–${hi} seats` }, 400);
      const poolSize = b.poolSize === undefined ? WINSTON_DEFAULT_POOL : Number(b.poolSize);
      if (format === 'winston' && (!Number.isInteger(poolSize) || poolSize < WINSTON_MIN_POOL || poolSize > cards)) {
        return json({ error: `the pool has ${WINSTON_MIN_POOL}–${cards} cards` }, 400);
      }
      const timer = format === 'booster' && TIMERS.includes(Number(b.timer)) ? Number(b.timer) : 0;
      const created = new Date().toISOString();
      this.meta = {
        ...(format === 'winston' ? { format, poolSize } : {}), cube,
        name: cleanName(b.name, 60) || `${format === 'winston' ? 'Winston' : 'Draft'} ${created.slice(0, 10)}`, created, seats, timer,
        tokens: Array.from({ length: seats }, token), joined: [host, ...Array(seats - 1).fill(null)],
      };
      await this.save();
      await this.tellLobby();
      return json({ seat: this.meta.tokens[0] });
    }
    const m = await this.load();
    if (!m) return json({ error: 'no such draft' }, 404);
    if (url.pathname === '/join' && req.method === 'POST') {
      const b = (await req.json().catch(() => ({}))) as { name?: unknown };
      const name = cleanName(b.name);
      if (!name) return json({ error: 'enter your name' }, 400);
      if (game(m)) return json({ error: 'that draft has started' }, 409);
      const seat = m.joined.indexOf(null);
      if (seat < 0) return json({ error: 'that table is full' }, 409);
      m.joined[seat] = name;
      await this.save();
      await this.tellLobby();
      this.broadcast();
      return json({ seat: m.tokens[seat] });
    }
    if (url.pathname === '/seat' && req.method === 'POST') {
      // "Rejoin as <name>" from another device (friends trust each other, like games).
      const { seat } = (await req.json().catch(() => ({}))) as { seat?: unknown };
      if (typeof seat !== 'number' || !m.joined[seat]) return json({ error: 'nobody has that seat' }, 409);
      return json({ seat: m.tokens[seat] });
    }
    if (url.pathname === '/cancel' && req.method === 'POST') {
      if (game(m)) return json({ error: 'only tables that have not started can be cancelled' }, 409);
      m.cancelled = true;
      await this.save();
      await this.lobby('/remove-draft', { id: this.ctx.id.toString() });
      for (const ws of this.ctx.getWebSockets()) { try { ws.close(1000, 'cancelled'); } catch { /* gone */ } }
      return json({ ok: true });
    }

    if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'expected a websocket' }, 426);
    const seat = m.tokens.indexOf(url.searchParams.get('seat') ?? '');
    if (seat < 0) return json({ error: 'bad seat link' }, 403);
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [`seat${seat}`]);
    this.broadcast();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const m = await this.load();
    const seat = this.seatOf(ws);
    if (!m || seat === null) return;
    let msg: DraftClientMsg;
    try { msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)); } catch { return; }
    const err = (text: string) => this.send(ws, { t: 'error', msg: text });
    const now = Date.now();
    if (msg.t === 'start') {
      if (seat !== 0) return err('Only the host can start the draft.');
      if (game(m)) return;
      const seats = m.joined.map((name, i) => (name ? { name, bot: false } : { name: `Bot ${i + 1}`, bot: true }));
      const seed = crypto.getRandomValues(new Uint32Array(1))[0];
      const cards = CUBES[cubeOf(m.cube)].keys;
      if (m.format === 'winston') {
        m.winston = createWinston(seats, seed, m.poolSize ?? WINSTON_DEFAULT_POOL, cards);
        runWinstonBots(m.winston);
      } else {
        m.state = createDraft(seats, seed, now, cards);
        runBots(m.state, now);
      }
    } else if (msg.t === 'winston') {
      if (!m.winston) return err('This is not a Winston draft, or it has not started.');
      const e = msg.move === 'take' ? winstonTake(m.winston, seat) : msg.move === 'pass' ? winstonPass(m.winston, seat) : 'take or pass?';
      if (e) return err(e);
      runWinstonBots(m.winston);
    } else if (msg.t === 'pick') {
      if (!m.state) return err('The draft has not started.');
      if (typeof msg.card !== 'string') return;
      const e = makePick(m.state, seat, msg.card, now);
      if (e) return err(e);
      runBots(m.state, now);
    } else if (msg.t === 'layout') {
      const g = game(m);
      if (!g || !msg.layout || typeof msg.layout !== 'object') return;
      const layout = arrange(msg.layout, g.picks[seat]);
      m.layouts ??= g.seats.map(() => null);
      m.layouts[seat] = layout;
      await this.save();
      // Arranged after the draft ended (the deck was saved at the last pick): update the saved deck.
      const deck = m.decks?.[seat];
      if (deck) await this.env.DECKS.get(this.env.DECKS.idFromName('main')).fetch('https://decks/draft-layout', { method: 'POST', body: JSON.stringify({ id: deck, layout }) });
      return;
    } else return;
    await this.afterChange();
  }

  async webSocketClose(): Promise<void> { this.broadcast(); }
  async webSocketError(): Promise<void> { this.broadcast(); }

  /** The pick timer: anyone past their time gets the card a bot would take. */
  async alarm(): Promise<void> {
    const m = await this.load();
    if (!m?.state || m.state.done || !m.timer) return;
    const now = Date.now();
    let changed = false;
    m.state.seats.forEach((x, i) => {
      const since = m.state!.since[i];
      if (x.bot || since === null || since + m.timer * 1000 > now) return;
      const pack = m.state!.queues[i][0];
      if (pack) { makePick(m.state!, i, botPick(m.state!.picks[i], pack.cards), now); changed = true; }
    });
    if (changed) runBots(m.state, now);
    await this.afterChange();
  }

  private async afterChange(): Promise<void> {
    const m = this.meta!;
    if (game(m)?.done && !m.decks) m.decks = await this.saveDecks();
    await this.save();
    await this.scheduleTimer();
    await this.tellLobby();
    this.broadcast();
  }

  private async scheduleTimer(): Promise<void> {
    const m = this.meta!;
    if (!m.timer || !m.state || m.state.done) { await this.ctx.storage.deleteAlarm(); return; }
    const times = m.state.seats.map((x, i) => (x.bot ? null : m.state!.since[i])).filter((t): t is number => t !== null);
    if (!times.length) { await this.ctx.storage.deleteAlarm(); return; }
    await this.ctx.storage.setAlarm(Math.min(...times) + m.timer * 1000 + 250);
  }

  /** Every seat's pool as a saved deck: people build theirs, bots' come built. Returns the deck ids. */
  private async saveDecks(): Promise<string[]> {
    const m = this.meta!, st = game(m)!;
    const now = new Date().toISOString();
    const draft = (seat: number) => ({ id: this.ctx.id.toString(), name: m.name, seat, date: m.created.slice(0, 10) });
    const decks: SavedDeck[] = st.seats.map((x, i) => {
      // A person's deck: their picks as they arranged them (main deck columns, sideboard pile).
      const l = x.bot ? null : arrange(m.layouts?.[i], st.picks[i]);
      const built = l ? { main: l.cols.flat(), side: l.companion ? [...l.side, l.companion] : l.side, layout: l.cols, companion: l.companion ?? null } : { ...suggestDeck(st.picks[i]), companion: null };
      return {
        id: newDeckId(), name: x.bot ? `${m.name}: ${x.name}` : m.name, owner: x.bot ? 'Bot' : x.name, source: 'draft', cube: cubeOf(m.cube),
        draft: draft(i), ...built, notes: '', ...(x.bot ? { bot: true } : {}), created: now, updated: now,
      };
    });
    await this.env.DECKS.get(this.env.DECKS.idFromName('main')).fetch('https://decks/save-many', { method: 'POST', body: JSON.stringify({ decks }) });
    return decks.map((d) => d.id);
  }

  private seatOf(ws: WebSocket): number | null {
    const tag = this.ctx.getTags(ws).find((t) => t.startsWith('seat'));
    return tag ? Number(tag.slice(4)) : null;
  }

  private online(): boolean[] {
    const on = this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN).map((ws) => this.seatOf(ws));
    return this.meta!.joined.map((_, i) => on.includes(i) || !!game(this.meta!)?.seats[i]?.bot);
  }

  private send(ws: WebSocket, msg: DraftServerMsg): void {
    try { ws.send(JSON.stringify(msg)); } catch { /* closed */ }
  }

  private broadcast(): void {
    const m = this.meta;
    if (!m) return;
    const online = this.online();
    for (const ws of this.ctx.getWebSockets()) {
      const seat = this.seatOf(ws);
      if (seat === null) continue;
      const view = m.state ? draftView(m.state, seat) : null;
      const g = game(m);
      this.send(ws, {
        t: 'table', id: this.ctx.id.toString(), name: m.name, format: m.format ?? 'booster', cube: cubeOf(m.cube), you: seat, seats: m.seats, timer: m.timer,
        joined: g ? g.seats.map((x) => x.name) : m.joined, online, view,
        winston: m.winston ? winstonView(m.winston, seat) : null,
        deadline: m.timer && view?.since != null ? view.since + m.timer * 1000 : null,
        decks: m.decks ?? null,
        layout: m.layouts?.[seat] ?? null,
      });
    }
  }

  private entry(): DraftLobbyEntry {
    const m = this.meta!, g = game(m);
    return {
      id: this.ctx.id.toString(), name: m.name, created: m.created, seats: m.seats, timer: m.timer, cube: cubeOf(m.cube),
      ...(m.format === 'winston' ? { format: m.format, poolSize: m.poolSize } : {}),
      humans: (g ? g.seats.filter((x) => !x.bot).map((x) => x.name) : m.joined.filter((x): x is string => !!x)),
      status: g?.done ? 'done' : g ? 'drafting' : 'open',
      ...(m.state ? { round: m.state.round } : {}),
    };
  }

  private told = '';
  /** Update the draft lobby's entry (only when it changed: not on every pick). */
  private async tellLobby(): Promise<void> {
    const e = JSON.stringify(this.entry());
    if (e === this.told) return;
    this.told = e;
    await this.lobby('/put-draft', this.entry());
  }

  private async lobby(path: string, body: unknown): Promise<void> {
    await this.env.LOBBY.get(this.env.LOBBY.idFromName('main')).fetch(`https://lobby${path}`, { method: 'POST', body: JSON.stringify(body) });
  }
}
