import { BASICS } from '../src/cards';
import { apply, newGame, type Action } from '../src/engine/engine';
import { createObject, obj } from '../src/engine/state';
import type { GameState, ObjId, PlayerId, ZoneName } from '../src/engine/types';

export interface Side {
  hand?: string[];
  battlefield?: string[];
  graveyard?: string[];
  library?: string[];
}

/**
 * A game already in player `active`'s first main phase on turn 3, with the given cards placed.
 * Battlefield cards are not summoning sick. Libraries default to 30 basics.
 */
export function scenario(opts: { p0?: Side; p1?: Side; active?: PlayerId; seed?: number } = {}): GameState {
  const active = opts.active ?? 0;
  const s = newGame({ decks: [Array(30).fill(BASICS.W), Array(30).fill(BASICS.B)], seed: opts.seed ?? 1, first: active, skipMulligan: true });
  for (const p of s.players) {
    for (const id of p.hand) delete s.objects[id];
    p.hand = [];
  }
  Object.assign(s, {
    turn: 3, active, step: 'main1', flow: 'priority', priority: active, passes: 0,
    pending: { kind: 'priority', player: active }, log: [], logAt: [], autoPay: true, turnLog: [], turnFlags: {}, triggerQueue: [], task: null,
  });
  ([0, 1] as PlayerId[]).forEach((p) => {
    const side = (p === 0 ? opts.p0 : opts.p1) ?? {};
    if (side.library) {
      for (const id of s.players[p].library) delete s.objects[id];
      s.players[p].library = [];
    }
    for (const z of ['hand', 'battlefield', 'graveyard', 'library'] as ZoneName[]) {
      for (const key of (side as Record<string, string[] | undefined>)[z] ?? []) {
        const o = createObject(s, key, p, z);
        if (z === 'battlefield') o.controlSince = 0;
      }
    }
  });
  return s;
}

export function act(s: GameState, p: PlayerId, a: Action): GameState {
  const r = apply(s, p, a);
  if (r.error) throw new Error(`${a.type} failed: ${r.error}\n${r.state.log.slice(-5).join('\n')}`);
  return r.state;
}

export function fails(s: GameState, p: PlayerId, a: Action): string {
  const r = apply(s, p, a);
  if (!r.error) throw new Error(`expected ${a.type} to fail`);
  return r.error;
}

/** Both players pass priority once (resolves the top of the stack, or moves to the next step). */
export function passBoth(s: GameState): GameState {
  const p = (s.pending as { player: PlayerId }).player;
  s = act(s, p, { type: 'pass' });
  if (s.pending?.kind === 'priority' && s.pending.player !== p) s = act(s, s.pending.player, { type: 'pass' });
  return s;
}

/** Keep passing until a predicate holds (or a non-priority decision comes up, unless skipCombat). */
export function passUntil(s: GameState, pred: (s: GameState) => boolean, max = 200, skipCombat = false): GameState {
  for (let i = 0; i < max && !pred(s); i++) {
    const d = s.pending;
    if (skipCombat && d?.kind === 'attackers') s = act(s, d.player, { type: 'attack', attackers: [] });
    else if (skipCombat && d?.kind === 'blockers') s = act(s, d.player, { type: 'block', blocks: [] });
    else if (d?.kind !== 'priority') return s;
    else s = act(s, d.player, { type: 'pass' });
  }
  return s;
}

export const find = (s: GameState, p: PlayerId, zone: ZoneName, key: string): ObjId => {
  const ids = zone === 'battlefield' ? s.battlefield : (s.players[p][zone as 'hand'] as ObjId[]);
  const id = ids.find((i) => s.objects[i].def === key && s.objects[i].controller === p);
  if (id === undefined) throw new Error(`${key} not found in ${zone} for P${p}`);
  return id;
};

export const findAll = (s: GameState, p: PlayerId, key: string): ObjId[] =>
  s.battlefield.filter((i) => s.objects[i].def === key && obj(s, i).controller === p);

export const tgt = (id: ObjId) => ({ kind: 'object' as const, id });
export const player = (id: PlayerId) => ({ kind: 'player' as const, id });
