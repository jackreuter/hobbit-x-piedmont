import { describe, expect, it } from 'vitest';
import '../src/cards';
import { botPick, createDraft, draftView, mainColors, makePick, passTo, runBots, suggestDeck, type DraftSeat } from '../src/draft';
import { VINTAGE_KEYS } from '../src/cards/vintage';
import { cleanDeck, deckText, seatDeck } from '../src/saved-decks';
import { isBasic } from '../src/preparation';
import { getDef } from '../src/engine/registry';

const seats = (humans: number, bots: number): DraftSeat[] => [
  ...Array.from({ length: humans }, (_, i) => ({ name: `P${i + 1}`, bot: false })),
  ...Array.from({ length: bots }, (_, i) => ({ name: `Bot ${i + 1}`, bot: true })),
];

describe('draft', () => {
  it('deals distinct cards: 3 packs of 15 per seat', () => {
    const st = createDraft(seats(1, 7), 42);
    const all = [...st.unopened.flat(2), ...st.queues.flatMap((q) => q.flatMap((p) => p.cards))];
    expect(all).toHaveLength(8 * 45);
    expect(new Set(all).size).toBe(all.length);
    expect(all.every((k) => VINTAGE_KEYS.includes(k))).toBe(true);
    expect(st.queues.every((q) => q.length === 1 && q[0].cards.length === 15)).toBe(true);
  });

  it('is the same deal for the same seed', () => {
    expect(createDraft(seats(2, 0), 7).queues).toEqual(createDraft(seats(2, 0), 7).queues);
    expect(createDraft(seats(2, 0), 7).queues).not.toEqual(createDraft(seats(2, 0), 8).queues);
  });

  it('passes left, then right, then left', () => {
    const st = createDraft(seats(3, 0), 1);
    expect(passTo(st, 0)).toBe(1);
    expect(passTo(st, 2)).toBe(0);
    st.round = 1;
    expect(passTo(st, 0)).toBe(2);
  });

  it('refuses cards that are not in your pack, and picks with nothing to pick from', () => {
    const st = createDraft(seats(2, 0), 3);
    const other = st.queues[1][0].cards[0];
    expect(makePick(st, 0, other)).toMatch(/not in your pack/);
    expect(makePick(st, 0, st.queues[0][0].cards[0])).toBeNull();
    expect(st.queues[0]).toHaveLength(0);
    expect(st.queues[1]).toHaveLength(2); // its own pack and the one passed to it
    expect(makePick(st, 0, 'lea-232')).toMatch(/no pack/);
  });

  it('a human with seven bots drafts 45 cards; everyone ends with 45', () => {
    const st = createDraft(seats(1, 7), 99);
    runBots(st);
    for (let guard = 0; guard < 100 && !st.done; guard++) {
      const v = draftView(st, 0);
      expect(v.pack).not.toBeNull();
      expect(makePick(st, 0, v.pack!.cards[0])).toBeNull();
      runBots(st);
    }
    expect(st.done).toBe(true);
    expect(st.picks.every((p) => p.length === 45)).toBe(true);
    expect(st.log).toHaveLength(8 * 45);
    // Round boundaries: 15 picks each.
    expect(st.log.filter((x) => x.seat === 0).map((x) => x.round)).toEqual([...Array(15).fill(0), ...Array(15).fill(1), ...Array(15).fill(2)]);
  });

  it('the view hides other seats\' picks and packs', () => {
    const st = createDraft(seats(2, 0), 5);
    makePick(st, 0, st.queues[0][0].cards[0]);
    const v = draftView(st, 1);
    expect(v.picks).toEqual([]);
    expect(v.seats[0]).toMatchObject({ picks: 1, waiting: 0 });
    expect(v.seats[1]).toMatchObject({ picks: 0, waiting: 2 });
    expect(JSON.stringify(v)).not.toContain(st.picks[0][0]);
  });

  it('bots take the strongest card first, then stay in their colors', () => {
    expect(botPick([], ['lea-277', 'lea-232'])).toBe('lea-232'); // Black Lotus over Badlands
    const st = createDraft(seats(0, 8), 2024);
    runBots(st);
    expect(st.done).toBe(true);
    for (const pool of st.picks) {
      const cs = mainColors(pool);
      expect(cs.length).toBe(2);
    }
  });

  it('suggests a 40-card deck: 23 spells and 17 lands', () => {
    const st = createDraft(seats(0, 8), 11);
    runBots(st);
    for (const pool of st.picks) {
      const { main, side } = suggestDeck(pool);
      expect(main).toHaveLength(40);
      expect(main.filter((k) => !getDef(k).types.includes('Land'))).toHaveLength(23);
      const lands = main.filter((k) => getDef(k).types.includes('Land')).length;
      expect(lands).toBe(17);
      expect(main.filter((k) => !isBasic(k)).length + side.length).toBe(45);
    }
  });

  it('still makes 23 spells from a scattered pool (a drafter who took the first card every time)', () => {
    const st = createDraft(seats(1, 7), 99);
    runBots(st);
    while (!st.done) { makePick(st, 0, st.queues[0][0].cards[0]); runBots(st); }
    const { main } = suggestDeck(st.picks[0]);
    expect(main).toHaveLength(40);
    expect(main.filter((k) => !getDef(k).types.includes('Land'))).toHaveLength(23);
  });
});

