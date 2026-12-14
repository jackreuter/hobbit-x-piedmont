// Tunes the smart bot's evaluation weights (WEIGHTS in ../evaluate.ts) by self-play, with SPSA
// (simultaneous perturbation stochastic approximation, how Stockfish tuned its evaluation for years).
// It optimises winning directly: no labels, no network.
//
// Each job nudges every weight up or down at random by c (10% of its starting value at first), plays
// one seat-swapped pair of the nudged-up bot against the nudged-down one, and moves the weights toward
// whichever side won. Jobs run on all workers at once and update the weights as each finishes. Steps
// shrink slowly, and the answer is a running average of the weights over roughly the last third of the
// run (it smooths out the noise of single games).
//
// At the end, the averaged weights play the current smart bot through the shared gate (match.ts).
// Nothing is changed in the source: if the gate says "better", copy the weights into WEIGHTS yourself.
//
// Run: npx tsx src/bot/tune/spsa.ts [--run=name] [--minutes=60] [--workers=9] [--a=0.1] [--no-gate]
//   State is kept in logs/tune/<run>/state.json; running again with the same --run continues it.
//   Ctrl-C saves and stops (no gate).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WEIGHTS, type Weights } from '../evaluate';
import { describeMatch, match, pct } from './match';
import { Pool } from './pool';

