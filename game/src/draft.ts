// A cube draft: N seats, each opens a pack per round, picks one card and passes the rest
// (left in rounds 1 and 3, right in round 2). Pure and deterministic: the Worker's DraftRoom
// stores a DraftState and calls these functions; bots pick with `botPick`.
//
// Picks are asynchronous, like CubeCobra: each seat has a queue of packs passed to it, and picks
// from the first one whenever it likes. A round ends when every pack of that round is empty.
import type { CubeId } from './cubes';
import hobbitRatings from './cubes/hobbit-ratings.json';
import vintageRatings from './cubes/vintage-ratings.json';
import { VINTAGE_KEYS } from './cards/vintage';
import { withBasics } from './decks';
import { getDef } from './engine/registry';
import type { Color } from './engine/types';
import type { PileLayout } from './pile-layout';
import type { WinstonView } from './winston';

export const PACK_SIZE = 15;
export const ROUNDS = 3;
export const MAX_SEATS = 8;
export const MIN_SEATS = 2;

export interface DraftSeat {
  name: string;
  bot: boolean;
}

export interface Pack {
  /** Stable id (round * 100 + the seat that opened it), so clients can animate a new pack. */
  id: number;
  cards: string[];
}

export interface PickRecord { seat: number; round: number; pick: number; card: string; pack: number }

export interface DraftState {
  seed: number;
  seats: DraftSeat[];
  packSize: number;
  rounds: number;
  /** 0-based; equals `rounds` once the draft is over. */
  round: number;
  /** The packs dealt for each round and seat, not yet opened: unopened[round][seat]. */
  unopened: string[][][];
  /** Packs waiting for each seat; the first is the one it picks from now. */
  queues: Pack[][];
  picks: string[][];
  log: PickRecord[];
  /** When each seat's current pack reached it (ms; for the pick timer), or null with nothing to pick. */
  since: (number | null)[];
  done: boolean;
}

/** A small seeded random generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(xs: readonly T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Deal a new draft from `cube` (default: the vintage cube). */
export function createDraft(seats: DraftSeat[], seed: number, now = 0, cube: readonly string[] = VINTAGE_KEYS, packSize = PACK_SIZE, rounds = ROUNDS): DraftState {
  if (seats.length < MIN_SEATS || seats.length > MAX_SEATS) throw new Error(`a draft needs ${MIN_SEATS}–${MAX_SEATS} seats`);
  const need = seats.length * packSize * rounds;
  if (cube.length < need) throw new Error(`the cube has ${cube.length} cards; ${need} are needed`);
  const deck = shuffle(cube, rng(seed));
  const unopened: string[][][] = [];
  for (let r = 0; r < rounds; r++) {
    unopened.push(seats.map((_, s) => deck.splice(0, packSize)));
  }
  const st: DraftState = {
    seed, seats: seats.map((x) => ({ ...x })), packSize, rounds, round: -1, unopened,
    queues: seats.map(() => []), picks: seats.map(() => []), log: [], since: seats.map(() => null), done: false,
  };
  openRound(st, 0, now);
  return st;
}

function openRound(st: DraftState, round: number, now: number): void {
  st.round = round;
  if (round >= st.rounds) { st.done = true; st.since = st.seats.map(() => null); return; }
  st.queues = st.seats.map((_, s) => [{ id: round * 100 + s, cards: st.unopened[round][s] }]);
  st.unopened[round] = st.seats.map(() => []);
  st.since = st.seats.map(() => now);
}

/** The seat a pack goes to after `seat` picks from it this round. */
export function passTo(st: DraftState, seat: number): number {
  const n = st.seats.length;
  return st.round % 2 === 0 ? (seat + 1) % n : (seat - 1 + n) % n;
}

/** Pick `card` from `seat`'s current pack. Returns an error message, or null. Mutates `st`. */
export function makePick(st: DraftState, seat: number, card: string, now = 0): string | null {
  if (st.done) return 'the draft is over';
  const q = st.queues[seat];
  if (!q?.length) return 'no pack to pick from yet';
  const pack = q[0];
  const i = pack.cards.indexOf(card);
  if (i < 0) return 'that card is not in your pack';
  pack.cards.splice(i, 1);
  st.picks[seat].push(card);
  st.log.push({ seat, round: st.round, pick: st.packSize - pack.cards.length, card, pack: pack.id });
  q.shift();
  st.since[seat] = q.length ? now : null;
  if (pack.cards.length) {
    const next = passTo(st, seat);
    st.queues[next].push(pack);
    if (st.queues[next].length === 1) st.since[next] = now;
  }
  if (st.queues.every((x) => !x.length)) openRound(st, st.round + 1, now);
  return null;
}

