// Vintage cube artifacts and enchantments.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { getDef } from '../src/engine/registry';
import type { GameState } from '../src/engine/types';
import { activate, cast, count, inZone, on, settle } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const BEAR = 'hob-133';
const handCard = (s: GameState, p: 0 | 1, key: string) => s.players[p].hand.find((id) => s.objects[id].def === key)!;

describe('vintage artifacts', () => {
  it('Moxen and Black Lotus are automated', () => {
    for (const k of ['lea-232', 'lea-261', 'lea-269']) expect(getDef(k).manual).toBeFalsy();
  });
  it("Lion's Eye Diamond discards your hand for three mana", () => {
    let s = scenario({ p0: { battlefield: ['mir-307'], hand: [BEAR, BEAR] } });
    s = activate(s, 0, 'mir-307', 0, { color: 'R' });
    expect(s.players[0].manaPool.R).toBe(3);
    expect(s.players[0].hand).toHaveLength(0);
  });
  it("Grim Monolith doesn't untap by itself", () => {
    let s = scenario({ p0: { battlefield: ['ulg-126'] }, p1: { library: Array(5).fill('basic-plains') } });
    s = activate(s, 0, 'ulg-126', 0);
    expect(s.players[0].manaPool.C).toBe(3);
    s = passUntil(s, (x) => x.active === 0 && x.turn > 3 && x.step === 'main1', 400, true);
    expect(s.objects[on(s, 0, 'ulg-126')].tapped).toBe(true);
  });
  it('Talismans hurt for colored mana', () => {
    let s = scenario({ p0: { battlefield: ['mrd-253'] } });
    s = activate(s, 0, 'mrd-253', 1, { color: 'B' });
    expect(s.players[0].manaPool.B).toBe(1);
    expect(s.players[0].life).toBe(19);
  });
  it('Skullclamp draws two when the equipped creature dies', () => {
    let s = scenario({ p0: { battlefield: ['dst-140', 'basic-plains', 'hob-133'] } });
    const bear = on(s, 0, BEAR);
    s.objects[bear].damage = 4; // 4/5 → 5/4 with the clamp: lethal
    s = settle(activate(s, 0, 'dst-140', 0, { targets: [[{ kind: 'object', id: bear }]] }));
    expect(inZone(s, 0, 'graveyard', BEAR)).toBe(true);
    expect(s.players[0].hand).toHaveLength(2);
  });
  it('Sneak Attack puts in a hasty creature that is sacrificed at end of turn', () => {
    let s = scenario({ p0: { battlefield: ['usg-218', 'basic-mountain'], hand: [BEAR] } });
    s = settle(activate(s, 0, 'usg-218', 0), [[handCard(s, 0, BEAR)]]);
    expect(on(s, 0, BEAR)).toBeDefined();
    s = passUntil(s, (x) => x.active === 1, 400, true);
    expect(inZone(s, 0, 'graveyard', BEAR)).toBe(true);
  });
  it('Mox Diamond needs a land discard or goes to the graveyard', () => {
    let s = scenario({ p0: { hand: ['sth-138'] } });
    s = settle(cast(s, 0, 'sth-138'));
    expect(inZone(s, 0, 'graveyard', 'sth-138')).toBe(true);
    s = scenario({ p0: { hand: ['sth-138', 'basic-plains'] } });
    s = settle(cast(s, 0, 'sth-138'), [[handCard(s, 0, 'basic-plains')]]);
    expect(count(s, 0, 'sth-138')).toBe(1);
    expect(inZone(s, 0, 'graveyard', 'basic-plains')).toBe(true);
  });
  it('Portable Hole exiles until it leaves', () => {
    let s = scenario({ p0: { battlefield: ['basic-plains'], hand: ['afr-33'] }, p1: { battlefield: ['lea-269'] } });
    s = settle(cast(s, 0, 'afr-33'), [[0]]);
    expect(count(s, 1, 'lea-269')).toBe(0);
    s = settle(act(s, 0, { type: 'override', override: { op: 'move', obj: on(s, 0, 'afr-33'), to: 'graveyard' } }));
    expect(count(s, 1, 'lea-269')).toBe(1);
  });
  it('Thopter Foundry and Goblin Bombardment', () => {
    let s = scenario({ p0: { battlefield: ['arb-133', 'lea-269', 'basic-plains', 'c13-110', BEAR] } });
    s = settle(activate(s, 0, 'arb-133', 0, { sacrifice: [on(s, 0, 'lea-269')] }));
    expect(count(s, 0, 'token-thopter-u')).toBe(1);
    expect(s.players[0].life).toBe(21);
    s = settle(activate(s, 0, 'c13-110', 0, { sacrifice: [on(s, 0, BEAR)], targets: [[{ kind: 'player', id: 1 }]] }));
    expect(s.players[1].life).toBe(19);
  });
});
