import type { CardDef } from './def';
import type { Color } from './types';

const defs = new Map<string, CardDef>();

export function register(...cards: CardDef[]): void {
  for (const c of cards) {
    if (defs.has(c.key)) throw new Error(`duplicate card def ${c.key}`);
    defs.set(c.key, c);
  }
}

export function getDef(key: string): CardDef {
  const d = defs.get(key);
  if (!d) throw new Error(`unknown card ${key}`);
  return d;
}

export function hasDef(key: string): boolean {
  return defs.has(key);
}

export function allDefs(): CardDef[] {
  return [...defs.values()];
}

export function defColors(d: CardDef): Color[] {
  if (d.colors) return d.colors;
  const out: Color[] = [];
  for (const c of ['W', 'U', 'B', 'R', 'G'] as Color[]) if (d.cost?.includes(c)) out.push(c);
  return out;
}
