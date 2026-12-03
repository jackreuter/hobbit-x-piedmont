// Generates training games: keeps several arena processes busy in parallel, each playing a batch with
// a fresh seed and saving every game as a record (see src/gamelog.ts). Rerunning with the same run name
// adds games (seeds already used are skipped).
// Run: npm run selfplay -- [--run=r1] [--games=200] [--workers=6] [--bots=smart:smart,smart:basic] [--model=file.json]
//   --bots: matchups to rotate through. --model: the model file the "learned" bot uses.
//   Records go to logs/selfplay/<run>/.
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface SelfplayOpts { run: string; games: number; workers: number; bots: [string, string][]; model?: string; quiet?: boolean }

const BATCH = 10; // games per arena process (5 seat-swapped pairs)
const arenaPath = fileURLToPath(new URL('./arena.ts', import.meta.url));

/** Play `games` games (rounded up to whole batches) into logs/selfplay/<run>/. Resolves with the number saved. */
export function selfplay(o: SelfplayOpts): Promise<number> {
  const dir = fileURLToPath(new URL(`../../logs/selfplay/${o.run}/`, import.meta.url));
  mkdirSync(dir, { recursive: true });
  const used = new Set(readdirSync(dir).map((f) => f.match(/^arena-\w+-\w+-(\d+)-/)?.[1]).filter(Boolean).map(Number));
  let nextSeed = 1000;
  const takeSeed = () => { while (used.has(nextSeed)) nextSeed++; used.add(nextSeed); return nextSeed++; };
  const batches = Math.ceil(o.games / BATCH);
  let started = 0, done = 0, running = 0;
  const t0 = Date.now();
  return new Promise((resolve) => {
    const launch = () => {
      if (started >= batches) { if (!running) resolve(done); return; }
      started++; running++;
      const seed = takeSeed();
      const [a, b] = o.bots[seed % o.bots.length];
      const env = { ...process.env, ...(o.model ? { LEARNED_MODEL: o.model } : {}) };
      const child = spawn('npx', ['tsx', arenaPath, a, b, String(BATCH), String(seed), `--save-dir=${dir}`], { stdio: ['ignore', 'pipe', 'inherit'], env });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.on('exit', (code) => {
        running--;
        if (code === 0) done += BATCH;
        if (!o.quiet) {
          const mins = (Date.now() - t0) / 60000;
          console.log(`  seed ${seed} ${(out.trim().split('\n')[0] ?? '')}${code ? ` (exit ${code})` : ''} | ${done}/${batches * BATCH} games, ${(done / mins).toFixed(1)}/min`);
        }
        launch();
      });
    };
    for (let i = 0; i < Math.min(o.workers, batches); i++) launch();
  });
}

export const parseBots = (s: string): [string, string][] => s.split(',').map((m) => m.split(':') as [string, string]);

if (import.meta.url === `file://${process.argv[1]}`) {
  const flag = (n: string, d: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
  const o: SelfplayOpts = {
    run: flag('run', 'r1'), games: Number(flag('games', '200')), workers: Number(flag('workers', '6')),
    bots: parseBots(flag('bots', 'smart:smart,smart:basic')), model: process.argv.find((a) => a.startsWith('--model='))?.slice(8),
  };
  selfplay(o).then((n) => console.log(`saved ${n} games to logs/selfplay/${o.run}/`));
}
