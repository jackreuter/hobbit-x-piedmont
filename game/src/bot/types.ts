// The contract every bot follows. A policy only ever sees what its seat may see (`view`), and it
// answers with one Action. Anything that decides moves (rules, search, a model behind an API...)
// plugs in by implementing BotPolicy and registering it in ./index.ts.
import type { Action } from '../engine/engine';
import type { GameState, PlayerId } from '../engine/types';

export type Rnd = () => number;

export interface BotContext {
  /** The game as this seat sees it (redacted: no opponent hand, no library order, no RNG). */
  view: GameState;
  seat: PlayerId;
  /** Seeded randomness: the same game and position give the same choice. */
  rnd: Rnd;
  /**
   * Legal actions for this decision, checked against the real game. Computed on first call (it costs a few
   * ms per action tried), so a policy that just passes never pays for it. Not exhaustive for big choices
   * (targets, attacks): it samples many and adds the simple ones (each single target, no attack, pass).
   */
  candidates(): Action[];
  /** Would the game accept this action now? Checks legality only; reveals nothing hidden. */
  isLegal(action: Action): boolean;
  /**
   * This seat's own deck list: every non-token card it owns, in every zone, in no particular order. A
   * player knows what's in their own deck (not the order of their library). Optional for older callers.
   */
  ownDeck?: string[];
}

export interface BotPolicy {
  /** Stable key, stored with the game so a reloaded room keeps the same bot. */
  id: string;
  /** Shown in the lobby. */
  label: string;
  /** Choose the next action. May throw or return something illegal: the driver falls back safely. */
  decide(ctx: BotContext): Action | undefined | Promise<Action | undefined>;
}
