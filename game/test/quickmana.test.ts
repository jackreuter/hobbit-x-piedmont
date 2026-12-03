import { describe, expect, it } from 'vitest';
import { BASICS } from '../src/cards';
import { quickMana } from '../src/client/logic';
import type { GameState, ObjId } from '../src/engine/types';
import { scenario } from './helpers';

// Clicking a land taps it for its plain mana ability (quickMana), unless another of its abilities could be
// used right now: then the click opens the card so the player can choose.
const on = (s: GameState, def: string): ObjId => Object.values(s.objects).find((o) => o.def === def && o.zone === 'battlefield')!.id;

describe('quickMana: clicking a land', () => {
  it('taps a basic land straight away', () => {
    const s = scenario({ p0: { battlefield: [BASICS.R] } });
    expect(quickMana(s, 0, on(s, BASICS.R))).not.toBeNull();
  });

  it("opens Daily Bugle Building when its other abilities can be paid for", () => {
    const s = scenario({ p0: { battlefield: ['spm-179', BASICS.R, 'hob-165'] } }); // + a Mountain and Thorin
    expect(quickMana(s, 0, on(s, 'spm-179'))).toBeNull();
  });

  it('just taps Daily Bugle Building for {C} when nothing else on it is usable', () => {
    const s = scenario({ p0: { battlefield: ['spm-179'] } }); // no mana for {1}, no legendary creature
    expect(quickMana(s, 0, on(s, 'spm-179'))).not.toBeNull();
  });

  it("taps Iron Hills for mana when its sacrifice ability can't be paid for", () => {
    const s = scenario({ p0: { battlefield: ['hob-185', BASICS.R] } });
    expect(quickMana(s, 0, on(s, 'hob-185'))).not.toBeNull();
  });
});
