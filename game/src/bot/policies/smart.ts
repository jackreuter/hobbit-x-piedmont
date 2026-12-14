// One-move lookahead: for each legal move, simulate it (from what this seat can see, hidden cards filled
// with blank placeholders) to its next real decision, score the board, and play the best. Combat looks
// one step further: an attack is judged against the opponent's best reply among several ways to block.
// Questions mid-resolution still use the basic bot's answers.
import { activatedOf } from '../../engine/abilities';
import { apply, canBlock, isAttackablePlaneswalker, type Action } from '../../engine/engine';
import { manaValue } from '../../engine/mana';
import { getDef } from '../../engine/registry';
import { chars, obj } from '../../engine/state';
import type { GameState, ObjId, PlayerId } from '../../engine/types';
import { mulberry } from '../driver';
import { evaluate } from '../evaluate';
import { Budget, continueSim, determinize, simulate, UNKNOWN, type OpponentModel } from '../sim';
import type { BotContext, BotPolicy } from '../types';
import { chooseAnswer } from '../answers';
import { answerQuestion, chooseAttackers, chooseBlocks } from './basic';

/** A move must beat passing by this much to be worth making (avoids churning on noise). */
const MARGIN = 0.05;
/** Lookahead work per decision (see Budget): roughly a second at most. */
const STEP_BUDGET = 30000;
const legalIn = (s: GameState, p: PlayerId) => (a: Action) => { try { return !apply(s, p, a).error; } catch { return false; } };

export type BlockChoices = (s: GameState, p: PlayerId, limit?: number) => Action[];
/** Bounded two/three-blocker coalitions, including assignments that retain other basic blocks.
 * The cheap ordering only allocates candidate slots; engine simulation decides which move wins.
 * Keep coalitions in the small opponent-response budget as well as the defender's search. */
export function blockOptions(s: GameState, p: PlayerId, limit = 12): Action[] {
  if (s.pending?.kind !== 'blockers' || !s.combat || limit < 1) return [];
  const legal = legalIn(s, p), out: Action[] = [], seen = new Set<string>();
  const add = (a: Action) => {
    if (a.type !== 'block' || out.length >= limit) return;
    const key = a.blocks.map(b => `${b.blocker}:${b.attacker}`).sort().join(',');
    if (!seen.has(key) && legal(a)) { seen.add(key); out.push(a); }
  };
  add({type:'block',blocks:[]});
  const basic = chooseBlocks(s, p, legal);
  if (basic) add(basic);
  const singles: Action[] = [], coalitions: {action: Action; rank: number}[] = [];
  let generated = 0;
  for (const attacker of s.combat.attackers) {
    const able = s.pending.options.filter(b => canBlock(s, obj(s,b), obj(s,attacker)));
    for (const blocker of able) singles.push({type:'block',blocks:[{blocker,attacker}]});
    const target = chars(s,obj(s,attacker));
    const offer = (ids: number[]) => {
      if (generated++ >= 256) return;
      const blockers = ids.map(id => chars(s,obj(s,id)));
      const power = blockers.reduce((n,c) => n + Math.max(0,c.power),0);
      const kills = power >= target.toughness || blockers.some(c => c.power>0 && c.keywords.has('deathtouch'));
      const rank = (kills ? 0 : 1000) + ids.length * 10 + Math.abs(power-target.toughness);
      const blocks = ids.map(blocker => ({blocker,attacker}));
      const remainder = chooseBlocks({...s, pending:{...s.pending!,kind:'blockers',player:p,options:s.pending!.kind==='blockers'?s.pending!.options.filter(id=>!ids.includes(id)):[]}, combat:{...s.combat!,attackers:s.combat!.attackers.filter(id=>id!==attacker)}},p,()=>true);
      const other = remainder?.type==='block' ? remainder.blocks : [];
      coalitions.push({action:{type:'block',blocks:[...other,...blocks]},rank});
      if (other.length) coalitions.push({action:{type:'block',blocks},rank:rank+.1});
    };
    if(able.length>3) offer(able); // Preserve an all-in option for blocking restrictions and lethal trample.
    for (let i=0;i<able.length && generated<256;i++) for (let j=i+1;j<able.length && generated<256;j++) offer([able[i],able[j]]);
    for (let i=0;i<able.length && generated<256;i++) for (let j=i+1;j<able.length && generated<256;j++) for (let k=j+1;k<able.length && generated<256;k++) offer([able[i],able[j],able[k]]);
  }
  coalitions.sort((a,b)=>a.rank-b.rank);
  const reserved = Math.min(limit, out.length + Math.max(1,Math.floor((limit-out.length)/2)));
  for (const c of coalitions) { if(out.length>=reserved) break; add(c.action); }
  for (const a of singles) add(a);
  for (const c of coalitions) add(c.action);
  return out;
}

