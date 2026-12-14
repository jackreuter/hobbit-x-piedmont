// The expert bot: it imagines the game honestly, plays sequences, and answers questions by trying them out.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chooseAction, getPolicy, mulberry } from '../src/bot';
import { arenaDecks } from '../src/bot/arena-decks';
import { imagine } from '../src/bot/imagine';
import type { BotPolicy } from '../src/bot';
import { UNKNOWN } from '../src/bot/sim';
import { apply, newGame } from '../src/engine/engine';
import { getDef } from '../src/engine/registry';
import type { GameState, PlayerId } from '../src/engine/types';
import { redact } from '../src/engine/view';
import { cast, defs, inZone, on, player } from './cardkit';
import { act, find, scenario } from './helpers';

const [LOTUS, SOL_RING, BRAINSTORM] = ['lea-232', 'lea-269', 'ice-61'];
const [ISLAND, SWAMP, MOUNTAIN, FOREST, BEAR, BOLT, ANCESTRAL] = ['basic-island', 'basic-swamp', 'basic-mountain', 'basic-forest', 'hob-133', 'lea-161', 'lea-47'];
const expert = getPolicy('expert');
const choose = async (s: GameState, seat: PlayerId, seed = 1) => {
  const c = await chooseAction(s, seat, expert, mulberry(seed));
  expect(c.fallback).toBeUndefined();
  return c.action;
};
/** Let the bot play its seat (the other passes) until `done` or its main phase ends. */
async function playMain(s: GameState, seat: PlayerId = 0): Promise<GameState> {
  const step = s.step;
  for (let i = 0; i < 30 && s.step === step && !s.over; i++) {
    const p = (s.pending as { player: PlayerId }).player;
    const a = p === seat ? await choose(s, seat, i) : ({ type: 'pass' } as const);
    if (p === seat && a.type === 'pass' && !s.stack.length) break;
    s = act(s, p, a);
  }
  return s;
}

describe('imagining the game', () => {
  it('blanks the opponent, and knows its own library but not the order', () => {
    const s = scenario({ p0: { hand: [BOLT], library: [BEAR, ANCESTRAL, ISLAND, SOL_RING] }, p1: { hand: [LOTUS], library: [BOLT, BOLT] } });
    const w = imagine(s, redact(s, 0), 0, mulberry(2));
    expect(defs(w, w.players[1].hand)).toEqual([UNKNOWN]);
    expect(defs(w, w.players[1].library)).toEqual([UNKNOWN, UNKNOWN]);
    expect(defs(w, w.players[0].hand)).toEqual([BOLT]);
    expect(defs(w, w.players[0].library).sort()).toEqual([BEAR, ANCESTRAL, ISLAND, SOL_RING].sort());
    expect(defs(s, s.players[1].hand)).toEqual([LOTUS]); // the real game is untouched
  });
  it("decides the same whatever the hidden cards and their order are", async () => {
    const decks = arenaDecks('vintage', 4);
    let s = newGame({ decks: [decks[0].cards, decks[1].cards], seed: 4, first: 0 });
    let compared = 0;
    for (let i = 0; i < 160 && !s.over; i++) {
      const p = (s.pending as { player: PlayerId }).player;
      const a = await choose(s, p, i);
      if (i % 8 === 0 && s.pending?.kind !== 'question') {
        // Another game this seat couldn't tell from this one.
        const t = structuredClone(s), opp = (1 - p) as PlayerId, seen = redact(s, p);
        for (const id of [...t.players[opp].hand, ...t.players[opp].library]) if (!seen.objects[id]) t.objects[id].def = BEAR;
        const mine = t.players[p].library.filter((id) => !seen.objects[id]), order = mine.map((id) => t.objects[id].def).reverse();
        mine.forEach((id, k) => { t.objects[id].def = order[k]; });
        t.rng = 12345; t.seed = 999;
        expect(await choose(t, p, i)).toEqual(a);
        compared++;
      }
      s = act(s, p, a);
    }
    expect(compared).toBeGreaterThan(8);
  }, 120_000);
  it('a question can be answered in the imagined game, mid-resolution', () => {
    let s = scenario({ p0: { battlefield: [ISLAND], hand: [BRAINSTORM], library: [BEAR, BOLT, SOL_RING, ISLAND, SWAMP] } });
    s = cast(s, 0, BRAINSTORM);
    while (s.pending?.kind === 'priority') s = act(s, s.pending.player, { type: 'pass' });
    const w = imagine(s, redact(s, 0), 0, mulberry(3));
    expect(defs(w, w.players[0].hand)).toEqual([BEAR, BOLT, SOL_RING]);
    const [a, b] = w.players[0].hand;
    const after = apply(w, 0, { type: 'answer', value: [a, b] });
    expect(after.error).toBeUndefined();
    expect(defs(after.state, after.state.players[0].library.slice(0, 2))).toEqual([BOLT, BEAR]);
    expect(defs(after.state, after.state.players[0].hand)).toEqual([SOL_RING]);
  });
});

