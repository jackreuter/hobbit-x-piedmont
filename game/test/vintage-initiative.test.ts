// The initiative and the Undercity.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { ventureUndercity } from '../src/engine/effects';
import type { GameState } from '../src/engine/types';
import { activate, cast, count, on, settle } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const BEAR = 'hob-133';
const PLAINS = 'basic-plains';
const advance = (s: GameState, pred: (s: GameState) => boolean) => {
  for (let i = 0; i < 30 && !pred(s); i++) s = settle(passUntil(s, pred, 200, true));
  return s;
};

describe('the initiative', () => {
  it('taking it ventures into the Secret Entrance for a basic land', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS], hand: ['clb-49'] } });
    s = settle(cast(s, 0, 'clb-49'), [(q: { options: unknown[] }) => q.options.slice(0, 1)]);
    expect(s.initiative).toBe(0);
    expect(s.undercity?.[0]).toBe(0);
    expect(s.players[0].hand.some((id) => s.objects[id].def === PLAINS)).toBe(true);
  });
  it('venturing again offers a choice of rooms', () => {
    let s = scenario({ p0: { library: Array(10).fill(PLAINS) } });
    s.undercity = { 0: 0 };
    ventureUndercity(s, 0);
    s = settle(s, [1]); // Lost Well: scry 2
    expect(s.undercity?.[0]).toBe(2);
  });
  it('the player with the initiative ventures at their upkeep', () => {
    let s = scenario();
    s.initiative = 1;
    s = advance(s, (x) => x.active === 1 && x.step === 'main1');
    expect(s.undercity?.[1]).toBe(0);
  });
  it('combat damage to the player with the initiative takes it', () => {
    let s = scenario({ p0: { battlefield: [BEAR] } });
    s.initiative = 1;
    s = act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: [on(s, 0, BEAR)] });
    s = advance(s, (x) => x.step === 'end');
    expect(s.initiative).toBe(0);
    expect(s.undercity?.[0]).toBe(0);
  });
  it('the Throne of the Dead Three completes the dungeon', () => {
    let s = scenario({ p0: { battlefield: ['clb-260'], library: [PLAINS, BEAR, PLAINS] } });
    s.undercity = { 0: 6 };
    ventureUndercity(s, 0);
    s = settle(s);
    expect(s.undercity?.[0]).toBeUndefined();
    expect(s.dungeonsCompleted?.[0]).toBe(1);
    const bear = on(s, 0, BEAR);
    expect(s.objects[bear].counters['+1/+1']).toBe(3);
    // Undermountain Adventurer makes six once you've completed a dungeon.
    s = activate(s, 0, 'clb-260', 0);
    expect(s.players[0].manaPool.G).toBe(6);
  });
  it('Feywild Caretaker makes a Faerie Dragon while you have the initiative', () => {
    let s = scenario({ p0: { battlefield: ['clb-69'] } });
    s.initiative = 0;
    s = advance(s, (x) => x.active === 1);
    expect(count(s, 0, 'token-faerie-dragon')).toBe(1);
  });
  it('only one player has it: taking it moves it, and only the holder ventures at upkeep', () => {
    const lands = Array(6).fill('basic-mountain');
    const lib = Array(20).fill('basic-mountain');
    let s = scenario({ p0: { battlefield: lands, hand: ['clb-167'], library: lib }, p1: { battlefield: lands, hand: ['clb-167'], library: lib } });
    s = settle(cast(s, 0, 'clb-167'));
    expect(s.initiative).toBe(0);
    s = advance(s, (x) => x.active === 1 && x.step === 'main1');
    s = settle(cast(s, 1, 'clb-167'));
    expect(s.initiative).toBe(1);
    const room0 = s.undercity?.[0];
    s = advance(s, (x) => x.active === 0 && x.step === 'main1');
    expect(s.initiative).toBe(1);
    expect(s.undercity?.[0]).toBe(room0); // p0 didn't venture: they no longer have it
  });
  it('taking it twice in a turn ventures twice (combat damage, then an initiative creature)', () => {
    let s = scenario({ p0: { battlefield: [BEAR, ...Array(4).fill('basic-forest'), 'basic-mountain'], hand: ['clb-167'], library: Array(20).fill(PLAINS) } });
    s.initiative = 1;
    s = act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: [on(s, 0, BEAR)] });
    s = advance(s, (x) => x.step === 'main2');
    expect(s.initiative).toBe(0);
    expect(s.undercity?.[0]).toBe(0); // Secret Entrance
    s = settle(cast(s, 0, 'clb-167'));
    expect(s.initiative).toBe(0);
    expect(s.undercity?.[0]).toBeGreaterThan(0); // ventured again, to the next room
  });
});
