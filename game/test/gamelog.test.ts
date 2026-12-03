// Game records replay to the same game, and report where a record stops applying.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chooseAction, getPolicy, mulberry } from '../src/bot';
import { DECKS, withBasics } from '../src/decks';
import { Session } from '../src/engine/session';
import { recordKey, replayRecord, toRecord } from '../src/gamelog';

describe('game records', () => {
  it('replays a bot game to the same final state', async () => {
    const opts = { decks: [withBasics(DECKS['d1-tim'].cards), withBasics(DECKS['kmvujchlc'].cards)] as [string[], string[]], names: ['A', 'B'] as [string, string], seed: 99, first: 0 as const, autoPay: false, autoPayFor: [0 as const, 1 as const] };
    const sess = new Session({ opts, actions: [] });
    for (let i = 0; i < 400 && !sess.state.over; i++) {
      const p = (sess.state.pending as { player: 0 | 1 }).player;
      const c = await chooseAction(sess.state, p, getPolicy('basic'), mulberry(i));
      expect(sess.act(p, c.action, c.action.type === 'pass')).toBeUndefined();
    }
    const rec = JSON.parse(JSON.stringify(toRecord('abc', '2026-12-03T10:00:00Z', opts, sess.data.actions, sess.state, { deckNames: ['x', 'y'], bot: { seat: 1, policy: 'basic' } })));
    let steps = 0;
    const r = replayRecord(rec, () => steps++);
    expect(r.error).toBeUndefined();
    expect(steps).toBe(sess.data.actions.length);
    expect(r.state.players.map((p) => p.life)).toEqual(rec.result.life);
    expect(r.state.turn).toBe(rec.result.turn);
    expect(recordKey('abc', rec.created)).toBe('games/2026-12/abc.json.gz');

    // A record that no longer applies says where it stopped.
    const broken = { ...rec, actions: [...rec.actions.slice(0, 5), { player: 0, action: { type: 'playLand', card: 99999 } }] };
    const b = replayRecord(broken);
    expect(b.replayed).toBe(5);
    expect(b.error).toBeTruthy();
  }, 60_000);
});
