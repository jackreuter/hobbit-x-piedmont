// The strongest bot: it tries out sequences of plays (a Lotus, then what it pays for) on the game as it can honestly
// imagine it (imagine.ts), scores where they lead (position.ts), and answers questions (what to search for, discard,
// keep on top...) the same way. Attacks are judged against the opponent's best blocks and what they could hit back with.
import { activatedOf } from '../../engine/abilities';
import { apply, canBlock, freeManaSources, manaCostOf, spendablePool, type Action } from '../../engine/engine';
import { randomCandidates } from '../../engine/legal';
import { manaValue, totalCost, xCount } from '../../engine/mana';
import { getDef } from '../../engine/registry';
import { obj, withCharsCache } from '../../engine/state';
import type { GameState, ObjId, PlayerId, Question } from '../../engine/types';
import { botMayUse } from '../candidates';
import { mulberry } from '../driver';
import { Combat, currentAttack, type Attack } from '../combat';
import { cardWorth, handWorth, isBoost, isManaRock, scorePosition } from '../position';
import { Budget, continueSim, simulate, UNKNOWN, type OpponentModel } from '../sim';
import type { BotContext, BotPolicy, Rnd } from '../types';
import { HARMFUL, targetScore } from './basic';
import { attackOptions, blockOptions, worthThinking } from './smart';

/** A play must beat passing by this much. */
const MARGIN = 0.1;
/** Lookahead work per decision (see Budget). */
const STEP_BUDGET = 30000;
/** Plays looked ahead in a row, and how many of the best lines go on at each step. */
const DEPTH = 3, WIDTH = 3;

// ---------- questions ----------

/** Prompts where the chosen cards are given up (or end up worse off) rather than gained. */
const GIVE_UP = /discard|sacrific|on the bottom|on top of (your|their) library|into your graveyard|to exile|exile (a|an|one|\d|two|three|another)|return .* to (its|their) owner/i;

/** A sensible answer without looking ahead: for simulations, and as the first guess for the real thing. */
export function quickAnswer(s: GameState, p: PlayerId, q: Question, rnd: Rnd): unknown {
  switch (q.kind) {
    case 'yesno': return !q.preferNo;
    case 'option': return 0;
    case 'objects': {
      const giveUp = GIVE_UP.test(q.prompt);
      const worth = (id: ObjId) => cardWorth(s, id) * (s.objects[id] && s.objects[id].controller !== p ? -1 : 1) * (giveUp ? -1 : 1);
      const sorted = withCharsCache(s, () => q.options.map((id) => ({ id, w: worth(id) }))).sort((a, b) => b.w - a.w);
      const n = q.min === q.max ? q.min : giveUp ? Math.max(q.min, sorted.filter((x) => x.w > 0).length) : q.max;
      return sorted.slice(0, Math.min(q.max, n)).map((x) => x.id);
    }
    case 'targets': {
      const harmful = HARMFUL.test(q.from?.text ?? q.prompt);
      const score = (i: number) => targetScore(s, p, [q.options[i]], harmful);
      const sorted = q.options.map((_, i) => i).sort((a, b) => score(b) - score(a));
      return sorted.slice(0, Math.max(q.min, Math.min(q.max, sorted.filter((i) => score(i) > 0).length)));
    }
    case 'divide': {
      const min = q.minimum ?? 0, out = q.options.map(() => min);
      let left = q.total - min * out.length;
      q.options.forEach((_, i) => { const k = i === q.options.length - 1 ? left : Math.min(left, Math.max(0, q.lethal[i] - min)); out[i] += k; left -= k; });
      return out;
    }
  }
  return rnd() < 0.5;
}

