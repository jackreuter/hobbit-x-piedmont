// How good a position is for one player, for the "expert" bot. Compared with evaluate.ts it counts mana from any
// permanent (Moxen, Sol Ring, Lotus), tells good cards from bad ones by their draft rating, knows when a card is
// castable, and looks at what each side threatens to do in its next attack.
// Roughly, 1 point is a point of life.
import { eloOf } from '../draft';
import { activatedOf } from '../engine/abilities';
import type { ActivatedDef, CardDef } from '../engine/def';
import { canBlock, manaAmount } from '../engine/engine';
import { manaValue } from '../engine/mana';
import { getDef } from '../engine/registry';
import { chars, withCharsCache } from '../engine/state';
import type { GameObject, GameState, ObjId, PlayerId } from '../engine/types';
import { creatureValue } from './evaluate';
import { UNKNOWN } from './sim';

export const WIN = 10000;
/** What the nth mana source is worth (the last number is for every one after it). */
const MANA = [2.6, 2.6, 2.4, 2, 1.6, 1.1, 0.5];
/** What the nth land (counting those in play) is worth while it's still in hand: always less than in play. */
const LAND_IN_HAND = [1.9, 1.9, 1.6, 1.2, 0.8, 0.5, 0.25];
const nth = (table: number[], i: number) => table[Math.min(i, table.length - 1)];
const sum = (table: number[], from: number, n: number) => { let v = 0; for (let i = from; i < from + n; i++) v += nth(table, i); return v; };

const isLandDef = (d: CardDef) => d.types.includes('Land');
/** A mana ability that can be used again every turn (Mox, Sol Ring), or once (Black Lotus). */
const manaAbility = (d: CardDef, once: boolean): ActivatedDef | undefined =>
  (d.activated ?? []).find((a) => a.mana && !a.cost.mana && !!(a.cost.sacrificeSelf) === once);
const amountOf = (a: ActivatedDef) => Object.values(a.mana?.fixed ?? {}).reduce((x, y) => x + (y ?? 0), 0) || (typeof a.mana?.amount === 'number' ? a.mana.amount : 1);
/** A cheap noncreature card that makes mana: it's worth what a land is. */
export const isManaRock = (d: CardDef) => !isLandDef(d) && !d.types.includes('Creature') && manaValue(d.cost) <= 2 && !!(manaAbility(d, false) ?? manaAbility(d, true));

/** How good a card is by its rating: 0.7 (filler) to 1.5 (the best in the cube). */
export function quality(key: string): number {
  if (key === UNKNOWN) return 1;
  return Math.max(0.7, Math.min(1.5, 0.75 + (eloOf(key) - 1250) / 900));
}

/** Mana p could have each turn, counting tapped permanents. */
export function manaSources(s: GameState, p: PlayerId): number {
  let n = 0;
  for (const id of s.battlefield) {
    const o = s.objects[id];
    if (o.controller !== p) continue;
    const ab = manaAbility(getDef(o.def), false);
    if (ab) n += typeof ab.mana!.amount === 'function' ? Math.min(5, manaAmount(s, ab, o)) : amountOf(ab);
    else if (chars(s, o).types.includes('Land') && chars(s, o).subtypes.some((t) => ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(t))) n++;
  }
  return n;
}

/** What each card in p's hand is worth (in the order of `ids`), given the mana p has. */
export function handWorth(s: GameState, p: PlayerId, ids: ObjId[], mana = manaSources(s, p)): number[] {
  let sources = mana;
  return ids.map((id) => {
    const key = s.objects[id]?.def ?? UNKNOWN;
    if (key === UNKNOWN) return 1.7;
    const d = getDef(key);
    if (isLandDef(d)) return nth(LAND_IN_HAND, sources++);
    if (isManaRock(d)) { const n = amountOf(manaAbility(d, false) ?? manaAbility(d, true)!); const v = sum(LAND_IN_HAND, sources, n) + 0.1; return manaAbility(d, false) ? v : Math.min(v, 1.6); }
    const late = Math.max(0, manaValue(d.cost) - mana - 2); // turns before it can be cast, or so
    return 1.8 * quality(key) * Math.max(0.5, 1 - 0.12 * late);
  });
}

/** What a card is worth to its owner wherever it might go: for choosing among cards (tutors, discards). */
export function cardWorth(s: GameState, id: ObjId): number {
  const o = s.objects[id];
  if (!o || o.def === UNKNOWN) return 1.5;
  if (o.zone === 'battlefield') return permanentWorth(s, o);
  return handWorth(s, o.owner, [id])[0] + 0.02 * manaValue(getDef(o.def).cost);
}

