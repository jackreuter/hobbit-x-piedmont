// Ordering simultaneous triggers: the question names the card each trigger comes from, so the
// client can show it beside each option.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { passUntil, scenario } from './helpers';

const EMISSARY = 'bfz-210'; // Drana's Emissary: upkeep drain
const WOLF_MAKER = 'hob-151';

describe('trigger ordering', () => {
  it('lists the source card of each trigger', () => {
    const s = scenario({ active: 1, p0: { battlefield: [EMISSARY, WOLF_MAKER] } });
    const t = passUntil(s, (x) => x.pending?.kind === 'question' && x.pending.question.kind === 'option', 200, true);
    const q = t.pending?.kind === 'question' ? t.pending.question : null;
    expect(q?.kind).toBe('option');
    if (q?.kind !== 'option') return;
    expect(q.prompt).toMatch(/Put which trigger/);
    expect([...(q.cards ?? [])].sort()).toEqual([EMISSARY, WOLF_MAKER].sort());
  });
});