/** Answers worth trying, the quick one first. */
function answerOptions(ctx: BotContext, s: GameState, q: Question): unknown[] {
  const quick = quickAnswer(s, ctx.seat, q, ctx.rnd);
  const out: unknown[] = [quick];
  if (q.kind === 'yesno') out.push(true, false);
  if (q.kind === 'option') q.options.slice(0, 24).forEach((_, i) => out.push(i));
  if (q.kind === 'objects' || q.kind === 'targets') {
    const all: number[] = q.kind === 'objects'
      ? [...q.options].sort((a, b) => cardWorth(s, b) - cardWorth(s, a)) : q.options.map((_, i) => i);
    if (q.min === 0) out.push([]);
    if (q.min <= 1 && q.max >= 1) for (const x of all.length > 16 ? [...all.slice(0, 12), ...all.slice(-4)] : all) out.push([x]);
    if (q.max > 1) {
      for (let k = Math.max(2, q.min); k <= Math.min(q.max, all.length, 6); k++) {
        if (k === all.length && k <= 3) permutations(all).forEach((x) => out.push(x)); // an order
        else for (let i = 0; i + k <= all.length && i < 8; i++) out.push(all.slice(i, i + k));
        out.push(all.slice(-k), [...all.slice(-k)].reverse());
      }
      // The quick choice with one card swapped for another.
      const base = Array.isArray(quick) ? quick as number[] : [];
      for (const gone of base.slice(0, 3)) for (const x of all.slice(0, 8)) if (!base.includes(x)) out.push(base.map((y) => (y === gone ? x : y)));
    }
  }
  if (out.length < 8) for (const a of ctx.candidates()) if (a.type === 'answer' && out.length < 30) out.push(a.value);
  const seen = new Set<string>();
  return out.filter((v) => { const k = JSON.stringify(v); if (seen.has(k)) return false; seen.add(k); return true; });
}
const permutations = (xs: number[]): number[][] => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r])));

/** Keep or mulligan: enough mana, not too much, and something to do with it. */
function keepHand(s: GameState, seat: PlayerId, mulligans: number): boolean {
  const defs = s.players[seat].hand.map((id) => getDef(s.objects[id].def));
  const lands = defs.filter((d) => d.types.includes('Land')).length;
  const rocks = defs.filter((d) => isManaRock(d) && manaValue(d.cost) <= (lands ? 1 : 0)).length;
  const spells = defs.filter((d) => !d.types.includes('Land') && !isManaRock(d));
  const cheap = spells.filter((d) => manaValue(d.cost) <= 3).length;
  if (mulligans >= 2) return true;
  if (lands + rocks < 2 || (!lands && rocks < 3) || lands + rocks >= 6) return false;
  return lands + rocks >= 3 || cheap >= 2;
}

/** Cards to put on the bottom after a mulligan: one at a time, whichever leaves the best hand. */
function bottomCards(s: GameState, seat: PlayerId, n: number): ObjId[] {
  const hand = [...s.players[seat].hand], out: ObjId[] = [];
  const total = (ids: ObjId[]) => {
    const lands = ids.filter((id) => getDef(s.objects[id].def).types.includes('Land')).length;
    return handWorth(s, seat, ids, 1).reduce((a, b) => a + b, 0) - (lands < 2 ? 3 * (2 - lands) : 0) - ids.reduce((a, id) => a + 0.1 * manaValue(getDef(s.objects[id].def).cost), 0);
  };
  while (out.length < n) {
    let best = hand[0], bestV = -Infinity;
    for (const id of hand) { const v = total(hand.filter((x) => x !== id)); if (v > bestV) { bestV = v; best = id; } }
    out.push(best);
    hand.splice(hand.indexOf(best), 1);
  }
  return out;
}

// ---------- plays ----------

/** Mana p could spend on this action now: what's floating plus every free source. */
const manaFor = (s: GameState, p: PlayerId, a: Action) => Object.values(spendablePool(s, p, a)).reduce((x, y) => x + y, 0) + freeManaSources(s, p).reduce((n, m) => n + m.amount, 0);

