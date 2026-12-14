// The log says what a spell targets, so the opponent can see it.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { scenario } from './helpers';
import { B, cast, on, R, tgt } from './cardkit';

const BEAR = 'hob-133';

describe('log targets', () => {
  it('names the target when a spell is cast', () => {
    const s0 = scenario({ p0: { hand: ['mh2-145'], battlefield: [R] }, p1: { battlefield: [BEAR] } });
    const s = cast(s0, 0, 'mh2-145', { targets: [[tgt(on(s0, 1, BEAR))]] });
    expect(s.log.some((l) => /casts Unholy Heat targeting /.test(l))).toBe(true);
  });
  it('names the chosen mode of a modal spell', () => {
    const s0 = scenario({ p0: { hand: ['one-108'], battlefield: [B, B, B] }, p1: { battlefield: [BEAR] } });
    const s = cast(s0, 0, 'one-108', { mode: 0 });
    expect(s.log.some((l) => l.includes("casts Sheoldred's Edict — Each opponent sacrifices a nontoken creature"))).toBe(true);
  });
});
