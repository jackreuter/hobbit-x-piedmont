// Vintage cube monarch: the end-step draw, combat steals, and the monarch cards.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { becomeMonarch } from '../src/engine/effects';
import type { GameState } from '../src/engine/types';
import { cast, count, on, settle } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const BEAR = 'hob-133';
const PLAINS = 'basic-plains';
const toEnd = (s: GameState) => settle(passUntil(s, (x) => x.step === 'end' || x.pending?.kind === 'question', 60, true));
const attackWith = (s: GameState, p: 0 | 1, ids: number[]) => act(passUntil(s, (x) => x.pending?.kind === 'attackers'), p, { type: 'attack', attackers: ids });

describe('vintage monarch', () => {
  it('the monarch draws a card at their end step', () => {
    const s = scenario();
    becomeMonarch(s, 0);
    const before = s.players[0].hand.length;
    const t = settle(passUntil(s, (x) => x.active === 1, 200, true));
    expect(t.players[0].hand.length).toBe(before + 1);
  });
  it('there is only one monarch: becoming it takes it from the other player', () => {
    let s = scenario();
    becomeMonarch(s, 0);
    becomeMonarch(s, 1);
    expect(s.monarch).toBe(1);
    const before = s.players[0].hand.length;
    s = settle(passUntil(s, (x) => x.active === 1, 200, true));
    expect(s.players[0].hand.length).toBe(before); // p0 no longer draws for it
  });
  it('combat damage to the monarch steals it', () => {
    let s = scenario({ p0: { battlefield: [BEAR] } });
    becomeMonarch(s, 1);
    s = toEnd(attackWith(s, 0, [on(s, 0, BEAR)]));
    expect(s.monarch).toBe(0);
  });
  it('Palace Jailer makes you the monarch and jails a creature until an opponent takes it', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS, PLAINS], hand: ['cn2-18'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'cn2-18'));
    expect(s.monarch).toBe(0);
    expect(count(s, 1, BEAR)).toBe(0);
    becomeMonarch(s, 1);
    s = settle(s);
    expect(count(s, 1, BEAR)).toBe(1);
  });
  it('Forth Eorlingas!: combat damage this turn makes its caster the monarch', () => {
    let s = scenario({ p0: { battlefield: [BEAR] } });
    s.turnFlags['monarchOnCombatDamage:0'] = true;
    s = toEnd(attackWith(s, 0, [on(s, 0, BEAR)]));
    expect(s.monarch).toBe(0);
  });
  it('Emberwilde Captain punishes attacks on its monarch', () => {
    let s = scenario({ active: 1, p0: { battlefield: ['cmr-175'] }, p1: { battlefield: [BEAR], hand: [PLAINS, PLAINS] } });
    becomeMonarch(s, 0);
    s = toEnd(attackWith(s, 1, [on(s, 1, BEAR)]));
    expect(s.players[1].life).toBe(18);
  });
});
