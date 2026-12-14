import { describe, expect, it } from 'vitest';
import '../src/cards';
import { VINTAGE_KEYS } from '../src/cards/vintage';
import {
  addGame, botDecks, createFds, currentMatch, fdsView, gameSeat, liveGame, matchScore, minus, needsGame, pickShowdown, recordGame,
  runFdsBot, setDecks, setReady, stealCount, submitSteal, unusedCards, voidGame, type FdsState, type Seat,
} from '../src/fds';
import { getDef } from '../src/engine/registry';
import { isBasic, validateDeck } from '../src/preparation';
import { BASICS } from '../src/cards';

const people = (): [{ name: string; bot: boolean }, { name: string; bot: boolean }] => [{ name: 'Ann', bot: false }, { name: 'Bob', bot: false }];

/** Both players build bot decks and lock them in, then both steal their best cards and lock again. */
function toMatches(st: FdsState): void {
  for (const p of [0, 1] as const) { expect(setDecks(st, p, botDecks(st.piles[p]))).toBeNull(); expect(setReady(st, p, true)).toBeNull(); }
  for (const p of [0, 1] as const) expect(submitSteal(st, p, fdsView(st, p).stealFrom!.slice(0, stealCount(st, p)))).toBeNull();
  for (const p of [0, 1] as const) expect(setReady(st, p, true)).toBeNull();
}

/** Play the current match's game: `winner` wins it. */
function play(st: FdsState, winner: Seat | null, id = `g${Math.random()}`): void {
  expect(needsGame(st)).toBe(true);
  addGame(st, id);
  expect(recordGame(st, id, winner)).toBeNull();
}

