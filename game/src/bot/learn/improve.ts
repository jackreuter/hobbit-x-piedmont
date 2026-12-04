// The training loop: generate games, retrain, and keep the new model only if it plays better.
// Everything runs on this computer; nothing here touches Cloudflare.
//
// Run: npm run improve -- [--minutes=60] [--games=200] [--workers=6] [--patience=2] [--eval=40] [--no-pull]
//
// First, reported bot mistakes (the ⚑ in the game log):
//   - downloads new games and reports (scripts/pull-logs.mjs; skipped without a token, or with --no-pull)
//   - plays each new report out: the flagged move and the alternatives, the same games for each, adding
//     games until the difference is clearly real or clearly small (see reports.ts), and gives a verdict. Confirmed mistakes' playouts become extra-weighted training data. Verdicts are
//     kept in logs/improve/reports.json so each report is only played out once.
// Then each round:
//   1. self-play: --games new games with the current best bot (the hand-written smart bot until a model wins)
//   2. train: a fresh model on every recorded game, stopping when held-out accuracy stops improving
//   3. evaluate: the candidate ("learned") plays the hand-written smart bot on fixed seeds (--eval games)
//      and checks each confirmed mistake: does the candidate still make the flagged move?
//   4. promote it if it wins more often than the best model so far (and more than half the time):
//      it is copied to src/bot/learn/model.json, which the app ships
// Stops after --patience rounds in a row without a promotion, or when --minutes is up (checked between
// steps, so the last step can run over a little). Progress is kept in logs/improve/state.json, so running
// it again picks up where it stopped. A summary of the run is printed and saved to logs/improve/summary.md.
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBots, selfplay } from '../selfplay';
import { alternatives, describe, judge, JUDGE, paired, PLAYOUTS_DIR, readReport, reportFiles, reportId, reportPosition } from './reports';

const flag = (n: string, d: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const minutes = Number(flag('minutes', '60'));
const roundGames = Number(flag('games', '200'));
const workers = Number(flag('workers', '6'));
const patience = Number(flag('patience', '2'));
const evalGames = Math.max(10, Math.round(Number(flag('eval', '40')) / 10) * 10);
const pull = !process.argv.includes('--no-pull');

const game = fileURLToPath(new URL('../../../', import.meta.url));
const dir = `${game}logs/improve`;
const shipped = `${game}src/bot/learn/model.json`;
mkdirSync(dir, { recursive: true });

interface Round { round: number; started: string; games: number; trainAcc?: number; handAcc?: number; winRate?: number; promoted?: boolean; fixes?: { fixed: number; of: number; still: string[] }; note?: string }
interface State { best: { model: string; winRate: number; round: number } | null; rounds: Round[] }
const statePath = `${dir}/state.json`;
const state: State = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { best: null, rounds: [] };
const save = () => writeFileSync(statePath, JSON.stringify(state, null, 1));

const deadline = Date.now() + minutes * 60_000;
const timeLeft = () => Date.now() < deadline;
const log = (m: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);

/** Run a command, echoing nothing; resolve with its stdout. */
function run(args: string[], env: Record<string, string> = {}, cmd = 'npx'): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, cmd === 'npx' ? ['tsx', ...args] : args, { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('exit', (code) => (code === 0 ? resolve(out) : reject(Object.assign(new Error(`${args[0]} exited ${code}\n${out.slice(-2000)}`), { code }))));
  });
}
const results = (out: string) => out.split('\n').filter((l) => l.startsWith('RESULT ')).map((l) => JSON.parse(l.slice(7)));

/** Run `jobs` with at most `workers` at a time. */
async function pool<T>(jobs: (() => Promise<T>)[]): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(workers, jobs.length) }, async () => {
    while (next < jobs.length) { const i = next++; out[i] = await jobs[i](); }
  }));
  return out;
}

// ---- Reported mistakes -------------------------------------------------------------------------------

