// "Fill to 40 with basics" in the deck builders.
import { describe, expect, it } from 'vitest';
import { BASICS } from '../src/cards';
import { withBasics } from '../src/decks';
import { allDefs } from '../src/engine/registry';

const only = (c: string) => allDefs().filter((d) => !d.token && (d.cost ?? '').match(/\{[^}]*\}/g)?.every((x) => /^\{\d+\}$/.test(x) || x === `{${c}}`) && (d.cost ?? '').includes(`{${c}}`)).map((d) => d.key);
const W = only('W'), U = only('U'), B = only('B');

describe('withBasics', () => {
  it('fills an almost-full three-color deck instead of failing', () => {
    for (const n of [38, 39]) {
      const r = withBasics([...W.slice(0, n - 2), U[0], B[0]]);
      expect(r).toHaveLength(40);
      expect(r.slice(n)).toContain(BASICS.W); // the main color first
    }
  });
  it('counts hybrid symbols for both colors', () => {
    const r = withBasics(Array(23).fill('hob-147')); // {4}{R/W}{R/W}
    expect(r).toHaveLength(40);
    expect(r.filter((k) => k === BASICS.R).length).toBeGreaterThan(5);
    expect(r.filter((k) => k === BASICS.W).length).toBeGreaterThan(5);
  });
});
