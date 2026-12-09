import { describe, expect, it } from 'vitest';
import { parseCost, poolPaysExactly } from '../src/engine/mana';

const pool = (s: string) => {
  const p = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  for (const ch of s) p[ch as keyof typeof p]++;
  return p;
};
const pays = (cost: string, p: string) => {
  const r = poolPaysExactly(parseCost(cost), pool(p));
  return r && Object.entries(r).filter(([, n]) => n).map(([k, n]) => k.repeat(n)).join('');
};

describe('spending floating mana without clicking', () => {
  it('pays colored symbols with their color, generic with colorless first', () => {
    expect(pays('{1}{R}', 'RC')).toBe('RC');
    expect(pays('{1}{R}', 'RCC')).toBe('RC');
    expect(pays('{2}', 'CCU')).toBe('C'.repeat(2));
  });
  it('uses a single remaining color, or everything when all of it is needed', () => {
    expect(pays('{2}{R}', 'RUU')).toBe('UUR');
    expect(pays('{2}', 'UB')).toBe('UB');
  });
  it('waits for the player when it is their choice, or the pool is short', () => {
    expect(pays('{1}', 'UB')).toBeNull();
    expect(pays('{1}{R}', 'R')).toBeNull();
    expect(pays('{R/G}', 'RG')).toBeNull();
    expect(pays('{R/G}', 'G')).toBe('G');
    expect(pays('{U/P}', 'U')).toBeNull();
  });
});
