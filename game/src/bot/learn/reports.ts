// Reports of bad-looking bot moves (the ⚑ in the game log) turned into training data and checks.
//
// For each report: rebuild the position just before the flagged move, pick the moves the bot could
// have made instead, and play the game out from there many times with each one (bots on both sides,
// libraries reshuffled each time). Each move's win rate gives a verdict:
//   confirmed: another move wins clearly more often than the flagged one (its playouts train the model)
//   holds up:  the flagged move does about as well as anything else
//   unclear:   somewhere in between, or too few playouts finished
// Playout positions are saved as encoded training samples (logs/playouts/), weighted extra in training.
//
// CLI (the improve loop runs these as child processes, one per move, in parallel):
//   tsx src/bot/learn/reports.ts playout <report.json.gz> <alt index> <playouts> <policy>
//   tsx src/bot/learn/reports.ts check <policy> <report.json.gz>...   what the bot plays now at each position
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import '../../cards';
import { apply, newGame, type Action } from '../../engine/engine';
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
  const cands = legalCandidates(s, seat, mulberry(17), 48).filter((a) => a.type !== 'concede');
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
 * Play `n` games out from `s` after `seat` makes move `a`, with `policy` on both sides. Libraries are
 * reshuffled for each (the bot couldn't have known them). Returns how many `seat` won and the samples.
 */
export async function playouts(s0: GameState, seat: PlayerId, a: Action, n: number, policyId: string, seed: number, sampleRate = 0.3): Promise<{ won: number; done: number; samples: Samples['samples'] }> {
  const policy = getPolicy(policyId);
  let won = 0, done = 0;
  const samples: Samples['samples'] = [];
  for (let k = 0; k < n; k++) {
    const r = mulberry(seed * 9973 + k);
    let s = structuredClone(s0);
    s.rng = Math.floor(r() * 2 ** 31) || 1;
    for (const p of s.players) for (let i = p.library.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p.library[i], p.library[j]] = [p.library[j], p.library[i]]; }
    let res;
    try { res = apply(s, seat, a); } catch { continue; }
    if (res.error) continue;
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
    if (!s.over) continue;
    done++;
    if (s.winner === seat) won++;
    for (const st of seen) for (const me of [0, 1] as PlayerId[]) {
      const e = encode(st, me);
      samples.push({ d: [...e.dense].map((x) => Math.round(x * 1e4) / 1e4), i: e.idx, v: e.val, y: s.winner === null ? 0.5 : s.winner === me ? 1 : 0 });
    }
  }
  return { won, done, samples };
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
  const [cmd, file, alt, n, policy] = process.argv.slice(2);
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
    const rep = readReport(file);
    const pos = reportPosition(rep);
    if (!pos) { console.log(`RESULT ${JSON.stringify({ error: 'no longer replays' })}`); process.exit(0); }
    const alts = alternatives(pos.state, pos.seat, pos.flagged);
    const i = Number(alt);
    const res = await playouts(pos.state, pos.seat, alts[i], Number(n), policy, i + 1);
    saveSamples(`${reportId(rep)}-a${i}`, res.samples, 3);
    console.log(`RESULT ${JSON.stringify({ alt: i, move: describe(pos.state, alts[i]), won: res.won, done: res.done, samples: res.samples.length })}`);
  }
}