const flag = (n: string, d: string) => process.argv.find((x) => x.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const run = flag('run', new Date().toISOString().slice(0, 10));
const minutes = Number(flag('minutes', '60'));
const workers = Number(flag('workers', '9'));
const A0 = Number(flag('a', '0.1'));
/** Pairs after which the step size has fallen by about a third (SPSA's usual decay shapes). */
const DECAY = 2000;
const dir = fileURLToPath(new URL(`../../../logs/tune/${run}/`, import.meta.url));
mkdirSync(dir, { recursive: true });

type Name = Exclude<keyof Weights, 'win'>;
/** Everything but the value of a won game. */
export const PARAMS = (Object.keys(WEIGHTS) as (keyof Weights)[]).filter((k): k is Name => k !== 'win');
/** One unit of each weight: 10% of its starting value (at least 0.05). Steps are measured in these. */
const unit = Object.fromEntries(PARAMS.map((k) => [k, Math.max(0.1 * Math.abs(WEIGHTS[k]), 0.05)])) as Record<Name, number>;

interface State {
  run: string; started: string; pairs: number; seed: number;
  /** Current weights, in units from the starting ones. */
  x: Record<Name, number>;
  /** Running average of x over roughly the last third of the run: the answer. */
  avg: Record<Name, number>;
  /** Snapshots of the weights every 500 pairs. */
  history: { pairs: number; at: string; weights: Partial<Weights> }[];
  /** Plus-side score per pair, recent ones, for progress. */
  recent: number[];
}
const statePath = `${dir}state.json`;
const zero = () => Object.fromEntries(PARAMS.map((k) => [k, 0])) as Record<Name, number>;
const st: State = existsSync(statePath)
  ? JSON.parse(readFileSync(statePath, 'utf8'))
  : { run, started: new Date().toISOString(), pairs: 0, seed: 2e9 + Math.floor(Math.random() * 1e8), x: zero(), avg: zero(), history: [], recent: [] };
const save = () => writeFileSync(statePath, JSON.stringify(st, null, 1));

/** Weights at x units from the start, keeping each weight on its own side of zero. */
export function weightsAt(x: Record<Name, number>): Partial<Weights> {
  const w: Partial<Weights> = {};
  for (const k of PARAMS) {
    const v = WEIGHTS[k] + x[k] * unit[k];
    w[k] = WEIGHTS[k] > 0 ? Math.max(0, v) : WEIGHTS[k] < 0 ? Math.min(0, v) : v;
  }
  w.landsWanted = Math.max(1, w.landsWanted!);
  return w;
}
const averaged = () => weightsAt(st.avg);
const stepSize = (k: number) => A0 * (DECAY / (DECAY + k)) ** 0.602;
const perturb = (k: number) => (DECAY / (DECAY + k)) ** 0.101;

function report(w: Partial<Weights>): string {
  return PARAMS.map((k) => ({ k, from: WEIGHTS[k], to: w[k]!, rel: (w[k]! - WEIGHTS[k]) / unit[k] }))
    .sort((a, b) => Math.abs(b.rel) - Math.abs(a.rel))
    .map((r) => `  ${r.k.padEnd(16)} ${String(r.from).padStart(7)} -> ${r.to.toFixed(3).padStart(8)}  (${r.rel >= 0 ? '+' : ''}${(r.rel * 10).toFixed(0)}%)`)
    .join('\n');
}

const deadline = Date.now() + minutes * 60_000;
let stopping = false;
process.on('SIGINT', () => { stopping = true; console.log('\nstopping after the games in progress (state is saved)'); });
const log = (m: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
log(`tuning ${PARAMS.length} weights, run "${run}", ${st.pairs ? `continuing from pair ${st.pairs}` : 'from the current WEIGHTS'}, for ${minutes} min on ${workers} workers`);

const pool = new Pool(workers);
const startPairs = st.pairs, t0 = Date.now();
await new Promise<void>((done) => {
  let inFlight = 0;
  const launch = () => {
    while (!stopping && Date.now() < deadline && inFlight < workers) {
      const k = st.pairs + inFlight, c = perturb(k);
      const delta = Object.fromEntries(PARAMS.map((p) => [p, Math.random() < 0.5 ? -1 : 1])) as Record<Name, number>;
      const plus = { ...st.x }, minus = { ...st.x };
      for (const p of PARAMS) { plus[p] += c * delta[p]; minus[p] -= c * delta[p]; }
      inFlight++;
      pool.run({ a: { weights: weightsAt(plus) }, b: { weights: weightsAt(minus) }, seed: st.seed++ }).then((r) => {
        inFlight--;
        if (r.ms > 120_000) log(`slow pair (seed ${r.seed}): ${(r.ms / 1000).toFixed(0)}s, ${r.turns} turns${r.games.includes(null) ? ', unfinished' : ''}`);
        if (!r.error) {
          // Plus side won the pair (+1), lost it (-1) or split it (0): step toward the winner.
          const s = 2 * r.score - 1, a = stepSize(st.pairs);
          for (const p of PARAMS) st.x[p] += (a * s * delta[p]) / (2 * c);
          st.pairs++;
          st.recent = [...st.recent.slice(-199), r.score];
          const window = Math.max(1, st.pairs / 3);
          for (const p of PARAMS) st.avg[p] += (st.x[p] - st.avg[p]) / window;
          if (st.pairs % 50 === 0) save();
          if (st.pairs % 500 === 0) { st.history.push({ pairs: st.pairs, at: new Date().toISOString(), weights: weightsAt(st.x) }); save(); }
          if (st.pairs % 100 === 0) {
            const mins = (Date.now() - t0) / 60000, rate = (st.pairs - startPairs) / Math.max(mins, 1e-9);
            const moved = PARAMS.map((p) => [p, st.x[p]] as const).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 4)
              .map(([p, v]) => `${p} ${v >= 0 ? '+' : ''}${(v * 10).toFixed(0)}%`).join(', ');
            log(`pair ${st.pairs} (${rate.toFixed(1)}/min, step ${stepSize(st.pairs).toFixed(3)}): most moved ${moved}`);
          }
        } else log(`pair failed: ${r.error}`);
        if (inFlight === 0 && (stopping || Date.now() >= deadline)) done();
        else launch();
      });
    }
    if (inFlight === 0) done();
  };
  launch();
});
save();
const tuned = averaged();
const result = { run, pairs: st.pairs, weights: tuned };
writeFileSync(`${dir}result.json`, JSON.stringify(result, null, 1));
log(`played ${st.pairs - startPairs} pairs this run (${st.pairs} in all). Averaged weights (${dir}result.json), largest changes first:\n${report(tuned)}`);

if (!stopping && !process.argv.includes('--no-gate')) {
  log('gate: averaged weights against the current smart bot');
  let last = 0;
  const m = await match(pool, { weights: tuned }, { policy: 'smart' }, {
    onProgress: (s) => { if (Date.now() - last > 60_000) { last = Date.now(); log(`  ${describeMatch(s)}`); } },
  });
  log(`gate: ${m.verdict}. ${describeMatch(m)}`);
  writeFileSync(`${dir}gate.json`, JSON.stringify({ at: new Date().toISOString(), tunedPairs: st.pairs, ...m }, null, 1));
  if (m.verdict === 'better') log(`the tuned weights beat smart (${pct(m.mean)} of pairs): copy them from ${dir}result.json into WEIGHTS in src/bot/evaluate.ts`);
}
pool.close();
