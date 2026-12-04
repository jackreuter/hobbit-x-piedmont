// Train the learned scoring model on recorded games (self-play and online), predicting who wins.
// Run: npm run train -- [--games=N] [--epochs=30] [--patience=2] [--h1=64] [--h2=32] [--wd=1e-4] [--cards=0] [--out=src/bot/learn/model.json] [dirs...]
//   Training stops once the held-out loss hasn't improved for `patience` epochs, keeping the best epoch.
//   dirs default to logs/selfplay and logs/games. Positions are sampled from each finished game, from
//   both players' points of view, labelled 1 if that player went on to win. A tenth of the games
//   (picked by id) is held out to measure accuracy, next to the hand-written evaluation as a baseline.
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { deserialize, serialize } from 'node:v8';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import '../../cards';
import type { GameRecord } from '../../gamelog';
import { replayRecord } from '../../gamelog';
import type { PlayerId } from '../../engine/types';
import { evaluate } from '../evaluate';
import { cardFeatures, DENSE, DENSE_NAMES, encode, type Encoded } from './features';
import { ValueModel } from './model';
import { loadSamples } from './reports';

const flag = (name: string, dflt: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? dflt;
const root = fileURLToPath(new URL('../../../', import.meta.url));
const dirs = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const sources = dirs.length ? dirs : [join(root, 'logs/selfplay'), join(root, 'logs/games')];
const maxGames = Number(flag('games', '1000000'));
const epochs = Number(flag('epochs', '30'));
const patience = Number(flag('patience', '2'));
const out = flag('out', join(root, 'src/bot/learn/model.json'));
/** Share of decision points sampled per game (neighbouring positions are nearly identical). */
const SAMPLE = Number(flag('sample', '0.2'));
/** Network size, and --cards=1 to also read which cards are where. Off by default: with the cube's 14 decks the
 *  model learns to recognise the deck (some win far more than others), which predicts the winner but says nothing
 *  about which move to make, and it lost far more games to the smart bot with cards on (5 of 40 against 13 of 40). */
const H1 = Number(flag('h1', '64')), H2 = Number(flag('h2', '32')), noCards = flag('cards', '0') === '0';

function files(dir: string): string[] {
  let st; try { st = statSync(dir); } catch { return []; }
  if (!st.isDirectory()) return dir.endsWith('.json.gz') ? [dir] : [];
  return readdirSync(dir).flatMap((f) => files(join(dir, f)));
}
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

interface Sample { e: Encoded; y: number; hand: number; w?: number }
const train: Sample[] = [], val: Sample[] = [];
const all = sources.flatMap(files).sort((a, b) => hash(a) - hash(b)).slice(0, maxGames);
let used = 0, skipped = 0;
const t0 = Date.now();
// Replaying every game takes minutes; the encoded positions are cached, keyed by the games, sample rate and features.
const cacheKey = hash(all.map((f) => `${f}:${statSync(f).size}`).join('|') + `|${SAMPLE}|${DENSE_NAMES.join()}|${cardFeatures()}`).toString(36);
const cacheFile = join(root, `logs/train-cache-${cacheKey}.bin`);
if (existsSync(cacheFile)) {
  const c = deserialize(readFileSync(cacheFile)) as { train: Sample[]; val: Sample[]; used: number; skipped: number };
  for (const x of c.train) train.push(x);
  for (const x of c.val) val.push(x);
  used = c.used; skipped = c.skipped;
  console.log(`read ${used} games from the cache`);
}
else for (const f of all) {
  let rec: GameRecord;
  try { rec = JSON.parse(gunzipSync(readFileSync(f)).toString()); } catch { skipped++; continue; }
  if (!rec.result?.over || rec.result.winner === null && rec.result.life[0] > 0 && rec.result.life[1] > 0) { skipped++; continue; }
  const winner = rec.result.winner;
  const into = hash(rec.id) % 10 === 0 ? val : train;
  const h = hash(rec.id);
  const r = replayRecord(rec, ({ before, index }) => {
    if (!before.pending || before.pending.kind === 'gameOver' || before.turn < 2) return;
    if (((Math.imul(h ^ index, 2654435761) >>> 0) / 4294967296) >= SAMPLE) return;
    for (const me of [0, 1] as PlayerId[]) {
      into.push({ e: encode(before, me), y: winner === null ? 0.5 : winner === me ? 1 : 0, hand: evaluate(before, me) });
    }
  });
  if (r.error) { skipped++; continue; } // the engine changed since this game was played
  used++;
  if (used % 500 === 0) console.log(`  read ${used} games, ${train.length + val.length} positions (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}
if (!existsSync(cacheFile) && train.length) {
  for (const old of readdirSync(join(root, 'logs')).filter((f) => f.startsWith('train-cache-'))) rmSync(join(root, 'logs', old));
  writeFileSync(cacheFile, serialize({ train, val, used, skipped }));
}
if (noCards) for (const x of [...train, ...val]) x.e = { dense: x.e.dense, idx: [], val: [] };
// Playouts from reported bot mistakes (see reports.ts): training only, weighted extra. Held-out accuracy
// stays measured on whole recorded games so rounds remain comparable.
let fromReports = 0;
for (const f of loadSamples()) {
  for (const x of f.samples) {
    if (x.d.length !== DENSE) continue; // encoded before the features changed
    train.push({ e: { dense: Float32Array.from(x.d), idx: x.i, val: x.v }, y: x.y, hand: 0, w: f.weight });
    fromReports++;
  }
}
console.log(`${used} games (${skipped} skipped): ${train.length} training positions (${fromReports} from reported mistakes), ${val.length} held out`);
if (!train.length) process.exit(1);

const sig = (z: number) => 1 / (1 + Math.exp(-z));
const bce = (p: number, y: number) => -(y * Math.log(Math.max(p, 1e-7)) + (1 - y) * Math.log(Math.max(1 - p, 1e-7)));

/** How well a scorer predicts the winner on held-out positions: accuracy and, for the model, log loss. */
function measure(score: (x: Sample) => number, prob = true): { acc: number; loss: number } {
  let right = 0, loss = 0, n = 0;
  for (const x of val) {
    if (x.y === 0.5) continue;
    const z = score(x);
    if ((z > 0 ? 1 : 0) === x.y) right++;
    if (prob) loss += bce(sig(z), x.y);
    n++;
  }
  return { acc: right / Math.max(1, n), loss: loss / Math.max(1, n) };
}
const hand = measure((x) => x.hand, false);
console.log(`hand-written evaluation: ${(hand.acc * 100).toFixed(1)}% of held-out positions call the winner`);

const m = new ValueModel(H1, H2).init(7);
if (noCards) m.W1c.fill(0); // cards then play no part, in training or in play
const P = m.params;
const g = P.map((p) => new Float32Array(p.length));
const mom = P.map((p) => new Float32Array(p.length)), vel = P.map((p) => new Float32Array(p.length));
const lr = Number(flag('lr', '0.001')), b1 = 0.9, b2 = 0.999, wd = Number(flag('wd', '1e-4')), BATCH = 64;
let step = 0;
let x = 12345;
const rnd = () => ((x = Math.imul(x ^ (x >>> 15), 2246822519) + 1 >>> 0) / 4294967296);
let bestLoss = Infinity, bestAcc = 0, bestParams: Float32Array[] = P.map((p) => p.slice()), sinceBest = 0, ep = 0;
for (ep = 1; ep <= epochs; ep++) {
  const order = train.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  let tl = 0;
  for (let b = 0; b < order.length; b += BATCH) {
    for (const a of g) a.fill(0);
    const n = Math.min(BATCH, order.length - b);
    for (let k = 0; k < n; k++) {
      const s = train[order[b + k]];
      const f = m.forward(s.e);
      const p = sig(f.logit);
      tl += bce(p, s.y);
      m.backward(s.e, f, ((p - s.y) * (s.w ?? 1)) / n, g);
    }
    step++;
    const c1 = 1 - b1 ** step, c2 = 1 - b2 ** step;
    for (let t = 0; t < P.length; t++) {
      const p = P[t], gr = g[t], mo = mom[t], ve = vel[t];
      for (let i = 0; i < p.length; i++) {
        const gi = gr[i] + wd * p[i];
        if (gi === 0 && mo[i] === 0) continue; // card rows not in this batch
        mo[i] = b1 * mo[i] + (1 - b1) * gi;
        ve[i] = b2 * ve[i] + (1 - b2) * gi * gi;
        p[i] -= lr * (mo[i] / c1) / (Math.sqrt(ve[i] / c2) + 1e-8);
      }
    }
  }
  const v = measure((s) => m.forward(s.e).logit);
  console.log(`epoch ${ep}: train loss ${(tl / train.length).toFixed(4)} | held out: loss ${v.loss.toFixed(4)}, ${(v.acc * 100).toFixed(1)}% call the winner`);
  if (v.loss < bestLoss - 1e-4) { bestLoss = v.loss; bestAcc = v.acc; bestParams = P.map((p) => p.slice()); sinceBest = 0; }
  else if (++sinceBest >= patience) { console.log(`no improvement for ${patience} epochs: stopping`); break; }
}
P.forEach((p, i) => p.set(bestParams[i]));
writeFileSync(out, JSON.stringify(m.toFile(`${used} games, ${new Date().toISOString().slice(0, 10)}`)));
console.log(`saved ${out}`);
// For the improve loop: one machine-readable line.
console.log(`RESULT ${JSON.stringify({ games: used, positions: train.length + val.length, loss: bestLoss, acc: bestAcc, handAcc: hand.acc })}`);
