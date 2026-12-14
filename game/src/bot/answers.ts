// Answers to the questions a card or rule asks mid-effect (discard, scry, surveil, searches, sacrifices,
// modes, trigger order, combat damage splits, "you may"). Targets are scored elsewhere (basic.ts).
//
// Two ways to judge an answer:
//   - cards in hand or library: how much the card helps now (`desire`): lands while short of them and in
//     colors we can't make yet, spells we can cast soon. The position score can't see the library or tell
//     one card in hand from another, so simulating these choices would score them all alike.
//   - everything else: play each answer forward to our next decision and score the result, as moves are.
import type { Action } from '../engine/engine';
import { manaValue, parseCost } from '../engine/mana';
import { getDef } from '../engine/registry';
import { chars } from '../engine/state';
import type { Color, GameState, ObjId, PlayerId, Question } from '../engine/types';
import { mulberry } from './driver';
import { evaluate } from './evaluate';
import { determinize, simulate, UNKNOWN } from './sim';
import type { BotContext } from './types';

type Scorer = (s: GameState, me: PlayerId) => number;
const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];
const BASIC_COLOR: Record<string, Color> = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };

/** Colors a land can make (basic land types, and "Add {X}" / "any color" in its text). */
export function landColors(def: string): Color[] {
  const d = getDef(def);
  const out = new Set<Color>();
  for (const t of d.subtypes ?? []) if (BASIC_COLOR[t]) out.add(BASIC_COLOR[t]);
  const text = d.text ?? '';
  // Any color, or a land that fetches a basic (whichever the deck needs).
  if (/any color|search your library for a basic land/i.test(text)) COLORS.forEach((c) => out.add(c));
  for (const m of text.matchAll(/Add ([^.]*)/g)) for (const c of COLORS) if (m[1].includes(`{${c}}`)) out.add(c);
  return [...out];
}

const isLand = (def: string) => def !== UNKNOWN && getDef(def).types.includes('Land');

/** Colored symbols of a cost, by color (hybrid symbols count for each of their colors). */
function costColors(def: string): Color[] {
  if (def === UNKNOWN) return [];
  const c = parseCost(getDef(def).cost);
  const out = COLORS.filter((x) => (c.colored[x] ?? 0) > 0);
  for (const h of c.hybrid ?? []) for (const x of h) if (COLORS.includes(x as Color) && !out.includes(x as Color)) out.push(x as Color);
  return out;
}

/** Whether these colors can pay a card's colored symbols (a hybrid symbol needs either of its colors). */
function colorsOk(def: string, colors: Set<Color>): boolean {
  if (def === UNKNOWN) return true;
  const c = parseCost(getDef(def).cost);
  return COLORS.every((x) => !(c.colored[x] ?? 0) || colors.has(x)) && (c.hybrid ?? []).every((h) => h.some((x) => colors.has(x as Color)));
}

/** What `me` has to work with: lands out, colors they make, and colors the known spells want. */
function resources(s: GameState, me: PlayerId) {
  const lands = Object.values(s.objects).filter((o) => o.zone === 'battlefield' && o.controller === me && chars(s, o).types.includes('Land'));
  const have = new Set<Color>(lands.flatMap((o) => landColors(o.def)));
  const want = new Map<Color, number>();
  for (const id of s.players[me].hand) {
    const o = s.objects[id];
    if (o && !isLand(o.def)) for (const c of costColors(o.def)) want.set(c, (want.get(c) ?? 0) + 1);
  }
  return { lands: lands.length, have, want };
}

/** How much a card helps `me` now, if it were in hand (higher is better). */
export function desire(s: GameState, me: PlayerId, def: string, r = resources(s, me)): number {
  if (def === UNKNOWN) return 1.5;
  if (isLand(def)) {
    const need = r.lands < 3 ? 4 : r.lands < 5 ? 2.5 : r.lands < 7 ? 1.2 : 0.3;
    const fixes = landColors(def).filter((c) => !r.have.has(c));
    return need + Math.min(1.5, fixes.reduce((n, c) => n + (r.want.get(c) ?? 0) * 0.75, 0));
  }
  const mv = manaValue(getDef(def).cost);
  let v = 2 + 0.25 * Math.min(mv, 6);
  if (mv > r.lands + 1) v -= 0.4 * (mv - r.lands - 1); // a while before it can be cast
  if (!colorsOk(def, r.have)) v -= 0.6; // needs a color we can't make yet
  return v;
}

