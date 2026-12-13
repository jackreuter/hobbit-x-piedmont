// Vintage cube play-test round: the last card put on a library is the top one, Painter's Servant + Grindstone,
// Mishra's Workshop's mana beside other mana, and Time Vault's default.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { answerQuestion } from '../src/bot/policies/basic';
import { manaCostOf, spendablePool, type Action } from '../src/engine/engine';
import { poolPaysExactly } from '../src/engine/mana';
import type { GameState, ObjId, Question } from '../src/engine/types';
import { activate, cast, defs, on, player, question, settle } from './cardkit';
import { act, fails, find, passUntil, scenario } from './helpers';

const [TOP, PONDER, BRAINSTORM, PREORDAIN, VAULT_LIMDUL] = ['chk-268', 'lrw-79', 'ice-61', 'm11-70', 'c13-197'];
const [GRINDSTONE, SERVANT, WORKSHOP, TIME_VAULT, SOL_RING, BLIGHTSTEEL] = ['tmp-290', 'shm-257', 'atq-81', 'me4-234', 'lea-269', 'mbs-99'];
const [ISLAND, SWAMP, MOUNTAIN, BEAR, BOLT, COUNTERSPELL] = ['basic-island', 'basic-swamp', 'basic-mountain', 'hob-133', 'lea-161', 'lea-54'];

/** Pick these cards, in this order. */
const inOrder = (s: () => GameState, ...keys: string[]) => (q: Question) => {
  if (q.kind !== 'objects') throw new Error(`asked ${q.kind}: ${q.prompt}`);
  return keys.map((k) => q.options.find((id) => s().objects[id].def === k)!);
};

describe('cards put on top of a library: the last one picked is the top card', () => {
  it("Sensei's Divining Top", () => {
    let s = scenario({ p0: { battlefield: [TOP, ISLAND], library: [BEAR, BOLT, COUNTERSPELL, ISLAND] } });
    s = activate(s, 0, TOP, 0);
    s = settle(s, [inOrder(() => s, COUNTERSPELL, BEAR, BOLT)]);
    expect(defs(s, s.players[0].library)).toEqual([BOLT, BEAR, COUNTERSPELL, ISLAND]);
  });
  it('Top still shows three copies of one card', () => {
    let s = activate(scenario({ p0: { battlefield: [TOP, ISLAND], library: [BEAR, BEAR, BEAR] } }), 0, TOP, 0);
    s = passUntil(s, (x) => x.pending?.kind === 'question', 10);
    expect(question(s)).toMatchObject({ kind: 'objects', min: 3, prompt: expect.stringContaining('last = top') });
  });
  it('Ponder draws the last one', () => {
    let s = cast(scenario({ p0: { battlefield: [ISLAND], hand: [PONDER], library: [BEAR, BOLT, COUNTERSPELL] } }), 0, PONDER);
    s = settle(s, [0, inOrder(() => s, BEAR, COUNTERSPELL, BOLT)]);
    expect(defs(s, s.players[0].hand)).toEqual([BOLT]);
    expect(defs(s, s.players[0].library)).toEqual([COUNTERSPELL, BEAR]);
  });
  it('Brainstorm', () => {
    let s = cast(scenario({ p0: { battlefield: [ISLAND], hand: [BRAINSTORM], library: [BEAR, BOLT, COUNTERSPELL, ISLAND] } }), 0, BRAINSTORM);
    // The cards drawn: the first two of the hand, in the order drawn (Bear, then Bolt).
    const drawn = (options: ObjId[]) => options.slice(0, 2);
    s = settle(s, [(q: Question) => { if (q.kind !== 'objects') throw new Error('asked'); return drawn(q.options); }]);
    expect(defs(s, s.players[0].library)).toEqual([BOLT, BEAR, ISLAND]);
  });
  it('scry: kept on top, and to the bottom (the last is the very bottom)', () => {
    const start = () => cast(scenario({ p0: { battlefield: [ISLAND], hand: [PREORDAIN], library: [BEAR, BOLT, COUNTERSPELL] } }), 0, PREORDAIN);
    let s = start();
    s = settle(s, [[], inOrder(() => s, BEAR, BOLT)]);
    expect(defs(s, s.players[0].hand)).toEqual([BOLT]);
    s = start();
    s = settle(s, [inOrder(() => s, BEAR, BOLT), inOrder(() => s, BOLT, BEAR)]);
    expect(defs(s, s.players[0].library)).toEqual([BOLT, BEAR]);
  });
  it("Lim-Dûl's Vault", () => {
    let s = cast(scenario({ p0: { battlefield: [ISLAND, SWAMP], hand: [VAULT_LIMDUL], library: [BEAR, BOLT, COUNTERSPELL] } }), 0, VAULT_LIMDUL);
    s = settle(s, [false, inOrder(() => s, BOLT, COUNTERSPELL, BEAR)]);
    expect(defs(s, s.players[0].library)).toEqual([BEAR, COUNTERSPELL, BOLT]);
  });
});