/** Let every bot pick until each one is waiting on a human (or the draft is over). Returns how many picks. */
export function runBots(st: DraftState, now = 0): number {
  let n = 0;
  for (let guard = 0; guard < 10_000 && !st.done; guard++) {
    const s = st.seats.findIndex((x, i) => x.bot && st.queues[i].length > 0);
    if (s < 0) break;
    makePick(st, s, botPick(st.picks[s], st.queues[s][0].cards), now);
    n++;
  }
  return n;
}

// ---------------------------------------------------------------------------
// Bots: a rating for each card (CubeCobra's Elo; estimates for the Hobbit cube, scripts/hobbit_cube.py), plus a growing preference for the colors already picked.

const RATING: Record<string, { elo: number; ci: string }> = { ...hobbitRatings, ...vintageRatings };
const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];

export const eloOf = (key: string): number => RATING[key]?.elo ?? 1200;
/** Color identity as the cube lists it (lands included, e.g. Badlands is "BR"). */
export function colorsOf(key: string): Color[] {
  const r = RATING[key];
  if (r) return [...r.ci].filter((c): c is Color => (COLORS as string[]).includes(c));
  const d = getDef(key);
  return COLORS.filter((c) => (d.cost ?? '').includes(`{${c}`) || (d.cost ?? '').includes(`/${c}}`));
}

/** How much a pool leans into each color: rating-weighted, so strong cards count for more. */
export function colorWeights(pool: readonly string[]): Record<Color, number> {
  const w: Record<Color, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  for (const k of pool) {
    const cs = colorsOf(k);
    if (!cs.length) continue;
    const v = Math.max(0, eloOf(k) - 1100) / cs.length;
    for (const c of cs) w[c] += v;
  }
  return w;
}

/** A pool's two main colors, strongest first. */
export function mainColors(pool: readonly string[], n = 2): Color[] {
  const w = colorWeights(pool);
  return [...COLORS].sort((a, b) => w[b] - w[a]).slice(0, n).filter((c) => w[c] > 0);
}

/** The card a bot takes from `pack`, given what it has picked. */
export function botPick(picks: readonly string[], pack: readonly string[]): string {
  const commit = Math.min(1, picks.length / 12); // how set the bot is on its colors
  const top = mainColors(picks);
  let best = pack[0], bestScore = -Infinity;
  for (const k of pack) {
    const cs = colorsOf(k);
    const off = cs.filter((c) => !top.includes(c)).length;
    // Off-color cards lose value as the bot commits; colorless cards fit any deck.
    const score = eloOf(k) - commit * off * 180 + (cs.length === 0 ? 20 : 0);
    if (score > bestScore) { best = k; bestScore = score; }
  }
  return best;
}

const isLand = (k: string) => getDef(k).types.includes('Land');

/**
 * A 40-card deck from a draft pool: 23 spells and 17 lands. The color pair is the one whose best
 * 23 playable spells rate highest; if a pair has fewer than 23, the strongest other spells splash in.
 * Lands that make the deck's colors (duals, fetches) come first, up to six; basics fill the rest,
 * split by the colored symbols.
 */