/** What the question wants: cards to give up (worst first), cards to get (best first), or an order. */
function intent(q: Extract<Question, { kind: 'objects' }>): 'worst' | 'best' | 'order' {
  if (/^order/i.test(q.prompt) || (q.min === q.options.length && q.max === q.options.length && q.options.length > 1)) return 'order';
  if (/discard|graveyard|bottom|sacrifice|exile|lose|return .* to (its|their) owner/i.test(q.prompt)) return 'worst';
  return 'best';
}

/** How much `me` would lose if this permanent left (a gain, so negative, for the opponent's). */
function worth(s: GameState, me: PlayerId, id: ObjId, score: Scorer): number {
  const o = s.objects[id];
  if (!o) return 0;
  const without: GameState = { ...s, battlefield: s.battlefield.filter((x) => x !== id) };
  return score(s, me) - score(without, me); // negative for the opponent's permanents
}

export function objectsAnswer(s: GameState, seat: PlayerId, q: Extract<Question, { kind: 'objects' }>, score: Scorer = evaluate): ObjId[] | undefined {
  const known = q.options.every((id) => s.objects[id]);
  if (!known) return;
  const onBattlefield = q.options.every((id) => s.objects[id].zone === 'battlefield');
  const r = resources(s, seat);
  const value = (id: ObjId) => onBattlefield ? worth(s, seat, id, score) : desire(s, seat, s.objects[id].def, r);
  const want = intent(q);
  const ranked = [...q.options].sort((a, b) => value(b) - value(a)); // best first
  if (want === 'order') return ranked;
  if (want === 'best') return ranked.slice(0, Math.max(q.min, Math.min(q.max, 1)));
  // Giving cards up: as few as allowed, plus (when optional, as in scry and surveil) any that don't help.
  const worst = ranked.reverse();
  const extra = onBattlefield ? 0 : worst.slice(q.min).filter((id) => value(id) < 1.0).length;
  return worst.slice(0, Math.min(q.max, q.min + extra));
}

/** Damage splits worth trying: kill the most valuable blockers first, in every order for small fights. */
export function divideOptions(s: GameState, me: PlayerId, q: Extract<Question, { kind: 'divide' }>, score: Scorer): number[][] {
  const n = q.options.length;
  const valueOf = (i: number) => { const t = q.options[i]; return t.kind === 'object' ? -worth(s, me, t.id, score) : 0; };
  const orders: number[][] = [];
  const idx = [...Array(n).keys()];
  const blockers = q.mustKillFirst ? idx.slice(0, -1) : idx;
  orders.push([...blockers].sort((a, b) => valueOf(b) - valueOf(a))); // most valuable to them first
  orders.push([...blockers].sort((a, b) => q.lethal[a] - q.lethal[b])); // easiest kills first
  return orders.map((order) => {
    const split: number[] = Array(n).fill(0);
    let left = q.total;
    // Lethal to each in order while it lasts; what's left goes to the player (trample) or the next in line.
    for (const i of order) { if (left < q.lethal[i]) break; split[i] = q.lethal[i]; left -= q.lethal[i]; }
    if (left > 0) split[q.mustKillFirst ? n - 1 : order.find((i) => split[i] < q.lethal[i]) ?? order[0]] += left;
    return split;
  });
}

/** Play `answer` forward to our next decision and score the result (averaged over a few seeds). */
function simulated(ctx: BotContext, answers: unknown[], score: Scorer): unknown | undefined {
  const { view, seat } = ctx;
  const sim = determinize(view);
  let best: unknown, bestScore = -Infinity;
  for (const value of answers) {
    let total = 0, n = 0;
    for (const seed of [1, 2]) {
      const r = simulate(sim, seat, { type: 'answer', value }, mulberry(seed), {}, 120);
      if (r) { total += score(r.state, seat); n++; }
    }
    if (n && total / n > bestScore) { best = value; bestScore = total / n; }
  }
  return best;
}

// ---------- mulligans (London: draw seven, put one on the bottom per mulligan) ----------

