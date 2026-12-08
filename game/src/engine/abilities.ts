import { chars, lostAbilities } from './state';
// The activated abilities a permanent has right now: its own, plus any it gained (a Food copy's Food
// ability, a land Emrakul enchanted, Thranduil borrowing Elf abilities from its controller's graveyard).
import type { ActivatedDef } from './def';
import { gainLife } from './effects';
import { getDef } from './registry';
import type { GameObject, GameState } from './types';

/** "{2}, {T}, Sacrifice this artifact: You gain 3 life." */
export const FOOD_ABILITY: ActivatedDef = {
  text: '{2}, {T}, Sacrifice this artifact: You gain 3 life.', cost: { mana: '{2}', tap: true, sacrificeSelf: true },
  resolve: (c) => gainLife(c.s, c.controller, 3),
};
/** Emrakul's land: "{T}: Add {C}{C}." */
export const CC_ABILITY: ActivatedDef = { text: '{T}: Add {C}{C}.', cost: { tap: true }, mana: { produce: ['C'], fixed: { C: 2 } } };

/** Where an ability comes from, so it resolves as it was even if the source changes meanwhile. */
export type AbilityRef = { def: string; index: number } | { special: 'food' | 'cc' } | { granted: string; index: number };

export function abilityByRef(ref: AbilityRef): ActivatedDef | undefined {
  if ('special' in ref) return ref.special === 'food' ? FOOD_ABILITY : CC_ABILITY;
  if ('granted' in ref) return getDef(ref.granted).grantsActivated?.abilities[ref.index];
  return getDef(ref.def).activated?.[ref.index];
}

/** Every activated ability o has, in a stable order (its printed ones first). */
export function activatedOf(s: GameState, o: GameObject): { ab: ActivatedDef; ref: AbilityRef }[] {
  const d = getDef(o.faceDown ? 'token-manifest' : o.def);
  const out: { ab: ActivatedDef; ref: AbilityRef }[] = (d.activated ?? []).map((ab, index) => ({ ab, ref: { def: o.def, index } }));
  if (o.zone !== 'battlefield') return out;
  for (const id of s.battlefield) {
    const x = s.objects[id];
    const lock = getDef(x.def).locksActivations;
    if (lock && lock(s, x, o) && !lostAbilities(s, x)) return [];
  }
  // Abilities other permanents give it ("Planeswalkers you control have ..."), after its own.
  for (const id of s.battlefield) {
    const x = s.objects[id];
    const g = getDef(x.def).grantsActivated;
    if (g && g.to(s, x, o) && !lostAbilities(s, x)) g.abilities.forEach((ab, index) => out.push({ ab, ref: { granted: x.def, index } }));
  }
  if (o.memory?.food) out.push({ ab: FOOD_ABILITY, ref: { special: 'food' } });
  const em = o.memory?.grantCC;
  if (em !== undefined && s.objects[Number(em)]?.zone === 'exile') out.push({ ab: CC_ABILITY, ref: { special: 'cc' } });
  if (d.borrowsElfAbilities) {
    for (const id of s.players[o.controller].graveyard) {
      const g = getDef(s.objects[id].def);
      if (!chars(s, s.objects[id]).subtypes.includes('Elf')) continue;
      (g.activated ?? []).forEach((ab, index) => { out.push({ ab, ref: { def: g.key, index } }); });
    }
  }
  return out;
}
