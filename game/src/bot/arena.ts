// Bot vs bot: plays games between two policies on the cube's decks and reports who wins.
// Run: npm run arena -- [policyA=basic] [policyB=random] [games=20] [seed=1]
// Each pairing of decks is played with the policies in both seats, so deck strength evens out.
import '../cards';
import { DECKS, unbuilt, withBasics } from '../decks';
import { apply, newGame } from '../engine/engine';
import type { GameState, PlayerId } from '../engine/types';
import { chooseAction, getPolicy, mulberry } from './index';

export interface ArenaResult { wins: [number, number]; draws: number; unfinished: number; fallbacks: number; ms: number; turns: number }

export async function arena(a: string, b: string, games: number, seed = 1, log = false): Promise<ArenaResult> {
  const policies = [getPolicy(a), getPolicy(b)];
  const decks = Object.keys(DECKS).filter((k) => !unbuilt(DECKS[k].cards).length);
  const res: ArenaResult = { wins: [0, 0], draws: 0, unfinished: 0, fallbacks: 0, ms: 0, turns: 0 };
  const t0 = performance.now();
  for (let g = 0; g < games; g++) {
    const r = mulberry(seed * 1000 + g);
    const pick = () => decks[Math.floor(r() * decks.length)];
    const swap = g % 2 === 1; // policy A sits in seat 1 on odd games
    const seatOf = (i: 0 | 1) => (swap ? 1 - i : i) as PlayerId;
    let s: GameState = newGame({ decks: [withBasics(DECKS[pick()].cards), withBasics(DECKS[pick()].cards)], seed: seed * 1000 + g });
    for (let n = 0; n < 4000 && !s.over; n++) {
      const p = s.pending;
      if (!p || p.kind === 'gameOver') break;
      const who = (seatOf(0) === p.player ? 0 : 1) as 0 | 1;
      const c = await chooseAction(s, p.player, policies[who], r);
      if (c.fallback) { res.fallbacks++; if (log) console.log(`fallback (${policies[who].id}): ${c.fallback}`); }
      s = apply(s, p.player, c.action).state;
    }
    res.turns += s.turn;
    if (!s.over) res.unfinished++;
    else if (s.winner === null) res.draws++;
    else res.wins[s.winner === seatOf(0) ? 0 : 1]++;
  }
  res.ms = performance.now() - t0;
  return res;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [a = 'basic', b = 'random', n = '20', seed = '1'] = process.argv.slice(2);
  arena(a, b, Number(n), Number(seed), process.env.LOG === '1').then((r) => {
    console.log(`${a} ${r.wins[0]} – ${r.wins[1]} ${b}  (draws ${r.draws}, unfinished ${r.unfinished}, fallbacks ${r.fallbacks})`);
    console.log(`${(r.ms / 1000).toFixed(1)}s, ${(r.turns / Number(n)).toFixed(1)} turns/game`);
  });
}
