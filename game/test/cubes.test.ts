import { describe, expect, it } from 'vitest';
import '../src/cards';
import { CUBE_IDS, CUBES, cubeOf } from '../src/cubes';
import { importDeck } from '../src/deck-import';
import { botPick, createDraft, eloOf, runBots, suggestDeck } from '../src/draft';
import { createFds } from '../src/fds';
import { getDef, hasDef } from '../src/engine/registry';
import { cleanDeck, type SavedDeck } from '../src/saved-decks';
import { createWinston } from '../src/winston';

const HOBBIT = CUBES.hobbit.keys;
const deck = (o: object, prev?: SavedDeck) => cleanDeck({ name: 'X', owner: 'Joe', main: [], side: [], ...o }, prev);

describe('cubes', () => {
  it('lists distinct cards the engine plays', () => {
    for (const id of CUBE_IDS) {
      const { keys } = CUBES[id];
      expect(new Set(keys).size).toBe(keys.length);
      expect(keys.filter((k) => !hasDef(k))).toEqual([]);
      expect(keys.length).toBeGreaterThanOrEqual(8 * 45); // a full booster table
    }
    expect(HOBBIT.filter((k) => getDef(k).manual)).toEqual([]);
  });

  it('treats anything saved before the choice as vintage', () => {
    expect(cubeOf(undefined)).toBe('vintage');
    expect(cubeOf('hobbit')).toBe('hobbit');
  });

  it('drafts the Hobbit cube with bots, which end with playable decks', () => {
    const st = createDraft(Array.from({ length: 8 }, (_, i) => ({ name: `Bot ${i}`, bot: true })), 7, 0, HOBBIT);
    runBots(st);
    expect(st.done).toBe(true);
    for (const picks of st.picks) {
      expect(picks.every((k) => HOBBIT.includes(k))).toBe(true);
      const { main } = suggestDeck(picks);
      expect(main).toHaveLength(40);
      expect(main.filter((k) => !getDef(k).types.includes('Land'))).toHaveLength(23);
    }
  });

  it('has Hobbit bots take good spells over lands', () => {
    const land = HOBBIT.find((k) => getDef(k).types.includes('Land'))!;
    const best = [...HOBBIT].sort((a, b) => eloOf(b) - eloOf(a))[0];
    expect(botPick([], [land, best])).toBe(best);
  });

  it('deals Winston and Four Deck Sealed from the chosen cube', () => {
    const two = [{ name: 'A', bot: false }, { name: 'B', bot: false }];
    const w = createWinston(two, 3, 100, HOBBIT);
    expect([...w.deck, ...w.piles.flat()].every((k) => HOBBIT.includes(k))).toBe(true);
    const f = createFds([two[0], two[1]], 3, HOBBIT);
    expect([...f.dealt[0], ...f.dealt[1]].sort()).toEqual([...HOBBIT].sort());
  });

  it('keeps saved decks to their cube, which stays fixed', () => {
    const hobbitCard = HOBBIT.find((k) => !CUBES.vintage.keys.includes(k))!;
    expect(deck({ main: [hobbitCard] })).toHaveProperty('error');
    expect(deck({ main: ['lea-232'], cube: 'hobbit' })).toHaveProperty('error');
    const d = deck({ main: [hobbitCard], cube: 'hobbit' }) as SavedDeck;
    expect(d.cube).toBe('hobbit');
    expect(deck({ main: [hobbitCard], cube: 'vintage' }, d)).toMatchObject({ cube: 'hobbit' });
  });

  it('lets a deck keep a card that has left its cube', () => {
    const old = { ...(deck({}) as SavedDeck), side: ['hob-1'] };
    expect(deck({ main: ['hob-1'] }, old)).not.toHaveProperty('error');
  });

  it('reads a pasted list with each cube’s own printings', () => {
    for (const id of CUBE_IDS) {
      const { keys } = CUBES[id];
      const r = importDeck(keys.map((k) => `1 ${getDef(k).name}`).join('\n'), keys);
      expect(r.unknown).toEqual([]);
      expect(r.main.filter((k) => !keys.includes(k))).toEqual([]);
    }
  });
});
