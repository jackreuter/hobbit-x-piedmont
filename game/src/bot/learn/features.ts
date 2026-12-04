// A position as numbers for the learned scoring model, from one player's point of view.
// It only reads what that player can see: their own hand, everything public, and how many cards are
// hidden (the opponent's hand, both libraries). So it works the same on the real game, on the bot's
// redacted view, and on the bot's simulations with placeholder cards.
//
// Two parts:
//  - dense: a few dozen scaled numbers (life, card counts, mana, combat totals, phase, whose turn...)
//  - cards: which cards are where, as (feature index, count) pairs. Each card in the pool has one
//    index per "slot" (my creatures, their creatures, my hand, ...), so the model learns a value for
//    every card in every place.
import { allDefs, getDef } from '../../engine/registry';
import { chars } from '../../engine/state';
import type { GameObject, GameState, PlayerId, Step } from '../../engine/types';
import { evaluate } from '../evaluate';
import { UNKNOWN } from '../sim';

const STEPS: Step[] = ['untap', 'upkeep', 'draw', 'main1', 'beginCombat', 'declareAttackers', 'declareBlockers',
  'firstStrikeDamage', 'combatDamage', 'endCombat', 'main2', 'end', 'cleanup'];

/** Where a card is, from my side. Index into the card-feature blocks. */
export const SLOTS = [
  'myCreature', 'myLand', 'myOther', 'theirCreature', 'theirLand', 'theirOther',
  'myHand', 'myGraveyard', 'theirGraveyard', 'myAttached', 'theirAttached',
] as const;
type Slot = typeof SLOTS[number];

let cardIndex: Map<string, number> | null = null;
/** Card key -> index; 0 means "unknown or new card". Sorted keys so the numbering is stable across runs. */
export function cardIndexMap(): Map<string, number> {
  if (!cardIndex) {
    const keys = allDefs().map((d) => d.key).filter((k) => k !== UNKNOWN).sort();
    cardIndex = new Map(keys.map((k, i) => [k, i + 1]));
  }
  return cardIndex;
}
export const numCards = () => cardIndexMap().size + 1;

export const DENSE_NAMES = [
  'myLife', 'theirLife', 'myLifeLow', 'theirLifeLow', 'myHand', 'theirHand', 'myLibrary', 'theirLibrary',
  'myLands', 'theirLands', 'myUntappedLands', 'theirUntappedLands', 'myCreatures', 'theirCreatures',
  'myPower', 'theirPower', 'myToughness', 'theirToughness', 'myUntappedPower', 'theirUntappedPower',
  'myFlyingPower', 'theirFlyingPower', 'theirReachOrFlyers', 'myOtherPermanents', 'theirOtherPermanents',
  'myGraveyard', 'theirGraveyard', 'myExile', 'theirExile', 'turn', 'myTurn', 'iDecide', 'stackSize', 'myStackTop',
  'attacking', 'myAttackingPower', 'theirAttackingPower', 'landPlayed', 'myCounters', 'theirCounters', 'formula',
  ...STEPS.map((s) => `step:${s}`),
] as const;
export const DENSE = DENSE_NAMES.length;

export interface Encoded {
  dense: Float32Array;
  /** Sparse card features: indices into [0, SLOTS.length * numCards()) and their counts. */
  idx: number[];
  val: number[];
}

export const cardFeatures = () => SLOTS.length * numCards();

