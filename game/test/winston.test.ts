import { describe, expect, it } from 'vitest';
import '../src/cards';
import { VINTAGE_KEYS } from '../src/cards/vintage';
import { canPass, createWinston, runWinstonBots, winstonPass, winstonTake, winstonView } from '../src/winston';

const two = (bots = 0) => Array.from({ length: 2 }, (_, i) => ({ name: `P${i + 1}`, bot: i >= 2 - bots }));

describe('Winston draft', () => {
  it('deals the pool: three one-card piles and the rest face down', () => {
    const st = createWinston(two(), 1);
    expect(st.piles.map((p) => p.length)).toEqual([1, 1, 1]);
    expect(st.deck).toHaveLength(97);
    const all = [...st.deck, ...st.piles.flat()];
    expect(new Set(all).size).toBe(100);
    expect(all.every((k) => VINTAGE_KEYS.includes(k))).toBe(true);
    expect(createWinston(two(), 1, 60).deck).toHaveLength(57);
    expect(() => createWinston(two(), 1, 10)).toThrow(/pool/);
    expect(() => createWinston(Array(5).fill({ name: 'x', bot: false }), 1)).toThrow(/2–4/);
  });

  it('only the player on turn sees the pile they are looking at', () => {
    const st = createWinston(two(), 2);
    expect(winstonView(st, 0).looking).toEqual(st.piles[0]);
    expect(winstonView(st, 1).looking).toBeNull();
    expect(winstonPass(st, 1)).toMatch(/not your turn/);
  });

  it('taking a pile replaces it with a card from the deck; the turn passes', () => {
    const st = createWinston(two(), 3);
    const card = st.piles[0][0];
    const top = st.deck.at(-1);
    expect(winstonTake(st, 0)).toBeNull();
    expect(st.picks[0]).toEqual([card]);
    expect(st.piles[0]).toEqual([top]);
    expect(st.turn).toBe(1);
    expect(st.at).toBe(0);
  });

  it('passing grows each pile; passing all three draws from the deck, and the next player sees 2-card piles', () => {
    const st = createWinston(two(), 4);
    const p0 = [...st.piles[0]];
    expect(winstonPass(st, 0)).toBeNull();
    expect(st.piles[0]).toHaveLength(2);
    expect(st.at).toBe(1);
    winstonPass(st, 0);
    const deckTop = st.deck.at(-2); // the third pile gets one card, then the next is drawn
    winstonPass(st, 0);
    expect(st.picks[0]).toEqual([deckTop]);
    expect(st.piles.map((p) => p.length)).toEqual([2, 2, 2]);
    expect(st.turn).toBe(1);
    // Player 1 sees pile 1 now; player 0 remembers the card it saw there.
    expect(winstonView(st, 1).looking).toHaveLength(2);
    expect(winstonView(st, 0).seen[0]).toEqual([p0[0]]);
    expect(winstonView(st, 1).seen[0]).toEqual([]); // the pile being looked at is in `looking` instead
    expect(st.log).toEqual([{ seat: 0, took: 'deck', passed: [0, 1, 2] }]);
  });

  it('with the deck empty, empty piles are skipped and the last pile must be taken', () => {
    const st = createWinston(two(), 5, 30);
    st.deck = [];
    st.piles = [[], [st.piles[1][0]], [st.piles[2][0]]];
    st.seen = st.piles.map((p) => p.map(() => 0));
    st.at = 1;
    expect(canPass(st)).toBe(true);
    winstonPass(st, 0);
    expect(st.at).toBe(2);
    expect(canPass(st)).toBe(false);
    expect(winstonPass(st, 0)).toMatch(/take/);
    winstonTake(st, 0);
    expect(st.turn).toBe(1);
    expect(st.at).toBe(1);
    winstonTake(st, 1);
    expect(st.done).toBe(true);
  });

  it('every card ends up with someone: bots finish a 100-card draft (and 4 players a 200-card one)', () => {
    for (const [seats, pool] of [[2, 100], [4, 200], [3, 45]] as const) {
      const st = createWinston(Array.from({ length: seats }, (_, i) => ({ name: `B${i}`, bot: true })), 7 + seats, pool);
      runWinstonBots(st);
      expect(st.done).toBe(true);
      const all = st.picks.flat();
      expect(all).toHaveLength(pool);
      expect(new Set(all).size).toBe(pool);
    }
  });

  it('a person and a bot alternate; bots stop on the person\'s turn', () => {
    const st = createWinston(two(1), 8);
    for (let guard = 0; guard < 500 && !st.done; guard++) {
      expect(st.turn).toBe(0);
      if (canPass(st) && guard % 3) winstonPass(st, 0); else winstonTake(st, 0);
      runWinstonBots(st);
    }
    expect(st.done).toBe(true);
    expect(st.picks[0].length + st.picks[1].length).toBe(100);
  });
});
