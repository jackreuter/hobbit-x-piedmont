import { describe, expect, it } from 'vitest';
import { BASICS } from '../src/cards';
import { clearSkips, runAutoPass, type AutoPass } from '../src/client/autopass';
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

  it("passing until next turn skips the rest of your turn; the opponent still stops at your end step", () => {
    const sess = sessionAt(scenario({ p0: { battlefield: [R] } }));
    const cfg: [AutoPass, AutoPass] = [{ stops: DEFAULT_STOPS, skipTurn: sess.state.turn }, { stops: DEFAULT_STOPS, skipTurn: null }];
    sess.act(0, { type: 'pass' });
    runAutoPass(sess, cfg);
    expect(where(sess.state)).toBe('0:end:1'); // their default end-step stop (no attack, so no combat stop)
    sess.act(1, { type: 'pass' });
    runAutoPass(sess, cfg);
    expect(where(sess.state)).toBe('1:main1:1');
  });
  it('without pass-until-next-turn, your own stops still apply on your turn', () => {
    const sess = sessionAt(scenario({ p0: { battlefield: [R] } }));
    const none: [AutoPass, AutoPass] = [{ stops: DEFAULT_STOPS, skipTurn: null }, { stops: DEFAULT_STOPS, skipTurn: null }];
    sess.act(0, { type: 'pass' });
    runAutoPass(sess, none);
    expect(where(sess.state)).toBe('0:beginCombat:0');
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

describe('responding on the stack', () => {
  const both: [AutoPass, AutoPass] = [{ stops: DEFAULT_STOPS, skipTurn: null }, { stops: DEFAULT_STOPS, skipTurn: null }];
  it('each new spell gives the other player a chance to respond, even with no instant in hand', async () => {
    const { find, tgt } = await import('./helpers');
    const sess = sessionAt({ ...scenario({ p0: { battlefield: [R, R, 'woe-249'], hand: ['hob-100'] }, p1: { battlefield: [R, R], hand: ['iko-136'] } }), autoPay: true });
    // Tim casts a creature: Eric is asked (top of the stack is Tim's).
    sess.act(0, { type: 'cast', card: find(sess.state, 0, 'hand', 'hob-100') });
    runAutoPass(sess, both);
    expect(where(sess.state)).toBe('0:main1:1');
    // Eric responds with Shredded Sails on Tim's Prism: Eric passes his own spell, and Tim gets to respond.
    sess.act(1, { type: 'cast', card: find(sess.state, 1, 'hand', 'iko-136'), mode: 0, targets: [[tgt(find(sess.state, 0, 'battlefield', 'woe-249'))]] });
    runAutoPass(sess, both);
    expect(sess.state.stack).toHaveLength(2);
    expect(where(sess.state)).toBe('0:main1:0');
  });
});

describe('going back in time', () => {
  it('cancels "pass until next turn", so the turn it was asked on can be played again', () => {
    // Eight cards in hand: passing the turn away ends in a discard at cleanup.
    const sess = sessionAt(scenario({ p0: { battlefield: [R], hand: Array(8).fill(R) } }));
    const cfg: [AutoPass, AutoPass] = [{ stops: DEFAULT_STOPS, skipTurn: sess.state.turn }, { stops: DEFAULT_STOPS, skipTurn: null }];
    const start = sess.data.actions.length;
    sess.act(0, { type: 'pass' });
    runAutoPass(sess, cfg);
    expect(where(sess.state)).toBe('0:end:1'); // the opponent's end-step stop
    sess.act(1, { type: 'pass' });
    runAutoPass(sess, cfg);
    expect(sess.state.pending?.kind).toBe('question'); // discard down to seven
    expect(sess.state.active).toBe(0);

    sess.rewindTo(start);
    clearSkips(cfg);
    expect(cfg[0].skipTurn).toBeNull();
    sess.act(0, { type: 'pass' });
    runAutoPass(sess, cfg);
    expect(where(sess.state)).toBe('0:beginCombat:0'); // your turn goes on, to your next stop
  });
});
