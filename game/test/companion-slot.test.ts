// The companion slot shared by every deck builder: the picks layout (booster and Winston drafts) and
// Four Deck Sealed decks carry a companion, which reaches the game outside the library.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { VINTAGE_KEYS } from '../src/cards/vintage';
import { COMPANION_PREFIX } from '../src/engine/engine';
import { getDef } from '../src/engine/registry';
import { botDecks, createFds, currentMatch, gameSeat, setDecks, setReady, stealCount, submitSteal, fdsView, unusedCards, type Seat } from '../src/fds';
import { arrange, withCompanion } from '../src/pile-layout';

const companion = VINTAGE_KEYS.find((k) => getDef(k).companion)!;
const plain = VINTAGE_KEYS.find((k) => !getDef(k).companion && !getDef(k).types.includes('Land'))!;

describe('the picks layout', () => {
  it('keeps a companion that is among the picks, and only a real companion', () => {
    const l = arrange({ cols: [[plain]], side: [], companion }, [plain, companion]);
    expect(l.companion).toBe(companion);
    expect(l.cols.flat()).toEqual([plain]);
    expect(arrange({ companion }, [plain]).companion).toBeUndefined(); // not picked
    expect(arrange({ companion: plain }, [plain]).companion).toBeUndefined(); // not a companion
  });

  it('withCompanion takes the card out of the columns; the old one goes to the sideboard', () => {
    const l = arrange(null, [plain, companion]);
    const set = withCompanion(l, companion);
    expect(set.companion).toBe(companion);
    expect(set.cols.flat()).toEqual([plain]);
    const cleared = withCompanion(set, null);
    expect(cleared.companion).toBeUndefined();
    expect(cleared.side).toEqual([companion]);
  });
});

describe('Four Deck Sealed companions', () => {
  const people = (): [{ name: string; bot: boolean }, { name: string; bot: boolean }] => [{ name: 'Ann', bot: false }, { name: 'Bob', bot: false }];

  it('a deck may name a companion from its pile; it counts as used and starts the game outside it', () => {
    const st = createFds(people(), 3);
    const p = (st.piles[0].includes(companion) ? 0 : 1) as Seat;
    const decks = botDecks(st.piles[p].filter((k) => k !== companion));
    const unusedBefore = unusedCards({ ...st, decks: [decks, decks] } as never, p).length;
    expect(setDecks(st, p, decks.map((d, i) => (i === 0 ? { ...d, companion } : d)))).toBeNull();
    expect(st.decks[p][0].companion).toBe(companion);
    expect(unusedCards(st, p)).not.toContain(companion);
    expect(unusedCards(st, p).length).toBe(unusedBefore - 1);
    // Not a companion, or not in your pile: refused.
    expect(setDecks(st, p, decks.map((d, i) => (i === 0 ? { ...d, companion: decks[1].main.find((k) => !getDef(k).companion && !getDef(k).types.includes('Land')) } : d)))).toMatch(/isn't a companion/);
    expect(setDecks(st, p, decks.map((d, i) => (i === 0 ? { ...d, companion } : i === 1 ? { ...d, companion } : d)))).toMatch(/two decks|isn't in your pile/);

    // Into the matches: the game deck carries it as a companion entry.
    const q = (1 - p) as Seat;
    expect(setDecks(st, q, botDecks(st.piles[q]))).toBeNull();
    for (const x of [0, 1] as const) expect(setReady(st, x, true)).toBeNull();
    for (const x of [0, 1] as const) expect(submitSteal(st, x, fdsView(st, x).stealFrom!.slice(0, stealCount(st, x)))).toBeNull();
    // Rework keeps the companion in the pool it may be built from.
    expect(st.reworkPools![p]).toContain(companion);
    for (const x of [0, 1] as const) expect(setReady(st, x, true)).toBeNull();
    const m = currentMatch(st)!;
    st.decks[p][m.decks[p]].companion = companion;
    const seat = gameSeat(st, p);
    expect(seat.deck).toContain(COMPANION_PREFIX + companion);
    expect(seat.deck.filter((k) => k === companion)).toHaveLength(0);
  });
});
