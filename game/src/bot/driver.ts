// Runs a policy for one decision: builds its view, calls it, and makes sure the answer is legal.
// Used the same way by the server room, the arena script and tests.
import { apply, type Action } from '../engine/engine';
import type { GameState, PlayerId } from '../engine/types';
import { redact } from '../engine/view';
import { botMayUse, legalCandidates } from './candidates';
import { imagine } from './imagine';
import type { BotContext, BotPolicy, Rnd } from './types';

/** Is it this seat's turn to decide something? */
export const botToAct = (s: GameState, seat: PlayerId): boolean =>
  !s.over && !!s.pending && s.pending.kind !== 'gameOver' && s.pending.player === seat;

/** Deterministic randomness for one decision: a seed plus the game position. */
export function mulberry(seed: number): Rnd {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Activating the same thing over and over (Basalt Monolith untapping itself) would never end: enough is enough. */
const MAX_REPEATS = 6;
function isLoop(s: GameState, seat: PlayerId, a: Action): boolean {
  return a.type === 'activate' && s.turnLog.filter((e) => e.kind === 'activated' && !e.mana && e.source === a.source && e.controller === seat).length >= MAX_REPEATS;
}

export interface BotChoice { action: Action; fallback?: string }

export async function chooseAction(s: GameState, seat: PlayerId, policy: BotPolicy, rnd: Rnd): Promise<BotChoice> {
  let cached: Action[] | null = null;
  const isLegal = (a: Action) => { try { return !apply(s, seat, a).error; } catch { return false; } };
  const view = redact(s, seat);
  let world: GameState | null = null;
  const ctx: BotContext = {
    view, seat, rnd, isLegal,
    imagined: () => (world ??= imagine(s, view, seat, rnd)),
    ownDeck: Object.values(s.objects).filter((o) => o.owner === seat && !o.token).map((o) => o.def).sort(),
    candidates: () => (cached ??= legalCandidates(s, seat, rnd)),
  };
  let why: string;
  const q = s.pending?.kind === 'question' ? s.pending.question : null;
  if (q?.kind === 'yesno' && q.botNo) return { action: { type: 'answer', value: false } };
  try {
    const a = await policy.decide(ctx);
    if (a && !botMayUse(s, a) && s.pending?.kind === 'priority') return { action: { type: 'pass' } };
    if (a && isLoop(s, seat, a)) return { action: { type: 'pass' } };
    if (a && isLegal(a)) return { action: a };
    why = a ? `illegal ${a.type}` : 'no choice';
  } catch (e) {
    why = `error: ${(e as Error).message}`;
  }
  // Fall back: pass if that's allowed, else the first legal candidate, else whatever the random bot finds.
  const pass: Action = { type: 'pass' };
  if (s.pending?.kind === 'priority' && isLegal(pass)) return { action: pass, fallback: why };
  const c = ctx.candidates();
  if (c.length) return { action: c[0], fallback: why };
  const more = legalCandidates(s, seat, rnd, 200);
  if (more.length) return { action: more[0], fallback: why };
  throw new Error(`bot found no legal action (${why})`);
}
