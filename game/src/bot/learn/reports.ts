// Reports of bad-looking bot moves (the ⚑ in the game log) turned into training data and checks.
//
// For each report: rebuild the position just before the flagged move, pick the moves the bot could
// have made instead, and play the game out from there many times with each one (bots on both sides,
// libraries reshuffled each time). Games are paired: game k uses the same shuffle and random seed
// for every move, so comparing two moves game by game cancels most of the luck. The improve loop adds
// games in batches until the paired difference is clearly real or clearly small (judge()):
//   confirmed: another move wins significantly more often than the flagged one, over at least two
//              batches (its playouts train the model)
//   holds up:  no alternative is plausibly MARGIN or more better than the flagged move
//   unclear:   still undecided at the cap
// Playout positions are saved as encoded training samples (logs/playouts/), weighted extra in training.
//
// CLI (the improve loop runs these as child processes, in parallel):
//   tsx src/bot/learn/reports.ts playout <report.json.gz> <alt index> <first game> <games> <policy>
//   tsx src/bot/learn/reports.ts check <policy> <report.json.gz>...   what the bot plays now at each position
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import '../../cards';
import { apply, newGame, type Action } from '../../engine/engine';
import { activatedOf } from '../../engine/abilities';
import { getDef } from '../../engine/registry';
import type { GameState, PlayerId } from '../../engine/types';
import type { BotReport } from '../../gamelog';
import { legalCandidates } from '../candidates';
import { chooseAction, mulberry } from '../driver';
import { getPolicy } from '../index';
import { cardIndexMap, DENSE_NAMES, encode } from './features';

const game = fileURLToPath(new URL('../../../', import.meta.url));
export const REPORTS_DIR = join(game, 'logs/reports');
export const PLAYOUTS_DIR = join(game, 'logs/playouts');

/** Every report downloaded so far (pull-logs puts them in logs/reports/<month>/). */
export function reportFiles(dir = REPORTS_DIR): string[] {
  let st; try { st = statSync(dir); } catch { return []; }
  if (!st.isDirectory()) return dir.endsWith('.json.gz') ? [dir] : [];
  return readdirSync(dir).flatMap((f) => reportFiles(join(dir, f))).sort();
}
export const readReport = (file: string): BotReport => JSON.parse(gunzipSync(readFileSync(file)).toString());
export const reportId = (r: BotReport) => `${r.game}-${r.at}`;

/** The position just before the flagged move, whose decision it was, and the move itself. */
export function reportPosition(r: BotReport): { state: GameState; seat: PlayerId; flagged: Action } | null {
  let s = newGame(r.record.opts);
  for (let i = 0; i < r.at; i++) {
    const a = r.record.actions[i];
    let res;
    try { res = apply(s, a.player, a.action); } catch { return null; }
    if (res.error) return null; // the rules changed since this game: it no longer replays
    s = res.state;
  }
  const a = r.record.actions[r.at];
  return a ? { state: s, seat: a.player, flagged: a.action } : null;
}

/** The flagged move first, then up to `max - 1` other legal moves (passing included when it's legal). */
export function alternatives(s: GameState, seat: PlayerId, flagged: Action, max = 6): Action[] {
  const out = [flagged];
  // Two copies of the same card make the same move: compare moves by what they do, not which copy.
  const same = (a: Action) => describe(s, a);
  const seen = new Set([same(flagged)]);
  // Tapping a land for mana with nothing to spend it on is the same as passing: not a real alternative.
  const mana = (a: Action) => a.type === 'activate' && !!s.objects[a.source] && !!activatedOf(s, s.objects[a.source])[a.ability]?.ab.mana;
  const cands = legalCandidates(s, seat, mulberry(17), 48).filter((a) => a.type !== 'concede' && !mana(a));
  // Passing / not attacking / not blocking are the most common "better" moves; then the rest in order.
  const plain = cands.filter((a) => a.type === 'pass' || (a.type === 'attack' && !a.attackers.length) || (a.type === 'block' && !a.blocks.length));
  for (const a of [...plain, ...cands]) {
    if (out.length >= max) break;
    if (seen.has(same(a))) continue;
    seen.add(same(a)); out.push(a);
  }
  return out;
}

