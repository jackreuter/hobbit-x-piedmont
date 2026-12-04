import { describe, expect, it } from 'vitest';
import { judge, paired } from '../src/bot/learn/reports';

const games = (s: string) => [...s].map((c) => (c === '1' ? 1 : c === '0' ? 0 : null));

describe('report verdicts (paired playouts)', () => {
  it('compares moves game by game over the games both finished', () => {
    const p = paired(games('1100-1'), games('11110-'));
    expect(p.n).toBe(4); // games 4 and 5 each have an unfinished side
    expect(p.mean).toBe(0.5);
  });

  it('holds up when every alternative does exactly as well', () => {
    const same = games('11011010011101100110');
    expect(judge([same, same, same]).verdict).toBe('holds up');
  });

  it('confirms when an alternative wins the games the flagged move lost', () => {
    const flagged = games('10101010101010101010'.repeat(2));
    const better = games('11111111111111111111'.repeat(2));
    const v = judge([flagged, flagged, better]);
    expect(v.verdict).toBe('confirmed');
    expect(v.better).toBe(2);
  });

  it('does not confirm from a single batch, however lopsided', () => {
    const v = judge([games('10101010101010101010'), games('11111111111111111111')]);
    expect(v.verdict).toBe('unclear');
    expect(v.open[1]).toBe(true);
  });

  it('stays unclear on a small noisy difference (12 games used to call this confirmed)', () => {
    // 8/12 against 10/12, the turn 6 case that was wrongly confirmed with independent 12-game samples.
    const v = judge([games('110110111010'), games('111110111110')]);
    expect(v.verdict).toBe('unclear');
    expect(v.open[1]).toBe(true);
  });

  it('wants more games while too few have finished', () => {
    expect(judge([games('1010'), games('1111')]).verdict).toBe('unclear');
  });
});