/** Encode `s` as seen by `me`. */
export function encode(s: GameState, me: PlayerId): Encoded {
  const them = (1 - me) as PlayerId;
  const cards = cardIndexMap(), nc = numCards();
  const bag = new Map<number, number>();
  const put = (slot: Slot, o: GameObject) => {
    const ci = o.def === UNKNOWN || o.faceDown ? 0 : cards.get(o.def) ?? 0;
    const k = SLOTS.indexOf(slot) * nc + ci;
    bag.set(k, (bag.get(k) ?? 0) + 1);
  };
  const d = new Float32Array(DENSE);
  const set = (name: typeof DENSE_NAMES[number], v: number) => { d[DENSE_NAMES.indexOf(name)] = v; };
  const side = (p: PlayerId) => (p === me ? 'my' : 'their');
  const tot = { my: { lands: 0, untapped: 0, creatures: 0, power: 0, tough: 0, upower: 0, fpower: 0, other: 0, atk: 0, counters: 0 },
    their: { lands: 0, untapped: 0, creatures: 0, power: 0, tough: 0, upower: 0, fpower: 0, other: 0, atk: 0, counters: 0 } };
  let reachOrFly = 0;
  const attackers = new Set(s.combat?.attackers ?? []);
  for (const id of s.battlefield) {
    const o = s.objects[id];
    if (!o) continue;
    const t = tot[side(o.controller)];
    for (const n of Object.values(o.counters ?? {})) t.counters += n;
    if (o.attachedTo !== null && o.attachedTo !== undefined) { put(o.controller === me ? 'myAttached' : 'theirAttached', o); t.other++; continue; }
    const c = chars(s, o);
    if (c.types.includes('Creature')) {
      put(o.controller === me ? 'myCreature' : 'theirCreature', o);
      const p = Math.max(0, c.power), tg = Math.max(0, c.toughness - o.damage);
      t.creatures++; t.power += p; t.tough += tg;
      if (!o.tapped) t.upower += p;
      if (c.keywords.has('flying')) t.fpower += p;
      if (o.controller === them && (c.keywords.has('flying') || c.keywords.has('reach'))) reachOrFly++;
      if (attackers.has(id)) t.atk += p;
    } else if (c.types.includes('Land')) {
      put(o.controller === me ? 'myLand' : 'theirLand', o);
      t.lands++; if (!o.tapped) t.untapped++;
    } else {
      put(o.controller === me ? 'myOther' : 'theirOther', o);
      t.other++;
    }
  }
  for (const id of s.players[me].hand) { const o = s.objects[id]; if (o) put('myHand', o); }
  for (const id of s.players[me].graveyard) { const o = s.objects[id]; if (o) put('myGraveyard', o); }
  for (const id of s.players[them].graveyard) { const o = s.objects[id]; if (o) put('theirGraveyard', o); }

  const P = s.players[me], Q = s.players[them];
  set('myLife', P.life / 20); set('theirLife', Q.life / 20);
  set('myLifeLow', Math.max(0, 8 - P.life) / 8); set('theirLifeLow', Math.max(0, 8 - Q.life) / 8);
  set('myHand', P.hand.length / 7); set('theirHand', Q.hand.length / 7);
  set('myLibrary', P.library.length / 40); set('theirLibrary', Q.library.length / 40);
  set('myLands', tot.my.lands / 7); set('theirLands', tot.their.lands / 7);
  set('myUntappedLands', tot.my.untapped / 7); set('theirUntappedLands', tot.their.untapped / 7);
  set('myCreatures', tot.my.creatures / 5); set('theirCreatures', tot.their.creatures / 5);
  set('myPower', tot.my.power / 10); set('theirPower', tot.their.power / 10);
  set('myToughness', tot.my.tough / 10); set('theirToughness', tot.their.tough / 10);
  set('myUntappedPower', tot.my.upower / 10); set('theirUntappedPower', tot.their.upower / 10);
  set('myFlyingPower', tot.my.fpower / 10); set('theirFlyingPower', tot.their.fpower / 10);
  set('theirReachOrFlyers', reachOrFly / 3);
  set('myOtherPermanents', tot.my.other / 5); set('theirOtherPermanents', tot.their.other / 5);
  set('myGraveyard', P.graveyard.length / 20); set('theirGraveyard', Q.graveyard.length / 20);
  set('myExile', P.exile.length / 10); set('theirExile', Q.exile.length / 10);
  set('turn', Math.min(s.turn, 30) / 30); set('myTurn', s.active === me ? 1 : 0);
  set('iDecide', s.pending && 'player' in s.pending && s.pending.player === me ? 1 : 0);
  set('stackSize', s.stack.length / 3); set('myStackTop', s.stack.length && s.stack[s.stack.length - 1].controller === me ? 1 : 0);
  set('attacking', s.combat?.attackers.length ? 1 : 0);
  set('myAttackingPower', tot.my.atk / 10); set('theirAttackingPower', tot.their.atk / 10);
  set('landPlayed', s.active === me && P.landsPlayed > 0 ? 1 : 0);
  set('myCounters', tot.my.counters / 5); set('theirCounters', tot.their.counters / 5);
  // The hand-written evaluation, scaled: the model also reads it directly (see model.ts), so it starts from a
  // sane judgement and learns corrections, rather than learning everything from a few hundred games.
  set('formula', Math.max(-4, Math.min(4, evaluate(s, me) / 10)));
  d[DENSE_NAMES.indexOf(`step:${s.step}` as typeof DENSE_NAMES[number])] = 1;

  const idx = [...bag.keys()].sort((a, b) => a - b);
  return { dense: d, idx, val: idx.map((k) => bag.get(k)!) };
}

/** Name of a card feature index, for reading a trained model ("theirCreature:Bard, King of Dale"). */
export function cardFeatureName(k: number): string {
  const nc = numCards(), slot = SLOTS[Math.floor(k / nc)], ci = k % nc;
  if (!ci) return `${slot}:unknown`;
  const key = [...cardIndexMap()].find(([, i]) => i === ci)?.[0];
  return `${slot}:${key ? getDef(key).name : ci}`;
}