/** Plays to consider at a priority in `s` (some may turn out illegal): no passing, and mana only from what automatic payment leaves alone. */
function plays(s: GameState, p: PlayerId, rnd: Rnd, samples: number): Action[] {
  const seen = new Set<string>(), out: Action[] = [];
  const add = (a: Action) => {
    const k = JSON.stringify(a);
    if (seen.has(k)) return;
    seen.add(k);
    if (!botMayUse(s, a)) return;
    if (a.type === 'activate') {
      const o = s.objects[a.source], ab = o && activatedOf(s, o)[a.ability]?.ab;
      if (!ab || (o.zone === 'battlefield' && ab.cost.tap && o.tapped)) return;
      if (ab.mana && !isBoost(s, o, a.ability)) return;
    }
    if (a.type === 'cast' || a.type === 'activate') {
      const cost = manaCostOf(s, p, a);
      if (cost && totalCost(cost) > manaFor(s, p, a)) return;
    }
    out.push(a);
  };
  withCharsCache(s, () => {
    for (let i = 0; i < samples; i++) for (const a of randomCandidates(s, rnd)?.actions ?? []) {
      add(a);
      // X: as much as there's mana for.
      if (a.type === 'cast' && a.x !== undefined) {
        const zero = manaCostOf(s, p, { ...a, x: 0 }), n = xCount(getDef(s.objects[a.card].def).cost) || 1;
        const x = zero ? Math.floor((manaFor(s, p, a) - totalCost(zero)) / n) : 0;
        if (x > 0) add({ ...a, x });
      }
    }
  });
  return out;
}

/**
 * With nothing on the stack, is this a moment to do things? On our turn, the main phases and combat; on theirs, combat
 * and the end step: whatever could be done earlier is better done later, knowing more.
 */
function rightMoment(s: GameState, me: PlayerId): boolean {
  if (s.stack.length) return true;
  if (s.active === me) return s.step === 'main1' || s.step === 'main2' || s.step === 'declareBlockers';
  return s.step === 'beginCombat' || s.step === 'declareAttackers' || s.step === 'declareBlockers' || s.step === 'end';
}

/** A card that only finds other cards is worth casting with mana to spare, though one card for another scores as nothing. */
const FINDS_CARDS = /\bdraw|scry|surveil|look at the top|search your library/i;
const inclination = (s: GameState, a: Action): number => {
  const o = a.type === 'cast' ? s.objects[a.card] : undefined;
  if (!o) return 0;
  const d = getDef(o.def);
  if (!d.types.includes('Instant') && !d.types.includes('Sorcery')) return 0;
  // Discard takes their best card, worth more than the blank it looks like here.
  if (/(player|opponent) (reveals their hand|discards)/i.test(d.text ?? '') && s.players[o.controller === 0 ? 1 : 0].hand.length) return 1.2;
  return FINDS_CARDS.test(d.text ?? '') ? 0.7 : 0;
};

interface Line { first: Action; state: GameState; score: number; boost: boolean; lean: number }

const isBoostAction = (s: GameState, a: Action) => a.type === 'activate' && !!s.objects[a.source] && !!activatedOf(s, s.objects[a.source])[a.ability]?.ab.mana;

