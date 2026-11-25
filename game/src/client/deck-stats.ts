import '../cards';
import { getDef } from '../engine/registry';
import type { CardDef } from '../engine/def';
import type { Color } from '../engine/types';
import { BASIC_FETCHES, OTHER_MANA, TREASURE_MAKERS, TYPED_FETCHES } from './deck-source-hints';

export const DECK_COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];
const zero = (): Record<Color, number> => ({ W: 0, U: 0, B: 0, R: 0, G: 0 });
function activatedSources(d: CardDef) {
  const direct = new Set<Color>(), limited = new Map<Color, string>();
  for (const a of d.activated ?? []) {
    if (!a.mana) continue;
    const colors = a.mana.produce === 'any' ? DECK_COLORS : a.mana.produce;
    const restricted = !!(a.mana.restrict || a.cost.mana || a.cost.removeCounter || a.cost.addCounter ||
      a.cost.sacrifice || a.cost.sacrificeSelf || a.cost.discard || a.cost.discardSelf ||
      a.cost.exileSelf || a.cost.payLife || a.cost.tapPower || a.condition || a.costFor ||
      typeof a.mana.amount === 'function' || (a.zone && a.zone !== 'battlefield'));
    for (const c of colors) {
      if (c === 'C') continue;
      if (restricted) limited.set(c, a.text);
      else direct.add(c);
    }
  }
  return { direct, limited };
}

/** Potential source cards, once per card per mana type; not mana per turn or opening-hand odds. */
export function deckStats(deck: readonly string[]) {
  const pips = zero(), sources = zero(), conditional = zero();
  const details: Record<Color, string[]> = { W: [], U: [], B: [], R: [], G: [] };
  const defs = deck.map(getDef);
  let lands = 0;
  for (const d of defs) {
    for (const match of (d.cost ?? '').matchAll(/\{([^}]+)\}/g)) {
      for (const c of DECK_COLORS) if (match[1].split('/').includes(c)) pips[c]++;
    }
    if (d.types.includes('Land')) lands++;
    const { direct, limited } = activatedSources(d);
    if (TREASURE_MAKERS.has(d.key)) for (const c of DECK_COLORS) limited.set(c, 'creates Treasure');
    const extra = OTHER_MANA[d.key];
    if (extra) for (const c of extra.colors) if (c !== 'C') limited.set(c, extra.reason);
    const typed = TYPED_FETCHES[d.key];
    if (BASIC_FETCHES.has(d.key) || typed) {
      const targets = defs.filter(t => t.types.includes('Land') && (typed
        ? typed.types.some(type => t.subtypes?.includes(type)) && (!typed.basic || t.supertypes?.includes('Basic'))
        : t.supertypes?.includes('Basic')));
      for (const target of targets) {
        const mana = activatedSources(target);
        for (const c of [...mana.direct, ...mana.limited.keys()]) limited.set(c, `finds ${target.name}`);
      }
    }
    if (d.borrowsElfAbilities) for (const elf of defs.filter(t => t.subtypes?.includes('Elf') && t.key !== d.key)) {
      const mana = activatedSources(elf);
      for (const c of [...mana.direct, ...mana.limited.keys()]) limited.set(c, `borrows ${elf.name}'s ability from the graveyard`);
    }
    for (const c of DECK_COLORS) {
      if (direct.has(c)) { sources[c]++; details[c].push(d.name); }
      else if (limited.has(c)) { conditional[c]++; details[c].push(`${d.name} (${limited.get(c)})`); }
    }
  }
  return { lands, nonlands: deck.length - lands, pips, sources, conditional, details };
}