describe('Four Deck Sealed', () => {
  it('splits the whole cube into two piles of different cards', () => {
    const st = createFds(people(), 5);
    expect(st.piles[0]).toHaveLength(270);
    expect(st.piles[1]).toHaveLength(270);
    expect(new Set([...st.piles[0], ...st.piles[1]]).size).toBe(540);
    expect([...st.piles[0], ...st.piles[1]].sort()).toEqual([...VINTAGE_KEYS].sort());
    expect(createFds(people(), 5).piles).toEqual(st.piles);
  });

  it('decks use only your pile, each card once; basics are free', () => {
    const st = createFds(people(), 1);
    const [a, b] = st.piles[0];
    const plains = BASICS.W as string;
    expect(isBasic(plains)).toBe(true);
    const decks = [{ name: 'One', main: [a, ...Array(39).fill(plains)] }, { name: '', main: [b] }, { name: 'x', main: [] }, { name: 'y', main: [] }];
    expect(setDecks(st, 0, decks)).toBeNull();
    expect(st.decks[0][1].name).toBe('Deck 2');
    expect(unusedCards(st, 0)).toHaveLength(268);
    expect(setDecks(st, 0, [{ name: 'a', main: [a] }, { name: 'b', main: [a] }, { name: 'c', main: [] }, { name: 'd', main: [] }])).toMatch(/two decks|isn't in your pile/);
    expect(setDecks(st, 0, [{ name: 'a', main: [st.piles[1][0]] }, { name: 'b', main: [] }, { name: 'c', main: [] }, { name: 'd', main: [] }])).toMatch(/isn't in your pile/);
    expect(setDecks(st, 0, decks.slice(0, 3))).toMatch(/4 decks/);
  });

  it('ready needs four playable decks; smaller than 40 is allowed down to the game minimum', () => {
    const st = createFds(people(), 2);
    expect(setReady(st, 0, true)).toMatch(/at least 30/);
    const decks = botDecks(st.piles[0]);
    decks[0] = { ...decks[0], main: decks[0].main.slice(0, 35) };
    setDecks(st, 0, decks);
    expect(setReady(st, 0, true)).toBeNull();
    expect(setDecks(st, 0, decks)).toMatch(/unlock/);
    expect(setReady(st, 0, false)).toBeNull();
    expect(setDecks(st, 0, decks)).toBeNull();
  });

  it('rolls a die when both are ready; each steals that many of the other\'s unused cards at once', () => {
    const st = createFds(people(), 3);
    for (const p of [0, 1] as const) { setDecks(st, p, botDecks(st.piles[p])); setReady(st, p, true); }
    expect(st.phase).toBe('steal');
    expect(st.die).toBeGreaterThanOrEqual(1);
    expect(st.die).toBeLessThanOrEqual(6);
    const n = st.die!;
    const v0 = fdsView(st, 0);
    expect(v0.stealFrom).toEqual(unusedCards(st, 1));
    expect(v0.stealCount).toBe(n);
    // Cards in the opponent's decks, too many, or your own cards are refused.
    expect(submitSteal(st, 0, st.decks[1][0].main.filter((k) => !isBasic(k)).slice(0, n))).toMatch(/isn't using/);
    expect(submitSteal(st, 0, v0.stealFrom!.slice(0, n + 1))).toMatch(/exactly/);
    expect(submitSteal(st, 0, unusedCards(st, 0).slice(0, n))).toMatch(/isn't using/);
    const take0 = v0.stealFrom!.slice(0, n), take1 = fdsView(st, 1).stealFrom!.slice(-n);
    expect(submitSteal(st, 0, take0)).toBeNull();
    expect(st.phase).toBe('steal');
    expect(fdsView(st, 1).stealChosen).toEqual([true, false]);
    expect(submitSteal(st, 1, take1)).toBeNull();
    expect(st.phase).toBe('rework');
    expect(st.piles[0]).toHaveLength(270);
    expect(take0.every((k) => st.piles[0].includes(k) && !st.piles[1].includes(k))).toBe(true);
    expect(take1.every((k) => st.piles[1].includes(k) && !st.piles[0].includes(k))).toBe(true);
    expect(fdsView(st, 0).took).toEqual(take0);
    expect(fdsView(st, 0).lost).toEqual(take1);
    // Rework: stolen cards can go into any deck.
    const decks = st.decks[0].map((d) => ({ ...d, main: [...d.main] }));
    decks[2].main.push(take0[0]);
    expect(setDecks(st, 0, decks)).toBeNull();
    // …but the rest of your unused cards are out of reach now.
    const leftover = unusedCards(st, 0).find((k) => !take0.includes(k))!;
    expect(setDecks(st, 0, decks.map((d, i) => (i === 0 ? { ...d, main: [...d.main, leftover] } : d)))).toMatch(/isn't in your pile/);
    expect(fdsView(st, 0).buildPool).not.toContain(leftover);
    // A card cut from one deck can go into another.
    const cut = decks[0].main.find((k) => !isBasic(k))!;
    const moved = decks.map((d, i) => (i === 0 ? { ...d, main: d.main.filter((k) => k !== cut) } : i === 1 ? { ...d, main: [...d.main, cut] } : d));
    expect(setDecks(st, 0, moved)).toBeNull();
  });

  it('pairs every deck once and plays four best-of-three matches in a random order', () => {
    const st = createFds(people(), 4);
    toMatches(st);
    expect(st.phase).toBe('matches');
    expect(st.matches).toHaveLength(4);
    expect(st.matches.map((m) => m.decks[0]).sort()).toEqual([0, 1, 2, 3]);
    expect(st.matches.map((m) => m.decks[1]).sort()).toEqual([0, 1, 2, 3]);
    const seat = gameSeat(st, 1);
    expect(seat.deck).toEqual(st.decks[1][currentMatch(st)!.decks[1]].main);
    expect(seat.pool).toEqual(seat.deck.filter((k) => !isBasic(k))); // no sideboarding
    // A draw doesn't count; 2 wins take the match.
    play(st, 0); play(st, null); play(st, 1); play(st, 0);
    expect(st.matches[0].winner).toBe(0);
    expect(st.current).toBe(1);
    play(st, 1); play(st, 1);
    play(st, 0); play(st, 0);
    expect(st.phase).toBe('matches');
    play(st, 0); play(st, 1); play(st, 0);
    expect(matchScore(st)).toEqual([3, 1]);
    expect(st.phase).toBe('done');
    expect(st.winner).toBe(0);
  });

  it('a 2–2 tie goes to a one-game showdown with decks each player picks', () => {
    const st = createFds(people(), 6);
    toMatches(st);
    for (const w of [0, 1, 0, 1] as const) { play(st, w); play(st, w); }
    expect(st.phase).toBe('showdown');
    expect(needsGame(st)).toBe(false);
    expect(pickShowdown(st, 0, 2)).toBeNull();
    expect(fdsView(st, 1).theyPicked).toBe(true);
    expect(needsGame(st)).toBe(false);
    expect(pickShowdown(st, 1, 7)).toMatch(/which deck/);
    expect(pickShowdown(st, 1, 0)).toBeNull();
    expect(currentMatch(st)!.decks).toEqual([2, 0]);
    expect(currentMatch(st)!.bestOf).toBe(1);
    play(st, 1);
    expect(st.phase).toBe('done');
    expect(st.winner).toBe(1);
  });

  it('a cancelled game is played again; only the live game can be recorded', () => {
    const st = createFds(people(), 7);
    toMatches(st);
    addGame(st, 'a');
    expect(recordGame(st, 'zzz', 0)).toMatch(/not the game/);
    expect(voidGame(st, 'a')).toBe(true);
    expect(liveGame(st)).toBeNull();
    expect(needsGame(st)).toBe(true);
    addGame(st, 'b');
    expect(recordGame(st, 'a', 0)).toMatch(/not the game/);
    expect(recordGame(st, 'b', 0)).toBeNull();
  });

  it('a bot builds four legal decks, steals, reworks and picks a showdown deck', () => {
    const st = createFds([{ name: 'Ann', bot: false }, { name: 'Bot', bot: true }], 8);
    expect(runFdsBot(st, 1)).toBe(true);
    expect(st.ready[1]).toBe(true);
    expect(st.decks[1].every((d) => d.main.length === 40)).toBe(true);
    const used = st.decks[1].flatMap((d) => d.main.filter((k) => !isBasic(k)));
    expect(new Set(used).size).toBe(used.length);
    expect(minus(used, st.piles[1])).toEqual([]);
    expect(runFdsBot(st, 1)).toBe(false);
    setDecks(st, 0, botDecks(st.piles[0]));
    setReady(st, 0, true);
    expect(runFdsBot(st, 1)).toBe(true); // steals
    expect(st.steals[1]).toHaveLength(st.die!);
    submitSteal(st, 0, fdsView(st, 0).stealFrom!.slice(0, stealCount(st, 0)));
    expect(st.phase).toBe('rework');
    expect(runFdsBot(st, 1)).toBe(true); // rebuilds with what it took, ready again
    setReady(st, 0, true);
    expect(st.phase).toBe('matches');
    for (const w of [0, 1, 0, 1] as const) { play(st, w); play(st, w); }
    expect(runFdsBot(st, 1)).toBe(true);
    expect(st.showdownPick[1]).not.toBeNull();
  });

  it('hides the opponent\'s cards until matches, and then only names and sizes', () => {
    const st = createFds(people(), 9);
    const v = fdsView(st, 0);
    expect(v.theirDecks).toBeNull();
    expect(v.stealFrom).toBeNull();
    expect(JSON.stringify(v)).not.toContain(st.piles[1][0]);
    toMatches(st);
    const m = fdsView(st, 0);
    expect(m.theirDecks!.map((d) => d.size)).toEqual([40, 40, 40, 40]);
    expect(JSON.stringify(m.theirDecks)).not.toContain(st.decks[1][0].main.find((k) => !isBasic(k))!);
  });
});

describe('who plays first in a match', () => {
  it('the loser of the last decided game; random (null) before any', async () => {
    const { nextGameFirst } = await import('../src/fds');
    const st = { phase: 'matches', current: 0, matches: [{ decks: [0, 0], bestOf: 3, winner: null, games: [] as { id: string; winner?: 0 | 1 | null; void?: boolean }[] }] } as unknown as Parameters<typeof nextGameFirst>[0];
    const games = (st as unknown as { matches: { games: { id: string; winner?: 0 | 1 | null; void?: boolean }[] }[] }).matches[0].games;
    expect(nextGameFirst(st)).toBe(null);
    games.push({ id: 'a', winner: 0 });
    expect(nextGameFirst(st)).toBe(1);
    games.push({ id: 'b', winner: 1, void: true });
    expect(nextGameFirst(st)).toBe(1);
    games.push({ id: 'c', winner: null });
    expect(nextGameFirst(st)).toBe(1); // a draw doesn't change it
  });

  describe('companions', () => {
    const ZIRDA = 'iko-233', SERVANT = VINTAGE_KEYS.find((k) => getDef(k).name === "Painter's Servant")!;
    const ballista = VINTAGE_KEYS.find((k) => getDef(k).name === 'Walking Ballista')!; // has an activated ability, as Zirda asks
    const plains = BASICS.W as string;
    /** An event at its matches, with player 0's first deck made of `card`, Plains and Zirda as its companion. */
    const withZirda = (card: string) => {
      const st = createFds(people(), 3);
      toMatches(st);
      Object.assign(st.decks[0][currentMatch(st)!.decks[0]], { main: [card, ...Array(34).fill(plains)], companion: ZIRDA });
      return st;
    };
    it("the seat's pool has the companion too, so the game room takes the deck", () => {
      const seat = gameSeat(withZirda(ballista), 0);
      expect(seat.deck).toContain(`companion:${ZIRDA}`);
      expect(validateDeck(seat.deck, seat.pool)).toBeNull();
    });
    it("a companion the deck doesn't allow is only warned about: it can be locked in and played", () => {
      const st = createFds(people(), 2);
      setDecks(st, 0, botDecks(st.piles[0]));
      Object.assign(st.decks[0][0], { main: [SERVANT, ...Array(39).fill(plains)], companion: ZIRDA });
      expect(setReady(st, 0, true)).toBeNull();
      const seat = gameSeat(withZirda(SERVANT), 0);
      expect(seat.deck).toContain(`companion:${ZIRDA}`);
      expect(validateDeck(seat.deck, seat.pool)).toBeNull();
    });
  });
});
