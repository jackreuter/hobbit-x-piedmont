// The vintage cube (src/cubes/vintage.json, snapshotted from CubeCobra by scripts/vintage_cube.py).
//
// Implemented vintage cards live in batch files next to this one, which register themselves like the
// Hobbit batches do (import them in src/cards/index.ts before registerVintage() runs). Every cube card
// that still has no definition afterwards gets a manual one: its cost, types and stats come from the
// data, simple mana abilities work, and players do the rest of its text by hand with manual overrides.
// CARD_SUPPORT.md (npm run support) lists where each card stands.
import type { ActivatedDef, CardDef } from '../../engine/def';
import { addMana } from '../../engine/effects';
import { hasDef, register } from '../../engine/registry';
import type { ManaType } from '../../engine/types';
import cube from '../../cubes/vintage.json';
import { card, DATA } from '../lib';

/** Every card in the vintage cube, as engine keys, in CubeCobra's order. */
export const VINTAGE_KEYS: readonly string[] = cube.cards.map((c) => c.key);
export const VINTAGE_NAME: string = cube.name;

const SYM = /\{([WUBRGC])\}/g;
const symbols = (s: string) => [...s.matchAll(SYM)].map((m) => m[1] as ManaType);
const NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };

/**
 * Mana abilities a manual card can still use, read from its text: "{T}: Add {G}.", "{T}: Add {B} or {R}.",
 * "{T}: Add {C}{C}.", "{T}: Add one mana of any color.", "{T}, Pay 1 life: Add {G} or {W}." and
 * "{T}, Sacrifice this artifact: Add three mana of any one color." Anything with other costs or conditions
 * is left to the players.
 */
export function simpleManaAbilities(text: string): ActivatedDef[] {
  const out: ActivatedDef[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim().replace(/^\((.*)\)$/, '$1');
    const m = /^\{T\}(, Pay (\d+) life)?(, Sacrifice this (?:artifact|creature|land))?: Add (.+?)\.$/.exec(line);
    if (!m) continue;
    const cost = { tap: true, ...(m[2] ? { payLife: Number(m[2]) } : {}), ...(m[3] ? { sacrificeSelf: true } : {}) };
    const what = m[4];
    const any = /^(one|two|three|four|five) mana of any (?:one )?color$/.exec(what);
    if (any) { out.push({ text: line, cost, mana: { produce: 'any', amount: NUMBERS[any[1]] } }); continue; }
    if (/^(\{[WUBRGC]\})+$/.test(what)) {
      const syms = symbols(what);
      if (syms.length === 1) { out.push({ text: line, cost, mana: { produce: syms } }); continue; }
      const fixed: Partial<Record<ManaType, number>> = {};
      for (const k of syms) fixed[k] = (fixed[k] ?? 0) + 1;
      out.push({ text: line, cost, mana: { produce: [...new Set(syms)], fixed } });
      continue;
    }
    if (/^\{[WUBRGC]\}(, \{[WUBRGC]\})*,? or \{[WUBRGC]\}$/.test(what)) out.push({ text: line, cost, mana: { produce: symbols(what) } });
  }
  return out;
}

/**
 * A manual planeswalker's loyalty abilities ("+1: ...", "−2: ..."): the engine pays the loyalty and enforces the
 * timing and once-a-turn rule; the ability resolves doing nothing, and players carry out its text by hand.
 */
export function manualLoyaltyAbilities(text: string): ActivatedDef[] {
  const out: ActivatedDef[] = [];
  for (const line of text.split('\n')) {
    const m = /^([+−-]?)(\d+): (.+)$/.exec(line.trim());
    if (!m) continue;
    const n = Number(m[2]) * (m[1] === '+' ? 1 : m[1] ? -1 : 1);
    out.push({ text: `${line.trim()} (do this by hand)`, cost: { loyalty: m[1] === '' ? 0 : n }, resolve: () => {} });
  }
  return out;
}

/** "Add {B}{B}{B}." on an instant or sorcery (Dark Ritual): the spell adds the mana when it resolves. */
function ritual(text: string): CardDef['spell'] | undefined {
  const m = /^Add ((?:\{[WUBRGC]\})+)\.$/.exec(text.trim());
  if (!m) return undefined;
  const syms = symbols(m[1]);
  return { resolve: (c) => { for (const k of syms) addMana(c.s, c.controller, k); } };
}

/**
 * The name CubeCobra (and its deck exports) use, where Scryfall's differs: Universes Beyond reprints under
 * another name (om1) and "prepare" cards, which Scryfall names after both halves.
 */
const CUBE_NAMES = new Map(cube.cards.map((c) => [c.key, c.name]));

/**
 * A vintage card definition: its data, the cube's name for it, and the simple mana abilities its text has
 * (first, so ability numbers start with them), then the behaviour's own abilities.
 */
export function vintageCard(key: string, behaviour: Parameters<typeof card>[1] = {}): CardDef {
  const d = DATA[key];
  const activated = [...simpleManaAbilities(d.text), ...(behaviour.activated ?? [])];
  return card(key, { name: CUBE_NAMES.get(key) ?? d.name, ...behaviour, ...(activated.length ? { activated } : {}) });
}

/** A card the engine doesn't automate yet: data, simple mana, starting loyalty; the rest is by hand. */
export function manualCard(key: string): CardDef {
  const d = DATA[key];
  const activated = [...simpleManaAbilities(d.text), ...(d.types.includes('Planeswalker') ? manualLoyaltyAbilities(d.text) : [])];
  const instantOrSorcery = d.types.includes('Instant') || d.types.includes('Sorcery');
  const spell = instantOrSorcery ? ritual(d.text) : undefined;
  return card(key, {
    name: CUBE_NAMES.get(key) ?? d.name,
    manual: true,
    ...(activated.length ? { activated } : {}),
    ...(spell ? { spell } : {}),
  });
}

/** Register a manual definition for every vintage card that doesn't have a real one. */
export function registerVintage(): void {
  for (const key of new Set(VINTAGE_KEYS)) if (!hasDef(key)) register(manualCard(key));
}
