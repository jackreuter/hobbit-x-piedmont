// Two-ply lookahead (experimental). The smart bot judges a move by the position right after it; this bot
// plays a shortlist of moves on through the opponent's next turn, so it sees the crack-back: what the
// opponent does to a board that attacked with everything, or tapped out, or held blockers back.
//
// Hidden cards are guessed fairly (../worlds.ts: from the cube list and the cards shown so far, no deck lists),
// several times over, and each candidate's score is averaged over those worlds. Within a world every
// candidate gets the same rollout (same guesses, same random answers), so the comparison is like for
// like. In a rollout both sides play like the basic bot: lands and the biggest spell they can afford in
// their main phases (only cards that fit their untapped mana are tried), safe attacks, sensible blocks. It ends at this seat's next main phase.
//
// Main-phase moves are shortlisted by smart's one-move score first (rollouts are costly); attacks and
// blocks are few enough to roll out directly. Every other decision is smart's.
import { activatedOf } from '../../engine/abilities';
import { apply, type Action } from '../../engine/engine';
import { randomAnswer, randomCandidates } from '../../engine/legal';
import { manaValue } from '../../engine/mana';
import { getDef } from '../../engine/registry';
import type { GameState, ObjId, PlayerId } from '../../engine/types';
import { mulberry } from '../driver';
import { evaluate } from '../evaluate';
import { encode } from '../learn/features';
import { Budget, determinize, simulate } from '../sim';
import type { BotPolicy, Rnd } from '../types';
import { sampleWorld } from '../worlds';
import { cardText, chooseAttackers, chooseBlocks, HARMFUL, targetScore } from './basic';
import { blockOptions, searchPolicy, type Scorer } from './smart';

export interface DeepOptions {
  /** Main-phase moves rolled out (the best by one-move score), besides passing. */
  shortlist: number;
  /** Attack or block options rolled out, the most promising first. */
  combatOptions: number;
  /** Guessed worlds per decision; 0 means one world of blank cards (the opponent can't cast anything). */
  worlds: number;
  /** Whether players cast spells in rollouts (like the basic bot) or only attack and block. */
  cast: boolean;
  /** Whether players also cast affordable instants and flash cards in rollouts (responses, tricks, end of turn). */
  instants: boolean;
  /** Work for the one-move shortlist (see Budget; ~0.03 ms a unit). */
  shortlistBudget: number;
  /** Work for all the rollouts of one decision. */
  rolloutBudget: number;
  /** A move must beat passing by this much. */
  margin: number;
  /**
   * If set, players in rollouts choose their main-phase spell by this scorer (a distilled model) instead of
   * the basic bot's rule of thumb: up to three candidate casts are each played and resolved, and the best
   * scored one is kept if it beats casting nothing. Costlier rollouts, a more realistic opponent.
   */
  guide?: Scorer;
}
export const DEEP_DEFAULTS: DeepOptions = { shortlist: 3, combatOptions: 5, worlds: 4, cast: true, instants: false, shortlistBudget: 30_000, rolloutBudget: 150_000, margin: 0.05 };

/** Counters for diagnosing the bot: decisions searched, rollouts, rollouts that failed or ran out of work. */
export const deepStats = { decisions: 0, rollouts: 0, failed: 0, fallbacks: 0, guidedCasts: 0, guidedHolds: 0 };

const legalIn = (s: GameState, p: PlayerId) => (a: Action) => { try { return !apply(s, p, a).error; } catch { return false; } };

/** Mana a player could make right now: their pool plus untapped permanents with a mana ability (roughly). */
function manaAvailable(s: GameState, p: PlayerId): number {
  let n = Object.values(s.players[p].manaPool).reduce((a, b) => a + b, 0);
  for (const id of s.battlefield) {
    const o = s.objects[id];
    if (o.controller === p && !o.tapped && activatedOf(s, o).some(({ ab }) => ab.mana)) n++;
  }
  return n;
}

/**
 * The basic bot's main-phase play, made cheap for rollouts: a land if one can still be played, else the
 * most expensive spell it can afford, aimed like the basic bot aims. Only cards whose mana value fits the
 * mana available are tried (most turns that's few or none), and at most three attempts are made, since
 * every attempt copies the whole game. Returns the state after the play, or null to pass.
 */
function quickMain(s: GameState, p: PlayerId, rnd: Rnd, budget: Budget, guide?: Scorer): GameState | null {
  return quickCast(s, p, rnd, budget, () => true, true, guide);
}

