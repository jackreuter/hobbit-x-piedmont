// One-move lookahead: for each legal move, simulate it (from what this seat can see, hidden cards filled
// with blank placeholders) to its next real decision, score the board, and play the best. Combat looks
// one step further: an attack is judged against the opponent's best reply among several ways to block.
// Questions mid-resolution still use the basic bot's answers.
import { activatedOf } from '../../engine/abilities';
import { apply, canBlock, isAttackablePlaneswalker, type Action } from '../../engine/engine';
import { manaValue } from '../../engine/mana';
import { getDef } from '../../engine/registry';
import { obj } from '../../engine/state';
import type { GameState, ObjId, PlayerId } from '../../engine/types';
import { mulberry } from '../driver';
import { evaluate } from '../evaluate';
import { Budget, continueSim, determinize, simulate, UNKNOWN, type OpponentModel } from '../sim';
import type { BotContext, BotPolicy } from '../types';
import { answerQuestion, chooseAttackers, chooseBlocks } from './basic';

/** A move must beat passing by this much to be worth making (avoids churning on noise). */
const MARGIN = 0.05;
/** Lookahead work per decision (see Budget): roughly a second at most. */
const STEP_BUDGET = 30000;
const legalIn = (s: GameState, p: PlayerId) => (a: Action) => { try { return !apply(s, p, a).error; } catch { return false; } };

/** Ways the side declaring blockers might block: none, the basic bot's choice, each single block, chumps. */
export function blockOptions(s: GameState, p: PlayerId, limit = 12): Action[] {
  if (s.pending?.kind !== 'blockers' || !s.combat) return [];
  const out: Action[] = [{ type: 'block', blocks: [] }];
  const basic = chooseBlocks(s, p, legalIn(s, p));
  if (basic && basic.type === 'block' && basic.blocks.length) out.push(basic);
  for (const a of s.combat.attackers) {
    for (const b of s.pending.options) {
      if (out.length >= limit) break;
      if (canBlock(s, obj(s, b), obj(s, a))) out.push({ type: 'block', blocks: [{ blocker: b, attacker: a }] });
    }
  }
  return out;
}

/** Ways to attack: every subset when there are few attackers, otherwise a handful of sensible ones. */
export function attackOptions(s: GameState, p: PlayerId): Action[] {
  if (s.pending?.kind !== 'attackers') return [];
  const ids = s.pending.options;
  // Most promising first, so a spent budget still leaves the sensible ones tried.
  const sets: ObjId[][] = [];
  const basic = chooseAttackers(s, p, legalIn(s, p));
  if (basic?.type === 'attack') sets.push(basic.attackers);
  sets.push([], [...ids]);
  for (const id of ids) sets.push([id]);
  for (const id of ids) sets.push(ids.filter((x) => x !== id));
  if (ids.length <= 4) for (let m = 0; m < 1 << ids.length; m++) sets.push(ids.filter((_, i) => m & (1 << i)));
  const seen = new Set<string>();
  const out: Action[] = [];
  if (basic?.type === 'attack' && basic.at) { out.push(basic); seen.add(`${[...basic.attackers].sort().join(',')}@${JSON.stringify(basic.at)}`); }
  out.push(...sets.filter((x) => { const k = [...x].sort().join(','); if (seen.has(k)) return false; seen.add(k); return true; })
    .map((attackers): Action => ({ type: 'attack', attackers })));
  // Going after each of the opponent's planeswalkers: everything, or one creature at a time.
  for (const pw of s.battlefield.filter((x) => isAttackablePlaneswalker(s, x))) {
    out.push({ type: 'attack', attackers: [...ids], at: Object.fromEntries(ids.map((id) => [id, pw])) });
    for (const id of ids) out.push({ type: 'attack', attackers: [id], at: { [id]: pw } });
  }
  return out;
}

/** Scores a position for `me` (higher is better): the hand-written evaluation or a learned model. */
export type Scorer = (s: GameState, me: PlayerId) => number;

/** The opponent, inside a simulation, blocks in whichever of a few ways is worst for us. */
export function minimizingBlocker(me: PlayerId, seed: number, budget: Budget, score: Scorer): OpponentModel {
  const opp = (1 - me) as PlayerId;
  return {
    blocks(s) {
      let best: Action = { type: 'block', blocks: [] }, bestScore = Infinity;
      for (const b of blockOptions(s, opp, 6)) {
        if (budget.spent) break;
        budget.charge(s);
        let r;
        try { r = apply(s, opp, b); } catch { continue; }
        if (r.error) continue;
        const end = continueSim(r.state, me, mulberry(seed), {}, s.turn, 120, budget);
        if (!end) continue;
        const v = score(end.state, me);
        if (v < bestScore) { best = b; bestScore = v; }
      }
      return best;
    },
  };
}

