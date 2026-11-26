import type { CardDef, Ctx, TriggerDef, TargetSpec } from './def';
import type { Color } from './types';

const defs = new Map<string, CardDef>();

/** Sagas: turn each chapter into a trigger on lore counters being added. */
function expandSaga(c: CardDef): CardDef {
  if (!c.saga) return c;
  const chapters: TriggerDef[] = c.saga.map((ch) => ({
    text: `Chapter ${ch.at.join(', ')}: ${ch.text}`,
    targets: ch.targets,
    resolve: ch.resolve,
    on: (_s, e, self) => e.kind === 'counters' && e.obj === self.id && e.counter === 'lore'
      && ch.at.some((n) => n > e.before && n <= e.before + e.amount),
  }));
  return { ...c, triggers: [...(c.triggers ?? []), ...chapters] };
}

export function register(...cards: CardDef[]): void {
  for (const c of cards) {
    if (defs.has(c.key)) throw new Error(`duplicate card def ${c.key}`);
    defs.set(c.key, expandSaga(c));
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

export function sagaFinal(d: CardDef): number {
  return d.saga ? Math.max(...d.saga.flatMap((c) => c.at)) : 0;
}

export function defColors(d: CardDef): Color[] {
  if (d.colors) return d.colors;
  const out: Color[] = [];
  for (const c of ['W', 'U', 'B', 'R', 'G'] as Color[]) if (d.cost?.includes(c)) out.push(c);
  return out;
}

// Engine-defined abilities: ward, delayed triggers and similar.
export interface SpecialDef {
  targets?: (data: Record<string, unknown>) => TargetSpec[];
  text: (data: Record<string, unknown>) => string;
  resolve: (ctx: Ctx, data: Record<string, unknown>) => void;
}
const specials = new Map<string, SpecialDef>();
export function registerSpecial(name: string, d: SpecialDef): void {
  specials.set(name, d);
}
export function getSpecial(name: string): SpecialDef {
  const d = specials.get(name);
  if (!d) throw new Error(`unknown special ${name}`);
  return d;
}