/** Ways to attack: every subset when there are few attackers, otherwise a handful of sensible ones. */
export function attackOptions(s: GameState, p: PlayerId): Action[] {
  if (s.pending?.kind !== 'attackers') return [];
  const ids = s.pending.options;
  // Most promising first, so a spent budget still leaves the sensible ones tried.
  // On equal simulated value, retain blockers rather than attacking due to enumeration order.
  // Illegal no-attack choices (e.g. attack requirements) are still filtered by the engine.
  const sets: ObjId[][] = [[]];
  const basic = chooseAttackers(s, p, legalIn(s, p));
  if (basic?.type === 'attack') sets.push(basic.attackers);
  sets.push([...ids]);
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
export function minimizingBlocker(me: PlayerId, seed: number, budget: Budget, score: Scorer, blocks: BlockChoices = blockOptions): OpponentModel {
  const opp = (1 - me) as PlayerId;
  return {
    blocks(s) {
      let best: Action = { type: 'block', blocks: [] }, bestScore = Infinity;
      for (const b of blocks(s, opp, 6)) {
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

/**
 * The best of `options` by simulating each to our next decision and scoring it. With `thenPass` (priority
 * choices, compared with passing), an option after which we'd have priority again is followed by a pass
 * before scoring, so it's judged at the same point of the game as passing is: otherwise anything done in
 * the opponent's upkeep looks a card better than passing, just because their draw hasn't happened yet.
 */
function bestBySimulation(ctx: BotContext, options: Action[], opp: OpponentModel, seed: number, budget: Budget, scorer: Scorer, thenPass = false): { action: Action; score: number } | null {
  const sim = determinize(ctx.view);
  let best: { action: Action; score: number } | null = null;
  for (const a of options) {
    if (budget.spent) break;
    let r = simulate(sim, ctx.seat, a, mulberry(seed), opp, 120, budget);
    const d = r?.state.pending;
    if (r && thenPass && d?.kind === 'priority' && d.player === ctx.seat && !r.state.stack.length) r = simulate(r.state, ctx.seat, { type: 'pass' }, mulberry(seed), opp, 120, budget) ?? r;
    if (!r) continue;
    const score = scorer(r.state, ctx.seat);
    if (!best || score > best.score) best = { action: a, score };
  }
  return best;
}

/** The lookahead bot with a given way of scoring positions; a move must beat passing by `margin`. */
export function searchPolicy(id: string, label: string, score: Scorer, margin = MARGIN, blocks: BlockChoices = blockOptions, combatScore: Scorer = score): BotPolicy {
  return {
  id,
  label,
  decide(ctx) {
    const { view: s, seat } = ctx;
    const seed = Math.floor(ctx.rnd() * 2 ** 31);
    const budget = new Budget(STEP_BUDGET);
    switch (s.pending?.kind) {
      case 'question':
        return chooseAnswer(ctx, score) ?? answerQuestion(ctx);
      case 'attackers': {
        const best = bestBySimulation(ctx, attackOptions(s, seat).filter(ctx.isLegal), minimizingBlocker(seat, seed, budget, combatScore, blocks), seed, budget, combatScore);
        return best?.action ?? { type: 'attack', attackers: [] };
      }
      case 'blockers': {
        const best = bestBySimulation(ctx, blocks(s, seat, 24).filter(ctx.isLegal), {}, seed, budget, combatScore);
        return best?.action ?? { type: 'block', blocks: [] };
      }
      case 'priority': {
        const pass: Action = { type: 'pass' };
        if (!worthThinking(s, seat)) return pass;
        const options = ctx.candidates().filter((a) => a.type !== 'concede' && !isManaAbility(s, a));
        if (!options.some((a) => a.type !== 'pass')) return pass;
        const opp = minimizingBlocker(seat, seed, budget, score, blocks);
        const sim = determinize(s);
        const passed = simulate(sim, seat, pass, mulberry(seed), opp, 120, budget);
        const baseline = passed ? score(passed.state, seat) : score(sim, seat);
        // Lands first, then spells from the most expensive down, then abilities.
        const rank = (a: Action) => a.type === 'playLand' ? 0 : a.type === 'cast' ? 1 : 2;
        const mv = (a: Action) => (a.type === 'cast' && s.objects[a.card] ? manaValue(getDef(s.objects[a.card].def).cost) : 0);
        const ordered = options.filter((a) => a.type !== 'pass').sort((a, b) => rank(a) - rank(b) || mv(b) - mv(a));
        const best = bestBySimulation(ctx, ordered, opp, seed, budget, score, true);
        return best && best.score > baseline + margin ? best.action : pass;
      }
      default:
        return undefined;
    }
  },
};
}

export const smartPolicy: BotPolicy = searchPolicy('smart', 'Smart', evaluate);
