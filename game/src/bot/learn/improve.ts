// The training loop: generate games, retrain, and keep the new model only if it plays better.
// Everything runs on this computer; nothing here touches Cloudflare.
//
// Run: npm run improve -- [--minutes=60] [--games=200] [--workers=6] [--patience=2] [--eval=40]
//
// Each round:
//   1. self-play: --games new games with the current best bot (the hand-written smart bot until a model wins)
//   2. train: a fresh model on every recorded game, stopping when held-out accuracy stops improving
//   3. evaluate: the candidate ("learned") plays the hand-written smart bot on fixed seeds (--eval games)
//   4. promote it if it wins more often than the best model so far (and more than half the time):
//      it is copied to src/bot/learn/model.json, which the app ships
// Stops after --patience rounds in a row without a promotion, or when --minutes is up (checked between
// steps, so the last step can run over a little). Progress is kept in logs/improve/state.json, so running
// it again picks up where it stopped.
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseBots, selfplay } from '../selfplay';

const flag = (n: string, d: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const minutes = Number(flag('minutes', '60'));
const roundGames = Number(flag('games', '200'));
const workers = Number(flag('workers', '6'));
const patience = Number(flag('patience', '2'));
const evalGames = Math.max(10, Math.round(Number(flag('eval', '40')) / 10) * 10);

const game = fileURLToPath(new URL('../../../', import.meta.url));
const dir = `${game}logs/improve`;
const shipped = `${game}src/bot/learn/model.json`;
mkdirSync(dir, { recursive: true });

interface Round { round: number; started: string; games: number; trainAcc?: number; handAcc?: number; winRate?: number; promoted?: boolean; note?: string }
interface State { best: { model: string; winRate: number; round: number } | null; rounds: Round[] }
const statePath = `${dir}/state.json`;
const state: State = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { best: null, rounds: [] };
const save = () => writeFileSync(statePath, JSON.stringify(state, null, 1));

const deadline = Date.now() + minutes * 60_000;
const timeLeft = () => Date.now() < deadline;
const log = (m: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);

/** Run a command, echoing nothing; resolve with its stdout. */
function run(args: string[], env: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['tsx', ...args], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(`${args[0]} exited ${code}\n${out.slice(-2000)}`))));
  });
}

/** The candidate against the hand-written smart bot on the same seeds every time; its share of wins. */
async function evaluate(model: string): Promise<number> {
  const arena = fileURLToPath(new URL('../arena.ts', import.meta.url));
  const batches = Array.from({ length: evalGames / 10 }, (_, i) => i + 1);
  let won = 0, played = 0;
  for (let i = 0; i < batches.length; i += workers) {
    const outs = await Promise.all(batches.slice(i, i + workers).map((seed) => run([arena, 'learned', 'smart', '10', String(seed)], { LEARNED_MODEL: model })));
    for (const o of outs) {
      const m = o.match(/learned (\d+) – (\d+) smart/);
      if (m) { won += Number(m[1]); played += Number(m[1]) + Number(m[2]); }
    }
  }
  return played ? won / played : 0;
}

let misses = 0;
log(`improve: up to ${minutes} min, ${roundGames} games a round, stop after ${patience} rounds without improvement`);
if (state.best) log(`best so far: round ${state.best.round}, wins ${(state.best.winRate * 100).toFixed(0)}% against smart`);
while (timeLeft() && misses < patience) {
  const r: Round = { round: state.rounds.length + 1, started: new Date().toISOString(), games: 0 };
  state.rounds.push(r);
  const bot = state.best ? 'learned' : 'smart';
  log(`round ${r.round}: self-play ${roundGames} games (${bot})`);
  r.games = await selfplay({
    run: `improve-r${r.round}`, games: roundGames, workers, quiet: true,
    bots: parseBots(`${bot}:${bot},${bot}:basic`), model: state.best?.model,
  });
  save();
  if (!timeLeft()) { r.note = 'out of time after self-play'; save(); break; }

  const cand = `${dir}/model-r${r.round}.json`;
  log(`round ${r.round}: training`);
  const out = await run([fileURLToPath(new URL('./train.ts', import.meta.url)), `--out=${cand}`]);
  const res = JSON.parse(out.split('\n').find((l) => l.startsWith('RESULT '))!.slice(7));
  r.trainAcc = res.acc; r.handAcc = res.handAcc;
  log(`round ${r.round}: trained on ${res.games} games: calls the winner ${(res.acc * 100).toFixed(1)}% (hand-written ${(res.handAcc * 100).toFixed(1)}%)`);
  save();
  if (!timeLeft()) { r.note = 'out of time after training'; save(); break; }

  log(`round ${r.round}: evaluating against smart (${evalGames} games)`);
  r.winRate = await evaluate(cand);
  const bar = Math.max(0.5, state.best?.winRate ?? 0);
  r.promoted = r.winRate > bar;
  log(`round ${r.round}: learned wins ${(r.winRate * 100).toFixed(0)}% against smart (needs more than ${(bar * 100).toFixed(0)}%)${r.promoted ? ': promoted' : ''}`);
  if (r.promoted) {
    state.best = { model: cand, winRate: r.winRate, round: r.round };
    copyFileSync(cand, shipped);
    misses = 0;
  } else misses++;
  save();
}
log(misses >= patience ? `stopped: ${patience} rounds without improvement` : timeLeft() ? 'stopped' : 'stopped: time cap reached');
if (state.best) log(`best model: round ${state.best.round} (${state.best.model}), shipped as src/bot/learn/model.json`);
