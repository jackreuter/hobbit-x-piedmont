// Generates training games: keeps several arena processes busy in parallel, each playing batches with
// fresh seeds and saving every game as a record (see src/gamelog.ts). Stop it any time; rerunning with
// the same run name continues where it left off (seeds already used are skipped).
// Run: npm run selfplay -- [run=r1] [workers=8] [hours=10]
//   Matchups rotate: smart v smart, smart v basic. Records go to logs/selfplay/<run>/.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [run = 'r1', workersArg = '8', hoursArg = '10'] = process.argv.slice(2);
const workers = Number(workersArg), until = Date.now() + Number(hoursArg) * 3600_000;
const dir = fileURLToPath(new URL(`../../logs/selfplay/${run}/`, import.meta.url));
mkdirSync(dir, { recursive: true });
const MATCHUPS: [string, string][] = [['smart', 'smart'], ['smart', 'basic']];
const BATCH = 10; // games per arena process (5 seat-swapped pairs)

const used = new Set(readdirSync(dir).map((f) => f.match(/^arena-\w+-\w+-(\d+)-/)?.[1]).filter(Boolean).map(Number));
let nextSeed = 1000;
const takeSeed = () => { while (used.has(nextSeed)) nextSeed++; used.add(nextSeed); return nextSeed++; };

let done = 0, running = 0;
const t0 = Date.now();
function launch(): void {
  if (Date.now() > until) { if (!running) finish(); return; }
  const seed = takeSeed();
  const [a, b] = MATCHUPS[seed % MATCHUPS.length];
  running++;
  const child = spawn('npx', ['tsx', fileURLToPath(new URL('./arena.ts', import.meta.url)), a, b, String(BATCH), String(seed), `--save-dir=${dir}`], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.on('exit', (code) => {
    running--;
    if (code === 0) done += BATCH;
    const line = out.trim().split('\n')[0] ?? '';
    const mins = (Date.now() - t0) / 60000;
    console.log(`${new Date().toISOString().slice(11, 19)} seed ${seed} ${line}${code ? ` (exit ${code})` : ''} | ${done} games, ${(done / mins).toFixed(1)}/min`);
    launch();
  });
}
function finish(): void {
  writeFileSync(`${dir}/DONE`, `${done} games\n`);
  console.log(`finished: ${done} games in ${dir}`);
}
if (existsSync(`${dir}/DONE`)) console.log(`${run} was finished before; adding more games`);
for (let i = 0; i < workers; i++) launch();