/** Is there anything worth thinking about at this priority? Cheap checks so most passes cost nothing. */
export function worthThinking(s: GameState, me: PlayerId): boolean {
  const myMain = s.active === me && (s.step === 'main1' || s.step === 'main2') && !s.stack.length;
  if (myMain) return true;
  const top = s.stack[s.stack.length - 1];
  if (top && top.controller === me) return false; // let our own spell or ability resolve
  const hand = s.players[me].hand.map((id) => s.objects[id]).filter((o) => o && o.def !== UNKNOWN);
  const instant = hand.some((o) => { const d = getDef(o.def); return d.types.includes('Instant') || (d.keywords ?? []).includes('flash'); });
  if (instant) return true;
  return s.battlefield.some((id) => {
    const o = s.objects[id];
    return o.controller === me && activatedOf(s, o).some(({ ab }) => !ab.mana && (ab.zone ?? 'battlefield') === 'battlefield');
  });
}

/** Mana abilities are paid automatically for bots; tapping for mana on its own never helps. */
function isManaAbility(s: GameState, a: Action): boolean {
  if (a.type !== 'activate') return false;
  const o = s.objects[a.source];
  return !!o && !!activatedOf(s, o)[a.ability]?.ab.mana;
}

function bestBySimulation(ctx: BotContext, options: Action[], opp: OpponentModel, seed: number, budget: Budget, scorer: Scorer): { action: Action; score: number } | null {
  const sim = determinize(ctx.view);
  let best: { action: Action; score: number } | null = null;
  for (const a of options) {
    if (budget.spent) break;
    const r = simulate(sim, ctx.seat, a, mulberry(seed), opp, 120, budget);
    if (!r) continue;
    const score = scorer(r.state, ctx.seat);
    if (!best || score > best.score) best = { action: a, score };
  }
  return best;
}

/** The lookahead bot with a given way of scoring positions; a move must beat passing by `margin`. */
export function searchPolicy(id: string, label: string, score: Scorer, margin = MARGIN): BotPolicy {
  return {
  id,
  label,
  decide(ctx) {
    const { view: s, seat } = ctx;
    const seed = Math.floor(ctx.rnd() * 2 ** 31);
    const budget = new Budget(STEP_BUDGET);
    switch (s.pending?.kind) {
      case 'question':
        return answerQuestion(ctx);
      case 'attackers': {
        const best = bestBySimulation(ctx, attackOptions(s, seat).filter(ctx.isLegal), minimizingBlocker(seat, seed, budget, score), seed, budget, score);
        return best?.action ?? { type: 'attack', attackers: [] };
      }
      case 'blockers': {
        const best = bestBySimulation(ctx, blockOptions(s, seat, 24).filter(ctx.isLegal), {}, seed, budget, score);
        return best?.action ?? { type: 'block', blocks: [] };
      }
      case 'priority': {
        const pass: Action = { type: 'pass' };
        if (!worthThinking(s, seat)) return pass;
        const options = ctx.candidates().filter((a) => a.type !== 'concede' && !isManaAbility(s, a));
        if (!options.some((a) => a.type !== 'pass')) return pass;
        const opp = minimizingBlocker(seat, seed, budget, score);
        const sim = determinize(s);
        const passed = simulate(sim, seat, pass, mulberry(seed), opp, 120, budget);
        const baseline = passed ? score(passed.state, seat) : score(sim, seat);
        // Lands first, then spells from the most expensive down, then abilities.
        const rank = (a: Action) => a.type === 'playLand' ? 0 : a.type === 'cast' ? 1 : 2;
        const mv = (a: Action) => (a.type === 'cast' && s.objects[a.card] ? manaValue(getDef(s.objects[a.card].def).cost) : 0);
        const ordered = options.filter((a) => a.type !== 'pass').sort((a, b) => rank(a) - rank(b) || mv(b) - mv(a));
        const best = bestBySimulation(ctx, ordered, opp, seed, budget, score);
        return best && best.score > baseline + margin ? best.action : pass;
      }
      default:
        return undefined;
    }
  },
};
}

export const smartPolicy: BotPolicy = searchPolicy('smart', 'Smart', evaluate);
