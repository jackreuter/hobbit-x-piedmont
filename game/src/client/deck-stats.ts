import { BASICS } from '../cards';
import { getDef } from '../engine/registry';
import type { Color } from '../engine/types';

export const DECK_COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];
const zero = (): Record<Color, number> => ({ W: 0, U: 0, B: 0, R: 0, G: 0 });
// These lands search for any basic. Keep this explicit rather than guessing from rules text.
const BASIC_FETCHES = new Set(['tmc-82', 'hob-184', 'msc-240', 'hob-181']);
export function deckStats(deck: readonly string[]) {
  const pips = zero(), sources = zero(), conditional = zero();
  const details: Record<Color, string[]> = { W: [], U: [], B: [], R: [], G: [] };
  const availableBasics = DECK_COLORS.filter(c => deck.includes(BASICS[c]));
  let lands = 0;
  for (const key of deck) {
    const d = getDef(key);
    for (const match of (d.cost ?? '').matchAll(/\{([^}]+)\}/g)) {
      for (const c of DECK_COLORS) if (match[1].split('/').includes(c)) pips[c]++;
    }
    if (!d.types.includes('Land')) continue;
    lands++;
    const direct = new Set<Color>(), limited = new Set<Color>();
    for (const a of d.activated ?? []) {
      if (!a.mana) continue;
      const colors = a.mana.produce === 'any' ? DECK_COLORS : a.mana.produce;
      const restricted = !!(a.mana.restrict || a.cost.mana || a.cost.removeCounter || a.cost.sacrifice || a.cost.sacrificeSelf || a.condition);
      for (const c of DECK_COLORS) if (colors.includes(c)) (restricted ? limited : direct).add(c);
    }
    if (BASIC_FETCHES.has(key)) for (const c of availableBasics) limited.add(c);
    for (const c of DECK_COLORS) {
      if (direct.has(c)) { sources[c]++; details[c].push(d.name); }
      else if (limited.has(c)) { conditional[c]++; details[c].push(`${d.name} (conditional)`); }
    }
  }
  return { lands, nonlands: deck.length - lands, pips, sources, conditional, details };
}