/** Let the stack resolve with nobody responding (questions answered at random); null if it can't. */
function settle(s: GameState, rnd: Rnd, budget: Budget): GameState | null {
  for (let n = 0; n < 30 && s.stack.length && !s.over; n++) {
    const d = s.pending;
    if (!d || d.kind === 'gameOver') return s;
    const a: Action = d.kind === 'question' ? { type: 'answer', value: randomAnswer(d.question, rnd) } : { type: 'pass' };
    budget.charge(s);
    try { const r = apply(s, d.player, a); if (r.error) return null; s = r.state; } catch { return null; }
  }
  return s.stack.length && !s.over ? null : s;
}

const isFast = (k: string) => { const d = getDef(k); return d.types.includes('Instant') || (d.keywords ?? []).includes('flash'); };

/**
 * An instant or flash card the player can afford, cast the moment a fit chance comes: in response to a
 * spell, after blockers are declared, or at the end of the other player's turn. Once per step at most.
 */
function quickInstant(s: GameState, p: PlayerId, rnd: Rnd, budget: Budget): GameState | null {
  return quickCast(s, p, rnd, budget, isFast, false);
}

function quickCast(s: GameState, p: PlayerId, rnd: Rnd, budget: Budget, fits: (key: string) => boolean, land: boolean, guide?: Scorer): GameState | null {
  const hand = s.players[p].hand.filter((id) => s.objects[id] && fits(s.objects[id].def));
  const tryAct = (a: Action): GameState | null => {
    budget.charge(s);
    try { const r = apply(s, p, a); return r.error ? null : r.state; } catch { return null; }
  };
  if (land && s.players[p].landsPlayed === 0) {
    const land = hand.find((id) => getDef(s.objects[id].def).types.includes('Land'));
    if (land !== undefined) { const r = tryAct({ type: 'playLand', card: land }); if (r) return r; }
  }
  const mana = manaAvailable(s, p);
  const mvOf = (id: ObjId) => manaValue(getDef(s.objects[id].def).cost);
  if (!mana) return null;
  const affordable = new Set(hand.filter((id) => !getDef(s.objects[id].def).types.includes('Land') && mvOf(id) <= mana));
  if (!affordable.size) return null;
  // Ways to cast them: plain, plus a few random target choices from the engine's move generator.
  const casts: Extract<Action, { type: 'cast' }>[] = [...affordable].map((card) => ({ type: 'cast', card }));
  for (let i = 0; i < 3; i++) {
    for (const a of randomCandidates(s, rnd)?.actions ?? []) if (a.type === 'cast' && affordable.has(a.card)) casts.push(a);
  }
  const scored = casts.map((c) => {
    const harmful = HARMFUL.test(cardText(s, c.card)), targets = (c.targets ?? []).flat();
    const aim = targetScore(s, p, targets, harmful);
    return { c, v: targets.length && aim < 0 ? -Infinity : mvOf(c.card) * 10 + (c.x ?? 0) * 5 + (c.kicked ?? 0) * 3 + aim };
  }).filter((x) => x.v > -Infinity).sort((a, b) => b.v - a.v);
  const tried = new Set<string>();
  if (guide) {
    // Play out the top few and keep the one the scorer likes best, if it beats casting nothing.
    let best: GameState | null = null, bestV = guide(s, p);
    for (const { c } of scored) {
      const k = JSON.stringify(c);
      if (tried.has(k)) continue;
      tried.add(k);
      const r = tryAct(c), done = r && settle(r, rnd, budget);
      if (done) { const v = guide(done, p); if (v > bestV) { best = done; bestV = v; } }
      if (tried.size >= 3) break;
    }
    if (best) deepStats.guidedCasts++; else deepStats.guidedHolds++;
    return best;
  }
  for (const { c } of scored) {
    const k = JSON.stringify(c);
    if (tried.has(k)) continue;
    tried.add(k);
    const r = tryAct(c);
    if (r) return r;
    if (tried.size >= 3) break;
  }
  return null;
}

/**
 * Play the game on from `s` until `me` is at priority in their own next main phase 1 (a later turn than
 * `turn`), or the game ends. Both sides attack and block like the basic bot, and cast like it if `cast`.
 */