/** How a spell fits an opening hand: castable with the hand's colors, and early on the curve. */
function spellFit(def: string, colors: Set<Color>): number {
  const mv = manaValue(getDef(def).cost);
  const onColor = colorsOk(def, colors);
  return (onColor ? 2 : 0) + (mv <= 3 ? 1 : mv === 4 ? 0.5 : -0.3 * (mv - 4));
}

/** The cards to put on the bottom: extra lands past about four in ten, else the worst-fitting spells. */
export function mulliganBottom(s: GameState, hand: ObjId[], k: number): ObjId[] {
  const keep = [...hand], out: ObjId[] = [];
  const def = (id: ObjId) => s.objects[id].def;
  for (let i = 0; i < k && keep.length; i++) {
    const lands = keep.filter((id) => isLand(def(id))), spells = keep.filter((id) => !isLand(def(id)));
    const size = keep.length - 1; // the hand after this card goes
    const target = Math.max(2, Math.ceil(size * 0.43));
    let drop: ObjId;
    if (lands.length > target || !spells.length) {
      // The land whose colors the spells need least (a duplicate before the only source of a color).
      const need = (id: ObjId) => landColors(def(id)).reduce((n, c) => n + spells.filter((x) => costColors(def(x)).includes(c)).length
        / Math.max(1, lands.filter((x) => landColors(def(x)).includes(c)).length), 0);
      drop = lands.reduce((a, b) => (need(b) < need(a) ? b : a));
    } else {
      const colors = new Set(lands.flatMap((id) => landColors(def(id))));
      drop = spells.reduce((a, b) => (spellFit(def(b), colors) < spellFit(def(a), colors) ? b : a));
    }
    keep.splice(keep.indexOf(drop), 1);
    out.push(drop);
  }
  return out;
}

/**
 * Keep this hand? Judged on what's left after the bottoming: enough lands (not too many), and early
 * plays the lands can cast. After two mulligans anything is kept.
 */
export function mulliganKeep(s: GameState, hand: ObjId[], mulligans: number): boolean {
  if (mulligans >= 2) return true;
  const bottom = mulliganBottom(s, hand, mulligans);
  const kept = hand.filter((id) => !bottom.includes(id)).map((id) => s.objects[id].def);
  const lands = kept.filter(isLand), spells = kept.filter((d) => !isLand(d));
  const colors = new Set(lands.flatMap(landColors));
  const early = spells.filter((d) => manaValue(getDef(d).cost) <= 3 && colorsOk(d, colors)).length;
  const [lo, hi] = kept.length >= 7 ? [2, 5] : [2, 4];
  if (lands.length < lo || lands.length > hi) return false;
  if (lands.length === 2 && kept.length >= 7) return early >= 2; // two lands only with cheap things to do
  return early >= 1 || spells.length === 0;
}

/** A considered answer to the pending question, or undefined to leave it to the simple rules. */
export function chooseAnswer(ctx: BotContext, score: Scorer = evaluate): Action | undefined {
  const s = ctx.view;
  if (s.pending?.kind !== 'question') return;
  const q = s.pending.question;
  const legal = (value: unknown) => ctx.isLegal({ type: 'answer', value });
  let value: unknown;
  const hand = s.players[ctx.seat].hand;
  if (q.kind === 'objects' && q.mulligan !== undefined) value = hand.every((id) => s.objects[id]) ? mulliganBottom(s, q.options, q.min) : undefined;
  else if (q.kind === 'yesno' && q.mulligan !== undefined) value = hand.every((id) => s.objects[id]) ? mulliganKeep(s, hand, q.mulligan) : undefined;
  else if (q.kind === 'objects') value = objectsAnswer(s, ctx.seat, q, score);
  else if (q.kind === 'yesno') value = simulated(ctx, [true, false], score);
  else if (q.kind === 'option') value = simulated(ctx, q.options.map((_, i) => i), score);
  else if (q.kind === 'divide') {
    const pool = [...divideOptions(s, ctx.seat, q, score), ...ctx.candidates().filter((a) => a.type === 'answer').map((a) => (a as { value: unknown }).value)];
    value = simulated(ctx, pool.filter(legal), score);
  }
  return value !== undefined && legal(value) ? { type: 'answer', value } : undefined;
}
