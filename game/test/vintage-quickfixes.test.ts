// Vintage cube partial cards made fully automated ("quick fixes" from VINTAGE_HANDOFF.md).
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { dealDamage } from '../src/engine/effects';
import { protectFrom } from '../src/engine/protection';
import { apply } from '../src/engine/engine';
import { chars, snapshot } from '../src/engine/state';
import type { Question } from '../src/engine/types';
import { activate, defaultAnswer, on, settle, tgt } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const [BEAR, BEAST, DESTINY, FABLE, BOLT] = ['hob-133', 'eld-171', 'eve-139', 'ecl-372', 'lea-161'];
const GUIDE = 'mh3-29';
const [MOUNTAIN, FOREST] = ['basic-mountain', 'basic-forest'];

describe('vintage quick fixes', () => {
  it("Questing Beast: your creatures' combat damage can't be prevented, even by protection", () => {
    const s = scenario({ p0: { battlefield: [BEAST, BEAR] }, p1: { battlefield: [BEAR] } });
    const beast = on(s, 0, BEAST), myBear = on(s, 0, BEAR), theirBear = on(s, 1, BEAR);
    protectFrom(s, theirBear, [], ['G']);
    expect(dealDamage(s, snapshot(s, s.objects[myBear]), { kind: 'object', id: theirBear }, 2, true)).toBe(2); // combat: goes through
    expect(dealDamage(s, snapshot(s, s.objects[beast]), { kind: 'object', id: theirBear }, 2, false)).toBe(0); // not combat: prevented
    protectFrom(s, myBear, [], ['G']);
    expect(dealDamage(s, snapshot(s, s.objects[theirBear]), { kind: 'object', id: myBear }, 2, true)).toBe(0); // the opponent's creatures: still prevented
  });

  it('Figure of Destiny: each stage sets its creature types; flying and first strike stay if it goes back to 2/2', () => {
    let s = scenario({ p0: { battlefield: [DESTINY, ...Array(10).fill(MOUNTAIN)] } });
    const fig = on(s, 0, DESTINY);
    s = settle(activate(s, 0, DESTINY, 0));
    expect(chars(s, s.objects[fig]).subtypes).toEqual(['Kithkin', 'Spirit']);
    s = settle(activate(s, 0, DESTINY, 1));
    expect(chars(s, s.objects[fig]).subtypes).toEqual(['Kithkin', 'Spirit', 'Warrior']);
    s = settle(activate(s, 0, DESTINY, 2));
    let ch = chars(s, s.objects[fig]);
    expect(ch.subtypes).toEqual(['Kithkin', 'Spirit', 'Warrior', 'Avatar']);
    expect([ch.power, ch.toughness, ch.keywords.has('flying'), ch.keywords.has('first strike')]).toEqual([8, 8, true, true]);
    s.players[0].manaPool.R = 1;
    s = settle(activate(s, 0, DESTINY, 0));
    ch = chars(s, s.objects[fig]);
    expect([ch.power, ch.toughness, ch.keywords.has('flying')]).toEqual([2, 2, true]);
    expect(ch.subtypes).toEqual(['Kithkin', 'Spirit']);
  });

  it('Figure of Fable at its last stage is a 7/8 Kithkin Avatar with protection from each opponent', () => {
    let s = scenario({ p0: { battlefield: [FABLE, ...Array(10).fill(FOREST)] }, p1: { battlefield: [MOUNTAIN], hand: [BOLT] } });
    const fig = on(s, 0, FABLE);
    for (const i of [0, 1, 2]) s = settle(activate(s, 0, FABLE, i));
    const ch = chars(s, s.objects[fig]);
    expect(ch.subtypes).toEqual(['Kithkin', 'Avatar']);
    expect([ch.power, ch.toughness]).toEqual([7, 8]);
    expect(ch.protectionFrom).toEqual([1]);
    s = act(s, 0, { type: 'pass' });
    expect(apply(s, 1, { type: 'cast', card: s.players[1].hand[0], targets: [[tgt(fig)]] }).error).toMatch(/target/i);
  });

  it('Guide of Souls: paying {E}{E}{E} as you attack gives two +1/+1 counters, a flying counter, and makes it an Angel', () => {
    let s = scenario({ p0: { battlefield: [GUIDE, BEAR] } });
    s.players[0].energy = 3;
    const bear = on(s, 0, BEAR);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers', 20);
    s = act(s, 0, { type: 'attack', attackers: [bear] });
    s = settle(s, [(q: Question) => (q.kind === 'objects' ? [bear] : defaultAnswer(q))]);
    expect(s.objects[bear].counters['+1/+1']).toBe(2);
    expect(chars(s, s.objects[bear]).keywords.has('flying')).toBe(true);
    expect(chars(s, s.objects[bear]).subtypes).toContain('Angel');
    expect(s.players[0].energy).toBe(0);
  });
});
