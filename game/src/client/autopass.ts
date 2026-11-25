// Auto-pass shared by this screen's game and the server room (no browser APIs here).
import type { Session } from '../engine/session';
import { shouldAutoPass, type PhaseStops } from './logic';

/** A player's auto-pass settings: their phase stops, and "skip to my next turn" (the turn it was asked on). */
export interface AutoPass { stops: PhaseStops; skipTurn: number | null }

/**
 * Pass for whoever has priority while their settings say so, all in one go, so the table jumps straight
 * to the next stop instead of showing every pass. Returns the actions it took (for the caller to store).
 */
export function runAutoPass(sess: Session, cfg: [AutoPass | null, AutoPass | null]): number {
  let n = 0;
  for (; n < 400; n++) {
    const s = sess.state;
    const d = s.pending;
    if (!d || d.kind !== 'priority') break;
    const c = cfg[d.player];
    if (!c) break;
    if (c.skipTurn !== null && s.turn > c.skipTurn && s.step === 'main1') c.skipTurn = null; // reached it
    if (!shouldAutoPass(s, d.player, c.stops, c.skipTurn)) break;
    if (sess.act(d.player, { type: 'pass' }, true)) break;
  }
  return n;
}
