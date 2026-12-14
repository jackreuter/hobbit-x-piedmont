// Looking ahead from what a bot can see. The redacted view has no objects for hidden cards (the
// opponent's hand, both libraries), so `determinize` fills them with blank placeholder cards; then
// `simulate` plays an action and carries the game on (the opponent passing, or blocking as asked)
// until the bot has its next real decision.
import { clone } from '../engine/clone';
import { apply, mustAttackers, type Action } from '../engine/engine';
import { randomAnswer } from '../engine/legal';
import { hasDef, register } from '../engine/registry';
import type { GameObject, GameState, PlayerId, Question, Step } from '../engine/types';
import type { Rnd } from './types';

/** A card the bot can't see. It has no types or abilities, so it never does anything in a simulation. */
export const UNKNOWN = 'bot-unknown';
if (!hasDef(UNKNOWN)) register({ key: UNKNOWN, name: 'Unknown card', types: [], colors: [] });

/** A playable copy of a redacted view: hidden cards become placeholder objects. */
export function determinize(view: GameState): GameState {
  const s = clone(view);
  s.autoPay = true; // inside the simulation both sides pay their costs automatically
  s.simulated = true;
  for (const p of s.players) {
    for (const zone of ['hand', 'library'] as const) {
      p[zone] = p[zone].map((id) => {
        if (s.objects[id]) return id;
        const o: GameObject = {
          id: s.nextId++, def: UNKNOWN, owner: p.id, controller: p.id, zone, token: false, tapped: false, damage: 0,
          deathtouchDamage: false, counters: {}, attachedTo: null, controlSince: 0, timestamp: s.timestamp++,
        };
        s.objects[o.id] = o;
        return o.id;
      });
    }
  }
  return s;
}

/** How the opponent behaves inside a simulation. */
export interface OpponentModel {
  /** How both players answer questions. Default: a seeded random answer. */
  answers?(s: GameState, p: PlayerId, q: Question): unknown;
  /** Blocks for the opponent when they must declare blockers. Default: no blocks. */
  blocks?(s: GameState): Action;
  /** Attackers for the opponent. Default: no attack. */
  attacks?(s: GameState): Action;
}

const COMBAT: Step[] = ['declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage'];

export interface SimResult { state: GameState; steps: number }

/**
 * How much lookahead a decision may do, counted in work rather than time (Cloudflare Workers don't advance
 * the clock while code runs). An engine step costs roughly in proportion to what's on the battlefield, so
 * each one is charged that (at least 10): about 0.03 ms per unit.
 */
export class Budget {
  constructor(public left: number) {}
  get spent(): boolean { return this.left <= 0; }
  /** Charge one engine step from `s`. Combat steps (attacks, blocks, damage, their triggers) cost several times more. */
  charge(s: GameState, combat = COMBAT.includes(s.step) || s.pending?.kind === 'attackers' || s.pending?.kind === 'blockers'): void {
    this.left -= Math.max(10, s.battlefield.length + s.stack.length) * (combat ? 8 : 1);
  }
}

/**
 * Apply `action` for `me`, then keep the game going until `me` has a real decision again: a priority with
 * an empty stack outside the middle of combat, or an attack/block declaration. The opponent passes
 * (and blocks or attacks per `opp`); `me` passes while the stack resolves; questions get a seeded
 * random answer. Returns null if the action is illegal or the engine fails on the placeholders.
 */
export function simulate(start: GameState, me: PlayerId, action: Action, rnd: Rnd, opp: OpponentModel = {}, maxSteps = 120, budget?: Budget): SimResult | null {
  let s: GameState;
  if (budget) { if (budget.spent) return null; budget.charge(start); }
  try {
    const r = apply(start, me, action);
    if (r.error) return null;
    s = r.state;
  } catch {
    return null;
  }
  return continueSim(s, me, rnd, opp, start.turn, maxSteps, budget);
}

/** Carry a game on from `s` until `me` has a real decision (see simulate). */
export function continueSim(s: GameState, me: PlayerId, rnd: Rnd, opp: OpponentModel = {}, turn = s.turn, maxSteps = 120, budget?: Budget): SimResult | null {
  const answer = (p: PlayerId, q: Question): Action => ({ type: 'answer', value: opp.answers ? opp.answers(s, p, q) : randomAnswer(q, rnd) });
  for (let n = 0; n < maxSteps; n++) {
    if (budget) { if (budget.spent) return null; budget.charge(s); }
    const d = s.pending;
    if (!d || d.kind === 'gameOver' || s.over) return { state: s, steps: n };
    let a: Action;
    if (d.player === me) {
      if (d.kind === 'attackers' || d.kind === 'blockers') return { state: s, steps: n };
      if (d.kind === 'priority' && !s.stack.length && (!COMBAT.includes(s.step) || s.turn !== turn)) return { state: s, steps: n };
      a = d.kind === 'question' ? answer(d.player, d.question) : { type: 'pass' };
    } else {
      a = d.kind === 'blockers' ? (opp.blocks?.(s) ?? { type: 'block', blocks: [] })
        : d.kind === 'attackers' ? (opp.attacks?.(s) ?? { type: 'attack', attackers: [] })
        : d.kind === 'question' ? answer(d.player, d.question)
        : { type: 'pass' };
    }
    try {
      let r = apply(s, d.player, a);
      if (r.error && (d.kind === 'blockers' || d.kind === 'attackers')) {
        r = apply(s, d.player, d.kind === 'blockers' ? { type: 'block', blocks: [] } : { type: 'attack', attackers: mustAttackers(s, d.options) });
      }
      if (r.error && d.kind === 'question') r = apply(s, d.player, { type: 'answer', value: randomAnswer(d.question, rnd) });
      if (r.error) return null;
      s = r.state;
    } catch {
      return null;
    }
  }
  return { state: s, steps: maxSteps };
}
