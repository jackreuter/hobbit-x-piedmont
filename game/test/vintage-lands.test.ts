// Vintage cube lands.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { getDef } from '../src/engine/registry';
import type { GameState } from '../src/engine/types';
import { activate, inZone, on, settle } from './cardkit';
import { act, fails, scenario, tgt } from './helpers';

const playLand = (s: GameState, key: string, answers: unknown[] = []) =>
  settle(act(s, 0, { type: 'playLand', card: s.players[0].hand.find((id) => s.objects[id].def === key)! }), answers);

describe('vintage lands', () => {
  it('duals and fetches are automated; a fetch finds a dual by its land type', () => {
    expect(getDef('lea-285').manual).toBeFalsy();
    let s = scenario({ p0: { battlefield: ['ons-321'], library: ['basic-plains', 'lea-285', 'basic-forest'] } });
    const sea = s.players[0].library.find((id) => s.objects[id].def === 'lea-285')!;
    s = settle(activate(s, 0, 'ons-321', 0), [[sea]]);
    expect(s.players[0].life).toBe(19);
    expect(on(s, 0, 'lea-285')).toBeDefined();
    expect(inZone(s, 0, 'graveyard', 'ons-321')).toBe(true);
  });
  it('shock lands ask for 2 life or enter tapped', () => {
    let s = scenario({ p0: { hand: ['rav-286', 'gpt-164'] } });
    s = playLand(s, 'rav-286', [true]);
    expect(s.players[0].life).toBe(18);
    expect(s.objects[on(s, 0, 'rav-286')].tapped).toBe(false);
    s = scenario({ p0: { hand: ['rav-286'] } });
    s = playLand(s, 'rav-286', [false]);
    expect(s.players[0].life).toBe(20);
    expect(s.objects[on(s, 0, 'rav-286')].tapped).toBe(true);
  });
  it('fast lands enter tapped with three other lands', () => {
    let s = scenario({ p0: { battlefield: ['basic-swamp', 'basic-swamp'], hand: ['som-224'] } });
    s = playLand(s, 'som-224');
    expect(s.objects[on(s, 0, 'som-224')].tapped).toBe(false);
    s = scenario({ p0: { battlefield: ['basic-swamp', 'basic-swamp', 'basic-swamp'], hand: ['som-224'] } });
    s = playLand(s, 'som-224');
    expect(s.objects[on(s, 0, 'som-224')].tapped).toBe(true);
  });
  it('Ancient Tomb makes {C}{C} and deals 2 damage', () => {
    let s = scenario({ p0: { battlefield: ['tmp-315'] } });
    s = activate(s, 0, 'tmp-315', 0);
    expect(s.players[0].manaPool.C).toBe(2);
    expect(s.players[0].life).toBe(18);
  });
  it("Mishra's Workshop mana only casts artifacts", () => {
    let s = scenario({ p0: { battlefield: ['atq-81'], hand: ['lea-269', 'lea-161'] } });
    s = activate(s, 0, 'atq-81', 0);
    expect(fails(s, 0, { type: 'cast', card: s.players[0].hand.find((id) => s.objects[id].def === 'lea-161')!, targets: [[{ kind: 'player', id: 1 }]] })).toBeTruthy();
    s = settle(act(s, 0, { type: 'cast', card: s.players[0].hand.find((id) => s.objects[id].def === 'lea-269')! }));
    expect(on(s, 0, 'lea-269')).toBeDefined();
  });
  it('Wasteland destroys a nonbasic land only', () => {
    let s = scenario({ p0: { battlefield: ['tmp-330'] }, p1: { battlefield: ['basic-island', 'lea-285'] } });
    expect(fails(s, 0, { type: 'activate', source: on(s, 0, 'tmp-330'), ability: 1, targets: [[tgt(on(s, 1, 'basic-island'))]] })).toBeTruthy();
    s = settle(activate(s, 0, 'tmp-330', 1, { targets: [[tgt(on(s, 1, 'lea-285'))]] }));
    expect(inZone(s, 1, 'graveyard', 'lea-285')).toBe(true);
  });
  it('Gemstone Mine is sacrificed with its last mining counter', () => {
    let s = scenario({ p0: { hand: ['dmr-455'] } });
    s = playLand(s, 'dmr-455');
    const mine = on(s, 0, 'dmr-455');
    expect(s.objects[mine].counters.mining).toBe(3);
    s.objects[mine].counters.mining = 1;
    s = activate(s, 0, 'dmr-455', 0, { color: 'G' });
    expect(s.players[0].manaPool.G).toBe(1);
    expect(inZone(s, 0, 'graveyard', 'dmr-455')).toBe(true);
  });
  it("Gaea's Cradle makes G per creature", () => {
    let s = scenario({ p0: { battlefield: ['usg-321', 'hob-133', 'hob-133'] } });
    s = activate(s, 0, 'usg-321', 0);
    expect(s.players[0].manaPool.G).toBe(2);
  });
  it('horizon lands pay life for mana and cash in for a card', () => {
    let s = scenario({ p0: { battlefield: ['fut-177', 'basic-plains'] } });
    s = activate(s, 0, 'fut-177', 0, { color: 'G' });
    expect(s.players[0].life).toBe(19);
    s = scenario({ p0: { battlefield: ['fut-177', 'basic-plains'] } });
    const hand = s.players[0].hand.length;
    s = settle(activate(s, 0, 'fut-177', 1));
    expect(s.players[0].hand.length).toBe(hand + 1);
  });
  it('surveil lands and triomes enter tapped; triomes cycle', () => {
    let s = scenario({ p0: { hand: ['mkm-270', 'iko-248'], battlefield: ['basic-plains', 'basic-plains', 'basic-plains'] } });
    s = playLand(s, 'mkm-270');
    expect(s.objects[on(s, 0, 'mkm-270')].tapped).toBe(true);
    const hand = s.players[0].hand.length;
    s = settle(act(s, 0, { type: 'activate', source: s.players[0].hand.find((id) => s.objects[id].def === 'iko-248')!, ability: getDef('iko-248').activated!.findIndex((a) => a.cycling) }));
    expect(inZone(s, 0, 'graveyard', 'iko-248')).toBe(true);
    expect(s.players[0].hand.length).toBe(hand);
  });
});
