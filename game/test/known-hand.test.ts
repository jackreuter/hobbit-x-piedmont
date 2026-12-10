// Cards seen in an opponent's hand stay known to you until that hand is mixed with the library.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { redact } from '../src/engine/view';
import type { Question } from '../src/engine/types';
import { B, cast, defaultAnswer, settle, U } from './cardkit';
import { passUntil, scenario } from './helpers';

const THOUGHTSEIZE = 'lrw-145', BRAINSTORM = 'ice-61', BOLT = 'lea-161', BEAR = 'hob-133';
const BASIC_U = U;

describe('known hand cards', () => {
  it('Thoughtseize shows the hand; the rest stays known; a Brainstorm hides it again', () => {
    const s0 = scenario({ p0: { hand: [THOUGHTSEIZE], battlefield: [B] }, p1: { hand: [BOLT, BEAR, BRAINSTORM], battlefield: [BASIC_U], library: [BOLT, BOLT, BOLT, BOLT] } });
    const takeBolt = (q: Question) => (q.kind === 'objects' ? [q.options.find((id) => s0.objects[id]?.def === BOLT)] : defaultAnswer(q));
    let s = settle(cast(s0, 0, THOUGHTSEIZE, { targets: [[{ kind: 'player', id: 1 }]] }), [takeBolt]);
    const known = (st: typeof s) => st.players[1].hand.filter((id) => redact(st, 0).objects[id]).map((id) => st.objects[id].def).sort();
    expect(known(s)).toEqual([BEAR, BRAINSTORM].sort());
    s = passUntil(s, (x) => x.active === 1 && x.step === 'main1');
    s = settle(cast(s, 1, BRAINSTORM));
    expect(s.players[1].hand.length).toBeGreaterThan(0);
    expect(known(s)).toEqual([]);
  });
});