/** A rough description of a move for the summary. */
export function describe(s: GameState, a: Action): string {
  const name = (id: number) => { const o = s.objects[id]; return !o ? `#${id}` : o.faceDown ? 'a face-down card' : getDef(o.def).name; };
  switch (a.type) {
    case 'pass': return 'pass';
    case 'playLand': return `play ${name(a.card)}`;
    case 'cast': return `cast ${name(a.card)}${a.targets?.flat().length ? ` targeting ${a.targets.flat().map((t) => (t.kind === 'player' ? s.players[t.id].name : name(t.id))).join(', ')}` : ''}`;
    case 'activate': return `activate ${name(a.source)}`;
    case 'attack': return a.attackers.length ? `attack with ${a.attackers.map(name).join(', ')}` : 'no attack';
    case 'block': return a.blocks.length ? `block: ${a.blocks.map((b) => `${name(b.blocker)} on ${name(b.attacker)}`).join(', ')}` : 'no blocks';
    default: return a.type;
  }
}

/** One playout's training samples: encoded positions from both views and who won. */
interface Samples { dense: string[]; cards: string[]; weight: number; samples: { d: number[]; i: number[]; v: number[]; y: number }[] }

/**
 * Play games `from`..`from + n - 1` out from `s` after `seat` makes move `a`, with `policy` on both sides.
 * Libraries are reshuffled for each (the bot couldn't have known them); game k's shuffle and random seed
 * depend only on k, so every move gets the same games. Returns each game's outcome for `seat`
 * (1 won, 0 lost or drew, null unfinished) and the sampled positions.
 */
export async function playouts(s0: GameState, seat: PlayerId, a: Action, from: number, n: number, policyId: string, sampleRate = 0.05): Promise<{ results: (number | null)[]; samples: Samples['samples'] }> {
  const policy = getPolicy(policyId);
  const results: (number | null)[] = [];
  const samples: Samples['samples'] = [];
  for (let k = from; k < from + n; k++) {
    const r = mulberry(9973 + k * 7919);
    let s = structuredClone(s0);
    s.rng = Math.floor(r() * 2 ** 31) || 1;
    for (const p of s.players) for (let i = p.library.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p.library[i], p.library[j]] = [p.library[j], p.library[i]]; }
    let res;
    try { res = apply(s, seat, a); } catch { results.push(null); continue; }
    if (res.error) { results.push(null); continue; }
    s = res.state;
    const seen: GameState[] = [];
    for (let step = 0; step < 3000 && !s.over; step++) {
      const p = s.pending;
      if (!p || p.kind === 'gameOver') break;
      if (r() < sampleRate) seen.push(s);
      const c = await chooseAction(s, p.player, policy, r);
      let next;
      try { next = apply(s, p.player, c.action); } catch { break; }
      if (next.error) break;
      s = next.state;
    }
    if (!s.over) { results.push(null); continue; }
    results.push(s.winner === seat ? 1 : 0);
    for (const st of seen) for (const me of [0, 1] as PlayerId[]) {
      const e = encode(st, me);
      samples.push({ d: [...e.dense].map((x) => Math.round(x * 1e4) / 1e4), i: e.idx, v: e.val, y: s.winner === null ? 0.5 : s.winner === me ? 1 : 0 });
    }
  }
  return { results, samples };
}

/** Games per batch, the cap, how sure "confirmed" must be (standard errors), and what "much better" means. */
export const JUDGE = { batch: 20, max: 160, z: 2.5, margin: 0.1 };

/** One alternative against the flagged move over the games both finished: mean difference and its standard error. */
export function paired(flagged: (number | null)[], alt: (number | null)[]): { n: number; mean: number; se: number } {
  const d: number[] = [];
  for (let k = 0; k < Math.min(flagged.length, alt.length); k++) {
    if (flagged[k] !== null && alt[k] !== null) d.push(alt[k]! - flagged[k]!);
  }
  const n = d.length;
  if (!n) return { n, mean: 0, se: Infinity };
  const mean = d.reduce((x, y) => x + y, 0) / n;
  const sd = n > 1 ? Math.sqrt(d.reduce((x, y) => x + (y - mean) ** 2, 0) / (n - 1)) : Infinity;
  return { n, mean, se: sd / Math.sqrt(n) };
}

