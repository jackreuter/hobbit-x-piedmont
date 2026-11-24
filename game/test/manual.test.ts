import { BASICS } from '../src/cards';
import { DECKS, withBasics } from '../src/decks';
import { Session } from '../src/engine/session';
import { obj } from '../src/engine/state';
import { act, find, findAll, scenario } from './helpers';

describe('manual overrides', () => {
  it('moving a creature to the graveyard by hand still triggers dies abilities', () => {
    let s = scenario({ p0: { battlefield: ['fdn-252'] } });
    s = act(s, 1, { type: 'override', override: { op: 'move', obj: find(s, 0, 'battlefield', 'fdn-252'), to: 'graveyard' } });
    expect(s.stack).toHaveLength(1); // Gleaming Barrier's Treasure trigger
    expect(s.pending).toEqual({ kind: 'priority', player: 0 });
    expect(s.log.at(-2)).toMatch(/\[manual\] Player 2 moves Gleaming Barrier/);
  });

  it('life, counters, tap and tokens', () => {
    let s = scenario({ p0: { battlefield: ['iko-8'] } });
    const m = find(s, 0, 'battlefield', 'iko-8');
    s = act(s, 0, { type: 'override', override: { op: 'life', player: 1, delta: -3 } });
    s = act(s, 0, { type: 'override', override: { op: 'counter', obj: m, counter: '+1/+1', delta: 2 } });
    s = act(s, 0, { type: 'override', override: { op: 'tap', obj: m, tapped: true } });
    s = act(s, 1, { type: 'override', override: { op: 'token', player: 1, def: 'token-treasure' } });
    expect(s.players[1].life).toBe(17);
    expect(obj(s, m)).toMatchObject({ tapped: true, counters: { '+1/+1': 2 } });
    expect(findAll(s, 1, 'token-treasure')).toHaveLength(1);
  });

  it('setting life to 0 ends the game', () => {
    let s = scenario();
    s = act(s, 0, { type: 'override', override: { op: 'life', player: 1, delta: -20 } });
    expect(s.pending).toEqual({ kind: 'gameOver', winner: 0 });
  });

  it('removing a spell from the stack puts it in the graveyard', () => {
    let s = scenario({ p0: { battlefield: [BASICS.B, BASICS.B], hand: ['spm-65'] }, p1: { battlefield: ['iko-8'] } });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[{ kind: 'object', id: find(s, 1, 'battlefield', 'iko-8') }]] });
    s = act(s, 1, { type: 'override', override: { op: 'removeFromStack', stackId: s.stack[0].id } });
    expect(s.stack).toHaveLength(0);
    expect(s.players[0].graveyard).toHaveLength(1);
  });
});

describe('session', () => {
  it('replays to the same state and undoes actions', () => {
    const sess = Session.start({ decks: [withBasics(DECKS.tim.cards), withBasics(DECKS.eric.cards)], seed: 11, first: 0 });
    sess.act(0, { type: 'answer', value: true });
    sess.act(1, { type: 'answer', value: true });
    const before = JSON.stringify(sess.state);
    sess.act(0, { type: 'pass' });
    expect(JSON.stringify(sess.state)).not.toBe(before);
    sess.undo();
    expect(JSON.stringify(sess.state)).toBe(before);
    const copy = new Session(JSON.parse(JSON.stringify(sess.data)));
    expect(JSON.stringify(copy.state)).toBe(before);
    expect(sess.act(1, { type: 'pass' })).toMatch(/not your decision/);
    // undo skips automatic passes back to the last chosen action
    sess.act(0, { type: 'pass' });
    sess.act(1, { type: 'pass' }, true);
    sess.undo();
    expect(JSON.stringify(sess.state)).toBe(before);
  });
});
