// Game records: everything needed to replay a game exactly (the engine is deterministic), saved for
// training bots. Deliberately unversioned: a rules change that alters the order of decisions can stop old
// records from replaying, and those records are then skipped (or used up to where they break).
import { apply, newGame, type Action } from './engine/engine';
import type { SessionData } from './engine/session';
import type { GameState, PlayerId } from './engine/types';

export interface GameRecord {
  id: string;
  /** When the room was created and, if it's over, when it ended (ISO). */
  created: string;
  ended?: string;
  /** Starting options: full deck lists, seed, who went first, names. */
  opts: SessionData['opts'];
  /** Which deck each player brought (the preset name; the list itself is in opts.decks). */
  deckNames: [string, string];
  /** The seat a bot played, and which bot. */
  bot?: { seat: PlayerId; policy: string };
  actions: SessionData['actions'];
  result: { over: boolean; winner: PlayerId | null; life: [number, number]; turn: number };
}

/** Where a game's record lives in the bucket: one file per game, grouped by the month it was created. */
export const recordKey = (id: string, created: string) => `games/${created.slice(0, 7)}/${id}.json.gz`;

/** A player's report that a bot move looked bad: the game so far, which move, and an optional note. */
export interface BotReport {
  game: string;
  /** Index into record.actions of the reported move (the position is the game replayed to just before it). */
  at: number;
  note: string;
  reported: string;
  record: GameRecord;
}

/** Where a report lives in the bucket. */
export const reportKey = (id: string, at: number, reported: string) => `reports/${reported.slice(0, 7)}/${id}-${at}.json.gz`;

export function toRecord(
  id: string, created: string, opts: SessionData['opts'], actions: SessionData['actions'], state: GameState,
  extra: { ended?: string; deckNames: [string, string]; bot?: { seat: PlayerId; policy: string } },
): GameRecord {
  return {
    id, created, ...(extra.ended ? { ended: extra.ended } : {}), opts, deckNames: extra.deckNames,
    ...(extra.bot ? { bot: extra.bot } : {}),
    actions,
    result: { over: state.over, winner: state.winner, life: [state.players[0].life, state.players[1].life], turn: state.turn },
  };
}

export interface ReplayStep {
  /** The state just before the decision. */
  before: GameState;
  player: PlayerId;
  action: Action;
  /** Taken by auto-pass rather than chosen by the player. */
  auto: boolean;
  index: number;
}

/**
 * Replay a record with the current engine, calling `onStep` for every decision. Returns how far it got:
 * `error` is set when an action no longer applies (a rules change since it was played); the steps before
 * that point are still exact.
 */
export function replayRecord(rec: GameRecord, onStep?: (step: ReplayStep) => void): { state: GameState; replayed: number; error?: string } {
  let s = newGame(rec.opts);
  for (let i = 0; i < rec.actions.length; i++) {
    const a = rec.actions[i];
    onStep?.({ before: s, player: a.player, action: a.action, auto: !!a.auto, index: i });
    let r;
    try { r = apply(s, a.player, a.action); } catch (e) { return { state: s, replayed: i, error: `threw: ${(e as Error).message}` }; }
    if (r.error) return { state: s, replayed: i, error: r.error };
    s = r.state;
  }
  return { state: s, replayed: rec.actions.length };
}