/**
 * The verdict from each move's outcomes so far (index 0 the flagged move). `open` marks the alternatives
 * still worth more games: neither significantly better nor clearly within MARGIN of the flagged move.
 */
export function judge(outcomes: (number | null)[][]): { verdict: 'confirmed' | 'holds up' | 'unclear'; better?: number; open: boolean[] } {
  const { z, margin, batch } = JUDGE;
  let better: number | undefined, bestLo = 0;
  const open = outcomes.map((o, i) => {
    if (i === 0) return false;
    const p = paired(outcomes[0], o);
    if (p.n < batch / 2) return true; // too few finished games to say anything yet
    const lo = p.mean - z * p.se, hi = p.mean + z * p.se;
    // Confirm only after two batches: checking after every batch makes an early lucky streak look real.
    if (p.n >= 2 * batch && lo > bestLo) { bestLo = lo; better = i; }
    return hi >= margin;
  });
  if (better !== undefined) return { verdict: 'confirmed', better, open };
  return { verdict: open.some(Boolean) ? 'unclear' : 'holds up', open };
}

/** Save playout samples where the trainer finds them (tied to the current features and card list). */
export function saveSamples(name: string, samples: Samples['samples'], weight: number): void {
  mkdirSync(PLAYOUTS_DIR, { recursive: true });
  const file: Samples = { dense: [...DENSE_NAMES], cards: [...cardIndexMap().keys()], weight, samples };
  writeFileSync(join(PLAYOUTS_DIR, `${name}.json.gz`), gzipSync(JSON.stringify(file)));
}

/** Load every playout sample file that matches the current features (others need regenerating). */
export function loadSamples(dir = PLAYOUTS_DIR): { file: string; weight: number; samples: Samples['samples'] }[] {
  let names: string[]; try { names = readdirSync(dir).filter((f) => f.endsWith('.json.gz')); } catch { return []; }
  const dense = DENSE_NAMES.join(), cards = [...cardIndexMap().keys()].join();
  const out = [];
  for (const f of names) {
    const s: Samples = JSON.parse(gunzipSync(readFileSync(join(dir, f))).toString());
    if (s.dense.join() !== dense || s.cards.join() !== cards) continue;
    out.push({ file: f, weight: s.weight, samples: s.samples });
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, file, alt] = process.argv.slice(2);
  if (process.env.LEARNED_MODEL) {
    const { ValueModel } = await import('./model');
    const { setModel } = await import('../policies/learned');
    setModel(ValueModel.fromFile(JSON.parse(readFileSync(process.env.LEARNED_MODEL, 'utf8'))));
  }
  if (cmd === 'check') {
    const pol = getPolicy(file);
    for (const f of process.argv.slice(4)) {
      const rep = readReport(f);
      const pos = reportPosition(rep);
      if (!pos) continue;
      const c = await chooseAction(pos.state, pos.seat, pol, mulberry(1));
      console.log(`RESULT ${JSON.stringify({ id: reportId(rep), move: describe(pos.state, c.action) })}`);
    }
  }
  if (cmd === 'playout') {
    const [from, count, pol] = process.argv.slice(5);
    const rep = readReport(file);
    const pos = reportPosition(rep);
    if (!pos) { console.log(`RESULT ${JSON.stringify({ error: 'no longer replays' })}`); process.exit(0); }
    const alts = alternatives(pos.state, pos.seat, pos.flagged);
    const i = Number(alt);
    const res = await playouts(pos.state, pos.seat, alts[i], Number(from), Number(count), pol);
    saveSamples(`${reportId(rep)}-a${i}-g${from}`, res.samples, 3);
    console.log(`RESULT ${JSON.stringify({ alt: i, move: describe(pos.state, alts[i]), from: Number(from), results: res.results })}`);
  }
}