/** The best play now, by trying sequences of them; null to pass. */
function bestPlay(ctx: BotContext, opp: OpponentModel, seed: number, budget: Budget): Action | null {
  const me = ctx.seat, root = ctx.imagined();
  const passed = simulate(root, me, { type: 'pass' }, mulberry(seed), opp, 120, budget);
  const baseline = passed ? scorePosition(passed.state, me) : scorePosition(root, me);
  const myMain = root.active === me && (root.step === 'main1' || root.step === 'main2') && !root.stack.length;
  // Lands first, then the most expensive spells, so a spent budget still leaves the likely ones tried.
  const order = (s: GameState) => (a: Action) => (a.type === 'playLand' ? 100 : a.type === 'cast' ? 50 + manaValue(getDef(s.objects[a.card]?.def ?? UNKNOWN).cost) : isBoostAction(s, a) ? 40 : 0);
  // Outside our main phases passing moves the game on (they draw, they attack...), so a play is judged after the same.
  const settled = (s: GameState): number => {
    if (myMain || s.over) return scorePosition(s, me);
    const r = s.pending?.kind === 'priority' && s.turn === root.turn && s.step === root.step ? simulate(s, me, { type: 'pass' }, mulberry(seed), opp, 120, budget) : null;
    return scorePosition(r?.state ?? s, me);
  };
  const expand = (s: GameState, from: Line | null, depth: number): Line[] => {
    const rank = order(s), out: Line[] = [];
    budget.left -= s.battlefield.length * (depth ? 8 : 24); // finding the plays costs too
    for (const a of plays(s, me, mulberry(seed + depth), depth ? 8 : 24).sort((x, y) => rank(y) - rank(x))) {
      if (budget.spent) break;
      const r = simulate(s, me, a, mulberry(seed), opp, 120, budget);
      if (!r) continue;
      const lean = (from?.lean ?? 0) + inclination(s, a);
      out.push({ first: from?.first ?? a, state: r.state, score: settled(r.state) + lean - 0.02 * depth, boost: isBoostAction(s, a), lean });
    }
    return out;
  };
  let lines = expand(root, null, 0);
  const all = [...lines];
  if (myMain) for (let depth = 1; depth < DEPTH && !budget.spent; depth++) {
    // The best lines go on, and always one that just made mana: it looks bad until the mana is spent.
    const going = lines.filter((l) => !l.state.over && l.state.turn === root.turn && l.state.step === root.step && l.state.pending?.kind === 'priority').sort((a, b) => b.score - a.score);
    const next = going.slice(0, WIDTH);
    for (const l of going.filter((x) => x.boost && !next.includes(x)).slice(0, 2)) next.push(l);
    lines = next.flatMap((l) => expand(l.state, l, depth));
    all.push(...lines);
  }
  for (const l of all.sort((a, b) => b.score - a.score)) {
    if (l.score <= baseline + MARGIN) return null;
    if (ctx.isLegal(l.first)) return l.first;
  }
  return null;
}

// ---------- combat ----------

const opponentOf = (p: PlayerId) => (1 - p) as PlayerId;

/** The opponent, when we attack in a simulation: the best few blocks by the quick math, and of those the one that really is worst for us. */
function bestBlocker(me: PlayerId, seed: number, budget: Budget): OpponentModel {
  return {
    blocks(s) {
      const options = new Combat(s, me).blocksFor(currentAttack(s), 3).map((x): Action => ({ type: 'block', blocks: x.blocks }));
      let best = options[0] ?? { type: 'block', blocks: [] }, bestScore = Infinity;
      for (const b of options.length > 1 ? options : []) {
        if (budget.spent) break;
        budget.charge(s);
        let r;
        try { r = apply(s, opponentOf(me), b); } catch { continue; }
        if (r.error) continue;
        const end = continueSim(r.state, me, mulberry(seed), {}, s.turn, 120, budget);
        if (!end) continue;
        const v = scorePosition(end.state, me);
        if (v < bestScore) { best = b; bestScore = v; }
      }
      return best;
    },
  };
}

