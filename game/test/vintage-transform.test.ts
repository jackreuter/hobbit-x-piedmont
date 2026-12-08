// Vintage cube transforming double-faced cards.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { addCounters } from '../src/engine/effects';
import { activate, cast, count, on, pt, settle } from './cardkit';
import { act, scenario } from './helpers';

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
});
