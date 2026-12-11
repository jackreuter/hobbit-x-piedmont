// One long-lived child process of the tuning pool (see pool.ts). Each job is one seat-swapped pair: two
// games on the same two decks and shuffle, each side playing both seats, so deck strength and luck even
// out. Replies with side A's score for the pair (0, 0.5 or 1; a draw or unfinished game counts half).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { serialize } from 'node:v8';
import type { DistillSample } from '../policies/deep';
import '../../cards';
import { DECKS, unbuilt, withBasics } from '../../decks';
import { newGame, type NewGameOpts } from '../../engine/engine';
import { Session } from '../../engine/session';
import type { GameState, PlayerId } from '../../engine/types';
import { evaluate, WEIGHTS, type Weights } from '../evaluate';
import { chooseAction, getPolicy, mulberry } from '../index';
import { searchPolicy } from '../policies/smart';
import type { BotPolicy } from '../types';

/** A player: the smart bot with its evaluation weights changed, or any registered bot (optionally a model file for "learned"). */
export type Spec = { weights: Partial<Weights>; deep?: true } | { policy: string; model?: string };
export interface PairJob {
  a: Spec; b: Spec; seed: number;
  /** A directory to save every judgement the deep bot makes in this pair, for distillation (<seed>.bin). */
  record?: string;
}
export interface PairResult { seed: number; score: number; games: (number | null)[]; turns: number; ms: number; error?: string }

const cache = new Map<string, BotPolicy>();
async function policyOf(spec: Spec): Promise<BotPolicy> {
  const key = JSON.stringify(spec);
  let p = cache.get(key);
  if (p) return p;
  if ('policy' in spec && (spec.policy === 'distilled' || spec.policy === 'deep' || spec.policy === 'deep-guided') && spec.model) {
    // A model distilled from the deep bot (src/bot/learn/distill.ts) as the scorer: of smart's one-move
    // search (distilled:<model>), or of deep's lookahead itself (deep:<model>, for expert iteration).
    const { ValueModel } = await import('../learn/model');
    const m = ValueModel.fromFile(JSON.parse(readFileSync(spec.model, 'utf8')));
    const score = (s: GameState, me: PlayerId) => (s.over ? evaluate(s, me) : 10 * m.score(s, me));
    if (spec.policy === 'deep-guided') {
      // Plain deep, except players in its rollouts cast what the model likes (deep-guided:<model>).
      const { deepPolicy } = await import('../policies/deep');
      p = deepPolicy('deep-guided', 'Deep, guided', evaluate, { guide: score, rolloutBudget: Number(process.env.GUIDED_BUDGET ?? 450_000) });
    } else if (spec.policy === 'deep') {
      const { deepPolicy } = await import('../policies/deep');
      p = deepPolicy('deep', 'Deep', score);
    } else p = searchPolicy('distilled', 'Distilled', score);
  } else if ('weights' in spec) {
    const w: Weights = { ...WEIGHTS, ...spec.weights };
    if (spec.deep) {
      const { deepPolicy } = await import('../policies/deep');
      p = deepPolicy('deep-tuned', 'Deep, tuned', (s, me) => evaluate(s, me, w));
    } else p = searchPolicy('tuned', 'Tuned', (s, me) => evaluate(s, me, w));
  } else {
    if (spec.model) {
      const { ValueModel } = await import('../learn/model');
      const { setModel } = await import('../policies/learned');
      setModel(ValueModel.fromFile(JSON.parse(readFileSync(spec.model, 'utf8'))));
    }
    // Bots kept out of POLICIES (experiments) are loaded here by name.
    const { deepPolicyDefault, deepBlindPolicy, deepInstantsPolicy } = await import('../policies/deep');
    const extra: Record<string, BotPolicy> = { deep: deepPolicyDefault, 'deep-blind': deepBlindPolicy, 'deep-instants': deepInstantsPolicy };
    p = extra[spec.policy] ?? getPolicy(spec.policy);
    if (p.id !== spec.policy) throw new Error(`unknown bot: ${spec.policy}`);
  }
  cache.set(key, p);
  return p;
}

/** A game still going after this long stops and counts as unfinished (half a point each). */
const GAME_MS = Number(process.env.TUNE_GAME_MS ?? 180_000);

const decks = Object.keys(DECKS).filter((k) => !unbuilt(DECKS[k].cards).length);

export async function playPair(job: PairJob): Promise<PairResult> {
  if (job.record) {
    const { setDeepRecorder } = await import('../policies/deep');
    const samples: DistillSample[] = [];
    setDeepRecorder((x) => samples.push(x));
    try {
      return await play(job);
    } finally {
      setDeepRecorder(null);
      mkdirSync(job.record, { recursive: true });
      writeFileSync(`${job.record}/${job.seed}.bin`, serialize(samples));
    }
  }
  return play(job);
}

async function play(job: PairJob): Promise<PairResult> {
  const t0 = performance.now();
  const policies = [await policyOf(job.a), await policyOf(job.b)];
  const pr = mulberry(job.seed);
  const deckKeys = [decks[Math.floor(pr() * decks.length)], decks[Math.floor(pr() * decks.length)]];
  const games: (number | null)[] = [];
  let turns = 0;
  for (let g = 0; g < 2; g++) {
    const seatOfA = g as PlayerId; // A sits in seat 0, then seat 1
    const opts: NewGameOpts & { seed: number } = {
      decks: [withBasics(DECKS[deckKeys[0]].cards), withBasics(DECKS[deckKeys[1]].cards)],
      names: g === 0 ? ['A', 'B'] : ['B', 'A'], seed: job.seed, first: 0, autoPayFor: [0, 1],
    };
    const sess = new Session({ opts, actions: [] }, newGame(opts));
    const rnd = mulberry(job.seed * 7919 + g);
    const until = performance.now() + GAME_MS;
    for (let n = 0; n < 4000 && !sess.state.over && performance.now() < until; n++) {
      const p = sess.state.pending;
      if (!p || p.kind === 'gameOver') break;
      const c = await chooseAction(sess.state, p.player, policies[p.player === seatOfA ? 0 : 1], rnd);
      const err = sess.act(p.player, c.action, c.action.type === 'pass');
      if (err) throw new Error(`chosen action refused: ${err}`);
    }
    const s = sess.state;
    turns += s.turn;
    games.push(!s.over ? null : s.winner === null ? 0.5 : s.winner === seatOfA ? 1 : 0);
  }
  const score = games.reduce<number>((x, v) => x + (v ?? 0.5), 0) / 2;
  return { seed: job.seed, score, games, turns, ms: performance.now() - t0 };
}

if (process.send) {
  process.on('message', (job: PairJob) => {
    playPair(job).then(
      (r) => process.send!(r),
      (e) => process.send!({ seed: job.seed, score: 0.5, games: [], turns: 0, ms: 0, error: (e as Error).message } satisfies PairResult),
    );
  });
}
