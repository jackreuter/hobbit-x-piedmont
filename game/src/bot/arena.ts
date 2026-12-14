// Bot vs bot: plays games between two policies on the cube's decks and reports who wins.
// Run: npm run arena -- [policyA=basic] [policyB=random] [games=20] [seed=1] [--cube=vintage] [--save]
// --cube=vintage plays decks drafted by the draft bots instead of the Hobbit cube's. For many games at once on all
// processor cores, with the margin of error: npm run versus.
// Games come in pairs with the same decks and shuffle, the policies swapping seats, so deck strength
// and luck even out. --save writes each game as a training record to logs/selfplay/ (see src/gamelog.ts),
// --save-dir=<dir> to another folder.
import { mkdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import '../cards';
import { isCubeId, type CubeId } from '../cubes';
import { arenaDecks } from './arena-decks';
import { newGame, type NewGameOpts } from '../engine/engine';
import { Session } from '../engine/session';
import type { PlayerId } from '../engine/types';
import { toRecord } from '../gamelog';
import { chooseAction, getPolicy, mulberry, POLICIES } from './index';

export interface ArenaResult {
  wins: [number, number]; draws: number; unfinished: number; fallbacks: number; ms: number; turns: number;
  /** Time each policy spent deciding: total, number of decisions, slowest single decision (ms). */
  think: [{ ms: number; n: number; max: number }, { ms: number; n: number; max: number }];
}

export async function arena(a: string, b: string, games: number, seed = 1, opts: { log?: boolean; saveDir?: string; cube?: CubeId } = {}): Promise<ArenaResult> {
  const policies = [getPolicy(a), getPolicy(b)];
  const res: ArenaResult = { wins: [0, 0], draws: 0, unfinished: 0, fallbacks: 0, ms: 0, turns: 0, think: [{ ms: 0, n: 0, max: 0 }, { ms: 0, n: 0, max: 0 }] };
  if (opts.saveDir) mkdirSync(opts.saveDir, { recursive: true });
  const t0 = performance.now();
  for (let g = 0; g < games; g++) {
    const pair = Math.floor(g / 2);
    const pr = mulberry(seed * 1000 + pair);
    const decks = arenaDecks(opts.cube ?? 'hobbit', seed * 1000 + pair);
    const played = [decks[Math.floor(pr() * decks.length)], decks[Math.floor(pr() * decks.length)]];
    const swap = g % 2 === 1; // policy A sits in seat 1 on odd games
    const seatOf = (i: 0 | 1) => (swap ? 1 - i : i) as PlayerId;
    const r = mulberry(seed * 7919 + g);
    const gameOpts: NewGameOpts & { seed: number } = {
      decks: [played[0].cards, played[1].cards],
      names: [swap ? policies[1].id : policies[0].id, swap ? policies[0].id : policies[1].id],
      seed: seed * 1000 + pair, first: 0, autoPayFor: [0, 1],
    };
    const sess = new Session({ opts: gameOpts, actions: [] }, newGame(gameOpts));
    for (let n = 0; n < 4000 && !sess.state.over; n++) {
      const p = sess.state.pending;
      if (!p || p.kind === 'gameOver') break;
      const who = (seatOf(0) === p.player ? 0 : 1) as 0 | 1;
      const t = performance.now();
      const c = await chooseAction(sess.state, p.player, policies[who], r);
      const dt = performance.now() - t;
      const th = res.think[who];
      th.ms += dt; th.n++; th.max = Math.max(th.max, dt);
      if (process.env.SLOW && dt > Number(process.env.SLOW)) {
        const st = sess.state;
        console.log(`slow ${policies[who].id} ${dt.toFixed(0)}ms game ${g} turn ${st.turn} ${p.kind} step=${st.step} stack=${st.stack.length} battlefield=${st.battlefield.length} hand=${st.players[p.player].hand.length} chose=${c.action.type}`);
      }
      if (c.fallback) { res.fallbacks++; if (opts.log) console.log(`fallback (${policies[who].id}): ${c.fallback}`); }
      const err = sess.act(p.player, c.action, c.action.type === 'pass');
      if (err) throw new Error(`arena: chosen action refused: ${err}`);
    }
    const s = sess.state;
    res.turns += s.turn;
    if (!s.over || s.winner === null) console.log(`game ${g} (seed ${seed}) ${s.over ? 'drawn' : 'unfinished'} on turn ${s.turn} after ${sess.data.actions.length} actions: ${s.log.slice(-6).join(' | ')}`);
    if (!s.over) res.unfinished++;
    else if (s.winner === null) res.draws++;
    else res.wins[s.winner === seatOf(0) ? 0 : 1]++;
    if (opts.saveDir) {
      const id = `arena-${a}-${b}-${seed}-${g}`;
      // Both seats are bots: the player names are the policy ids.
      const rec = toRecord(id, new Date().toISOString(), gameOpts, sess.data.actions, s, { deckNames: [played[0].name, played[1].name] });
      writeFileSync(`${opts.saveDir}/${id}.json.gz`, gzipSync(JSON.stringify(rec)));
    }
  }
  res.ms = performance.now() - t0;
  return res;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // Training runs point the "learned" bot at a candidate model file.
  if (process.env.LEARNED_MODEL) {
    const { readFileSync } = await import('node:fs');
    const { ValueModel } = await import('./learn/model');
    const { setModel } = await import('./policies/learned');
    setModel(ValueModel.fromFile(JSON.parse(readFileSync(process.env.LEARNED_MODEL, 'utf8'))));
  }
  // PREVIOUS=<game folder of another checkout>: its expert bot plays as "previous", to measure a change against what it replaces.
  if (process.env.PREVIOUS) {
    await import(`${process.env.PREVIOUS}/src/cards/index.ts`);
    const { expertPolicy } = await import(`${process.env.PREVIOUS}/src/bot/policies/expert.ts`);
    POLICIES.previous = { ...expertPolicy, id: 'previous', label: 'Previous' };
  }
  const args = process.argv.slice(2).filter((x) => !x.startsWith('--'));
  const saveDirArg = process.argv.find((x) => x.startsWith('--save-dir='))?.slice('--save-dir='.length);
  const cubeArg = process.argv.find((x) => x.startsWith('--cube='))?.slice('--cube='.length);
  const save = process.argv.includes('--save') || !!saveDirArg;
  const [a = 'basic', b = 'random', n = '20', seed = '1'] = args;
  const dir = saveDirArg ?? new URL('../../logs/selfplay/', import.meta.url).pathname;
  arena(a, b, Number(n), Number(seed), { log: process.env.LOG === '1', saveDir: save ? dir : undefined, cube: isCubeId(cubeArg) ? cubeArg : undefined }).then((r) => {
    const t = (i: 0 | 1) => `${(r.think[i].ms / Math.max(1, r.think[i].n)).toFixed(1)} ms avg, ${r.think[i].max.toFixed(0)} ms max`;
    console.log(`${a} ${r.wins[0]} – ${r.wins[1]} ${b}  (draws ${r.draws}, unfinished ${r.unfinished}, fallbacks ${r.fallbacks})`);
    console.log(`${(r.ms / 1000).toFixed(1)}s, ${(r.turns / Number(n)).toFixed(1)} turns/game | ${a}: ${t(0)} | ${b}: ${t(1)}`);
    if (save) console.log(`saved ${n} games to ${dir}`);
  });
}