/** Attacks worth playing out: not attacking, then the best by the quick math, then the simple ones. */
function attacksToTry(s: GameState, me: PlayerId): Action[] {
  if (s.pending?.kind !== 'attackers') return [];
  const simple = attackOptions(s, me);
  const toAttack = (a: Action): Attack => new Map(a.type === 'attack' ? a.attackers.map((id) => [id, a.at?.[id] ?? 'face']) : []);
  const best = new Combat(s, me).attacks(s.pending.options, simple.slice(0, 1).map(toAttack), 10);
  const out: Action[] = [{ type: 'attack', attackers: [] }, ...best.map(({ attack }): Action => {
    const at = Object.fromEntries([...attack].filter(([, p]) => p !== 'face')) as Record<ObjId, ObjId>;
    return { type: 'attack', attackers: [...attack.keys()], ...(Object.keys(at).length ? { at } : {}) };
  }), ...simple];
  const seen = new Set<string>();
  return out.filter((a) => { const k = [...toAttack(a)].map((x) => x.join('@')).sort().join(); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** Blocks: the best simple one, then improved one blocker at a time (double blocks, several blocks). */
function bestBlocks(ctx: BotContext, opp: OpponentModel, seed: number, budget: Budget): Action {
  const s = ctx.imagined(), me = ctx.seat;
  type Block = Extract<Action, { type: 'block' }>;
  let best: Block = { type: 'block', blocks: [] }, bestScore = -Infinity;
  const tried = new Set<string>();
  const attempt = (b: Block): boolean => {
    const k = b.blocks.map((x) => `${x.blocker}>${x.attacker}`).sort().join();
    if (tried.has(k) || budget.spent) return false;
    tried.add(k);
    const r = simulate(s, me, b, mulberry(seed), opp, 120, budget);
    if (!r) return false;
    const v = scorePosition(r.state, me);
    if (v <= bestScore + 0.01) return false;
    best = b; bestScore = v;
    return true;
  };
  // The best by the quick combat math first (double blocks and all), played out for real.
  const combat = new Combat(s, opponentOf(me)), attack = currentAttack(s);
  for (const x of combat.blocksFor(attack, 10)) attempt({ type: 'block', blocks: x.blocks });
  for (const b of blockOptions(s, me, 12)) attempt(b as Block);
  const options = s.pending?.kind === 'blockers' ? s.pending.options : [];
  for (let round = 0; round < 4 && !budget.spent; round++) {
    const from = best.blocks;
    let better = false;
    for (const b of options) for (const a of s.combat?.attackers ?? []) {
      if (from.some((x) => x.blocker === b && x.attacker === a) || !canBlock(s, obj(s, b), obj(s, a))) continue;
      better = attempt({ type: 'block', blocks: [...from.filter((x) => x.blocker !== b), { blocker: b, attacker: a }] }) || better;
    }
    if (!better) break;
  }
  return best;
}

export const expertPolicy: BotPolicy = {
  id: 'expert',
  label: 'Expert',
  decide(ctx) {
    const { view: s, seat } = ctx;
    const seed = Math.floor(ctx.rnd() * 2 ** 31);
    const budget = new Budget(s.pending?.kind === 'attackers' ? 2 * STEP_BUDGET : STEP_BUDGET); // one attack a turn: worth more thought
    const opp: OpponentModel = {
      ...bestBlocker(seat, seed, budget),
      answers: (x, p, q) => quickAnswer(x, p, q, mulberry(seed)),
    };
    const d = s.pending;
    if (d?.kind === 'question') {
      const q = d.question;
      if (q.kind === 'yesno' && q.mulligan !== undefined) return { type: 'answer', value: keepHand(s, seat, q.mulligan) };
      if (q.kind === 'objects' && q.mulligan !== undefined) return { type: 'answer', value: bottomCards(s, seat, q.min) };
      const world = ctx.imagined();
      let best: Action | undefined, bestScore = -Infinity;
      for (const value of answerOptions(ctx, world, q)) {
        const a: Action = { type: 'answer', value };
        if (budget.spent && best) break;
        let r;
        try { r = apply(world, seat, a); } catch { continue; }
        if (r.error) continue;
        budget.charge(world);
        const end = continueSim(r.state, seat, mulberry(seed), opp, world.turn, 120, budget);
        if (!end) continue;
        const v = scorePosition(end.state, seat);
        if (v > bestScore + (best ? 0.02 : 0)) { best = a; bestScore = v; } // the quick answer wins ties
      }
      return best ?? { type: 'answer', value: quickAnswer(s, seat, q, ctx.rnd) };
    }
    if (d?.kind === 'attackers') {
      const world = ctx.imagined();
      const scored: { a: Action; v: number }[] = [];
      for (const a of attacksToTry(world, seat)) {
        if (budget.spent) break;
        const r = simulate(world, seat, a, mulberry(seed), opp, 120, budget);
        if (r) scored.push({ a, v: scorePosition(r.state, seat) });
      }
      scored.sort((x, y) => y.v - x.v);
      return scored.find((x) => ctx.isLegal(x.a))?.a ?? ctx.candidates()[0];
    }
    if (d?.kind === 'blockers') return bestBlocks(ctx, opp, seed, budget);
    if (d?.kind === 'priority') {
      if (!rightMoment(s, seat) || !worthThinking(s, seat)) return { type: 'pass' };
      return bestPlay(ctx, opp, seed, budget) ?? { type: 'pass' };
    }
    return undefined;
  },
};
