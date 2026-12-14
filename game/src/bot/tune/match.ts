// The shared gate: is bot A really better than bot B? Plays seat-swapped pairs (worker.ts) and stops as
// soon as the answer is clear, with a sequential probability ratio test (as chess engines do):
//   H0: A scores 50% of pairs (no better)   H1: A scores 50% + delta
// It keeps a log-likelihood ratio over the pair scores (normal approximation, so draws and half pairs
// count) and stops when it crosses the bounds for the error rates alpha (calling a non-improvement
// better) and beta (missing a real one), or at --max pairs ("inconclusive").
//
// Run: npx tsx src/bot/tune/match.ts <A> <B> [--delta=0.04] [--max=1000] [--workers=9] [--seed=N]
//   A and B: smart, basic, learned, deep, deep-blind, deep-instants, learned:<model.json>, deep:<model.json> (deep scoring with a distilled model), deep-guided:<model.json> (deep whose rollouts cast by the model),
//   distilled:<model.json> (smart's search scoring with a model distilled from deep), or weights:<file.json> (the smart bot with
//   those evaluation weights, e.g. logs/tune/<run>/result.json; deep-weights:<file.json> is the same for deep).
import { readFileSync } from 'node:fs';
import { Pool } from './pool';
import type { PairResult, Spec } from './worker';

export interface MatchOpts { delta?: number; alpha?: number; beta?: number; minPairs?: number; maxPairs?: number; seed?: number; onProgress?: (m: MatchState) => void }
export interface MatchState { pairs: number; mean: number; se: number; llr: number; lower: number; upper: number; unfinished: number; errors: number; games: number }
export interface MatchResult extends MatchState { verdict: 'better' | 'not better' | 'inconclusive' }

/** Log-likelihood ratio of H1 (mean m1) against H0 (mean m0) for samples with this mean and variance. */
export function llr(n: number, mean: number, variance: number, m0: number, m1: number): number {
  if (n < 2) return 0;
  return (n * (m1 - m0) * (2 * mean - m0 - m1)) / (2 * Math.max(variance, 1e-3));
}

export function stats(scores: number[]): { n: number; mean: number; variance: number; se: number } {
  const n = scores.length;
  const mean = n ? scores.reduce((a, b) => a + b, 0) / n : 0.5;
  const variance = n > 1 ? scores.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1) : 0.25;
  return { n, mean, variance, se: Math.sqrt(variance / Math.max(1, n)) };
}

export async function match(pool: Pool, a: Spec, b: Spec, o: MatchOpts = {}): Promise<MatchResult> {
  const delta = o.delta ?? 0.04, alpha = o.alpha ?? 0.05, beta = o.beta ?? 0.05;
  const minPairs = o.minPairs ?? 30, maxPairs = o.maxPairs ?? 1000;
  const lower = Math.log(beta / (1 - alpha)), upper = Math.log((1 - beta) / alpha);
  const seed0 = o.seed ?? Math.floor(Math.random() * 1e9);
  const scores: number[] = [];
  let started = 0, unfinished = 0, errors = 0, verdict: MatchResult['verdict'] | null = null;
  const state = (): MatchState => {
    const s = stats(scores);
    return { pairs: s.n, mean: s.mean, se: s.se, llr: llr(s.n, s.mean, s.variance, 0.5, 0.5 + delta), lower, upper, unfinished, errors, games: s.n * 2 };
  };
  await new Promise<void>((done) => {
    const launch = () => {
      while (!verdict && started < maxPairs && pool.busy < pool.size) {
        const seed = seed0 + started++;
        pool.run({ a, b, seed }).then((r: PairResult) => {
          if (r.error) errors++;
          else { scores.push(r.score); unfinished += r.games.filter((g) => g === null).length; }
          const m = state();
          o.onProgress?.(m);
          if (!verdict && m.pairs >= minPairs) {
            if (m.llr >= upper) verdict = 'better';
            else if (m.llr <= lower) verdict = 'not better';
          }
          if (!verdict && m.pairs + errors >= maxPairs) verdict = 'inconclusive';
          if (verdict && pool.busy === 0) done();
          else launch();
        });
      }
      if (verdict && pool.busy === 0) done();
    };
    launch();
  });
  return { ...state(), verdict: verdict ?? 'inconclusive' };
}

/** "smart", "learned:<file>", "weights:<file>" (a weights object, or a tuning result with `.weights`). */
export function parseSpec(s: string): Spec {
  const [kind, file] = [s.split(':')[0], s.split(':').slice(1).join(':')];
  if (kind === 'weights' || kind === 'deep-weights') {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    return { weights: j.weights ?? j, ...(kind === 'deep-weights' ? { deep: true as const } : {}) };
  }
  return file ? { policy: kind, model: file } : { policy: kind };
}

export const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
export const describeMatch = (m: MatchState) =>
  `${m.pairs} pairs (${m.games} games): A scores ${pct(m.mean)} ± ${pct(2 * m.se)}, LLR ${m.llr.toFixed(2)} [${m.lower.toFixed(2)}, ${m.upper.toFixed(2)}]${m.unfinished ? `, ${m.unfinished} unfinished` : ''}${m.errors ? `, ${m.errors} errors` : ''}`;

if (import.meta.url === `file://${process.argv[1]}`) {
  const flag = (n: string, d: string) => process.argv.find((x) => x.startsWith(`--${n}=`))?.split('=')[1] ?? d;
  const [A, B] = process.argv.slice(2).filter((x) => !x.startsWith('--'));
  if (!A || !B) { console.error('usage: match.ts <A> <B> [--delta=0.04] [--max=1000] [--workers=9]'); process.exit(1); }
  const pool = new Pool(Number(flag('workers', '9')));
  const t0 = Date.now();
  let last = 0;
  const r = await match(pool, parseSpec(A), parseSpec(B), {
    delta: Number(flag('delta', '0.04')), maxPairs: Number(flag('max', '1000')), seed: process.argv.some((x) => x.startsWith('--seed=')) ? Number(flag('seed', '0')) : undefined,
    onProgress: (m) => { if (Date.now() - last > 30_000) { last = Date.now(); console.log(`  ${describeMatch(m)} (${((Date.now() - t0) / 60000).toFixed(1)} min)`); } },
  });
  pool.close();
  console.log(`${A} vs ${B}: ${r.verdict}. ${describeMatch(r)} in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  console.log(`RESULT ${JSON.stringify(r)}`);
}
