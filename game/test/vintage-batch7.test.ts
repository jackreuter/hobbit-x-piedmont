// Vintage cube cards, batch 7.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { activate, cast, count, defaultAnswer, inZone, on, settle, tgt } from './cardkit';
import { scenario } from './helpers';
import type { Question } from '../src/engine/types';

const BEAR = 'hob-133';
const SOL_RING = 'lea-269';
const [PLAINS, ISLAND, SWAMP, MOUNTAIN, FOREST] = ['basic-plains', 'basic-island', 'basic-swamp', 'basic-mountain', 'basic-forest'];

describe('vintage batch 7', () => {
  it('Prismatic Ending counts the colors spent (converge)', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, ISLAND], hand: ['mh2-25'] }, p1: { battlefield: [SOL_RING, BEAR] } });
    s = settle(cast(s, 0, 'mh2-25', { x: 1, targets: [[tgt(on(s, 1, SOL_RING))]] }));
    expect(inZone(s, 1, 'exile', SOL_RING)).toBe(true);
    let t = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS, PLAINS, PLAINS], hand: ['mh2-25'] }, p1: { battlefield: [BEAR] } });
    t = settle(cast(t, 0, 'mh2-25', { x: 4, targets: [[tgt(on(t, 1, BEAR))]] }));
    expect(count(t, 1, BEAR)).toBe(1); // one color spent, mana value 4
  });
  it('Pentad Prism enters with a charge counter per color spent (sunburst)', () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN, FOREST], hand: ['5dn-143'] } });
    s = settle(cast(s, 0, '5dn-143'));
    expect(s.objects[on(s, 0, '5dn-143')].counters.charge).toBe(2);
  });
  it('Together as One draws, burns and gains for each color spent', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, ISLAND, SWAMP, SWAMP, SWAMP, SWAMP], hand: ['sos-307'] } });
    s = settle(cast(s, 0, 'sos-307', { targets: [[{ kind: 'player', id: 0 }], [{ kind: 'player', id: 1 }]] }));
    expect(s.players[1].life).toBe(17);
    expect(s.players[0].life).toBe(23);
  });
  it('Fire Covenant pays X life and deals X damage', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, MOUNTAIN, MOUNTAIN], hand: ['ice-289'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'ice-289', { targets: [[tgt(on(s, 1, BEAR))]] }), [5]);
    expect(s.players[0].life).toBe(15);
    expect(count(s, 1, BEAR)).toBe(0);
  });
  it('Fire Covenant: damage divided while casting sets X; nothing is asked', () => {
    const BIG = 'lea-232';
    let s = scenario({ p0: { battlefield: [SWAMP, MOUNTAIN, MOUNTAIN], hand: ['ice-289'] }, p1: { battlefield: [BEAR, BEAR] } });
    const [a, b] = s.battlefield.filter((id) => s.objects[id].def === BEAR);
    s = settle(cast(s, 0, 'ice-289', { targets: [[tgt(a), tgt(b)]], divide: [5, 2] }), [() => { throw new Error('asked'); }]);
    expect(s.players[0].life).toBe(13); // X = 7
    expect(count(s, 1, BEAR)).toBe(1); // 5 kills one 4/5, 2 marks the other
    expect(s.objects[b].damage).toBe(2);
    void BIG;
  });
  it('a divided split needs at least 1 per target', () => {
    const s = scenario({ p0: { battlefield: [SWAMP, MOUNTAIN, MOUNTAIN], hand: ['ice-289'] }, p1: { battlefield: [BEAR] } });
    expect(() => cast(s, 0, 'ice-289', { targets: [[tgt(on(s, 1, BEAR))]], divide: [0] })).toThrow(/at least 1/);
  });
  it('Pyrokinesis deals the split announced while casting', () => {
    let s = scenario({ p0: { battlefield: Array(6).fill(MOUNTAIN), hand: ['plst-ddl-32'] }, p1: { battlefield: [BEAR, BEAR] } });
    const [a, b] = s.battlefield.filter((id) => s.objects[id].def === BEAR);
    s = settle(cast(s, 0, 'plst-ddl-32', { targets: [[tgt(a), tgt(b)]], divide: [3, 1] }), [() => { throw new Error('asked'); }]);
    expect([s.objects[a].damage, s.objects[b].damage]).toEqual([3, 1]);
  });
  it('Goblin Welder swaps an artifact with one in the graveyard', () => {
    let s = scenario({ p0: { battlefield: ['ulg-80', SOL_RING], graveyard: ['lea-232'] } });
    s.objects[on(s, 0, 'ulg-80')].controlSince = 0;
    s = settle(activate(s, 0, 'ulg-80', 0, { targets: [[tgt(on(s, 0, SOL_RING))], [tgt(s.players[0].graveyard[0])]] }));
    expect(count(s, 0, 'lea-232')).toBe(1);
    expect(inZone(s, 0, 'graveyard', SOL_RING)).toBe(true);
  });
  it('Collective Brutality can escalate', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, SWAMP], hand: ['emn-85', BEAR] } });
    const modes = (s: unknown) => s;
    void modes;
    s = settle(cast(s, 0, 'emn-85', { mode: 4, targets: [[{ kind: 'player', id: 1 }], [{ kind: 'player', id: 1 }]] } as never), [(q: Question) => defaultAnswer(q)]);
    expect(s.players[1].life).toBe(18);
    expect(inZone(s, 0, 'graveyard', BEAR)).toBe(true);
  });
});
