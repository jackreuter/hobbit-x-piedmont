// Ponder: while choosing to keep or shuffle, its caster is shown the top three; the opponent isn't.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { redact } from '../src/engine/view';
import { passUntil, scenario } from './helpers';
import { cast, U } from './cardkit';

const PONDER = 'lrw-79', BOLT = 'lea-161';

describe('ponder', () => {
  it('reveals the top three to its caster while they decide', () => {
    const s0 = scenario({ p0: { hand: [PONDER], battlefield: [U], library: [BOLT, BOLT, BOLT, BOLT] } });
    const s = passUntil(cast(s0, 0, PONDER), (x) => x.pending?.kind === 'question');
    const q = s.pending?.kind === 'question' ? s.pending.question : null;
    expect(q?.kind).toBe('option');
    const top = s.players[0].library.slice(0, 3);
    expect(q && q.kind === 'option' ? q.reveal : null).toEqual(top);
    expect(top.every((id) => redact(s, 0).objects[id]?.def === BOLT)).toBe(true);
    expect(top.some((id) => redact(s, 1).objects[id]?.def === BOLT)).toBe(false);
  });
});
