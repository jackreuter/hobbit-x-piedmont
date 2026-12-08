// Vintage cube creatures.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import type { GameState } from '../src/engine/types';
import { activate, cast, count, inZone, on, pt, settle } from './cardkit';
import { act, fails, passUntil, scenario } from './helpers';

const BEAR = 'hob-133';
const lands = (key: string, n: number) => Array(n).fill(key);
const handCard = (s: GameState, p: 0 | 1, key: string) => s.players[p].hand.find((id) => s.objects[id].def === key)!;

describe('vintage creatures', () => {
  it('Flametongue Kavu deals 4 to a creature', () => {
    let s = scenario({ p0: { battlefield: lands('basic-mountain', 4), hand: ['vma-160'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'vma-160'), [[0]]);
    expect(s.objects[on(s, 1, BEAR)].damage).toBe(4);
  });
  it('Elvish Spirit Guide makes mana from hand', () => {
    let s = scenario({ p0: { hand: ['me2-159'] } });
    s = act(s, 0, { type: 'activate', source: handCard(s, 0, 'me2-159'), ability: 0 });
    expect(s.players[0].manaPool.G).toBe(1);
    expect(inZone(s, 0, 'exile', 'me2-159')).toBe(true);
  });
  it('Thalia taxes noncreature spells', () => {
    let s = scenario({ p0: { battlefield: ['dka-24', 'basic-mountain'], hand: ['lea-161'] } });
    expect(fails(s, 0, { type: 'cast', card: handCard(s, 0, 'lea-161'), targets: [[{ kind: 'player', id: 1 }]] })).toBeTruthy();
    s = scenario({ p0: { battlefield: ['dka-24', 'basic-mountain', 'basic-mountain'], hand: ['lea-161'] } });
    s = settle(cast(s, 0, 'lea-161', { targets: [[{ kind: 'player', id: 1 }]] }));
    expect(s.players[1].life).toBe(17);
  });
  it('Dark Confidant reveals and costs life in upkeep', () => {
    let s = scenario({ p0: { battlefield: ['rav-81'], library: ['basic-plains', 'lea-104', BEAR] }, p1: { library: lands('basic-plains', 5) }, active: 1 });
    s = settle(passUntil(s, (x) => x.active === 0 && x.step === 'main1', 400, true));
    expect(s.players[0].hand.length).toBe(2); // Bob's card and the draw
    expect(s.players[0].life).toBe(20); // a land: mana value 0
  });
  it('Sheoldred, the Apocalypse drains on draws', () => {
    let s = scenario({ p0: { battlefield: ['dmu-107', 'basic-island'], hand: ['lea-47'] } });
    s = settle(cast(s, 0, 'lea-47', { targets: [[{ kind: 'player', id: 1 }]] }));
    expect(s.players[1].life).toBe(14);
  });
  it('Walking Ballista enters with X counters and pings', () => {
    let s = scenario({ p0: { battlefield: lands('basic-plains', 4), hand: ['aer-181'] } });
    s = settle(cast(s, 0, 'aer-181', { x: 2 }));
    const b = on(s, 0, 'aer-181');
    expect(pt(s, b)).toEqual([2, 2]);
    s = settle(activate(s, 0, 'aer-181', 1, { targets: [[{ kind: 'player', id: 1 }]] }));
    expect(s.players[1].life).toBe(19);
    expect(pt(s, b)).toEqual([1, 1]);
  });
  it('Griselbrand draws seven for 7 life', () => {
    let s = scenario({ p0: { battlefield: ['phel-106'] } });
    s = settle(activate(s, 0, 'phel-106', 0));
    expect(s.players[0].hand).toHaveLength(7);
    expect(s.players[0].life).toBe(13);
  });
  it('Tidehollow Sculler holds a card until it leaves', () => {
    let s = scenario({ p0: { battlefield: ['basic-plains', 'basic-swamp'], hand: ['ala-202'] }, p1: { hand: ['lea-161', 'basic-plains'] } });
    s = settle(cast(s, 0, 'ala-202'));
    expect(inZone(s, 1, 'exile', 'lea-161')).toBe(true);
    s = settle(act(s, 0, { type: 'override', override: { op: 'move', obj: on(s, 0, 'ala-202'), to: 'graveyard' } }));
    expect(inZone(s, 1, 'hand', 'lea-161')).toBe(true);
  });
  it('Third Path Iconoclast makes a Soldier per noncreature spell', () => {
    let s = scenario({ p0: { battlefield: ['bro-223', 'basic-mountain'], hand: ['lea-161'] } });
    s = settle(cast(s, 0, 'lea-161', { targets: [[{ kind: 'player', id: 1 }]] }));
    expect(count(s, 0, 'token-soldier-artifact')).toBe(1);
  });
  it('Samut gives your creatures haste', () => {
    const s = scenario({ p0: { battlefield: ['fra-251', BEAR] } });
    s.objects[on(s, 0, BEAR)].controlSince = s.turn;
    const s2 = passUntil(s, (x) => x.pending?.kind === 'attackers');
    expect((s2.pending as { options: number[] }).options).toContain(on(s2, 0, BEAR));
  });
  it('Archon of Cruelty drains on entering', () => {
    let s = scenario({ p0: { battlefield: lands('basic-swamp', 8), hand: ['mh2-75'] }, p1: { battlefield: [BEAR], hand: ['basic-plains'] } });
    s = settle(cast(s, 0, 'mh2-75'), [[0]]);
    expect(inZone(s, 1, 'graveyard', BEAR)).toBe(true);
    expect(s.players[1].hand).toHaveLength(0);
    expect(s.players[1].life).toBe(17);
    expect(s.players[0].life).toBe(23);
  });
});