describe('saved decks', () => {
  it('checks names and cards', () => {
    expect(cleanDeck({ name: '', owner: 'Joe', main: [], side: [] })).toHaveProperty('error');
    expect(cleanDeck({ name: 'X', owner: 'Joe', main: ['hob-1'], side: [] })).toHaveProperty('error'); // not a vintage card
    const d = cleanDeck({ name: 'Blue', owner: 'Joe', main: ['lea-83', 'basic-island'], side: ['lea-232'] });
    expect(d).not.toHaveProperty('error');
    expect(d).toMatchObject({ source: 'built', main: ['lea-83', 'basic-island'] });
  });

  it('keeps id, creation time and draft info when edited', () => {
    const first = cleanDeck({ name: 'A', owner: 'Joe', main: [], side: ['lea-232'] }) as Exclude<ReturnType<typeof cleanDeck>, { error: string }>;
    const prev = { ...first, source: 'draft' as const, draft: { id: 'x', name: 'Friday', seat: 0, date: '2026-12-08' } };
    const next = cleanDeck({ name: 'B', owner: 'Joe', main: ['lea-232'], side: [] }, prev);
    expect(next).toMatchObject({ id: first.id, created: first.created, source: 'draft', draft: prev.draft, name: 'B' });
  });

  it('turns into a game seat and a text list', () => {
    const s = seatDeck({ name: 'Blue', owner: 'Joe', main: ['lea-83'], side: ['lea-232'] });
    expect(s.deck.length).toBe(40);
    expect(s.pool.sort()).toEqual(['lea-232', 'lea-83']);
    expect(s.deckName).toBe('Blue (Joe)');
    expect(deckText({ main: ['lea-83', 'basic-island', 'basic-island'], side: ['lea-232'] })).toMatch(/^1 Time Walk\n2 Island\n\nSideboard\n1 Black Lotus$/);
  });
});

describe('graveyard highlight', () => {
  it('marks cards usable from the graveyard (an ability like Seasoned Pyromancer\'s), not others', async () => {
    const { usableFromGraveyard } = await import('../src/client/logic');
    const { scenario } = await import('./helpers');
    const s = scenario({ p0: { graveyard: ['mh1-145', 'lea-161', 'dka-87'] } });
    const [pyro, bolt, looting] = s.players[0].graveyard;
    expect(usableFromGraveyard(s, 0, looting)).toBe(true); // flashback
    expect(usableFromGraveyard(s, 0, pyro)).toBe(true);
    expect(usableFromGraveyard(s, 0, bolt)).toBe(false);
    expect(usableFromGraveyard(s, 1, pyro)).toBe(false); // only your own graveyard
  });
});
