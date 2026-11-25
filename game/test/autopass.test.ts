import { describe, expect, it } from 'vitest';
import { BASICS } from '../src/cards';
import { runAutoPass, type AutoPass } from '../src/client/autopass';
import { DEFAULT_STOPS } from '../src/client/logic';
import { Session } from '../src/engine/session';
import type { GameState } from '../src/engine/types';
import { scenario } from './helpers';

const R = BASICS.R;
const sessionAt = (s: GameState) => new Session({ opts: { decks: [[], []], seed: 1 }, actions: [] }, s);
const where = (s: GameState) => `${s.active}:${s.step}:${s.pending && 'player' in s.pending ? s.pending.player : '-'}`;

describe('auto-pass runs straight to the next stop', () => {
  const both: [AutoPass, AutoPass] = [{ stops: DEFAULT_STOPS, skipTurn: null }, { stops: DEFAULT_STOPS, skipTurn: null }];

  it('from main 1, moving on stops at your own combat (a default stop), not anywhere in between', () => {
    const sess = sessionAt(scenario({ p0: { battlefield: [R] } }));
    expect(where(sess.state)).toBe('0:main1:0');
    sess.act(0, { type: 'pass' });
    runAutoPass(sess, both);
    expect(where(sess.state)).toBe('0:beginCombat:0');
  });

  it("ending the turn skips the opponent's steps and stops at their main 1", () => {
    const sess = sessionAt(scenario({ p0: { battlefield: [R] } }));
    const cfg: [AutoPass, AutoPass] = [{ stops: DEFAULT_STOPS, skipTurn: sess.state.turn }, { stops: DEFAULT_STOPS, skipTurn: null }];
    sess.act(0, { type: 'pass' });
    runAutoPass(sess, cfg);
    expect(where(sess.state)).toBe('1:main1:1');
  });

  it('with no stops set, a player is never asked on an empty stack', () => {
    const none: [AutoPass, AutoPass] = [{ stops: { mine: [], theirs: [] }, skipTurn: null }, { stops: { mine: [], theirs: [] }, skipTurn: null }];
    const sess = sessionAt(scenario({ p0: { battlefield: [R] } }));
    sess.act(0, { type: 'pass' });
    runAutoPass(sess, none);
    // It keeps passing until a real decision (attackers, a question) or the safety limit.
    expect(sess.state.pending?.kind).not.toBe('priority');
  });
});
