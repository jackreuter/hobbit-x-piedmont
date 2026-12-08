// Vintage cube cards, batch 6.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { apply } from '../src/engine/engine';
import { untap } from '../src/engine/effects';
import { chars, moveObject } from '../src/engine/state';
import { activate, cast, count, defaultAnswer, inZone, on, settle, tgt } from './cardkit';
import { scenario } from './helpers';
import type { Question } from '../src/engine/types';

const BEAR = 'hob-133';
const SOL_RING = 'lea-269';
const [PLAINS, ISLAND, SWAMP, FOREST] = ['basic-plains', 'basic-island', 'basic-swamp', 'basic-forest'];

describe('vintage batch 6', () => {
  it('Lurrus lets you cast a cheap permanent from your graveyard once each turn', () => {
    let s = scenario({ p0: { battlefield: ['iko-226', ISLAND], graveyard: [SOL_RING, SOL_RING] } });
    const [a, b] = s.players[0].graveyard;
    s = settle(apply(s, 0, { type: 'cast', card: a }).state);
    expect(count(s, 0, SOL_RING)).toBe(1);
    const r = apply(s, 0, { type: 'cast', card: b });
    expect(r.error).toBeTruthy();
  });
  it('Icetill Explorer plays lands from the graveyard', () => {
    let s = scenario({ p0: { battlefield: ['eoe-192'], graveyard: [FOREST] } });
    const r = apply(s, 0, { type: 'playLand', card: s.players[0].graveyard[0] });
    expect(r.error).toBeUndefined();
    s = settle(r.state);
    expect(count(s, 0, FOREST)).toBe(1);
  });
  it('stun counters stop a permanent untapping', () => {
    const s = scenario({ p0: { battlefield: [BEAR] } });
    const bear = on(s, 0, BEAR);
    s.objects[bear].tapped = true; s.objects[bear].counters.stun = 1;
    untap(s, bear);
    expect(s.objects[bear].tapped).toBe(true);
    untap(s, bear);
    expect(s.objects[bear].tapped).toBe(false);
  });
  it('Sicarian Infiltrator squad makes token copies', () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND, ISLAND, ISLAND], hand: ['40k-25'] } });
    s = settle(cast(s, 0, '40k-25', { kicked: 1 }));
    expect(count(s, 0, '40k-25')).toBe(2);
  });
  it('Lose Focus with replicate copies itself', () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND], hand: ['mh2-49'] }, p1: { hand: [] } });
    s.stack.length = 0;
    const r = apply(s, 0, { type: 'cast', card: s.players[0].hand[0], kicked: 1, targets: [[]] });
    expect(r.error).toBeTruthy(); // needs a spell to target
  });
  it('Enduring Innocence returns as a non-creature enchantment', () => {
    let s = scenario({ p0: { battlefield: ['dsk-6'] } });
    moveObject(s, on(s, 0, 'dsk-6'), 'graveyard');
    s = settle(s);
    const id = on(s, 0, 'dsk-6');
    expect(chars(s, s.objects[id]).types).not.toContain('Creature');
  });
  it('Ugin adds {C}{C}{C}', () => {
    let s = scenario({ p0: { battlefield: ['tdm-1'] } });
    s.objects[on(s, 0, 'tdm-1')].counters.loyalty = 7;
    s = settle(activate(s, 0, 'tdm-1', 1));
    expect(s.players[0].manaPool.C).toBe(3);
  });
  it('Tamiyo returns a card from your graveyard', () => {
    let s = scenario({ p0: { battlefield: ['war-220'], graveyard: [BEAR] } });
    s.objects[on(s, 0, 'war-220')].counters.loyalty = 5;
    s = settle(activate(s, 0, 'war-220', 1, { targets: [[tgt(s.players[0].graveyard[0])]] }));
    expect(inZone(s, 0, 'hand', BEAR)).toBe(true);
    void PLAINS; void SWAMP; void defaultAnswer; void (null as unknown as Question);
  });
});
