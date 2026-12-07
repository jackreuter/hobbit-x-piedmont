// Vintage cube cards the engine doesn't automate yet: they can still be played, and players do the rest by hand.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { getDef } from '../src/engine/registry';
import { simpleManaAbilities } from '../src/cards/vintage';
import { menuFor } from '../src/client/logic';
import { activate, cast, inZone, on, settle } from './cardkit';
import { act, find, scenario } from './helpers';

const BADLANDS = 'lea-277', DARK_RITUAL = 'lea-98', OKO = 'eld-197', RAGAVAN = 'mh2-138', LOTUS = 'lea-232', SOL_RING = 'lea-269', HYMN = 'fem-38a';

describe('manual vintage cards', () => {
  it('are flagged manual and keep their printed stats', () => {
    expect(getDef(RAGAVAN)).toMatchObject({ manual: true, name: 'Ragavan, Nimble Pilferer', power: 2, toughness: 1 });
    expect(getDef(HYMN).manual).toBe(true);
  });
  it('dual lands, Moxen-like rocks and Black Lotus make mana', () => {
    let s = scenario({ p0: { battlefield: [BADLANDS, LOTUS, SOL_RING], hand: [RAGAVAN] } });
    s = activate(s, 0, BADLANDS, 0, { color: 'R' });
    expect(s.players[0].manaPool.R).toBe(1);
    s = activate(s, 0, SOL_RING, 0);
    expect(s.players[0].manaPool.C).toBe(2);
    s = activate(s, 0, LOTUS, 0, { color: 'B' });
    expect(s.players[0].manaPool.B).toBe(3);
    expect(inZone(s, 0, 'graveyard', LOTUS)).toBe(true);
  });
  it('a manual creature can be cast and resolves with its stats', () => {
    let s = scenario({ p0: { battlefield: [BADLANDS], hand: [RAGAVAN] } });
    s = settle(cast(s, 0, RAGAVAN));
    expect(on(s, 0, RAGAVAN)).toBeDefined();
  });
  it('a manual sorcery resolves doing nothing, leaving its text to the players', () => {
    let s = scenario({ p0: { battlefield: ['basic-swamp', 'basic-swamp'], hand: [HYMN] }, p1: { hand: ['basic-plains', 'basic-plains'] } });
    s = settle(cast(s, 0, HYMN)); // no targets: choosing them is part of doing its text by hand
    expect(inZone(s, 0, 'graveyard', HYMN)).toBe(true);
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
    // Black Lotus is in hand: its menu offers the mana its text makes, for playing it by hand.
    s = scenario({ p0: { hand: [LOTUS] } });
    const labels = menuFor(s, 0, find(s, 0, 'hand', LOTUS)).filter((m) => m.group === 'manual').map((m) => m.label);
    expect(labels).toContain('Add {G} to your mana pool');
    const add = menuFor(s, 0, find(s, 0, 'hand', LOTUS)).find((m) => m.label === 'Add {U} to your mana pool')!;
    s = act(s, 0, { type: 'override', override: add.override! });
    expect(s.players[0].manaPool.U).toBe(1);
  });
  it('reads simple mana abilities from card text', () => {
    expect(simpleManaAbilities('({T}: Add {B} or {R}.)')[0].mana).toEqual({ produce: ['B', 'R'] });
    expect(simpleManaAbilities('{T}: Add {W}, {B}, or {G}.')[0].mana).toEqual({ produce: ['W', 'B', 'G'] });
    expect(simpleManaAbilities('{T}: Add {C}{C}.')[0].mana).toEqual({ produce: ['C'], fixed: { C: 2 } });
    expect(simpleManaAbilities('{T}, Pay 1 life: Add one mana of any color.')[0]).toMatchObject({ cost: { tap: true, payLife: 1 }, mana: { produce: 'any', amount: 1 } });
    expect(simpleManaAbilities('{T}: Add {C}. Ancient Tomb deals 2 damage to you.')).toEqual([]);
  });
});
