// Vintage cube cards the engine doesn't automate yet: they can still be played, and players do the rest by hand.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { getDef, register } from '../src/engine/registry';
import { manualCard, simpleManaAbilities } from '../src/cards/vintage';
import { menuFor } from '../src/client/logic';
import { activate, cast, inZone, on, settle } from './cardkit';
import { act, find, scenario } from './helpers';

const BADLANDS = 'lea-277', DARK_RITUAL = 'lea-98', OKO = 'eld-197', WELDER = 'shm-257', LOTUS = 'lea-232', VAULT = 'mh3-228', SOL_RING = 'lea-269', PILLAGE = 'otj-224', MANUAL_SORCERY = 'test-manual-pillage', MANUAL_LAND = 'test-manual-woodland';

// A manual sorcery (Pillage the Bog as the engine would define it unautomated): no vintage sorcery is still manual.
register({ ...manualCard(PILLAGE), key: MANUAL_SORCERY });

describe('manual vintage cards', () => {
  it('are flagged manual and keep their printed stats', () => {
    expect(getDef(WELDER)).toMatchObject({ manual: true, name: "Painter's Servant", power: 1, toughness: 3 });
    expect(getDef(MANUAL_SORCERY).manual).toBe(true);
  });
  it('dual lands, Moxen-like rocks and Black Lotus make mana', () => {
    let s = scenario({ p0: { battlefield: [BADLANDS, LOTUS, SOL_RING], hand: [WELDER] } });
    s = activate(s, 0, BADLANDS, 0, { color: 'R' });
    expect(s.players[0].manaPool.R).toBe(1);
    s = activate(s, 0, SOL_RING, 0);
    expect(s.players[0].manaPool.C).toBe(2);
    s = activate(s, 0, LOTUS, 0, { color: 'B' });
    expect(s.players[0].manaPool.B).toBe(3);
    expect(inZone(s, 0, 'graveyard', LOTUS)).toBe(true);
  });
  it('a manual creature can be cast and resolves with its stats', () => {
    let s = scenario({ p0: { battlefield: [BADLANDS, BADLANDS], hand: [WELDER] } });
    s = settle(cast(s, 0, WELDER));
    expect(on(s, 0, WELDER)).toBeDefined();
  });
  it('a manual sorcery resolves doing nothing, leaving its text to the players', () => {
    let s = scenario({ p0: { battlefield: ['basic-swamp', 'basic-forest'], hand: [MANUAL_SORCERY] }, p1: { hand: ['basic-plains', 'basic-plains'] } });
    s = settle(cast(s, 0, MANUAL_SORCERY)); // no targets: choosing them is part of doing its text by hand
    expect(inZone(s, 0, 'graveyard', MANUAL_SORCERY)).toBe(true);
    expect(s.players[1].hand).toHaveLength(2);
  });
  it('Dark Ritual adds {B}{B}{B}', () => {
    let s = scenario({ p0: { battlefield: ['basic-swamp'], hand: [DARK_RITUAL] } });
    s = settle(cast(s, 0, DARK_RITUAL));
    expect(s.players[0].manaPool.B).toBe(3);
  });
  it('planeswalkers enter with their loyalty, and the menu adds loyalty and mana by hand', () => {
    let s = scenario({ p0: { battlefield: ['basic-forest', 'basic-forest', 'basic-island', BADLANDS], hand: [OKO] } });
    s = settle(cast(s, 0, OKO));
    const oko = on(s, 0, OKO);
    expect(s.objects[oko].counters.loyalty).toBe(4);
    const loyalty = menuFor(s, 0, oko).find((m) => m.label === 'Add loyalty counter')!;
    s = act(s, 0, { type: 'override', override: loyalty.override! });
    expect(s.objects[oko].counters.loyalty).toBe(5);
    // A manual land (Shifting Woodland as the engine would define it unautomated) in hand: its menu offers the mana its text makes, for playing it by hand.
    register({ ...manualCard(VAULT), key: MANUAL_LAND });
    s = scenario({ p0: { hand: [MANUAL_LAND] } });
    const add = menuFor(s, 0, find(s, 0, 'hand', MANUAL_LAND)).find((m) => m.group === 'manual' && m.label === 'Add {G} to your mana pool')!;
    s = act(s, 0, { type: 'override', override: add.override! });
    expect(s.players[0].manaPool.G).toBe(1);
  });
  it('reads simple mana abilities from card text', () => {
    expect(simpleManaAbilities('({T}: Add {B} or {R}.)')[0].mana).toEqual({ produce: ['B', 'R'] });
    expect(simpleManaAbilities('{T}: Add {W}, {B}, or {G}.')[0].mana).toEqual({ produce: ['W', 'B', 'G'] });
    expect(simpleManaAbilities('{T}: Add {C}{C}.')[0].mana).toEqual({ produce: ['C'], fixed: { C: 2 } });
    expect(simpleManaAbilities('{T}, Pay 1 life: Add one mana of any color.')[0]).toMatchObject({ cost: { tap: true, payLife: 1 }, mana: { produce: 'any', amount: 1 } });
    expect(simpleManaAbilities('{T}: Add {C}. Ancient Tomb deals 2 damage to you.')).toEqual([]);
  });
});
