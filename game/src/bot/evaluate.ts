// How good a position is for one player: a hand-tuned weighted sum. Higher is better for `me`.
// The weights are plain numbers so they can be tuned in the arena (and later replaced by a learned value).
import { getDef } from '../engine/registry';
import { manaValue } from '../engine/mana';
import { chars, withCharsCache } from '../engine/state';
import type { GameObject, GameState, PlayerId } from '../engine/types';
import { UNKNOWN } from './sim';

export const WEIGHTS = {
  win: 10000,
  /** Each point of life, and extra for each point below `lowLife` (being low is worse than linear). */
  life: 1,
  lowLife: 8,
  lowLifeExtra: 1,
  creatureBase: 1.5,
  power: 1,
  toughness: 0.6,
  flying: 0.5,          // per point of power
  deathtouch: 1.5,
  lifelink: 0.4,        // per point of power
  firstStrike: 0.5,
  trample: 0.3,
  vigilance: 0.3,
  indestructible: 2,
  hexproof: 1,
  menace: 0.4,
  cantBlock: -0.8,      // defender etc. would be negative attack value; tapped is neutral
  /** Can't attack because of an effect (not defender): like defender. */
  cantAttack: -0.8,
  /** Share of its combat value (power, toughness, combat keywords) a creature keeps when it can't attack
   * or block, or stays tapped: 0, so pumping or equipping it gains nothing. */
  offCombat: 0,
  /** Each activated (non-mana) or triggered ability a creature still has; losing all abilities costs this. */
  ability: 0.5,
  /** Noncreature, nonland permanents (artifacts, enchantments, equipment...): base plus a share of mana value. */
  permanentBase: 1,
  permanentPerMana: 0.5,
  /** A planeswalker: base plus each loyalty counter (an ability a turn, and the damage it soaks). */
  planeswalker: 3,
  loyalty: 0.8,
  land: 1,
  landsWanted: 7,
  extraLand: 0.35,     // more than landInHand: past landsWanted, a land still belongs on the battlefield (landfall, big spells)
  /** Cards in hand: spells, lands (worth less in hand than on the battlefield), and cards we can't see. */
  card: 1,
  landInHand: 0.3,
  /** Your library running out. */
  emptyLibrary: -50,
};
export type Weights = typeof WEIGHTS;

const has = (kw: Set<string>, k: string) => kw.has(k);

export function creatureValue(s: GameState, o: GameObject, w: Weights = WEIGHTS): number {
  const c = chars(s, o);
  const p = Math.max(0, c.power), t = Math.max(0, c.toughness - o.damage);
  const kw = c.keywords as Set<string>;
  const abilities = !c.noAbilities && o.def !== UNKNOWN
    ? w.ability * ((getDef(o.def).activated ?? []).filter((a) => !a.mana).length + (getDef(o.def).triggers ?? []).length) : 0;
  const out = (c.cantAttack && c.cantBlock) || (c.noUntap && o.tapped);
  if (out && !w.offCombat) return w.creatureBase + abilities;
  let v = w.power * p + w.toughness * t;
  if (has(kw, 'flying')) v += w.flying * p;
  if (has(kw, 'deathtouch')) v += w.deathtouch;
  if (has(kw, 'lifelink')) v += w.lifelink * p;
  if (has(kw, 'first strike') || has(kw, 'double strike')) v += w.firstStrike + (has(kw, 'double strike') ? p : 0);
  if (has(kw, 'trample')) v += w.trample;
  if (has(kw, 'vigilance')) v += w.vigilance;
  if (has(kw, 'indestructible')) v += w.indestructible;
  if (has(kw, 'hexproof')) v += w.hexproof;
  if (has(kw, 'menace')) v += w.menace;
  // Can't attack (defender, or an effect like "can't attack"): only good for blocking.
  if (has(kw, 'defender')) v += w.cantBlock;
  else if (c.cantAttack) v += w.cantAttack;
  // Out of combat for good (can't attack or block, or stuck tapped): its combat value counts for little.
  return w.creatureBase + (out ? w.offCombat * v : v) + abilities;
}

/** The value of one side of the board for `p` (positive numbers). */
function sideValue(s: GameState, p: PlayerId, w: Weights): number {
  const pl = s.players[p];
  let v = 0;
  if (pl.life <= 0) return -w.win;
  v += w.life * pl.life + w.lowLifeExtra * Math.max(0, w.lowLife - Math.max(0, pl.life)) * -1;
  let lands = 0;
  for (const id of s.battlefield) {
    const o = s.objects[id];
    if (!o || o.controller !== p) continue;
    const c = chars(s, o);
    if (c.types.includes('Planeswalker')) v += w.planeswalker + w.loyalty * (o.counters.loyalty ?? 0);
    if (c.types.includes('Creature')) v += creatureValue(s, o, w);
    else if (c.types.includes('Planeswalker')) continue;
    else if (c.types.includes('Land')) lands++;
    // An attached Aura is worth what it does to its host, which the host's value already shows
    // (a Fresh Start on my own creature is a loss, not a new permanent of mine).
    else if (c.subtypes.includes('Aura') && o.attachedTo !== null) continue;
    else v += w.permanentBase + w.permanentPerMana * manaValue(o.def === UNKNOWN ? undefined : getDef(o.def).cost);
  }
  v += w.land * Math.min(lands, w.landsWanted) + w.extraLand * Math.max(0, lands - w.landsWanted);
  for (const id of pl.hand) {
    const o = s.objects[id];
    v += o && o.def !== UNKNOWN && getDef(o.def).types.includes('Land') ? w.landInHand : w.card;
  }
  if (!pl.library.length) v += w.emptyLibrary;
  return v;
}

/** Score of the position for `me`: my side minus theirs; a won or lost game dominates. */
export function evaluate(s: GameState, me: PlayerId, w: Weights = WEIGHTS): number {
  if (s.over) return s.winner === me ? w.win : s.winner === null ? 0 : -w.win;
  const opp = (1 - me) as PlayerId;
  return withCharsCache(s, () => sideValue(s, me, w) - sideValue(s, opp, w));
}