describe("Grindstone and Painter's Servant", () => {
  const lib = [BEAR, ISLAND, BOLT, COUNTERSPELL, SOL_RING, ISLAND, MOUNTAIN];
  const grind = (more: string[], library = lib) => settle(activate(scenario({ p0: { battlefield: [GRINDSTONE, ISLAND, ISLAND, ISLAND, ...more] }, p1: { library } }), 0, GRINDSTONE, 0, { targets: [[player(1)]] }));
  it('mills the whole library with the Servant in play, an odd card too', () => {
    const s = grind([SERVANT]);
    expect(s.players[1].library).toHaveLength(0);
    expect(s.players[1].graveyard).toHaveLength(lib.length);
  });
  it('mills two without it', () => expect(grind([]).players[1].library).toHaveLength(lib.length - 2));
  it('goes on past a card that shuffles itself back in', () => {
    const s = grind([SERVANT], [BLIGHTSTEEL, ...lib]);
    expect(s.players[1].library.length).toBeLessThanOrEqual(1);
    expect(s.players[1].graveyard).toHaveLength(lib.length);
  });
});

describe("Mishra's Workshop's mana beside other mana", () => {
  it('an ability is paid with the other mana', () => {
    let s = scenario({ p0: { battlefield: [WORKSHOP, ISLAND, TOP] } });
    s.autoPay = false;
    s = activate(s, 0, WORKSHOP, 0);
    s = activate(s, 0, ISLAND, 0);
    const a: Action = { type: 'activate', source: on(s, 0, TOP), ability: 0 };
    expect(spendablePool(s, 0, a)).toMatchObject({ C: 0, U: 1 });
    expect(fails(s, 0, { ...a, pay: { C: 1 } } as Action)).toBeTruthy();
    const pay = poolPaysExactly(manaCostOf(s, 0, a)!, spendablePool(s, 0, a))!; // as the table picks it
    s = act(s, 0, { ...a, pay } as Action);
    expect(s.players[0].manaPool).toMatchObject({ C: 3, U: 0 });
  });
  it('an artifact spell uses it up before colorless mana that is good for anything', () => {
    let s = scenario({ p0: { battlefield: [WORKSHOP, SOL_RING], hand: [SERVANT, BOLT] } });
    s.autoPay = false;
    s = activate(s, 0, SOL_RING, 0);
    s = activate(s, 0, WORKSHOP, 0);
    const card: ObjId = find(s, 0, 'hand', SERVANT);
    expect(spendablePool(s, 0, { type: 'cast', card }).C).toBe(5);
    s = act(s, 0, { type: 'cast', card, pay: { C: 2 } });
    expect(s.players[0].manaPool.C).toBe(3);
    expect(s.players[0].restricted).toEqual([{ only: 'artifact', k: 'C', n: 1 }]);
  });
});

describe('automatic payment (the bots) uses lands as they are', () => {
  it("Ancient Tomb's two mana cost 2 life, and Gemstone Mine loses its counters", () => {
    let s = cast(scenario({ p0: { battlefield: ['tmp-315'], hand: [SERVANT] } }), 0, SERVANT);
    expect(s.players[0].life).toBe(18);
    s = scenario({ p0: { battlefield: ['dmr-455'], hand: [BOLT] } });
    const mine = on(s, 0, 'dmr-455');
    s.objects[mine].counters.mining = 1;
    s = cast(s, 0, BOLT, { targets: [[player(1)]] });
    expect(s.battlefield).not.toContain(mine);
  });
  it('Workshop pays for artifacts only, and what is left over stays restricted', () => {
    const s = scenario({ p0: { battlefield: [WORKSHOP, ISLAND, TOP], hand: [PONDER, SOL_RING, SERVANT] } });
    const after = cast(s, 0, SERVANT);
    expect(after.players[0].restricted).toEqual([{ only: 'artifact', k: 'C', n: 1 }]);
    const noIsland = scenario({ p0: { battlefield: [WORKSHOP, TOP] } });
    expect(fails(noIsland, 0, { type: 'activate', source: on(noIsland, 0, TOP), ability: 0 })).toBeTruthy();
  });
});

it("The Mightstone and Weakstone's mana pays for artifact spells and any ability, not for other spells", () => {
  const STONES = 'bro-238';
  const start = () => { const s = scenario({ p0: { battlefield: [STONES, TOP], hand: [SERVANT, BEAR] } }); s.autoPay = false; return activate(s, 0, STONES, 0); };
  let s = start();
  expect(s.players[0].manaPool.C).toBe(2);
  expect(spendablePool(s, 0, { type: 'cast', card: find(s, 0, 'hand', BEAR) }).C).toBe(0);
  expect(spendablePool(s, 0, { type: 'cast', card: find(s, 0, 'hand', SERVANT) }).C).toBe(2);
  const top: Action = { type: 'activate', source: on(s, 0, TOP), ability: 0 };
  expect(spendablePool(s, 0, top).C).toBe(2);
  s = act(s, 0, { ...top, pay: { C: 1 } } as Action);
  expect(s.players[0].manaPool.C).toBe(1);
  expect(s.players[0].restricted).toEqual([{ only: 'powerstone', k: 'C', n: 1 }]);
  act(start(), 0, { type: 'cast', card: find(s, 0, 'hand', SERVANT), pay: { C: 2 } });
});

it("Time Vault: not skipping your turn is the default, for the bot too", () => {
  let s = scenario({ p0: { library: [BEAR, BEAR] }, p1: { battlefield: [TIME_VAULT], library: [BEAR, BEAR] } });
  s.objects[on(s, 1, TIME_VAULT)].tapped = true;
  s = passUntil(s, (x) => x.pending?.kind === 'question', 60, true);
  expect(question(s)).toMatchObject({ kind: 'yesno', preferNo: true });
  expect(answerQuestion({ view: s, seat: 1 } as never)).toEqual({ type: 'answer', value: false });
});
