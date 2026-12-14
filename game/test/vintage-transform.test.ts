// Vintage cube transforming double-faced cards.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { addCounters } from '../src/engine/effects';
import type { GameState } from '../src/engine/types';
import { activate, cast, count, mine, on, pt, settle } from './cardkit';
import { act, passUntil, scenario, type Side } from './helpers';

const BEAR = 'hob-133';
const [FOREST, MOUNTAIN, SWAMP, ISLAND] = ['basic-forest', 'basic-mountain', 'basic-swamp', 'basic-island'];

describe('vintage transforming cards', () => {
  it('Ulvenwald Oddity transforms into the Behemoth and back to the front when it leaves', () => {
    let s = scenario({ p0: { battlefield: ['vow-225', BEAR, ...Array(7).fill(FOREST)] } });
    const id = on(s, 0, 'vow-225');
    const [p] = pt(s, on(s, 0, BEAR));
    s = settle(activate(s, 0, 'vow-225', 0));
    expect(s.objects[id].def).toBe('vow-225b');
    expect(pt(s, id)).toEqual([8, 8]);
    expect(pt(s, on(s, 0, BEAR))[0]).toBe(p + 1);
    s = settle(act(s, 0, { type: 'override', override: { op: 'move', obj: id, to: 'graveyard' } }));
    expect(s.objects[s.players[0].graveyard[0]].def).toBe('vow-225');
  });
  it('Fable of the Mirror-Breaker makes a Goblin, then returns as Reflection of Kiki-Jiki', () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN, MOUNTAIN, MOUNTAIN], hand: ['neo-141'] } });
    s = settle(cast(s, 0, 'neo-141'));
    expect(count(s, 0, 'token-goblin-shaman')).toBe(1);
    const fable = on(s, 0, 'neo-141');
    addCounters(s, fable, 'lore', 2);
    s = settle(s);
    expect(count(s, 0, 'neo-141b')).toBe(1);
    expect(pt(s, on(s, 0, 'neo-141b'))).toEqual([2, 2]);
  });
  it('Concealing Curtains transforms and strips a card', () => {
    let s = scenario({ p0: { battlefield: ['vow-101', SWAMP, SWAMP, SWAMP] }, p1: { hand: ['lea-98'] } });
    const ans = (q: { kind: string; options: unknown[] }) => (q.kind === 'objects' ? q.options.slice(0, 1) : [0]);
    s = settle(activate(s, 0, 'vow-101', 0), [ans, ans]);
    expect(s.objects[on(s, 0, 'vow-101b')]).toBeDefined();
    expect(s.players[1].graveyard.some((id) => s.objects[id].def === 'lea-98')).toBe(true);
    expect(s.players[1].hand).toHaveLength(1);
  });
  it("Jace, Vryn's Prodigy flips into a planeswalker with five cards in the graveyard", () => {
    let s = scenario({ p0: { battlefield: ['ori-60'], hand: [ISLAND], graveyard: Array(5).fill(ISLAND) } });
    s = settle(activate(s, 0, 'ori-60', 0));
    const jace = on(s, 0, 'ori-60b');
    expect(s.objects[jace].counters.loyalty).toBe(5);
  });

  describe('Tamiyo, Seasoned Scholar', () => {
    const TAMIYO = 'mh3-242b';
    /** Tamiyo in play for player 0 with `loyalty`, having used ability `n`. */
    const used = (n: number, loyalty: number, p0: Side = {}, p1: Side = {}) => {
      const s = scenario({ p0: { ...p0, battlefield: [TAMIYO, ...(p0.battlefield ?? [])] }, p1 });
      s.objects[on(s, 0, TAMIYO)].counters.loyalty = loyalty;
      return settle(activate(s, 0, TAMIYO, n));
    };
    const toAttack = (s: GameState, p: 0 | 1) => passUntil(s, (x) => x.pending?.kind === 'attackers' && x.pending.player === p);

    it('+2: attackers get -1/-0 until her next turn, whether they attack you or her', () => {
      let s = used(0, 2, {}, { battlefield: [BEAR, BEAR] });
      expect(s.objects[on(s, 0, TAMIYO)].counters.loyalty).toBe(4);
      s = toAttack(s, 1);
      const [a, b] = mine(s, 1, BEAR), [power, toughness] = pt(s, a);
      s = settle(act(s, 1, { type: 'attack', attackers: [a, b], at: { [b]: on(s, 0, TAMIYO) } }));
      expect([pt(s, a), pt(s, b)]).toEqual([[power - 1, toughness], [power - 1, toughness]]);
    });
    it('+2: works after she has left, not on your own attackers, and ends on your next turn', () => {
      let s = used(0, 2, { battlefield: [BEAR] }, { battlefield: [BEAR] });
      const own = on(s, 0, BEAR), theirs = on(s, 1, BEAR), [power] = pt(s, own);
      s = toAttack(s, 0);
      s = settle(act(s, 0, { type: 'attack', attackers: [own] }));
      expect(pt(s, own)[0]).toBe(power);
      s = passUntil(s, (x) => x.pending?.kind === 'blockers');
      s = act(s, 1, { type: 'block', blocks: [] });
      s = settle(act(s, 0, { type: 'override', override: { op: 'move', obj: on(s, 0, TAMIYO), to: 'graveyard' } }));
      s = toAttack(s, 1);
      expect(pt(settle(act(s, 1, { type: 'attack', attackers: [theirs] })), theirs)[0]).toBe(power - 1);
      s = passUntil(act(s, 1, { type: 'attack', attackers: [] }), (x) => x.active === 0 && x.step === 'upkeep');
      expect(s.effects.some((e) => e.kind === 'watch')).toBe(false);
    });
    it('−7: draws half the library, rounded up, with no maximum hand size from then on', () => {
      let s = used(2, 7, { library: Array(21).fill(ISLAND) });
      expect(s.players[0].hand).toHaveLength(11);
      expect(s.players[0].emblems?.map((e) => e.def)).toEqual(['emblem-tamiyo-scholar']);
      s = passUntil(s, (x) => x.active === 1);
      expect(s.players[0].hand).toHaveLength(11);
    });
  });
});