type Verdict = 'confirmed' | 'holds up' | 'unclear' | 'no longer replays';
interface Move { move: string; won: number; done: number; diff?: number; se?: number }
interface ReportResult {
  file: string; note: string; reported: string; processed: string; verdict: Verdict;
  flagged?: string; moves?: Move[]; better?: string; games?: number;
}
const reportsPath = `${dir}/reports.json`;
const reports: Record<string, ReportResult> = existsSync(reportsPath) ? JSON.parse(readFileSync(reportsPath, 'utf8')) : {};
const saveReports = () => writeFileSync(reportsPath, JSON.stringify(reports, null, 1));
/** Games per playout process: a batch for one move is split into slices this size, so all workers stay busy. */
const SLICE = 10;
const showMove = (m: Move) => `${m.move} ${m.won}/${m.done}${m.diff === undefined ? '' : ` (${m.diff >= 0 ? '+' : ''}${Math.round(m.diff * 100)} ±${Math.round(JUDGE.z * (m.se ?? 0) * 100)})`}`;

/** Play out every report not seen before. Keeps the training samples only for confirmed mistakes. */
async function processReports(bot: string, model?: string): Promise<string[]> {
  const fresh = reportFiles().filter((f) => !reports[reportId(readReport(f))]);
  if (!fresh.length) return [];
  const script = fileURLToPath(new URL('./reports.ts', import.meta.url));
  const env: Record<string, string> = model ? { LEARNED_MODEL: model } : {};
  log(`reports: playing out ${fresh.length} new report${fresh.length === 1 ? '' : 's'} (${bot}, ${JUDGE.batch} games a batch per move, up to ${JUDGE.max})`);
  const done: string[] = [];
  for (const f of fresh) {
    if (!timeLeft()) { log('reports: out of time; the rest wait for the next run'); break; }
    const r = readReport(f);
    const id = reportId(r);
    const base = { file: f, note: r.note, reported: r.reported, processed: new Date().toISOString() };
    const pos = reportPosition(r);
    if (!pos) { reports[id] = { ...base, verdict: 'no longer replays' }; saveReports(); done.push(id); continue; }
    const alts = alternatives(pos.state, pos.seat, pos.flagged);
    // outcomes[i][k]: game k after move i (1 won, 0 lost, null unfinished). Every move plays games 0, 1, 2, ...
    const outcomes: (number | null)[][] = alts.map(() => []);
    let open = alts.map((_, i) => i > 0);
    let v: ReturnType<typeof judge> = { verdict: 'unclear', open };
    for (let from = 0; from < JUDGE.max && open.some(Boolean); from += JUDGE.batch) {
      const moves = [0, ...open.flatMap((o, i) => (o ? [i] : []))];
      const jobs = moves.flatMap((i) => Array.from({ length: JUDGE.batch / SLICE }, (_, j) => ({ i, at: from + j * SLICE })));
      const outs = await pool(jobs.map(({ i, at }) => () => run([script, 'playout', f, String(i), String(at), String(SLICE), bot], env).then(results, () => [])));
      jobs.forEach(({ i, at }, j) => {
        const res: (number | null)[] = outs[j][0]?.results ?? Array(SLICE).fill(null);
        res.forEach((x, k) => { outcomes[i][at + k] = x; });
      });
      v = judge(outcomes);
      open = v.open;
      if (v.verdict === 'confirmed' || !timeLeft()) break;
    }
    const moves: Move[] = alts.map((a, i) => {
      const o = outcomes[i].filter((x) => x !== null) as number[];
      const p = i ? paired(outcomes[0], outcomes[i]) : undefined;
      return { move: describe(pos.state, a), won: o.filter((x) => x === 1).length, done: o.length, diff: p?.mean, se: p?.se };
    });
    reports[id] = { ...base, verdict: v.verdict, flagged: moves[0].move, moves, better: v.better !== undefined ? moves[v.better].move : undefined, games: outcomes[0].length };
    // Keep the contrast that matters for training: the flagged move's playouts and the better move's.
    const keep = v.verdict === 'confirmed' ? [0, v.better!] : [];
    if (existsSync(PLAYOUTS_DIR)) for (const s of readdirSync(PLAYOUTS_DIR)) {
      const m = s.match(/^(.*)-a(\d+)-g\d+\.json\.gz$/);
      if (m && m[1] === id && !keep.includes(Number(m[2]))) rmSync(join(PLAYOUTS_DIR, s));
    }
    saveReports();
    done.push(id);
    log(`  ${id}: ${v.verdict} after ${outcomes[0].length} games (flagged ${showMove(moves[0])}; ${moves.slice(1).map(showMove).join('; ')})`);
  }
  return done;
}

