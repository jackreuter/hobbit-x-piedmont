// Winston draft: 2–4 players share a pool (default 100 cards) dealt from the cube.
//
// Three cards start face down as piles 1–3; the rest is the deck. On your turn you look at pile 1:
// - take it: the whole pile goes to your picks, and a new face-down card from the deck replaces it;
// - or pass: put it back, add the top card of the deck to it face down, and look at the next pile.
// Passing the last pile draws the top card of the deck instead. Then it's the next player's turn.
// Empty piles (once the deck runs out) are skipped. With the deck empty you can't pass the last pile
// you have left: you take it. The draft ends when every card is taken.
//
// Pure and deterministic, like src/draft.ts. Worker: worker/draft-room.ts (format 'winston').
import { VINTAGE_KEYS } from './cards/vintage';
import { colorsOf, eloOf, mainColors, rng, type DraftSeat } from './draft';

export const WINSTON_PILES = 3;
export const WINSTON_MIN_SEATS = 2;
export const WINSTON_MAX_SEATS = 4;
export const WINSTON_DEFAULT_POOL = 100;
export const WINSTON_MIN_POOL = 30;

export interface WinstonEvent {
  seat: number;
  /** What they took: a pile (and how many cards it had), or the top of the deck. */
  took: { pile: number; count: number } | 'deck';
  /** Piles passed before that. */
  passed: number[];
}

export interface WinstonState {
  seed: number;
  seats: DraftSeat[];
  poolSize: number;
  /** Face down; the last card is the top. */
  deck: string[];
  /** Each pile bottom to top. */
  piles: string[][];
  /** Which seats have seen each card in each pile (bitmask per card, parallel to `piles`). */
  seen: number[][];
  /** Whose turn it is, and the pile they're looking at. */
  turn: number;
  at: number;
  /** The piles the current player has passed this turn. */
  passed: number[];
  picks: string[][];
  log: WinstonEvent[];
  done: boolean;
}

