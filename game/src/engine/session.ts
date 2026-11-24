// A game as its starting options plus the list of actions taken. The state is always derived by
// replaying, so undo is "drop the last action", and a saved game is tiny and tamper-evident.
import { apply, newGame, type Action, type NewGameOpts } from './engine';
import type { GameState, PlayerId } from './types';

export interface SessionData {
  opts: NewGameOpts & { seed: number };
  actions: { player: PlayerId; action: Action; auto?: boolean }[];
}

export class Session {
  readonly data: SessionData;
  private states: GameState[];

  constructor(data: SessionData) {
    this.data = { opts: data.opts, actions: [] };
    this.states = [newGame(data.opts)];
    for (const a of data.actions) this.act(a.player, a.action);
  }

  static start(opts: NewGameOpts): Session {
    const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
    return new Session({ opts: { ...opts, seed }, actions: [] });
  }

  get state(): GameState {
    return this.states[this.states.length - 1];
  }

  /** `auto` marks actions the client took by itself (auto-pass), which undo skips over. */
  act(player: PlayerId, action: Action, auto = false): string | undefined {
    const r = apply(this.state, player, action);
    if (r.error) return r.error;
    this.states.push(r.state);
    this.data.actions.push(auto ? { player, action, auto } : { player, action });
    // Keep memory bounded; older states can be rebuilt by replay if ever needed.
    if (this.states.length > 400) this.states.splice(1, this.states.length - 400);
    return;
  }

  get canUndo(): boolean {
    return this.data.actions.length > 0;
  }

  /** Undo back to before the last action a player chose (skipping automatic passes after it). */
  undo(): void {
    const acts = this.data.actions;
    let k = 0;
    while (k < acts.length && acts[acts.length - 1 - k].auto) k++;
    if (k < acts.length) k++;
    if (!k) return;
    acts.splice(acts.length - k, k);
    if (this.states.length - 1 >= k) this.states.splice(this.states.length - k, k);
    else this.states = new Session(this.data).states;
  }
}
