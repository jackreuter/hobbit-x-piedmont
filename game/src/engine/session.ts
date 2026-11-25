// A game as its starting options plus the list of actions taken. The state is always derived by
// replaying, so undo/rewind is "drop actions after N", and a saved game is tiny.
import { apply, newGame, type Action, type NewGameOpts } from './engine';
import { activatedOf } from './abilities';
import { getDef } from './registry';
import type { GameState, PlayerId } from './types';

export interface SessionData {
  opts: NewGameOpts & { seed: number };
  actions: { player: PlayerId; action: Action; auto?: boolean }[];
}

const CACHE = 400;

export class Session {
  readonly data: SessionData;
  /** states[i] is the state after (start + i) actions. */
  private states: GameState[];
  private start: number;

  /** Rebuild by replaying every action, or resume from a saved snapshot of the latest state. */
  constructor(data: SessionData, snapshot?: GameState) {
    if (snapshot) {
      this.data = { opts: data.opts, actions: [...data.actions] };
      this.states = [snapshot];
      this.start = data.actions.length;
      return;
    }
    this.data = { opts: data.opts, actions: [] };
    this.states = [newGame(data.opts)];
    this.start = 0;
    for (const a of data.actions) {
      const err = this.act(a.player, a.action, a.auto);
      if (err) throw new Error(`replay failed at action ${this.data.actions.length}: ${err}`);
    }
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
    if (this.states.length > CACHE) {
      const drop = this.states.length - CACHE;
      this.states.splice(0, drop);
      this.start += drop;
    }
    return;
  }

  get canUndo(): boolean {
    return this.undoTarget() !== null;
  }

  /** Where undo goes: just before the last action a player chose (skipping automatic passes after it). */
  undoTarget(): number | null {
    const acts = this.data.actions;
    let i = acts.length - 1;
    while (i >= 0 && acts[i].auto) i--;
    return i >= 0 ? i : null;
  }

  /**
   * An undo that needs no agreement: `player`'s own last action was a mana ability (tapping a land,
   * a Treasure...) and it changed nothing hidden (no draw, nothing on the stack). Returns where to go back to.
   */
  freeUndoTarget(player: PlayerId): number | null {
    const n = this.data.actions.length - 1;
    if (n < 0) return null;
    const last = this.data.actions[n];
    if (last.player !== player || last.action.type !== 'activate') return null;
    const before = this.stateAfter(n);
    const after = this.state;
    if (!before) return null;
    const src = before.objects[last.action.source];
    const ab = src ? activatedOf(before, src)[last.action.ability]?.ab : undefined;
    if (!ab?.mana) return null;
    const same = (a: number[], b: number[]) => a.length === b.length;
    if (after.stack.length !== before.stack.length || after.task) return null;
    if (!before.players.every((p, i) => same(p.library, after.players[i].library) && same(p.hand, after.players[i].hand))) return null;
    return n;
  }

  /** Is action i a mana ability by `player` that changed nothing hidden? (needs cached states) */
  private isFreeMana(i: number, player: PlayerId): boolean {
    const a = this.data.actions[i];
    if (!a || a.player !== player || a.action.type !== 'activate') return false;
    const before = this.stateAfter(i);
    const after = this.stateAfter(i + 1);
    if (!before || !after) return false;
    const src = before.objects[a.action.source];
    if (!src || !activatedOf(before, src)[a.action.ability]?.ab.mana) return false;
    if (after.stack.length !== before.stack.length || after.task) return false;
    return before.players.every((p, k) => p.library.length === after.players[k].library.length && p.hand.length === after.players[k].hand.length);
  }

  /**
   * Untap one land without asking: it was tapped for mana by `player` in their latest run of mana
   * taps and nothing else has happened since. The other taps in that run are kept.
   */
  freeUntap(player: PlayerId, obj: number): string | undefined {
    const acts = this.data.actions;
    let k = acts.length - 1;
    let found = -1;
    while (k >= 0 && this.isFreeMana(k, player)) {
      if ((acts[k].action as { source?: number }).source === obj) { found = k; break; }
      k--;
    }
    if (found < 0) return "That can't be untapped without asking.";
    const later = acts.slice(found + 1);
    const saved = { actions: [...acts], states: [...this.states], start: this.start };
    this.rewindTo(found);
    for (const a of later) {
      if (this.act(a.player, a.action, a.auto)) {
        this.data.actions.splice(0, this.data.actions.length, ...saved.actions);
        this.states = saved.states;
        this.start = saved.start;
        return "That can't be untapped without asking.";
      }
    }
    return;
  }

  /** The state after the first `n` actions, if it's still cached. */
  private stateAfter(n: number): GameState | null {
    const i = n - this.start;
    return i >= 0 && i < this.states.length ? this.states[i] : null;
  }

  undo(): void {
    const t = this.undoTarget();
    if (t !== null) this.rewindTo(t);
  }

  /** Go back to the state just before action n (0 = the start of the game). */
  rewindTo(n: number): string | undefined {
    const acts = this.data.actions;
    if (!Number.isInteger(n) || n < 0 || n > acts.length) return 'no such point in the game';
    if (n === acts.length) return;
    if (n >= this.start) {
      acts.splice(n);
      this.states.splice(n - this.start + 1);
      return;
    }
    const rebuilt = new Session({ opts: this.data.opts, actions: acts.slice(0, n) });
    acts.splice(n);
    this.states = rebuilt.states;
    this.start = rebuilt.start;
    return;
  }
}