/** For each confirmed mistake, does the candidate model still make the flagged move? */
async function checkFixes(model: string): Promise<Round['fixes']> {
  const confirmed = Object.entries(reports).filter(([, r]) => r.verdict === 'confirmed');
  if (!confirmed.length) return undefined;
  const script = fileURLToPath(new URL('./reports.ts', import.meta.url));
  const moves = new Map(results(await run([script, 'check', 'learned', ...confirmed.map(([, r]) => r.file)], { LEARNED_MODEL: model })).map((x) => [x.id, x.move]));
  const still = confirmed.filter(([id, r]) => moves.get(id) === r.flagged).map(([id]) => id);
  return { fixed: confirmed.length - still.length, of: confirmed.length, still };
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
const firstRound = state.rounds.length + 1;
log(`improve: up to ${minutes} min, ${roundGames} games a round, stop after ${patience} rounds without improvement`);
if (state.best) log(`best so far: round ${state.best.round}, wins ${(state.best.winRate * 100).toFixed(0)}% against smart`);

if (pull) {
  log('downloading new games and reports');
  try { log((await run([fileURLToPath(new URL('../../../scripts/pull-logs.mjs', import.meta.url))], {}, 'node')).trim().split('\n').pop() ?? ''); }
  catch (e) { log((e as { code?: number }).code === 2 ? 'no logs token (game/.logs-token): skipping the download' : `download failed, continuing with what is here: ${(e as Error).message.split('\n')[0]}`); }
}
const newReports = await processReports(state.best ? 'learned' : 'smart', state.best?.model);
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
  r.fixes = await checkFixes(cand);
  if (r.fixes) log(`round ${r.round}: fixes ${r.fixes.fixed} of ${r.fixes.of} confirmed mistakes`);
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
const why = misses >= patience ? `${patience} rounds without improvement` : timeLeft() ? 'done' : 'time cap reached';
log(`stopped: ${why}`);

// ---- Summary -----------------------------------------------------------------------------------------
const pct = (x?: number) => (x === undefined ? '–' : `${(x * 100).toFixed(0)}%`);
const lines = [`# Training run ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, '', `Stopped: ${why}.`, ''];
const ran = state.rounds.filter((x) => x.round >= firstRound);
if (ran.length) {
  lines.push('| Round | Games | Calls winner | Hand-written | Wins vs smart | Promoted | Fixes |', '|---|---|---|---|---|---|---|');
  for (const x of ran) lines.push(`| ${x.round} | ${x.games} | ${pct(x.trainAcc)} | ${pct(x.handAcc)} | ${pct(x.winRate)} | ${x.promoted ? 'yes' : 'no'} | ${x.fixes ? `${x.fixes.fixed} of ${x.fixes.of}` : '–'} |`);
  lines.push('');
}
lines.push(state.best ? `Best model: round ${state.best.round}, wins ${pct(state.best.winRate)} against smart (shipped as src/bot/learn/model.json).` : 'No model has beaten the smart bot yet; the app still uses the shipped model only for "Learned (experimental)".', '');
if (newReports.length) {
  lines.push(`## Reported mistakes played out this run (${newReports.length})`, '', `Wins per move over the same games; in brackets, the difference from the flagged move in points ± ${JUDGE.z} standard errors.`, '');
  for (const id of newReports) {
    const x = reports[id];
    const moves = x.moves?.map(showMove).join('; ') ?? '';
    lines.push(`- **${x.verdict}**: ${x.flagged ?? id}${x.note ? ` ("${x.note}")` : ''}${x.better ? `; better: ${x.better}` : ''}${moves ? `. Wins per move: ${moves}` : ''}`);
  }
  lines.push('');
}
const last = ran.at(-1)?.fixes;
if (last?.still.length) lines.push(`Still making the flagged move (last round): ${last.still.map((id) => reports[id].flagged).join('; ')}`, '');
const summary = lines.join('\n');
writeFileSync(`${dir}/summary.md`, summary);
console.log(`\n${summary}`);