/** A permanent's worth to its controller, apart from the mana it makes. */
export function permanentWorth(s: GameState, o: GameObject): number {
  const c = chars(s, o);
  let v = 0;
  if (c.types.includes('Planeswalker')) v += 3.5 + 0.9 * (o.counters.loyalty ?? 0);
  if (c.types.includes('Creature')) return v + creatureValue(s, o);
  if (c.types.includes('Planeswalker') || o.def === UNKNOWN) return v;
  const d = getDef(o.def);
  if (c.types.includes('Land')) return v + (d.activated ?? []).filter((a) => !a.mana).length * 0.4;
  if (c.subtypes.includes('Aura') && o.attachedTo !== null) return v; // worth what it does to its host
  if (isManaRock(d)) return v + (manaAbility(d, false) ? 0.1 : 2) + 0.4 * (d.activated ?? []).filter((a) => !a.mana).length;
  const text = (d.activated ?? []).filter((a) => !a.mana).length + (d.triggers ?? []).length + (d.statics ?? []).length;
  return v + (1.2 + 0.5 * manaValue(d.cost) + (text ? 0.5 : 0)) * (o.token ? 0.5 : quality(o.def)) + (o.attachedTo !== null ? 0.3 : 0);
}

/**
 * Damage `by` could do to the other player in its next attack, after the best simple blocks: each blocker stops the
 * biggest attacker it can. Everyone untaps before their own attack; the defenders are the creatures that will be untapped.
 */
export function threat(s: GameState, by: PlayerId): number {
  const def = (1 - by) as PlayerId;
  const attackers: GameObject[] = [], blockers: GameObject[] = [];
  for (const id of s.battlefield) {
    const o = s.objects[id];
    const c = chars(s, o);
    if (!c.types.includes('Creature')) continue;
    if (o.controller === by) { if (c.power > 0 && !c.cantAttack && !c.keywords.has('defender')) attackers.push(o); }
    // Between now and `by`'s next attack the defender untaps only if the defender's turn comes first.
    else if (o.controller === def && !c.cantBlock && (!o.tapped || s.active === by)) blockers.push(o);
  }
  const free = new Set(blockers);
  let damage = 0;
  for (const a of attackers.sort((x, y) => chars(s, y).power - chars(s, x).power)) {
    const c = chars(s, a), hits = c.power * (c.keywords.has('double strike') ? 2 : 1);
    const b = [...free].find((x) => canBlock(s, x, a));
    if (!b) { damage += hits; continue; }
    free.delete(b);
    if (c.keywords.has('trample')) damage += Math.max(0, hits - chars(s, b).toughness);
  }
  return damage;
}

/** Life points: the lower, the more each one matters. */
export const lifeWorth = (n: number) => (n <= 0 ? -WIN : n <= 5 ? 2 * n : n <= 10 ? 10 + 1.2 * (n - 5) : n <= 20 ? 16 + 0.7 * (n - 10) : 23 + 0.2 * (n - 20));

/** Being the monarch, or having the initiative: a card or a room every turn. */
export const STATUS_WORTH = 4;
/** What facing an attack for `damage` next turn costs (as a positive number). */
export const threatPenalty = (damage: number, life: number): number => (damage >= life ? 14 : 0.45 * Math.max(0, lifeWorth(life) - lifeWorth(life - damage)));

function side(s: GameState, p: PlayerId): number {
  const pl = s.players[p];
  let v = lifeWorth(pl.life) - 0.8 * (pl.poison ?? 0);
  if (pl.life <= 0) return v;
  for (const id of s.battlefield) if (s.objects[id].controller === p) v += permanentWorth(s, s.objects[id]);
  const mana = manaSources(s, p);
  v += sum(MANA, 0, mana);
  for (const w of handWorth(s, p, pl.hand, mana)) v += w;
  // A library card we've been shown (scry, Top, Ponder): a good one on top is nearly in hand.
  const top = pl.library[0] !== undefined ? s.objects[pl.library[0]] : undefined;
  if (top?.memory?.[`seen${p}`] && top.def !== UNKNOWN) v += 0.5 * (cardWorth(s, top.id) - 1.6);
  if (pl.library.length < 4) v -= pl.library.length ? 6 - 1.5 * pl.library.length : 50;
  if (s.monarch === p) v += STATUS_WORTH;
  if (s.initiative === p) v += STATUS_WORTH;
  v += 5 * (pl.emblems?.length ?? 0) + 0.3 * (pl.energy ?? 0);
  v += 8 * (s.extraTurns ?? []).filter((x) => x === p).length - (pl.skipNextTurn ? 8 : 0);
  // What's coming at p next attack.
  return v - threatPenalty(threat(s, (1 - p) as PlayerId), pl.life);
}

/** Score of the position for `me`: my side minus theirs; a won or lost game dominates. */
export function scorePosition(s: GameState, me: PlayerId): number {
  if (s.over) return s.winner === me ? WIN : s.winner === null ? 0 : -WIN;
  return withCharsCache(s, () => side(s, me) - side(s, (1 - me) as PlayerId));
}

/** Can this permanent be tapped (or sacrificed) for mana that automatic payment won't use? (Black Lotus, Lion's Eye Diamond...) */
export function isBoost(s: GameState, o: GameObject, ability: number): boolean {
  const ab = activatedOf(s, o)[ability]?.ab;
  if (!ab?.mana || ab.cost.mana) return false;
  const c = ab.cost;
  return !!(c.sacrificeSelf || c.sacrifice || c.payLife || c.discard || c.exile || c.tapOther || !c.tap || Object.keys(ab.mana.fixed ?? {}).length > 1);
}