export function rollout(s: GameState, me: PlayerId, turn: number, rnd: Rnd, budget: Budget, cast = true, maxSteps = 600, instants = false, guide?: Scorer): GameState | null {
  const triedInstant = new Set<string>();
  for (let n = 0; n < maxSteps; n++) {
    if (budget.spent) return null;
    budget.charge(s);
    const d = s.pending;
    if (!d || d.kind === 'gameOver' || s.over) return s;
    if (s.active === me && s.turn > turn && s.step === 'main1' && d.kind === 'priority' && d.player === me && !s.stack.length) return s;
    const none: Action = d.kind === 'blockers' ? { type: 'block', blocks: [] } : { type: 'attack', attackers: [] };
    const main = d.kind === 'priority' && cast && s.active === d.player && (s.step === 'main1' || s.step === 'main2') && !s.stack.length;
    if (main) {
      const played = quickMain(s, d.player, rnd, budget, guide);
      if (played) { s = played; continue; }
    }
    const chance = d.kind === 'priority' && instants && (
      (s.stack.length > 0 && s.stack[s.stack.length - 1].controller !== d.player)
      || s.step === 'declareBlockers' || (s.step === 'end' && s.active !== d.player));
    if (chance) {
      const key = `${s.turn}:${s.step}:${s.stack.length}:${d.player}`;
      if (!triedInstant.has(key)) {
        triedInstant.add(key);
        const played = quickInstant(s, d.player, rnd, budget);
        if (played) { s = played; continue; }
      }
    }
    const a: Action = d.kind === 'attackers' ? chooseAttackers(s, d.player, legalIn(s, d.player)) ?? none
      : d.kind === 'blockers' ? chooseBlocks(s, d.player, legalIn(s, d.player)) ?? none
      : d.kind === 'question' ? { type: 'answer', value: randomAnswer(d.question, rnd) }
      : { type: 'pass' };
    try {
      let r = apply(s, d.player, a);
      if (r.error && (d.kind === 'attackers' || d.kind === 'blockers')) r = apply(s, d.player, none);
      else if (r.error && d.kind === 'priority') r = apply(s, d.player, { type: 'pass' });
      if (r.error) return null;
      s = r.state;
    } catch {
      return null;
    }
  }
  return null;
}

/** Ways to attack, the most promising first: none, the basic bot's, everything, each alone, all but each. */
function attackOptions(s: GameState, p: PlayerId): Action[] {
  if (s.pending?.kind !== 'attackers') return [];
  const ids = s.pending.options;
  const sets: ObjId[][] = [[]];
  const basic = chooseAttackers(s, p, legalIn(s, p));
  if (basic?.type === 'attack') sets.push(basic.attackers);
  sets.push([...ids]);
  for (const id of ids) sets.push([id]);
  for (const id of ids) sets.push(ids.filter((x) => x !== id));
  const seen = new Set<string>();
  return sets.filter((x) => { const k = [...x].sort().join(','); if (seen.has(k)) return false; seen.add(k); return true; })
    .map((attackers) => ({ type: 'attack', attackers }));
}

const isManaAbility = (s: GameState, a: Action) =>
  a.type === 'activate' && !!s.objects[a.source] && !!activatedOf(s, s.objects[a.source])[a.ability]?.ab.mana;

/**
 * Average score of each action over the guessed worlds (null where too few rollouts finished). Work is
 * split evenly so the last options aren't starved by the first.
 */
function rollAll(view: GameState, me: PlayerId, ownDeck: string[] | undefined, actions: Action[], seed: number, o: DeepOptions, score: Scorer): (number | null)[] {
  const worlds = o.worlds > 0
    ? Array.from({ length: o.worlds }, (_, w) => sampleWorld(view, mulberry(seed + 101 * (w + 1)), ownDeck ? { seat: me, deck: ownDeck } : undefined))
    : [determinize(view)];
  const each = o.rolloutBudget / (worlds.length * Math.max(1, actions.length));
  const sums = actions.map(() => 0), ns = actions.map(() => 0);
  worlds.forEach((world, w) => {
    actions.forEach((a, i) => {
      let r;
      try { r = apply(world, me, a); } catch { return; }
      if (r.error) return;
      const end = rollout(r.state, me, view.turn, mulberry(seed + w), new Budget(each), o.cast, 600, o.instants, o.guide);
      deepStats.rollouts++;
      if (!end) { deepStats.failed++; return; }
      sums[i] += score(end, me);
      ns[i]++;
    });
  });
  return actions.map((_, i) => (ns[i] * 2 >= worlds.length ? sums[i] / ns[i] : null));
}

/** One recorded judgement, for distilling the search into a fast model (src/bot/learn/distill.ts). */
export interface DistillSample {
  dense: number[]; idx: number[]; val: number[];
  /** Deep's averaged rollout score. */ y: number;
  /** Which decision it belongs to (samples of one decision are alternatives to each other). */ g: number;
}
let decisionNo = 0;
let recorder: ((s: DistillSample) => void) | null = null;
/** Record every judgement deep makes from now on (null stops). */
export function setDeepRecorder(f: ((s: DistillSample) => void) | null): void { recorder = f; }

/**
 * Record each judged move: the position right after it (as the one-move search would score it) and the
 * score deep gave it after playing on through the opponent's turn. The position is encoded from this
 * seat's view only, like everything the learned model reads.
 */