export function suggestDeck(pool: readonly string[], spells = 23, landCount = 17): { main: string[]; side: string[] } {
  const usable = pool.filter((k) => !getDef(k).token && getDef(k).types.length > 0);
  const nonland = usable.filter((k) => !isLand(k)).sort((a, b) => eloOf(b) - eloOf(a));
  const fitsIn = (k: string, colors: readonly Color[]) => colorsOf(k).every((c) => colors.includes(c));
  let colors: Color[] = mainColors(pool), bestScore = -Infinity;
  for (let i = 0; i < COLORS.length; i++) {
    for (let j = i + 1; j < COLORS.length; j++) {
      const pair = [COLORS[i], COLORS[j]];
      const top = nonland.filter((k) => fitsIn(k, pair)).slice(0, spells);
      // Each missing spell costs as much as a weak card is worth: short pairs lose.
      const score = top.reduce((n, k) => n + eloOf(k), 0) + (spells - top.length) * 900;
      if (score > bestScore) { bestScore = score; colors = pair; }
    }
  }
  const main = nonland.filter((k) => fitsIn(k, colors)).slice(0, spells);
  for (const k of nonland) if (main.length < spells && !main.includes(k)) main.push(k); // splash
  const deckColors = [...new Set(main.flatMap(colorsOf))];
  const lands = usable.filter((k) => isLand(k) && colorsOf(k).length > 0 && colorsOf(k).some((c) => deckColors.includes(c)) && fitsIn(k, deckColors))
    .sort((a, b) => eloOf(b) - eloOf(a)).slice(0, Math.min(6, landCount));
  const finalDeck = withBasics([...main, ...lands], spells + landCount);
  const side = [...pool];
  for (const k of finalDeck) { const i = side.indexOf(k); if (i >= 0) side.splice(i, 1); }
  return { main: finalDeck, side };
}

/** What one seat may see: its own picks and pack, and how many packs everyone has waiting. */
export interface DraftView {
  seat: number;
  seats: { name: string; bot: boolean; waiting: number; picks: number }[];
  round: number;
  rounds: number;
  packSize: number;
  pack: Pack | null;
  picks: string[];
  /** Direction packs move this round: 1 = to the next seat (left), -1 = to the previous one. */
  direction: 1 | -1;
  since: number | null;
  done: boolean;
}

export function draftView(st: DraftState, seat: number): DraftView {
  return {
    seat,
    seats: st.seats.map((x, i) => ({ name: x.name, bot: x.bot, waiting: st.queues[i].length, picks: st.picks[i].length })),
    round: st.round, rounds: st.rounds, packSize: st.packSize,
    pack: st.queues[seat][0] ? { id: st.queues[seat][0].id, cards: [...st.queues[seat][0].cards] } : null,
    picks: [...st.picks[seat]],
    direction: st.round % 2 === 0 ? 1 : -1,
    since: st.since[seat],
    done: st.done,
  };
}

// ---------------------------------------------------------------------------
// Online draft tables (worker/draft-room.ts): what goes over the wire.

export type DraftFormat = 'booster' | 'winston';

/** A draft table as the draft lobby lists it. */
export interface DraftLobbyEntry {
  id: string;
  /** Missing on tables made before Winston: booster. */
  format?: DraftFormat;
  /** Missing: vintage. */
  cube?: CubeId;
  /** Winston: how many cards the pool has. */
  poolSize?: number;
  name: string;
  created: string;
  seats: number;
  /** People who have sat down, in seat order. */
  humans: string[];
  status: 'open' | 'drafting' | 'done';
  /** Seconds per pick, 0 = no timer. */
  timer: number;
  round?: number;
}

export type DraftClientMsg =
  | { t: 'start' }
  | { t: 'pick'; card: string }
  /** Winston: take the pile you're looking at, or pass it. */
  | { t: 'winston'; move: 'take' | 'pass' }
  /** How you've arranged your picks (columns, and a sideboard pile): kept for the deck you'll build. */
  | { t: 'layout'; layout: PileLayout };

export interface DraftTableMsg {
  t: 'table';
  id: string;
  name: string;
  format: DraftFormat;
  cube: CubeId;
  /** Your seat (0-based). The host is seat 0. */
  you: number;
  seats: number;
  timer: number;
  /** Before the start: who has sat down in each seat (null = open, filled by a bot at the start). */
  joined: (string | null)[];
  online: boolean[];
  /** Once started: what you can see of the draft (booster), or of the Winston draft. */
  view: DraftView | null;
  winston: WinstonView | null;
  /** When your current pick times out (ms since epoch), if the table has a timer. */
  deadline: number | null;
  /** Once over: the saved deck for each seat. */
  decks: (string | null)[] | null;
  /** How you last arranged your picks, if you have. */
  layout: PileLayout | null;
}

export type DraftServerMsg = DraftTableMsg | { t: 'error'; msg: string };
