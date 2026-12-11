// Four Deck Sealed (FDS): a two-player event with the vintage cube.
//
// 1. The whole cube is shuffled and split into two piles, one per player.
// 2. Build: each player builds four decks from their pile (basic lands are free), then presses Ready.
//    Ready locks the decks.
// 3. Steal: once both are ready a six-sided die is rolled. Each player takes that many cards from the
//    other player's unused cards (both choose at the same time, from the other's locked pile).
// 4. Rework: everyone fits the stolen cards into their decks, then Ready again. Only the cards in your
//    locked decks and the ones you stole can be used now; the rest of your unused cards are out.
// 5. Matches: each of your decks is paired at random with one of the opponent's, and the four
//    best-of-three matches are played in a random order. No sideboarding, ever.
// 6. If the matches end 2–2, each player secretly picks their best deck for one sudden-death game.
//
// Pure and deterministic: the Worker's SealedRoom stores an FdsState and calls these functions.
import { VINTAGE_KEYS } from './cards/vintage';
import type { CubeId } from './cubes';
import { eloOf, rng, suggestDeck, colorsOf } from './draft';
import { getDef, hasDef } from './engine/registry';
import type { Color } from './engine/types';
import { arrange } from './pile-layout';
import { COMPANION_PREFIX } from './engine/engine';
import { isBasic, MAX_DECK_SIZE } from './preparation';

export const FDS_DECKS = 4;
export const DIE_SIDES = 6;
/** A game room takes 30 to 80 cards (smaller than 40 is allowed, with a warning, for Advantageous Proclamation). */
export const FDS_MIN_DECK = 30;
export const FDS_MAX_DECK = 80;
export const WINS_NEEDED = 2;

export type Seat = 0 | 1;
export type FdsPhase = 'build' | 'steal' | 'rework' | 'matches' | 'showdown' | 'done';

export interface FdsPlayer { name: string; bot: boolean }

export interface FdsDeck {
  name: string;
  /** Main deck, basics included. */
  main: string[];
  /** The main deck as arranged by hand (columns of the same cards). */
  layout?: string[][];
  /** A companion from the pile: it starts the game outside it (not part of the main deck's count). */
  companion?: string;
}

/** The cards of your pile a deck uses: its nonbasic main-deck cards and its companion. */
export const deckCards = (d: FdsDeck): string[] => [...d.main.filter((k) => !isBasic(k)), ...(d.companion ? [d.companion] : [])];

export interface FdsGame {
  /** The GameRoom's id. */
  id: string;
  /** undefined = being played; null = a draw (doesn't count; another game is played). */
  winner?: Seat | null;
  /** The game was abandoned (cancelled, or restarted by hand): it doesn't count. */
  void?: boolean;
}

export interface FdsMatch {
  /** Which of each player's decks plays: decks[0] is player 0's deck index, decks[1] player 1's. */
  decks: [number, number];
  /** Wins needed: 2 for a best-of-three, 1 for the showdown. */
  bestOf: 1 | 3;
  games: FdsGame[];
  winner: Seat | null;
}

export interface FdsState {
  seed: number;
  players: [FdsPlayer, FdsPlayer];
  /** The cards each player was dealt. */
  dealt: [string[], string[]];
  /** Each player's cards now: dealt, minus what was stolen from them, plus what they stole. */
  piles: [string[], string[]];
  decks: [FdsDeck[], FdsDeck[]];
  phase: FdsPhase;
  ready: [boolean, boolean];
  die: number | null;
  /** Cards each player chose to steal (waiting for the other), then what they took. */
  steals: [string[] | null, string[] | null];
  /** Rework: the cards each player may use (their locked decks' cards plus what they stole). */
  reworkPools?: [string[], string[]];
  matches: FdsMatch[];
  /** The match being played (index into `matches`). */
  current: number;
  /** Sudden death: each player's chosen deck (hidden until both have chosen). */
  showdownPick: [number | null, number | null];
  winner: Seat | null;
  /** How many random numbers have been drawn from the seed (so later draws stay deterministic). */
  draws: number;
}

const other = (p: Seat): Seat => (p === 0 ? 1 : 0);