describe('the expert bot', () => {
  it('cracks Black Lotus for something worth it', async () => {
    const s = await playMain(scenario({ p0: { battlefield: [FOREST], hand: [LOTUS, BEAR], library: Array(10).fill(ISLAND) } })); // the Bear costs {3}{G}
    expect(inZone(s, 0, 'graveyard', LOTUS)).toBe(true);
    expect(on(s, 0, BEAR)).toBeDefined();
  });
  it('plays Sol Ring and a land rather than sitting on them', async () => {
    const s = await playMain(scenario({ p0: { battlefield: [ISLAND], hand: [SOL_RING, ISLAND], library: Array(10).fill(ISLAND) } }));
    expect(s.players[0].hand).toHaveLength(0);
  });
  it('keeps its good cards when it has to discard or put cards back', async () => {
    let s = scenario({ p0: { battlefield: Array(6).fill(ISLAND), hand: [BRAINSTORM, ISLAND, ISLAND], library: [ANCESTRAL, SOL_RING, ISLAND, SWAMP, SWAMP] } });
    s = cast(s, 0, BRAINSTORM);
    while (s.pending?.kind === 'priority') s = act(s, s.pending.player, { type: 'pass' });
    s = act(s, 0, await choose(s, 0));
    expect(defs(s, s.players[0].hand)).toContain(ANCESTRAL);
    expect(defs(s, s.players[0].library.slice(0, 2)).every((k) => getDef(k).types.includes('Land'))).toBe(true);
  });
  it('kills with burn when it can', async () => {
    const s = scenario({ p0: { battlefield: [MOUNTAIN], hand: [BOLT] }, p1: { battlefield: [BEAR] } });
    s.players[1].life = 3;
    expect(await choose(s, 0)).toMatchObject({ type: 'cast', card: find(s, 0, 'hand', BOLT), targets: [[player(1)]] });
  });
  it('mulligans a hand without lands, keeps a normal one', async () => {
    const at = (hand: string[]) => {
      const s = newGame({ decks: [[...hand, ...Array(33).fill(ISLAND)], Array(40).fill(SWAMP)], seed: 1, first: 0 });
      s.players[0].hand.forEach((id, i) => { s.objects[id].def = hand[i]; });
      return s;
    };
    expect(await choose(at(Array(7).fill(BEAR)), 0)).toEqual({ type: 'answer', value: false });
    expect(await choose(at([FOREST, FOREST, FOREST, BEAR, BEAR, BOLT, BOLT]), 0)).toEqual({ type: 'answer', value: true });
  });
});

it('no bot activates the same thing forever', async () => {
  const TOP = 'chk-268';
  let s = scenario({ p0: { battlefield: [TOP, ...Array(12).fill(ISLAND)], library: Array(10).fill(ISLAND) } });
  const stubborn: BotPolicy = { id: 'stubborn', label: '', decide: (c) => (c.view.pending?.kind === 'question' ? undefined : { type: 'activate', source: on(s, 0, TOP), ability: 0, targets: [] }) };
  let times = 0;
  for (let i = 0; i < 60; i++) {
    const p = s.pending as { kind: string; player: PlayerId };
    if (p.player !== 0) { s = act(s, p.player, { type: 'pass' }); continue; }
    const c = await chooseAction(s, 0, s.stack.length ? { ...stubborn, decide: () => ({ type: 'pass' }) } : stubborn, mulberry(i));
    if (c.action.type === 'pass' && !s.stack.length) break;
    if (c.action.type === 'activate') times++;
    s = act(s, 0, c.action);
  }
  expect(times).toBe(6);
});
