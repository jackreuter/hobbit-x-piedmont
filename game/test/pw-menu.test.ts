// Clicking a planeswalker offers only the loyalty abilities that could be used now.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { getDef } from '../src/engine/registry';
import type { GameState } from '../src/engine/types';
import { menuFor, menuItemOk } from '../src/client/logic';
import { activate, on, settle } from './cardkit';
import { scenario, tgt } from './helpers';

const WRENN = 'mh1-217', BEAR = 'hob-133';

function withWalkers(opts: Parameters<typeof scenario>[0]): GameState {
  const s = scenario(opts);
  for (const id of s.battlefield) {
    const d = getDef(s.objects[id].def);
    if (d.types.includes('Planeswalker')) s.objects[id].counters.loyalty = (d as { loyalty?: number }).loyalty ?? Number(d.entersWithCounters?.loyalty ?? 0);
  }
  return s;
}
const usable = (s: GameState) => menuFor(s, 0, on(s, 0, WRENN)).filter((m) => m.group === 'ability' && menuItemOk(s, 0, m)).length;

describe('planeswalker menu', () => {
  it('leaves out abilities it lacks the loyalty for, and all of them once one was used this turn', () => {
    let s = withWalkers({ p0: { battlefield: [WRENN] }, p1: { battlefield: [BEAR] } });
    const all = menuFor(s, 0, on(s, 0, WRENN)).filter((m) => m.group === 'ability').length;
    expect(usable(s)).toBeGreaterThan(0);
    expect(usable(s)).toBeLessThan(all); // the ultimate costs more loyalty than Wrenn has
    s = settle(activate(s, 0, WRENN, 1, { targets: [[tgt(on(s, 1, BEAR))]] }));
    expect(usable(s)).toBe(0);
  });
});
