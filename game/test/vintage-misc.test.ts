// Vintage cube cards with self-contained text.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chars } from '../src/engine/state';
import type { GameState } from '../src/engine/types';
import { activate, cast, count, inZone, on, player, pt, settle, tgt } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const BEAR = 'hob-133';
const [PLAINS, ISLAND, SWAMP] = ['basic-plains', 'basic-island', 'basic-swamp'];

describe('vintage misc cards', () => {
  it('Dark Ritual adds three black', () => {
    let s = scenario({ p0: { battlefield: [SWAMP], hand: ['lea-98'] } });
    s = settle(cast(s, 0, 'lea-98'));
    expect(s.players[0].manaPool.B).toBe(3);
  });
  it('Bone Shards can discard a card instead of sacrificing a creature', () => {
    let s = scenario({ p0: { battlefield: [SWAMP], hand: ['mh2-395', PLAINS] }, p1: { battlefield: [BEAR] } });
    const plains = s.players[0].hand.find((id) => s.objects[id].def === PLAINS)!;
    s = settle(cast(s, 0, 'mh2-395', { alt: 'discard a card', sacrifice: [plains], targets: [[tgt(on(s, 1, BEAR))]] }));
    expect(count(s, 1, BEAR)).toBe(0);
    expect(inZone(s, 0, 'graveyard', PLAINS)).toBe(true);
  });
  it('exalted pumps a lone attacker', () => {
    let s = scenario({ p0: { battlefield: ['con-87', BEAR] } });
    const bear = on(s, 0, BEAR);
    const [p] = pt(s, bear);
    s = act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: [bear] });
    s = settle(s);
    expect(pt(s, bear)[0]).toBe(p + 1);
  });
  it("Mishra's Bauble draws at the next upkeep", () => {
    let s = scenario({ p0: { battlefield: ['csp-138'] } });
    s = settle(activate(s, 0, 'csp-138', 0, { targets: [[player(1)]] }));
    expect(s.players[0].hand).toHaveLength(0);
    for (let i = 0; i < 20 && !(s.active === 1 && s.step === 'main1'); i++) s = settle(passUntil(s, (x) => x.active === 1 && x.step === 'main1', 200, true));
    expect(s.players[0].hand).toHaveLength(1);
  });
  it('Celestial Colonnade becomes a 4/4 flier', () => {
    let s = scenario({ p0: { battlefield: ['wwk-133', PLAINS, PLAINS, PLAINS, ISLAND, ISLAND] } });
    s = settle(activate(s, 0, 'wwk-133', 1));
    const id = on(s, 0, 'wwk-133');
    expect(pt(s, id)).toEqual([4, 4]);
    expect(chars(s, s.objects[id]).keywords.has('flying')).toBe(true);
  });
  it('Fractured Identity exiles a permanent and gives you a copy', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS, ISLAND, ISLAND], hand: ['c17-37'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'c17-37', { targets: [[tgt(on(s, 1, BEAR))]] }));
    expect(count(s, 1, BEAR)).toBe(0);
    expect(count(s, 0, BEAR)).toBe(1);
  });
});
void (null as unknown as GameState);
