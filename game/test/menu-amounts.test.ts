// X and replicate-style counts are chosen as numbers in the menu, not capped lists.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { menuFor } from '../src/client/logic';
import { find, scenario } from './helpers';

const LOSE_FOCUS = 'mh2-49';

describe('menu amounts', () => {
  it('replicate is one entry whose count can be anything (10 here)', () => {
    const s = scenario({ p0: { hand: [LOSE_FOCUS] } });
    const casts = menuFor(s, 0, find(s, 0, 'hand', LOSE_FOCUS)).filter((m) => m.group === 'cast');
    expect(casts.length).toBe(2); // plain, and with replicate
    const rep = casts.find((m) => m.amounts)!;
    expect(rep.amounts!.fields.map((f) => f.key)).toEqual(['kicked']);
    const ten = rep.amounts!.make({ kicked: 10 });
    expect(ten.build?.action).toMatchObject({ type: 'cast', kicked: 10 });
  });
});
