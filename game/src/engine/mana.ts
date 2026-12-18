import type { Color, ManaType } from './types';

export interface ManaCost {
  generic: number;
  colored: Record<ManaType, number>; // C here means "specifically colorless" ({C})
  /** Hybrid symbols like {G/W}: each is paid with one mana of either color. */
  hybrid?: ManaType[][];
  /** Phyrexian symbols ({U/P}): counted in `colored`, but each may be paid with 2 life instead (cast action `phyrexian`). */
  phyrexian?: ManaType[];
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
    // Phyrexian mana ({U/P}): its color, or 2 life (the cast action says how many are paid with life).
    else if (/^[WUBRG]\/P$/.test(sym)) { out.colored[sym[0] as ManaType]++; (out.phyrexian ??= []).push(sym[0] as ManaType); }
    // Snow mana ({S}) is treated as generic for now: the engine doesn't track snow sources yet.
    else if (sym === 'S') out.generic++;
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
  const phyrexian = [...(a.phyrexian ?? []), ...(b.phyrexian ?? [])];
  return { generic: a.generic + b.generic, colored, ...(hybrid.length ? { hybrid } : {}), ...(phyrexian.length ? { phyrexian } : {}) };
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

/** Minimum unpaid cost, assigning hybrid mana before spending leftovers on generic. */
export function leftToPay(cost: ManaCost, committed: Record<ManaType, number>): ManaCost {
  const colored = { ...cost.colored };
  const available = { ...committed };
  for (const k of MANA_TYPES) {
    const used = Math.min(colored[k], available[k]);
    colored[k] -= used;
    available[k] -= used;
  }
  const symbols = cost.hybrid ?? [];
  function search(i: number, pool: Record<ManaType, number>, unpaid: ManaType[][]): ManaCost {
    if (i === symbols.length) return {
      generic: Math.max(0, cost.generic - Object.values(pool).reduce((a, b) => a + b, 0)),
      colored, ...(unpaid.length ? { hybrid: unpaid } : {}),
    };
    let best = search(i + 1, pool, [...unpaid, symbols[i]]);
    for (const k of symbols[i]) if (pool[k] > 0) {
      const candidate = search(i + 1, { ...pool, [k]: pool[k] - 1 }, unpaid);
      if (totalCost(candidate) < totalCost(best)) best = candidate;
    }
    return best;
  }
  return search(0, available, []);
}

/** Re-evaluate the full selection: a new color can reassign an earlier hybrid payment. */
export function canCommitMana(cost: ManaCost, committed: Record<ManaType, number>, k: ManaType): boolean {
  return totalCost(leftToPay(cost, { ...committed, [k]: committed[k] + 1 })) < totalCost(leftToPay(cost, committed));
}

export function costText(c: ManaCost): string {
  let out = c.generic ? `{${c.generic}}` : '';
  const phyrexian = (k: ManaType) => (c.phyrexian ?? []).filter((x) => x === k).length;
  for (const k of MANA_TYPES) out += `{${k}}`.repeat(Math.max(0, c.colored[k] - phyrexian(k))) + `{${k}/P}`.repeat(Math.min(c.colored[k], phyrexian(k)));
  for (const symbol of c.hybrid ?? []) out += `{${symbol.join('/')}}`;
  return out || '{0}';
}

/**
 * Mana from `pool` that pays all of `cost` with no choice to make, or null (the player picks it, or it can't be
 * paid). Colored symbols take their color; generic takes colorless first. Otherwise a choice of colors (a hybrid
 * symbol either color could pay, generic with more than one color left) is the player's, unless the cost takes
 * the whole pool. Phyrexian symbols are paid with mana when the pool has it.
 */
export function poolPaysExactly(cost: ManaCost, pool: Record<ManaType, number>): Record<ManaType, number> | null {
  const all = poolPays(cost, pool);
  if (!all) return null;
  const spent = MANA_TYPES.reduce((n, k) => n + all.pay[k], 0), floating = MANA_TYPES.reduce((n, k) => n + pool[k], 0);
  return all.choice && spent < floating ? null : all.pay;
}

function poolPays(cost: ManaCost, pool: Record<ManaType, number>): { pay: Record<ManaType, number>; choice: boolean } | null {
  const pay = EMPTY();
  const left = { ...pool };
  let choice = false;
  for (const k of MANA_TYPES) {
    const need = cost.colored[k];
    if (!need) continue;
    if (left[k] < need) return null;
    left[k] -= need; pay[k] += need;
  }
  for (const symbol of cost.hybrid ?? []) {
    const can = [...symbol].filter((x) => x in left && left[x as ManaType] > 0) as ManaType[];
    const k = can.sort((a, b) => left[b] - left[a])[0];
    if (!k) return null;
    if (can.length > 1) choice = true;
    left[k]--; pay[k]++;
  }
  let g = cost.generic;
  const c = Math.min(g, left.C);
  left.C -= c; pay.C += c; g -= c;
  if (g > 0 && MANA_TYPES.filter((x) => x !== 'C' && left[x] > 0).length > 1) choice = true;
  while (g > 0) {
    const k = MANA_TYPES.filter((x) => x !== 'C' && left[x] > 0).sort((a, b) => left[b] - left[a])[0];
    if (!k) return null;
    left[k]--; pay[k]++; g--;
  }
  return { pay, choice };
}
