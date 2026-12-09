import { chars, log, lostAbilities, moveObject, nameOf } from './state';
// The activated abilities a permanent has right now: its own, plus any it gained (a Food copy's Food
// ability, a land Emrakul enchanted, Thranduil borrowing Elf abilities from its controller's graveyard).
import type { ActivatedDef } from './def';
import { gainLife } from './effects';
import { getDef } from './registry';
import type { GameObject, GameState, ManaType, ObjId } from './types';

/** "{2}, {T}, Sacrifice this artifact: You gain 3 life." */
export const FOOD_ABILITY: ActivatedDef = {
  text: '{2}, {T}, Sacrifice this artifact: You gain 3 life.', cost: { mana: '{2}', tap: true, sacrificeSelf: true },
  resolve: (c) => gainLife(c.s, c.controller, 3),
};
/** Emrakul's land: "{T}: Add {C}{C}." */
export const CC_ABILITY: ActivatedDef = { text: '{T}: Add {C}{C}.', cost: { tap: true }, mana: { produce: ['C'], fixed: { C: 2 } } };

/** A basic land type's intrinsic mana ability ("{T}: Add {B}." for a Swamp), for lands that gained the type (Urborg). */
const BASIC_TYPES: Record<string, ManaType> = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };
const BASIC_ABILITY = Object.fromEntries(Object.entries(BASIC_TYPES).map(([t, k]) => [k, { text: `{T}: Add {${k}}. (${t})`, cost: { tap: true }, mana: { produce: [k] } } as ActivatedDef])) as Record<ManaType, ActivatedDef>;

/** Improvise: an untapped artifact helps pay for an improvise spell its controller holds ({C}, spendable only on that). */
export const IMPROVISE_ABILITY: ActivatedDef = { text: '{T}: Add {C}. (Improvise: spend this only to cast a spell with improvise.)', cost: { tap: true }, mana: { produce: ['C'], restrict: 'improvise' }, tapIgnoresSickness: true };
/** Waterbend: while you control a permanent with a waterbend ability, your artifacts and creatures can tap to help pay it. */
export const WATERBEND_ABILITY: ActivatedDef = { text: '{T}: Add {C}. (Waterbend: spend this only on a waterbend cost.)', cost: { tap: true }, mana: { produce: ['C'], restrict: 'waterbend' }, tapIgnoresSickness: true };

/** Companion: "you may put it into your hand from outside the game for {3} as a sorcery" (a special action). */
export const COMPANION_ABILITY: ActivatedDef = {
  text: 'Companion — {3}: Put this card into your hand. Activate only as a sorcery.', zone: 'companion', sorcery: true, cost: { mana: '{3}' },
  special: (s, p, _extra, id) => {
    if (s.objects[id]?.zone !== 'companion') return;
    log(s, `${s.players[p].name} puts their companion ${nameOf(s, id)} into their hand`);
    moveObject(s, id, 'hand');
  },
};

/** Where an ability comes from, so it resolves as it was even if the source changes meanwhile. */
export type AbilityRef = { def: string; index: number } | { special: 'food' | 'cc' | 'improvise' | 'companion' | 'waterbend' } | { granted: string; index: number } | { basic: ManaType };

export function abilityByRef(ref: AbilityRef): ActivatedDef | undefined {
  if ('special' in ref) return ref.special === 'food' ? FOOD_ABILITY : ref.special === 'improvise' ? IMPROVISE_ABILITY : ref.special === 'waterbend' ? WATERBEND_ABILITY : ref.special === 'companion' ? COMPANION_ABILITY : CC_ABILITY;
  if ('granted' in ref) return getDef(ref.granted).grantsActivated?.abilities[ref.index];
  if ('basic' in ref) return BASIC_ABILITY[ref.basic];
  return getDef(ref.def).activated?.[ref.index];
}

/** Every activated ability o has, in a stable order (its printed ones first). */
export function activatedOf(s: GameState, o: GameObject): { ab: ActivatedDef; ref: AbilityRef }[] {
  const d = getDef(o.faceDown ? 'token-manifest' : o.def);
  const out: { ab: ActivatedDef; ref: AbilityRef }[] = (d.activated ?? []).map((ab, index) => ({ ab, ref: { def: o.def, index } }));
  if (o.zone === 'companion' && d.companion) out.push({ ab: COMPANION_ABILITY, ref: { special: 'companion' } });
  if (o.zone !== 'battlefield') return out;
  for (const id of s.battlefield) {
    const x = s.objects[id];
    const lock = getDef(x.def).locksActivations;
    if (lock && lock(s, x, o) && !lostAbilities(s, x)) return [];
  }
  // Improvise: while its controller has an improvise spell in hand, an artifact can tap to help pay for it.
  // (A player's view lacks the opponent's hand: their cards are missing from `objects`.)
  if (s.players[o.controller].hand.some((id) => s.objects[id] && getDef(s.objects[id].def).improvise) && chars(s, o).types.includes('Artifact')) out.push({ ab: IMPROVISE_ABILITY, ref: { special: 'improvise' } });
  // Waterbend: while its controller controls a permanent with a waterbend ability, an artifact or creature can help pay.
  if (chars(s, o).types.some((t) => t === 'Artifact' || t === 'Creature') && s.battlefield.some((id) => s.objects[id].controller === o.controller && getDef(s.objects[id].def).activated?.some((ab) => ab.waterbend))) out.push({ ab: WATERBEND_ABILITY, ref: { special: 'waterbend' } });
  // Basic land types it has but wasn't printed with give it their mana abilities (Urborg, Multiversal Passage).
  const printed = d.subtypes ?? [];
  const c = chars(s, o);
  if (c.types.includes('Land')) for (const t of c.subtypes) if (BASIC_TYPES[t] && !printed.includes(t)) out.push({ ab: BASIC_ABILITY[BASIC_TYPES[t]], ref: { basic: BASIC_TYPES[t] } });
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

/** The colors a mana ability can make right now (`produce`, narrowed by `colors`: Chrome Mox, Squandered Resources). */
export function manaColorsOf(s: GameState, ab: ActivatedDef, self: GameObject, sacrificed: ObjId[] = []): ManaType[] {
  if (!ab.mana) return [];
  const base: ManaType[] = ab.mana.produce === 'any' ? ['W', 'U', 'B', 'R', 'G'] : ab.mana.produce;
  if (!ab.mana.colors) return base;
  const allowed = ab.mana.colors(s, self, sacrificed);
  return base.filter((k) => allowed.includes(k));
}
