import { describe, it, expect } from 'vitest';
import '../src/cards';
import { allDefs } from '../src/engine/registry';
import { emptyPool, parseCost, payFrom, leftToPay, canCommitMana, costText, totalCost, MANA_TYPES } from '../src/engine/mana';
import { payMana } from '../src/engine/engine';
import { scenario, act } from './helpers';

describe('manual mana payment', () => {
  it.each(['R', 'G'] as const)('casts Spider Manifestation with generic plus %s', (color) => {
    let s = scenario({ p0: { hand: ['spm-148'] } });
    s.autoPay = false;
    const cost = parseCost('{1}{R/G}');
    const pay = { ...emptyPool(), C: 1, [color]: 1 };
    expect(costText(leftToPay(cost, { ...emptyPool(), C: 1 }))).toBe('{R/G}');
    expect(canCommitMana(cost, { ...emptyPool(), C: 1 }, color)).toBe(true);
    expect(totalCost(leftToPay(cost, pay))).toBe(0);
    s.players[0].manaPool = pay;
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0], pay });
    expect(s.stack.length).toBe(1);
    expect(s.players[0].manaPool).toEqual(emptyPool());
  });

  it('rejects insufficient or wrong-color mana for Spider', () => {
    const cost = parseCost('{1}{R/G}');
    for (const pool of [{ ...emptyPool(), R: 1 }, { ...emptyPool(), U: 2 }]) {
      expect(totalCost(leftToPay(cost, pool))).toBe(1);
      expect(payFrom(pool, cost)).toBeNull();
    }
  });

  it('reassigns overlapping hybrid payments when a later color arrives', () => {
    const cost = parseCost('{R/G}{G/W}');
    expect(canCommitMana(cost, { ...emptyPool(), G: 1 }, 'R')).toBe(true);

  });

  it('matches the engine for every printed cost with all single/two-color pools', () => {
    for (const d of allDefs()) {
      for (const text of [d.cost, d.adventure?.cost].filter((x): x is string => !!x)) {
        const cost = parseCost(text);
        expect(parseCost(costText(cost))).toEqual(cost);
        for (const a of MANA_TYPES) for (const b of MANA_TYPES) {
          for (let n = 0; n <= totalCost(cost); n++) {
            const pool = emptyPool();
            pool[a] += n; pool[b] += totalCost(cost) - n;
            expect(totalCost(leftToPay(cost, pool)) === 0, `${d.name}: ${text} ${JSON.stringify(pool)}`).toBe(payFrom(pool, cost) !== null);
          }
        }
      }
    }
  });

  it('auto-payment considers hybrid colors on flexible sources', () => {
    const s = scenario({ p0: { battlefield: ['spm-102'] } }); // Guy in the Chair: any color
    expect(payMana(s, 0, parseCost('{R/G}'))).toBe(true);
  });
});
