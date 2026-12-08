// Vintage cube Equipment, Sagas and reanimation Auras.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { makeTokens } from '../src/engine/effects';
import type { GameState } from '../src/engine/types';
import { activate, cast, count, inZone, on, pt, settle, tgt } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const BEAR = 'hob-133';
const [PLAINS, SWAMP] = ['basic-plains', 'basic-swamp'];
const toEnd = (s: GameState) => {
  for (let i = 0; i < 30 && s.step !== 'end'; i++) s = settle(passUntil(s, (x) => x.step === 'end', 200, true));
  return s;
};

describe('vintage equipment', () => {
  it("Umezawa's Jitte gets counters from combat damage and spends them", () => {
    let s = scenario({ p0: { battlefield: [BEAR, 'bok-163', PLAINS, PLAINS] } });
    const bear = on(s, 0, BEAR);
    s = settle(activate(s, 0, 'bok-163', 3, { targets: [[tgt(bear)]] }));
    s = act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: [bear] });
    s = toEnd(s);
    expect(s.objects[on(s, 0, 'bok-163')].counters.charge).toBe(2);
    s = settle(activate(s, 0, 'bok-163', 2));
    expect(s.players[0].life).toBe(22);
  });
  it('Kaldra Compleat comes with a 5/5 Germ', () => {
    let s = scenario({ p0: { battlefield: Array(7).fill(PLAINS), hand: ['mh2-227'] } });
    s = settle(cast(s, 0, 'mh2-227'));
    expect(pt(s, on(s, 0, 'token-germ'))).toEqual([5, 5]);
  });
  it('Animate Dead returns a creature and takes it away when it leaves', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, SWAMP], hand: ['lea-92'] }, p1: { graveyard: [BEAR] } });
    const card = s.players[1].graveyard[0];
    s = settle(cast(s, 0, 'lea-92', { targets: [[tgt(card)]] }));
    const bear = on(s, 0, BEAR);
    expect(s.objects[on(s, 0, 'lea-92')].attachedTo).toBe(bear);
    const [p] = pt(s, bear);
    s = settle(act(s, 0, { type: 'override', override: { op: 'move', obj: on(s, 0, 'lea-92'), to: 'graveyard' } }));
    expect(count(s, 0, BEAR)).toBe(0);
    expect(inZone(s, 1, 'graveyard', BEAR)).toBe(true);
    expect(p).toBeGreaterThanOrEqual(0);
  });
  it("Urza's Saga taps for mana once it has a lore counter", () => {
    let s = scenario({ p0: { hand: ['mh2-259'] } });
    s = act(s, 0, { type: 'playLand', card: s.players[0].hand[0] });
    s = settle(s);
    s = activate(s, 0, 'mh2-259', 0);
    expect(s.players[0].manaPool.C).toBe(1);
  });
  it('Sword of the Meek returns onto a 1/1', () => {
    let s = scenario({ p0: { graveyard: ['fut-165'] } });
    makeTokens(s, 'token-thopter', 0);
    s = settle(s);
    const sword = on(s, 0, 'fut-165');
    expect(s.objects[sword].attachedTo).toBe(on(s, 0, 'token-thopter'));
  });
});
