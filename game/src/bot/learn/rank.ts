// Which scorer picks better moves? On decision points from recorded bot games, ask the smart bot
// (hand-written evaluation) and the learned bot (model) what they'd do from the same position. Where
// they disagree, play both moves out with paired games (same shuffles) and count whose pick won more.
// Run: npx tsx src/bot/learn/rank.ts [--positions=40] [--games=20] [--workers=8] [--policy=smart] [dirs...]
//   LEARNED_MODEL=path scores with a candidate model instead of the shipped one.
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import '../../cards';
import type { Action } from '../../engine/engine';
import type { GameState, PlayerId } from '../../engine/types';
import type { GameRecord } from '../../gamelog';
import { replayRecord } from '../../gamelog';
import { chooseAction, mulberry } from '../driver';
import { learnedPolicy, setModel } from '../policies/learned';
import { smartPolicy } from '../policies/smart';
import { ValueModel } from './model';
import { describe as describeMove, paired, playouts } from './reports';

const flag = (name: string, dflt: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? dflt;
const root = fileURLToPath(new URL('../../../', import.meta.url));
if (process.env.LEARNED_MODEL) setModel(ValueModel.fromFile(JSON.parse(readFileSync(process.env.LEARNED_MODEL, 'utf8'))));

interface Point { state: GameState; seat: PlayerId; smart: Action; learned: Action; kind: string; turn: number }

// Worker mode: play out one move from a saved position. Prints RESULT [1,0,null,...].
if (process.argv[2] === 'worker') {
  const [, , , file, idx, which, from, n, policy] = process.argv;
  const p: Point = JSON.parse(readFileSync(file, 'utf8'))[Number(idx)];
  const r = await playouts(p.state, p.seat, which === 'smart' ? p.smart : p.learned, Number(from), Number(n), policy, 0);
  console.log(`RESULT ${JSON.stringify(r.results)}`);
  process.exit(0);
}

const positions = Number(flag('positions', '40'));
const games = Number(flag('games', '20'));
const workers = Number(flag('workers', '8'));
const policy = flag('policy', 'smart');
const dirs = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const sources = dirs.length ? dirs : [join(root, 'logs/selfplay')];
function files(dir: string): string[] {
  let st; try { st = statSync(dir); } catch { return []; }
  if (!st.isDirectory()) return dir.endsWith('.json.gz') ? [dir] : [];
  return readdirSync(dir).flatMap((f) => files(join(dir, f)));
}
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const key = (a: Action) => JSON.stringify(a.type === 'attack' ? { ...a, attackers: [...a.attackers].sort() } : a);

// 1. Agreement: every real decision (the bot's own main phase, attacks, blocks) in a spread of games.
const all = sources.flatMap(files).sort((a, b) => hash(a) - hash(b));
const tally: Record<string, { n: number; same: number }> = {};
const disagree: Point[] = [];
const t0 = Date.now();
for (const f of all) {
  if (disagree.length >= positions * 3 && Object.values(tally).reduce((x, t) => x + t.n, 0) >= 400) break;
  let rec: GameRecord;
  try { rec = JSON.parse(gunzipSync(readFileSync(f)).toString()); } catch { continue; }
  const points: { s: GameState; seat: PlayerId; index: number }[] = [];
  replayRecord(rec, ({ before, player, index, auto }) => {
    const p = before.pending;
    if (auto || !p || !('player' in p) || p.player !== player || before.turn < 2) return;
    const main = p.kind === 'priority' && before.active === player && (before.step === 'main1' || before.step === 'main2') && !before.stack.length;
    if (main || p.kind === 'attackers' || p.kind === 'blockers') points.push({ s: before, seat: player, index });
  });
  for (const { s, seat, index } of points) {
    if ((hash(`${rec.id}:${index}`) % 4) !== 0) continue; // a quarter of them: neighbours look alike
    const seed = hash(`${rec.id}:${index}`);
    const a = (await chooseAction(s, seat, smartPolicy, mulberry(seed))).action;
    const b = (await chooseAction(s, seat, learnedPolicy, mulberry(seed))).action;
    const kind = s.pending!.kind === 'priority' ? 'main phase' : s.pending!.kind;
    const t = (tally[kind] ??= { n: 0, same: 0 });
    t.n++;
    if (key(a) === key(b)) t.same++;
    else disagree.push({ state: s, seat, smart: a, learned: b, kind, turn: s.turn });
  }
}
console.log(`Agreement on the same positions (${((Date.now() - t0) / 1000).toFixed(0)}s):`);
for (const [k, t] of Object.entries(tally)) console.log(`  ${k}: ${t.same}/${t.n} same move (${((100 * t.same) / t.n).toFixed(0)}%)`);

// 2. Whose pick wins more, where they disagree: paired playouts, both moves over the same games.
const pick = disagree.sort((a, b) => hash(JSON.stringify(a.smart) + a.turn) - hash(JSON.stringify(b.smart) + b.turn)).slice(0, positions);
const file = join(root, 'logs/rank-positions.json');
writeFileSync(file, JSON.stringify(pick));
const SLICE = 10;
const jobs: { i: number; which: 'smart' | 'learned'; from: number }[] = [];
for (let i = 0; i < pick.length; i++) for (const which of ['smart', 'learned'] as const) for (let from = 0; from < games; from += SLICE) jobs.push({ i, which, from });
const out: Record<string, (number | null)[]> = {};
let done = 0;
const run = (j: typeof jobs[number]) => new Promise<void>((res) => {
  execFile('npx', ['tsx', fileURLToPath(import.meta.url), 'worker', file, String(j.i), j.which, String(j.from), String(Math.min(SLICE, games - j.from)), policy],
    { env: process.env, maxBuffer: 1 << 26 }, (err, stdout) => {
      const line = stdout?.split('\n').find((l) => l.startsWith('RESULT '));
      const r: (number | null)[] = line ? JSON.parse(line.slice(7)) : Array(SLICE).fill(null);
      const k = `${j.i}:${j.which}`;
      (out[k] ??= Array(games).fill(null)).splice(j.from, r.length, ...r);
      if (++done % 20 === 0) console.log(`  playouts: ${done}/${jobs.length} slices (${((Date.now() - t0) / 60000).toFixed(1)} min)`);
      res();
    });
});
const queue = [...jobs];
await Promise.all(Array.from({ length: workers }, async () => { for (let j; (j = queue.shift());) await run(j); }));

let smartBetter = 0, learnedBetter = 0, even = 0, sumDiff = 0, n = 0;
console.log(`\nWhere they disagree (${pick.length} positions, ${games} paired games each, playouts by ${policy}):`);
for (let i = 0; i < pick.length; i++) {
  const p = paired(out[`${i}:smart`], out[`${i}:learned`]); // mean = learned minus smart
  const won = (k: string) => out[k].filter((x) => x === 1).length;
  if (p.n) { sumDiff += p.mean; n++; }
  if (p.mean > 0.1) learnedBetter++; else if (p.mean < -0.1) smartBetter++; else even++;
  console.log(`  T${pick[i].turn} ${pick[i].kind}: smart ${describeMove(pick[i].state, pick[i].smart)} ${won(`${i}:smart`)}/${games} | learned ${describeMove(pick[i].state, pick[i].learned)} ${won(`${i}:learned`)}/${games}`);
}
console.log(`\nSmart's pick clearly better (10+ points) in ${smartBetter}, learned's in ${learnedBetter}, close in ${even}.`);
console.log(`Average: learned's pick wins ${((100 * sumDiff) / Math.max(1, n)).toFixed(1)} points ${sumDiff >= 0 ? 'more' : 'less'} often than smart's.`);
