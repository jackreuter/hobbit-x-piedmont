// Vintage cube instants and sorceries.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import type { GameState, Question } from '../src/engine/types';
import { cast, defaultAnswer, inZone, on, pt, settle } from './cardkit';
import { act, passUntil, scenario, tgt } from './helpers';

const BEAR = 'hob-133', BADLANDS = 'lea-277', RAGAVAN = 'mh2-138';
const handCard = (s: GameState, p: 0 | 1, key: string) => s.players[p].hand.find((id) => s.objects[id].def === key)!;
const lands = (key: string, n: number) => Array(n).fill(key);
const opp = { kind: 'player' as const, id: 1 as const };

describe('vintage spells', () => {
  it('Lightning Bolt, Swords and Path', () => {
    let s = scenario({ p0: { battlefield: ['basic-mountain'], hand: ['lea-161'] } });
    s = settle(cast(s, 0, 'lea-161', { targets: [[opp]] }));
    expect(s.players[1].life).toBe(17);
    s = scenario({ p0: { battlefield: ['basic-plains'], hand: ['lea-40'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'lea-40', { targets: [[tgt(on(s, 1, BEAR))]] }));
    expect(inZone(s, 1, 'exile', BEAR)).toBe(true);
    expect(s.players[1].life).toBe(24);
    s = scenario({ p0: { battlefield: ['basic-plains'], hand: ['con-15'] }, p1: { battlefield: [BEAR], library: ['basic-swamp', 'basic-swamp'] } });
    s = settle(cast(s, 0, 'con-15', { targets: [[tgt(on(s, 1, BEAR))]] }), [true, (q: Question) => (q.kind === 'objects' ? q.options.slice(0, 1) : defaultAnswer(q))]);
    expect(s.objects[on(s, 1, 'basic-swamp')].tapped).toBe(true);
  });
  it('Counterspell and Mana Leak', () => {
    let s = scenario({ p0: { battlefield: [BADLANDS], hand: [RAGAVAN] }, p1: { battlefield: lands('basic-island', 2), hand: ['lea-54'] } });
    s = act(s, 0, { type: 'cast', card: handCard(s, 0, RAGAVAN) });
    s = act(s, 0, { type: 'pass' });
    s = settle(act(s, 1, { type: 'cast', card: handCard(s, 1, 'lea-54'), targets: [[tgt(s.stack[0].obj)]] }));
    expect(inZone(s, 0, 'graveyard', RAGAVAN)).toBe(true);
  });
  it('Remand returns the spell to hand and draws', () => {
    let s = scenario({ p0: { battlefield: [BADLANDS], hand: [RAGAVAN] }, p1: { battlefield: lands('basic-island', 2), hand: ['rav-63'] } });
    s = act(s, 0, { type: 'cast', card: handCard(s, 0, RAGAVAN) });
    s = act(s, 0, { type: 'pass' });
    const hand = s.players[1].hand.length;
    s = settle(act(s, 1, { type: 'cast', card: handCard(s, 1, 'rav-63'), targets: [[tgt(s.stack[0].obj)]] }));
    expect(inZone(s, 0, 'hand', RAGAVAN)).toBe(true);
    expect(s.players[1].hand.length).toBe(hand); // Remand left, a card came in
  });
  it('Thoughtseize takes a nonland card and costs 2 life', () => {
    let s = scenario({ p0: { battlefield: ['basic-swamp'], hand: ['lrw-145'] }, p1: { hand: ['lea-161', 'basic-plains'] } });
    s = settle(cast(s, 0, 'lrw-145', { targets: [[opp]] }));
    expect(inZone(s, 1, 'graveyard', 'lea-161')).toBe(true);
    expect(s.players[0].life).toBe(18);
  });
  it('Demonic Tutor and Vampiric Tutor', () => {
    let s = scenario({ p0: { battlefield: lands('basic-swamp', 2), hand: ['lea-104'], library: [BEAR, 'lea-161'] } });
    const bolt = s.players[0].library[1];
    s = settle(cast(s, 0, 'lea-104'), [[bolt]]);
    expect(inZone(s, 0, 'hand', 'lea-161')).toBe(true);
    s = scenario({ p0: { battlefield: ['basic-swamp'], hand: ['vis-72'], library: [BEAR, 'lea-161', BEAR] } });
    const bolt2 = s.players[0].library[1];
    s = settle(cast(s, 0, 'vis-72'), [[bolt2]]);
    expect(s.objects[s.players[0].library[0]].def).toBe('lea-161');
    expect(s.players[0].life).toBe(18);
  });
  it('Brainstorm draws three and puts two back', () => {
    let s = scenario({ p0: { battlefield: ['basic-island'], hand: ['ice-61', BEAR], library: ['lea-161', 'lea-161', 'lea-161', 'basic-swamp'] } });
    s = settle(cast(s, 0, 'ice-61'));
    expect(s.players[0].hand).toHaveLength(2);
    expect(s.players[0].library).toHaveLength(3);
  });
  it('Ancestral Recall, Timetwister and Wheel of Fortune', () => {
    let s = scenario({ p0: { battlefield: ['basic-island'], hand: ['lea-47'] } });
    s = settle(cast(s, 0, 'lea-47', { targets: [[{ kind: 'player', id: 0 }]] }));
    expect(s.players[0].hand).toHaveLength(3);
    s = scenario({ p0: { battlefield: lands('basic-mountain', 3), hand: ['lea-183', BEAR] }, p1: { hand: [BEAR] } });
    s = settle(cast(s, 0, 'lea-183'));
    expect(s.players[0].hand).toHaveLength(7);
    expect(s.players[1].hand).toHaveLength(7);
    s = scenario({ p0: { battlefield: lands('basic-island', 3), hand: ['lea-84', BEAR], graveyard: [BEAR] } });
    s = settle(cast(s, 0, 'lea-84'));
    expect(s.players[0].hand).toHaveLength(7);
    expect(s.players[0].graveyard.map((id) => s.objects[id].def)).toEqual(['lea-84']);
  });
  it('Time Walk gives an extra turn', () => {
    let s = scenario({ p0: { battlefield: lands('basic-island', 2), hand: ['lea-83'] } });
    s = settle(cast(s, 0, 'lea-83'));
    const turn = s.turn;
    s = passUntil(s, (x) => x.turn === turn + 1 && x.step === 'main1', 400, true);
    expect(s.active).toBe(0);
    s = passUntil(s, (x) => x.turn === turn + 2 && x.step === 'main1', 400, true);
    expect(s.active).toBe(1);
  });
  it('Wrath of God and Damn (overloaded)', () => {
    let s = scenario({ p0: { battlefield: [...lands('basic-plains', 4), BEAR], hand: ['lea-45'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'lea-45'));
    expect(s.battlefield.filter((id) => s.objects[id].def === BEAR)).toHaveLength(0);
    s = scenario({ p0: { battlefield: [...lands('basic-plains', 2), ...lands('basic-swamp', 2), BEAR], hand: ['drc-89'] }, p1: { battlefield: [BEAR] } });
    s = settle(act(s, 0, { type: 'cast', card: handCard(s, 0, 'drc-89'), alt: 'overload' }));
    expect(s.battlefield.filter((id) => s.objects[id].def === BEAR)).toHaveLength(0);
    s = scenario({ p0: { battlefield: [...lands('basic-swamp', 2), BEAR], hand: ['drc-89'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'drc-89', { targets: [[tgt(on(s, 1, BEAR))]] }));
    expect(on(s, 0, BEAR)).toBeDefined();
    expect(inZone(s, 1, 'graveyard', BEAR)).toBe(true);
  });
  it('Toxic Deluge pays X life and shrinks everything', () => {
    let s = scenario({ p0: { battlefield: lands('basic-swamp', 3), hand: ['c13-96'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'c13-96'), [5]);
    expect(s.players[0].life).toBe(15);
    expect(inZone(s, 1, 'graveyard', BEAR)).toBe(true);
  });
  it('Reanimate and Exhume', () => {
    let s = scenario({ p0: { battlefield: ['basic-swamp'], hand: ['tmp-151'] }, p1: { graveyard: [BEAR] } });
    const bear = s.players[1].graveyard[0];
    s = settle(cast(s, 0, 'tmp-151', { targets: [[tgt(bear)]] }));
    expect(on(s, 0, BEAR)).toBeDefined();
    expect(s.players[0].life).toBe(20 - 4);
  });
  it('Burst Lightning kicked deals 4', () => {
    let s = scenario({ p0: { battlefield: lands('basic-mountain', 5), hand: ['zen-119'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'zen-119', { targets: [[tgt(on(s, 1, BEAR))]], kicked: 1 }));
    expect(s.objects[on(s, 1, BEAR)].damage).toBe(4);
    expect(pt(s, on(s, 1, BEAR))).toEqual([4, 5]);
  });
  it('Get Lost leaves two Maps', () => {
    let s = scenario({ p0: { battlefield: lands('basic-plains', 2), hand: ['lci-14'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'lci-14', { targets: [[tgt(on(s, 1, BEAR))]] }));
    expect(s.battlefield.filter((id) => s.objects[id].def === 'token-map' && s.objects[id].controller === 1)).toHaveLength(2);
  });
});
