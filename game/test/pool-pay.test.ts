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
  it('leaves a choice of colors to the player, unless the cost takes everything floating', () => {
    expect(pays('{2}', 'UBR')).toBeNull();
    expect(pays('{1}', 'UBB')).toBeNull();
    expect(pays('{1}{R}', 'RRG')).toBeNull();
    expect(pays('{R/G}', 'RGG')).toBeNull();
    expect(pays('{2}', 'UB')).toBe('UB');
    expect(pays('{1}{R}', 'RG')).toBe('RG');
    expect(pays('{1}', 'BB')).toBe('B');
    expect(pays('{1}{R}', 'RUC')).toBe('RC');
    expect(pays('{U/P}', 'U')).toBe('U');
  });
  it('waits when the pool is short', () => {
    expect(pays('{1}{R}', 'R')).toBeNull();
    expect(pays('{R}', 'G')).toBeNull();
  });
});