function shuffle<T>(xs: readonly T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** The next random number for this event (seeded, counted). */
function draw(st: FdsState): () => number {
  const r = rng((st.seed ^ Math.imul(st.draws + 1, 0x9e3779b1)) >>> 0);
  st.draws++;
  return r;
}

const emptyDecks = (): FdsDeck[] => Array.from({ length: FDS_DECKS }, (_, i) => ({ name: `Deck ${i + 1}`, main: [] }));

/** Shuffle the cube and split it in two. */
export function createFds(players: [FdsPlayer, FdsPlayer], seed: number, cube: readonly string[] = VINTAGE_KEYS): FdsState {
  const all = shuffle(cube, rng(seed));
  const half = Math.floor(all.length / 2);
  const dealt: [string[], string[]] = [all.slice(0, half), all.slice(half, half * 2)];
  return {
    seed, players: [{ ...players[0] }, { ...players[1] }], dealt, piles: [[...dealt[0]], [...dealt[1]]],
    decks: [emptyDecks(), emptyDecks()], phase: 'build', ready: [false, false], die: null, steals: [null, null],
    matches: [], current: 0, showdownPick: [null, null], winner: null, draws: 0,
  };
}

/** Remove one copy of each of `take` from `from` (a multiset difference). */
export function minus(from: readonly string[], take: readonly string[]): string[] {
  const rest = [...from];
  for (const k of take) { const i = rest.indexOf(k); if (i >= 0) rest.splice(i, 1); }
  return rest;
}

/** A player's cards that are in none of their decks. */
export function unusedCards(st: FdsState, p: Seat): string[] {
  return minus(st.piles[p], st.decks[p].flatMap(deckCards));
}

/** Check four decks built from `pile`. Returns the cleaned decks, or an error. */
export function checkDecks(decks: unknown, pile: readonly string[]): FdsDeck[] | { error: string } {
  if (!Array.isArray(decks) || decks.length !== FDS_DECKS) return { error: `send ${FDS_DECKS} decks` };
  let left = [...pile];
  const out: FdsDeck[] = [];
  for (const [i, raw] of decks.entries()) {
    const d = (raw ?? {}) as Partial<FdsDeck>;
    if (!Array.isArray(d.main) || d.main.length > MAX_DECK_SIZE) return { error: `deck ${i + 1} is too big` };
    for (const k of d.main) {
      if (typeof k !== 'string' || !hasDef(k) || getDef(k).token) return { error: `unknown card ${String(k).slice(0, 40)}` };
      if (isBasic(k)) continue;
      const at = left.indexOf(k);
      if (at < 0) return { error: `${getDef(k).name} isn't in your pile (or is in two decks)` };
      left = [...left.slice(0, at), ...left.slice(at + 1)];
    }
    const name = typeof d.name === 'string' && d.name.trim() ? d.name.trim().slice(0, 40) : `Deck ${i + 1}`;
    const main = d.main as string[];
    let companion: string | undefined;
    if (d.companion !== undefined && d.companion !== null) {
      const k = d.companion;
      if (typeof k !== 'string' || !hasDef(k) || !getDef(k).companion) return { error: `deck ${i + 1}'s companion isn't a companion` };
      const at = left.indexOf(k);
      if (at < 0) return { error: `${getDef(k).name} isn't in your pile (or is in two decks)` };
      left = [...left.slice(0, at), ...left.slice(at + 1)];
      companion = k;
    }
    out.push({ name, main, ...(Array.isArray(d.layout) ? { layout: arrange({ cols: d.layout }, main, { sideAllowed: false }).cols } : {}), ...(companion ? { companion } : {}) });
  }
  return out;
}

/** Why this deck can't be locked in (null if it can). Fewer than 40 is allowed; the client warns. */
export function deckProblem(d: FdsDeck): string | null {
  if (d.main.length < FDS_MIN_DECK) return `${d.name} has ${d.main.length} cards; a game needs at least ${FDS_MIN_DECK}`;
  if (d.main.length > FDS_MAX_DECK) return `${d.name} has ${d.main.length} cards; a game takes at most ${FDS_MAX_DECK}`;
  return null;
}

/** The cards a player may build with now: the whole pile, or in rework only their decks' cards and steals. */
export function buildPool(st: FdsState, p: Seat): string[] {
  return st.phase === 'rework' && st.reworkPools ? st.reworkPools[p] : st.piles[p];
}

/** Replace a player's decks (while building or reworking, and not ready). Returns an error, or null. */
export function setDecks(st: FdsState, p: Seat, decks: unknown): string | null {
  if (st.phase !== 'build' && st.phase !== 'rework') return 'decks are locked now';
  if (st.ready[p]) return 'you are ready: unlock to change your decks';
  const r = checkDecks(decks, buildPool(st, p));
  if ('error' in r) return r.error;
  st.decks[p] = r;
  return null;
}

/** Lock in (or unlock) your decks. When both are locked, the event moves on. */
export function setReady(st: FdsState, p: Seat, ready: boolean): string | null {
  if (st.phase !== 'build' && st.phase !== 'rework') return 'nothing to get ready for';
  if (ready) for (const d of st.decks[p]) { const e = deckProblem(d); if (e) return e; }
  st.ready[p] = ready;
  if (!st.ready[0] || !st.ready[1]) return null;
  st.ready = [false, false];
  if (st.phase === 'build') {
    st.phase = 'steal';
    st.die = 1 + Math.floor(draw(st)() * DIE_SIDES);
  } else {
    startMatches(st);
  }
  return null;
}

/** How many cards `p` takes from the other player's unused cards. */
export function stealCount(st: FdsState, p: Seat): number {
  return Math.min(st.die ?? 0, unusedCards(st, other(p)).length);
}

/** Choose the cards to steal. When both have chosen, the cards change hands and rework begins. */
export function submitSteal(st: FdsState, p: Seat, cards: unknown): string | null {
  if (st.phase !== 'steal') return 'not stealing now';
  if (st.steals[p]) return 'you have already chosen';
  if (!Array.isArray(cards) || cards.some((k) => typeof k !== 'string')) return 'bad cards';
  const n = stealCount(st, p);
  if (cards.length !== n) return `take exactly ${n} card${n === 1 ? '' : 's'}`;
  let pool = unusedCards(st, other(p));
  for (const k of cards as string[]) {
    const i = pool.indexOf(k);
    if (i < 0) return 'you can only take cards the other player isn\'t using';
    pool = [...pool.slice(0, i), ...pool.slice(i + 1)];
  }
  st.steals[p] = [...cards as string[]];
  if (!st.steals[0] || !st.steals[1]) return null;
  st.reworkPools = [0, 1].map((q) => [...st.decks[q].flatMap(deckCards), ...st.steals[q]!]) as [string[], string[]];
  for (const q of [0, 1] as const) {
    st.piles[q] = [...st.piles[q], ...st.steals[q]!];
    st.piles[other(q)] = minus(st.piles[other(q)], st.steals[q]!);
  }
  st.phase = 'rework';
  return null;
}

function startMatches(st: FdsState): void {
  const r = draw(st);
  const theirs = shuffle([0, 1, 2, 3], r);
  const pairs: [number, number][] = [0, 1, 2, 3].map((i) => [i, theirs[i]]);
  st.matches = shuffle(pairs, r).map((decks) => ({ decks, bestOf: 3, games: [], winner: null }));
  st.current = 0;
  st.phase = 'matches';
}

/** Matches won by each player (the showdown not included). */
export function matchScore(st: FdsState): [number, number] {
  const s: [number, number] = [0, 0];
  for (const m of st.matches.slice(0, FDS_DECKS)) if (m.winner !== null) s[m.winner]++;
  return s;
}

/** Games won by each player in a match (draws and abandoned games don't count). */
export function gameScore(m: FdsMatch): [number, number] {
  const s: [number, number] = [0, 0];
  for (const g of m.games) if (!g.void && (g.winner === 0 || g.winner === 1)) s[g.winner]++;
  return s;
}

export function currentMatch(st: FdsState): FdsMatch | null {
  if (st.phase !== 'matches' && st.phase !== 'showdown') return null;
  return st.matches[st.current] ?? null;
}

/** The game being played now, if one has been started and isn't finished. */
export function liveGame(st: FdsState): FdsGame | null {
  const g = currentMatch(st)?.games.at(-1);
  return g && g.winner === undefined && !g.void ? g : null;
}

/** A game should be started now (the current match needs one and none is going). */
export function needsGame(st: FdsState): boolean {
  const m = currentMatch(st);
  return !!m && m.winner === null && !liveGame(st);
}

export function addGame(st: FdsState, id: string): void {
  const m = currentMatch(st);
  if (!m || !needsGame(st)) throw new Error('no game is needed now');
  m.games.push({ id });
}

/** A game ended: count it, and move on when a match is decided. Returns an error, or null. */
export function recordGame(st: FdsState, id: string, winner: Seat | null): string | null {
  const g = liveGame(st);
  if (!g || g.id !== id) return 'that is not the game being played';
  g.winner = winner;
  const m = currentMatch(st)!;
  const s = gameScore(m);
  const need = m.bestOf === 1 ? 1 : WINS_NEEDED;
  if (s[0] < need && s[1] < need) return null;
  m.winner = s[0] >= need ? 0 : 1;
  if (st.phase === 'showdown') { st.winner = m.winner; st.phase = 'done'; return null; }
  st.current++;
  if (st.current < st.matches.length) return null;
  const score = matchScore(st);
  if (score[0] === score[1]) { st.phase = 'showdown'; st.showdownPick = [null, null]; }
  else { st.winner = score[0] > score[1] ? 0 : 1; st.phase = 'done'; }
  return null;
}

/** Who plays first in the current match's next game: the loser of its last decided game (null: random). */
export function nextGameFirst(st: FdsState): Seat | null {
  const m = currentMatch(st);
  const last = [...(m?.games ?? [])].reverse().find((g) => !g.void && (g.winner === 0 || g.winner === 1));
  return last ? ((1 - last.winner!) as Seat) : null;
}

/** The game being played won't count (it was cancelled or restarted): another one is needed. */
export function voidGame(st: FdsState, id: string): boolean {
  const g = liveGame(st);
  if (!g || g.id !== id) return false;
  g.void = true;
  return true;
}

/** Pick your deck for the sudden-death game. When both have picked, it is set up. */
export function pickShowdown(st: FdsState, p: Seat, deck: unknown): string | null {
  if (st.phase !== 'showdown') return 'there is no showdown';
  if (st.matches.length > FDS_DECKS) return 'the showdown decks are chosen';
  if (typeof deck !== 'number' || !Number.isInteger(deck) || deck < 0 || deck >= FDS_DECKS) return 'which deck?';
  st.showdownPick[p] = deck;
  const [a, b] = st.showdownPick;
  if (a === null || b === null) return null;
  st.matches.push({ decks: [a, b], bestOf: 1, games: [], winner: null });
  st.current = st.matches.length - 1;
  return null;
}

// ---------------------------------------------------------------------------
// What a game in this event needs.

/** The deck a player brings to the current game. There is no sideboarding in this format: the pool is the deck. */
export function gameSeat(st: FdsState, p: Seat): { name: string; deckName: string; deck: string[]; pool: string[] } {
  const m = currentMatch(st)!;
  const d = st.decks[p][m.decks[p]];
  return {
    name: st.players[p].name,
    deckName: d.name,
    deck: d.companion ? [...d.main, COMPANION_PREFIX + d.companion] : [...d.main],
    pool: deckCards(d).filter((k) => !isBasic(k)), // the companion too: the room checks the whole deck against its pool
  };
}

// ---------------------------------------------------------------------------
// The bot: builds four decks by rating, steals the best cards, picks its best deck.

/** Four decks from a pile: each the best two-color build of what's left (see suggestDeck). */
export function botDecks(pile: readonly string[]): FdsDeck[] {
  let left = [...pile];
  const out: FdsDeck[] = [];
  for (let i = 0; i < FDS_DECKS; i++) {
    const { main } = suggestDeck(left);
    left = minus(left, main.filter((k) => !isBasic(k)));
    out.push({ name: `${deckColorName(main)} ${i + 1}`, main });
  }
  return out;
}

const COLOR_WORD: Record<Color, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
function deckColorName(main: readonly string[]): string {
  const n: Record<Color, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  for (const k of main) if (!isBasic(k) && !getDef(k).types.includes('Land')) for (const c of colorsOf(k)) n[c]++;
  const top = (Object.keys(n) as Color[]).filter((c) => n[c] >= 3).sort((a, b) => n[b] - n[a]).slice(0, 2);
  return top.length ? top.map((c) => COLOR_WORD[c]).join('-') : 'Colorless';
}

/** Let a bot seat do whatever it has to do now. Returns true if it did anything. */
export function runFdsBot(st: FdsState, p: Seat): boolean {
  if (!st.players[p].bot) return false;
  if ((st.phase === 'build' || st.phase === 'rework') && !st.ready[p]) {
    st.decks[p] = botDecks(buildPool(st, p));
    setReady(st, p, true);
    return true;
  }
  if (st.phase === 'steal' && !st.steals[p]) {
    const pool = [...unusedCards(st, other(p))].sort((a, b) => eloOf(b) - eloOf(a));
    submitSteal(st, p, pool.slice(0, stealCount(st, p)));
    return true;
  }
  if (st.phase === 'showdown' && st.showdownPick[p] === null && st.matches.length === FDS_DECKS) {
    // The deck that won its match, else the one with the best-rated spells.
    const won = st.matches.filter((m) => m.winner === p).map((m) => m.decks[p]);
    const rating = (i: number) => st.decks[p][i].main.filter((k) => !isBasic(k)).reduce((n, k) => n + eloOf(k), 0);
    const best = [0, 1, 2, 3].sort((a, b) => Number(won.includes(b)) - Number(won.includes(a)) || rating(b) - rating(a))[0];
    pickShowdown(st, p, best);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// What each player may see.

export interface FdsOpponentDeck { name: string; size: number; colors: Color[] }

export interface FdsView {
  you: Seat;
  players: [FdsPlayer, FdsPlayer];
  phase: FdsPhase;
  ready: [boolean, boolean];
  die: number | null;
  /** Your cards and decks. */
  pile: string[];
  /** The cards you may build with now (in rework: your decks' cards and what you stole). */
  buildPool: string[];
  decks: FdsDeck[];
  /** The opponent's decks: names, sizes and colors once matches begin (contents stay hidden). */
  theirDecks: FdsOpponentDeck[] | null;
  /** While stealing: the opponent's unused cards, and how many you take. */
  stealFrom: string[] | null;
  stealCount: number;
  /** Whether each player has chosen what to steal. */
  stealChosen: [boolean, boolean];
  /** After the steal: what you took and what was taken from you. */
  took: string[] | null;
  lost: string[] | null;
  matches: FdsMatch[];
  current: number;
  score: [number, number];
  /** Your showdown pick; whether the opponent has picked (their deck shows once the game is set). */
  showdownPick: number | null;
  theyPicked: boolean;
  winner: Seat | null;
}

export function fdsView(st: FdsState, p: Seat): FdsView {
  const o = other(p);
  const afterSteal = st.phase !== 'build' && st.phase !== 'steal';
  return {
    you: p,
    players: [{ ...st.players[0] }, { ...st.players[1] }],
    phase: st.phase,
    ready: [...st.ready],
    die: st.die,
    pile: [...st.piles[p]],
    buildPool: [...buildPool(st, p)],
    decks: st.decks[p].map((d) => ({ ...d, main: [...d.main] })),
    theirDecks: st.phase === 'matches' || st.phase === 'showdown' || st.phase === 'done'
      ? st.decks[o].map((d) => ({ name: d.name, size: d.main.length, colors: deckColorsOf(d.main) })) : null,
    stealFrom: st.phase === 'steal' ? unusedCards(st, o) : null,
    stealCount: st.phase === 'steal' ? stealCount(st, p) : 0,
    stealChosen: [!!st.steals[0], !!st.steals[1]],
    took: afterSteal ? [...(st.steals[p] ?? [])] : null,
    lost: afterSteal ? [...(st.steals[o] ?? [])] : null,
    matches: st.matches.map((m) => ({ ...m, games: m.games.map((g) => ({ ...g })) })),
    current: st.current,
    score: matchScore(st),
    showdownPick: st.showdownPick[p],
    theyPicked: st.showdownPick[o] !== null,
    winner: st.winner,
  };
}

const ALL_COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];
/** The colors a deck's spells need. */
export function deckColorsOf(main: readonly string[]): Color[] {
  const cost = main.filter((k) => !getDef(k).types.includes('Land')).map((k) => getDef(k).cost ?? '').join('');
  return ALL_COLORS.filter((c) => new RegExp(`\\{[^}]*${c}[^}]*\\}`).test(cost));
}

// ---------------------------------------------------------------------------
// Online events (worker/sealed-room.ts): what goes over the wire.

export interface SealedLobbyEntry {
  id: string;
  name: string;
  /** Missing: vintage. */
  cube?: CubeId;
  created: string;
  /** Who has sat down (the host first). */
  humans: string[];
  /** The second seat is a bot. */
  bot: boolean;
  status: 'open' | FdsPhase;
  score?: [number, number];
}

export type SealedClientMsg =
  | { t: 'decks'; decks: FdsDeck[] }
  | { t: 'ready'; ready: boolean }
  | { t: 'steal'; cards: string[] }
  /** Setting up the next game failed (`problem`): try once more. */
  | { t: 'retryGame' }
  | { t: 'showdown'; deck: number }
  /** By hand, for the game being played: who won (null = a draw), or play it again from the start. */
  | { t: 'result'; game: string; winner: Seat | null }
  | { t: 'restartGame'; game: string };

export interface SealedTableMsg {
  t: 'table';
  id: string;
  name: string;
  cube: CubeId;
  you: Seat;
  /** Who has sat down in each seat. */
  joined: [string, string | null];
  bot: boolean;
  online: [boolean, boolean];
  view: FdsView | null;
  /** Why the next game couldn't be set up, if it couldn't. */
  problem: string | null;
  /** Your seat's link for the game being played, if there is one. */
  game: { id: string; token: string } | null;
}

export type SealedServerMsg = SealedTableMsg | { t: 'error'; msg: string };
