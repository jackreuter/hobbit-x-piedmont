import type { Color, ManaType } from './types';

export interface ManaCost {
  generic: number;
  colored: Record<ManaType, number>; // C here means "specifically colorless" ({C})
  /** Hybrid symbols like {G/W}: each is paid with one mana of either color. */
  hybrid?: ManaType[][];
}

const EMPTY = (): Record<ManaType, number> => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
const emptyPoolOf = EMPTY;
export const emptyPool = EMPTY;

export function parseCost(cost: string | undefined): ManaCost {
  const out: ManaCost = { generic: 0, colored: EMPTY() };
  if (!cost) return out;
  for (const m of cost.matchAll(/\{([^}]+)\}/g)) {
    const sym = m[1];
    if (/^\d+$/.test(sym)) out.generic += Number(sym);
    else if ('WUBRGC'.includes(sym) && sym.length === 1) out.colored[sym as ManaType]++;
    else if (/^[WUBRG]\/[WUBRG]$/.test(sym)) (out.hybrid ??= []).push(sym.split('/') as ManaType[]);
    else if (sym === 'X') continue; // X is chosen on casting (see xCount)
    else throw new Error(`unsupported mana symbol {${sym}}`);
  }
  return out;
}

export function manaValue(cost: string | undefined): number {
  const c = parseCost(cost);
  return c.generic + Object.values(c.colored).reduce((a, b) => a + b, 0) + (c.hybrid?.length ?? 0);
}

/** How many {X} a cost has. */
export function xCount(cost: string | undefined): number {
  return (cost ?? '').match(/\{X\}/g)?.length ?? 0;
}

export function addCosts(a: ManaCost, b: ManaCost): ManaCost {
  const colored = EMPTY();
  for (const k of Object.keys(colored) as ManaType[]) colored[k] = a.colored[k] + b.colored[k];
  const hybrid = [...(a.hybrid ?? []), ...(b.hybrid ?? [])];
  return { generic: a.generic + b.generic, colored, ...(hybrid.length ? { hybrid } : {}) };
}

export function totalCost(c: ManaCost): number {
  return c.generic + Object.values(c.colored).reduce((a, b) => a + b, 0) + (c.hybrid?.length ?? 0);
}

/**
 * Try to pay `cost` from a fixed multiset of mana. Returns the leftover mana, or null if it
 * can't be paid. Colored requirements are exact, generic takes anything (colorless first).
 */
export function payFrom(mana: Record<ManaType, number>, cost: ManaCost): Record<ManaType, number> | null {
  const left = { ...mana };
  for (const k of Object.keys(cost.colored) as ManaType[]) {
    if (left[k] < cost.colored[k]) return null;
    left[k] -= cost.colored[k];
  }
  // Hybrid symbols: try each way of paying them (there are only ever a few).
  if (cost.hybrid?.length) {
    const [first, ...rest] = cost.hybrid;
    for (const k of first) {
      if (left[k] <= 0) continue;
      const r = payFrom({ ...left, [k]: left[k] - 1 }, { generic: cost.generic, colored: emptyPoolOf(), hybrid: rest });
      if (r) return r;
    }
    return null;
  }
  let g = cost.generic;
  for (const k of ['C', 'W', 'U', 'B', 'R', 'G'] as ManaType[]) {
    const take = Math.min(g, left[k]);
    left[k] -= take;
    g -= take;
  }
  return g > 0 ? null : left;
}

export const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];
export const MANA_TYPES: ManaType[] = ['W', 'U', 'B', 'R', 'G', 'C'];