function shuffle<T>(xs: readonly T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function createWinston(seats: DraftSeat[], seed: number, poolSize = WINSTON_DEFAULT_POOL, cube: readonly string[] = VINTAGE_KEYS): WinstonState {
  if (seats.length < WINSTON_MIN_SEATS || seats.length > WINSTON_MAX_SEATS) throw new Error(`Winston is for ${WINSTON_MIN_SEATS}–${WINSTON_MAX_SEATS} players`);
  if (!Number.isInteger(poolSize) || poolSize < WINSTON_MIN_POOL || poolSize > cube.length) throw new Error(`the pool has ${WINSTON_MIN_POOL}–${cube.length} cards`);
  const deck = shuffle(cube, rng(seed)).slice(0, poolSize);
  const piles = Array.from({ length: WINSTON_PILES }, () => [deck.pop()!]);
  const st: WinstonState = {
    seed, seats: seats.map((x) => ({ ...x })), poolSize, deck, piles, seen: piles.map((p) => p.map(() => 0)),
    turn: 0, at: 0, passed: [], picks: seats.map(() => []), log: [], done: false,
  };
  startTurn(st, 0);
  return st;
}

/** The next pile after `from` with cards in it, or -1. */
function nextPile(st: WinstonState, from: number): number {
  for (let i = from + 1; i < st.piles.length; i++) if (st.piles[i].length) return i;
  return -1;
}

function look(st: WinstonState): void {
  st.seen[st.at] = st.seen[st.at].map((m) => m | (1 << st.turn));
}

function startTurn(st: WinstonState, seat: number): void {
  st.passed = [];
  st.turn = seat;
  st.at = nextPile(st, -1);
  if (st.at < 0) { st.done = true; return; }
  look(st);
}

function endTurn(st: WinstonState): void {
  if (!st.deck.length && st.piles.every((p) => !p.length)) { st.done = true; return; }
  startTurn(st, (st.turn + 1) % st.seats.length);
}

/** Can the current player pass the pile they're looking at? */
export function canPass(st: WinstonState): boolean {
  return !st.done && (nextPile(st, st.at) >= 0 || st.deck.length > 0);
}

/** Take the pile being looked at. Returns an error, or null. Mutates `st`. */
export function winstonTake(st: WinstonState, seat: number): string | null {
  if (st.done) return 'the draft is over';
  if (seat !== st.turn) return 'it is not your turn';
  const i = st.at;
  const count = st.piles[i].length;
  st.picks[seat].push(...st.piles[i]);
  st.piles[i] = st.deck.length ? [st.deck.pop()!] : [];
  st.seen[i] = st.piles[i].map(() => 0);
  st.log.push({ seat, took: { pile: i, count }, passed: st.passed });
  endTurn(st);
  return null;
}

/** Pass the pile being looked at (adding a card to it); after the last pile, draw from the deck. */
export function winstonPass(st: WinstonState, seat: number): string | null {
  if (st.done) return 'the draft is over';
  if (seat !== st.turn) return 'it is not your turn';
  if (!canPass(st)) return 'the deck is empty: take this pile';
  const i = st.at;
  const next = nextPile(st, i);
  // A card goes on the pile unless it's the last card and it's the one you'd draw.
  if (st.deck.length && (next >= 0 || st.deck.length > 1)) {
    st.piles[i].push(st.deck.pop()!);
    st.seen[i].push(0);
  }
  st.passed = [...st.passed, i];
  if (next >= 0) { st.at = next; look(st); return null; }
  st.picks[seat].push(st.deck.pop()!);
  st.log.push({ seat, took: 'deck', passed: st.passed });
  endTurn(st);
  return null;
}

/** A bot's choice for the pile it's looking at: take it if it's worth enough. */
export function winstonBotTakes(st: WinstonState): boolean {
  if (!canPass(st)) return true;
  const picks = st.picks[st.turn];
  const commit = Math.min(1, picks.length / 12);
  const top = mainColors(picks);
  const worth = (k: string) => {
    const off = colorsOf(k).filter((c) => !top.includes(c)).length;
    return Math.max(0, eloOf(k) - 1350) * (off ? 1 - 0.7 * commit : 1);
  };
  const value = st.piles[st.at].map(worth).sort((a, b) => b - a).slice(0, 4).reduce((n, x) => n + x, 0);
  // The last pile is weighed against a blind card from the deck.
  return value >= (nextPile(st, st.at) < 0 ? 120 : 200);
}

/** Let bots play until it's a person's turn (or the draft is over). Returns how many moves. */
export function runWinstonBots(st: WinstonState): number {
  let n = 0;
  for (let guard = 0; guard < 10_000 && !st.done && st.seats[st.turn].bot; guard++) {
    if (winstonBotTakes(st)) winstonTake(st, st.turn); else winstonPass(st, st.turn);
    n++;
  }
  return n;
}

/** What one seat may see: its own picks, pile sizes, the pile it's looking at, and cards it has seen. */
export interface WinstonView {
  seat: number;
  seats: { name: string; bot: boolean; picks: number }[];
  poolSize: number;
  deck: number;
  piles: number[];
  turn: number;
  at: number;
  /** The pile you're looking at (only on your turn). */
  looking: string[] | null;
  canPass: boolean;
  /** Cards you've seen that are still in each pile (bottom to top). */
  seen: string[][];
  picks: string[];
  /** The last few turns, newest first. */
  log: WinstonEvent[];
  done: boolean;
}

export function winstonView(st: WinstonState, seat: number): WinstonView {
  const mine = st.turn === seat && !st.done;
  return {
    seat,
    seats: st.seats.map((x, i) => ({ name: x.name, bot: x.bot, picks: st.picks[i].length })),
    poolSize: st.poolSize,
    deck: st.deck.length,
    piles: st.piles.map((p) => p.length),
    turn: st.turn,
    at: st.at,
    looking: mine ? [...st.piles[st.at]] : null,
    canPass: mine && canPass(st),
    // The pile you're looking at is in `looking` (and stays face down until you turn it over).
    seen: st.piles.map((p, i) => (mine && i === st.at ? [] : p.filter((_, j) => st.seen[i][j] & (1 << seat)))),
    picks: [...st.picks[seat]],
    log: st.log.slice(-8).reverse(),
    done: st.done,
  };
}