function record(view: GameState, me: PlayerId, actions: Action[], values: (number | null)[], seed: number): void {
  if (!recorder) return;
  const sim = determinize(view), g = decisionNo++;
  actions.forEach((a, i) => {
    if (values[i] === null) return;
    const r = simulate(sim, me, a, mulberry(seed), {}, 120);
    if (!r) return;
    const e = encode(r.state, me);
    recorder!({ dense: [...e.dense], idx: e.idx, val: e.val, y: values[i]!, g });
  });
}

/**
 * Whether the rollouts tell the options apart. When every one ends the same way (all lost, or all won,
 * within the horizon) they don't, and picking the first would mean passing: a losing bot would stop
 * playing lands and spells. Then the one-move search decides, which still makes the best of the position.
 */
function separates(scores: (number | null)[]): boolean {
  const v = scores.filter((x): x is number => x !== null);
  return v.length > 1 && Math.max(...v) - Math.min(...v) > 1e-6;
}

function pick(actions: Action[], scores: (number | null)[]): Action | null {
  let best: Action | null = null, bestScore = -Infinity;
  scores.forEach((v, i) => { if (v !== null && v > bestScore) { best = actions[i]; bestScore = v; } });
  return best;
}

export function deepPolicy(id: string, label: string, score: Scorer = evaluate, opts: Partial<DeepOptions> = {}): BotPolicy {
  const o = { ...DEEP_DEFAULTS, ...opts };
  const smart = searchPolicy(`${id}-base`, label, score);
  return {
    id,
    label,
    async decide(ctx) {
      const { view: s, seat } = ctx;
      const kind = s.pending?.kind;
      const myMain = kind === 'priority' && s.active === seat && (s.step === 'main1' || s.step === 'main2') && !s.stack.length;
      if (kind !== 'attackers' && kind !== 'blockers' && !myMain) return smart.decide(ctx);
      deepStats.decisions++;
      const seed = Math.floor(ctx.rnd() * 2 ** 31);

      if (kind === 'attackers' || kind === 'blockers') {
        const options = (kind === 'attackers' ? attackOptions(s, seat) : blockOptions(s, seat, o.combatOptions))
          .filter(ctx.isLegal).slice(0, o.combatOptions);
        if (options.length < 2) return smart.decide(ctx);
        const values = rollAll(s, seat, ctx.ownDeck, options, seed, o, score);
        record(s, seat, options, values, seed);
        if (!separates(values)) return smart.decide(ctx);
        return pick(options, values) ?? smart.decide(ctx);
      }

      // Main phase: shortlist by one-move score, then roll out the shortlist and passing.
      const pass: Action = { type: 'pass' };
      const options = ctx.candidates().filter((a) => a.type !== 'pass' && a.type !== 'concede' && !isManaAbility(s, a));
      if (!options.length) return pass;
      const rank = (a: Action) => a.type === 'playLand' ? 0 : a.type === 'cast' ? 1 : 2;
      const mv = (a: Action) => (a.type === 'cast' && s.objects[a.card] ? manaValue(getDef(s.objects[a.card].def).cost) : 0);
      options.sort((a, b) => rank(a) - rank(b) || mv(b) - mv(a));
      const sim = determinize(s);
      const quick = new Budget(o.shortlistBudget);
      const scored: { a: Action; v: number }[] = [];
      for (const a of options) {
        if (quick.spent) break;
        const r = simulate(sim, seat, a, mulberry(seed), {}, 120, quick);
        if (r) scored.push({ a, v: score(r.state, seat) });
      }
      scored.sort((x, y) => y.v - x.v);
      const short = [pass, ...scored.slice(0, o.shortlist).map((x) => x.a)];
      const values = rollAll(s, seat, ctx.ownDeck, short, seed, o, score);
      record(s, seat, short, values, seed);
      if (values[0] === null) { deepStats.fallbacks++; return smart.decide(ctx); } // no baseline to compare with
      if (!separates(values)) return smart.decide(ctx);
      let best = 0;
      for (let i = 1; i < short.length; i++) if (values[i] !== null && values[i]! > values[best]!) best = i;
      return best > 0 && values[best]! > values[0] + o.margin ? short[best] : pass;
    },
  };
}

/** Fair guesses of hidden cards over 4 worlds, and rollouts in which both sides cast spells. */
export const deepPolicyDefault: BotPolicy = deepPolicy('deep', 'Deep');
/** Rollouts in which both sides also cast affordable instants and flash cards. */
export const deepInstantsPolicy: BotPolicy = deepPolicy('deep-instants', 'Deep with instants (experimental)', evaluate, { instants: true });
/** The first version, for comparison: blank hidden cards, nobody casts in rollouts. */
export const deepBlindPolicy: BotPolicy = deepPolicy('deep-blind', 'Deep, blind (experimental)', evaluate, { shortlist: 4, combatOptions: 6, worlds: 0, cast: false, rolloutBudget: 90_000 });
