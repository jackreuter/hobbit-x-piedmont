import { describe, expect, it } from 'vitest';
import { llr, stats } from '../src/bot/tune/match';

const bounds = { lower: Math.log(0.05 / 0.95), upper: Math.log(0.95 / 0.05) };
const run = (scores: number[]) => { const s = stats(scores); return llr(s.n, s.mean, s.variance, 0.5, 0.54); };
const pairs = (won: number, split: number, lost: number) => [...Array(won).fill(1), ...Array(split).fill(0.5), ...Array(lost).fill(0)];

describe('match gate (sequential test on pair scores)', () => {
  it('stays undecided on evenly split pairs early on', () => {
    expect(run(pairs(5, 20, 5))).toBeLessThan(bounds.upper);
    expect(run(pairs(5, 20, 5))).toBeGreaterThan(bounds.lower);
  });

  it('accepts a clearly better bot', () => {
    expect(run(pairs(60, 100, 20))).toBeGreaterThan(bounds.upper);
  });

  it('rejects a bot that is no better', () => {
    expect(run(pairs(45, 210, 45))).toBeLessThan(bounds.lower);
  });

  it('measures mean and spread of pair scores', () => {
    const s = stats([1, 0.5, 0.5, 0]);
    expect(s.mean).toBe(0.5);
    expect(s.se).toBeCloseTo(Math.sqrt((0.25 + 0 + 0 + 0.25) / 3 / 4));
  });
});
