// Small helpers for per-card tests.
import { BASICS } from '../src/cards';
import type { Action } from '../src/engine/engine';
import { chars, obj } from '../src/engine/state';
import type { GameState, ObjId, PlayerId, Question, ZoneName } from '../src/engine/types';
import { act, find } from './helpers';

export const W = BASICS.W, U = BASICS.U, B = BASICS.B, R = BASICS.R, G = BASICS.G;

export const pend = (s: GameState) => s.pending as { kind: string; player: PlayerId; question?: Question };
export const question = (s: GameState) => pend(s).question!;

/** Cast a card from p's hand (or another zone) with the given extra action fields. */
export function cast(s: GameState, p: PlayerId, key: string, extra: Partial<Extract<Action, { type: 'cast' }>> = {}, zone: ZoneName = 'hand'): GameState {
  const ids = zone === 'battlefield' ? s.battlefield : (s.players[p][zone as 'hand'] as ObjId[]);
  const id = ids.find((i) => s.objects[i].def === key);
  if (id === undefined) throw new Error(`${key} not in ${zone}`);
  return act(s, p, { type: 'cast', card: id, ...extra });
}

export function activate(s: GameState, p: PlayerId, key: string, ability: number, extra: Partial<Extract<Action, { type: 'activate' }>> = {}, zone: ZoneName = 'battlefield'): GameState {
  const ids = zone === 'battlefield' ? s.battlefield.filter((i) => s.objects[i].controller === p) : (s.players[p][zone as 'hand'] as ObjId[]);
  const id = ids.find((i) => s.objects[i].def === key);
  if (id === undefined) throw new Error(`${key} not in ${zone}`);
  return act(s, p, { type: 'activate', source: id, ability, ...extra });
}

/** Default answer to a question (first legal choice). */
export function defaultAnswer(q: Question): unknown {
  switch (q.kind) {
    case 'yesno': return true;
    case 'option': return 0;
    case 'objects': return q.options.slice(0, q.min);
    case 'targets': return q.options.slice(0, q.min).map((_, i) => i);
    case 'divide': { const out = q.options.map(() => q.minimum ?? 0); out[0] += q.total - out.reduce((a, b) => a + b, 0); return out; }
  }
}

/**
 * Pass and answer until the stack is empty and someone has priority again. Answers are used in
 * order for questions; a function answer gets the question. Unanswered questions get defaults.
 */
export function settle(s: GameState, answers: unknown[] = [], max = 60): GameState {
  const queue = [...answers];
  for (let i = 0; i < max; i++) {
    const d = pend(s);
    if (d.kind === 'question') {
      let v = queue.length ? queue.shift() : defaultAnswer(d.question!);
      if (typeof v === 'function') v = (v as (q: Question) => unknown)(d.question!);
      s = act(s, d.player, { type: 'answer', value: v });
      continue;
    }
    if (d.kind === 'priority' && (s.stack.length || s.triggerQueue.length)) {
      s = act(s, d.player, { type: 'pass' });
      continue;
    }
    return s;
  }
  throw new Error('settle: too many steps');
}

export const pt = (s: GameState, id: ObjId) => { const c = chars(s, obj(s, id)); return [c.power, c.toughness]; };
export const defs = (s: GameState, ids: ObjId[]) => ids.map((id) => obj(s, id).def);
export const mine = (s: GameState, p: PlayerId, key: string) => s.battlefield.filter((i) => s.objects[i].def === key && s.objects[i].controller === p);
export const count = (s: GameState, p: PlayerId, key: string) => mine(s, p, key).length;
export const on = (s: GameState, p: PlayerId, key: string) => find(s, p, 'battlefield', key);
export const inZone = (s: GameState, p: PlayerId, zone: 'hand' | 'graveyard' | 'exile' | 'library', key: string) => s.players[p][zone].some((i) => s.objects[i].def === key);
export const tgt = (id: ObjId) => ({ kind: 'object' as const, id });
export const player = (id: PlayerId) => ({ kind: 'player' as const, id });
/** Index of an object among a targets question's options. */
export const pick = (id: ObjId) => (q: Question) => q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === id)] : [id];

/** Answer targets questions by picking this object; anything else gets the default. */
export const target = (id: ObjId) => (q: Question) => q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === id)] : defaultAnswer(q);
