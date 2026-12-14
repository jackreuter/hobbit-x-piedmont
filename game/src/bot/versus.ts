// Is one bot better than another? Plays many arena games in parallel and prints the score with its margin of error.
// Run: npm run versus -- <a> <b> [--games=200] [--cube=vintage] [--workers=4] [--seed=500]
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const flag = (n: string, d: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const [a = 'expert', b = 'smart'] = process.argv.slice(2).filter((x) => !x.startsWith('--'));
const games = Number(flag('games', '200')), cube = flag('cube', 'vintage'), workers = Number(flag('workers', '4')), seed0 = Number(flag('seed', '500'));
const BATCH = 4; // two seat-swapped pairs
const arena = fileURLToPath(new URL('./arena.ts', import.meta.url));
let next = 0, won = 0, lost = 0, other = 0, fallbacks = 0, failed = 0;
let slowest = 0; // ms, of a's decisions

function batch(): Promise<void> {
  const i = next++;
  if (i * BATCH >= games) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', arena, a, b, String(BATCH), String(seed0 + i), `--cube=${cube}`], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('exit', () => {
      const m = out.match(/ (\d+) – (\d+) .*draws (\d+), unfinished (\d+), fallbacks (\d+)/);
      if (m) { won += +m[1]; lost += +m[2]; other += +m[3] + +m[4]; fallbacks += +m[5]; } else failed++;
      const t = out.match(/turns\/game \| \S+ [\d.]+ ms avg, (\d+) ms max/);
      if (t) slowest = Math.max(slowest, +t[1]);
      for (const l of out.split('\n')) if (/^game /.test(l)) console.log(l);
      resolve();
    });
  }).then(batch);
}

const t0 = Date.now();
await Promise.all(Array.from({ length: workers }, batch));
const n = won + lost, p = won / Math.max(1, n), err = 1.96 * Math.sqrt((p * (1 - p)) / Math.max(1, n));
console.log(`${a} ${won} – ${lost} ${b} (${cube}): ${(100 * p).toFixed(0)}% ± ${(100 * err).toFixed(0)} | other ${other}, fallbacks ${fallbacks}, failed batches ${failed}, ${((Date.now() - t0) / 60000).toFixed(1)} min`);
console.log(`${a}'s slowest decision: ${slowest} ms (with ${workers} games at once)`);
