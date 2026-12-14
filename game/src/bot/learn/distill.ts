// Distilling the deep bot (src/bot/policies/deep.ts) into a fast model. Deep plays each candidate move on
// through the opponent's next turn over several guessed worlds: strong, but seconds per decision. Here a
// network learns to predict deep's score for a position directly, so the plain one-move search can score
// with it ("distilled:<model.json>" in the gate) at about smart's speed.
//
//   npx tsx src/bot/learn/distill.ts data --run=<name> [--minutes=60] [--workers=9] [--vs=deep] [--model=<model.json>]
//     Deep plays pairs against --vs (deep: itself), recording every judgement it makes. With --model deep
//     scores its lookahead with that distilled model instead of smart's evaluation (expert iteration:
//     the next model learns from a search that already uses the last one); --vs=deep then means the same.
//     logs/distill/<run>/<seed>.bin, each a list of { position encoding, deep's score, decision id }.
//   npx tsx src/bot/learn/distill.ts train --run=<name> [--epochs=40] [--patience=3] [--h1=64] [--h2=32] [--lr=0.001] [--cards=0]
//     [--from=<run>,<run>] Trains on them (pairs whose seed ends in 0 held out) and writes logs/distill/<run>/model.json.
//     Reports the held-out error and, the number that matters, how often the model's favourite move in a
//     decision is deep's favourite, against the hand-written evaluation's (smart's) agreement.
//
// The model regresses deep's score / 10 (the scale of its 'formula' input, smart's evaluation / 10, which
// it starts from: it learns the correction deep's lookahead makes to smart's judgement).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { deserialize } from 'node:v8';
import { fileURLToPath } from 'node:url';
import '../../cards';
import type { DistillSample } from '../policies/deep';
import { Pool } from '../tune/pool';
import { DENSE_NAMES, type Encoded } from './features';
import { ValueModel } from './model';

const flag = (n: string, d: string) => process.argv.find((x) => x.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const mode = process.argv[2];
const run = flag('run', new Date().toISOString().slice(0, 10));
const dir = fileURLToPath(new URL(`../../../logs/distill/${run}/`, import.meta.url));
const log = (m: string) => console.log(`${new Date().toTimeString().slice(0, 8)} ${m}`);
const FORMULA = DENSE_NAMES.indexOf('formula');
/** Targets are clamped: a won or lost game scores ±10000, which would swamp everything else. */
const CLAMP = 6;
const target = (y: number) => Math.max(-CLAMP, Math.min(CLAMP, y / 10));

if (mode === 'data') {
  const minutes = Number(flag('minutes', '60')), workers = Number(flag('workers', '9')), vs = flag('vs', 'deep');
  const model = process.argv.find((x) => x.startsWith('--model='))?.slice(8);
  const me = model ? { policy: 'deep', model } : { policy: 'deep' };
  const them = vs === 'deep' ? me : { policy: vs };
  const pool = new Pool(workers);
  const deadline = Date.now() + minutes * 60_000;
  let seed = 3e9 + Math.floor(Math.random() * 1e8), done = 0, last = 0;
  log(`recording deep${model ? ` (scoring with ${model})` : ''} vs ${vs} for ${minutes} min on ${workers} workers into ${dir}`);
  await new Promise<void>((finish) => {
    const launch = () => {
      while (Date.now() < deadline && pool.busy < pool.size) {
        pool.run({ a: me, b: them, seed: seed++, record: dir }).then((r) => {
          done++;
          if (r.error) log(`pair failed: ${r.error}`);
          if (Date.now() - last > 60_000) { last = Date.now(); log(`${done} pairs, ${readdirSync(dir).length} files`); }
          if (pool.busy === 0 && Date.now() >= deadline) finish(); else launch();
        });
      }
      if (pool.busy === 0) finish();
    };
    launch();
  });
  pool.close();
  log(`done: ${done} pairs`);
} else if (mode === 'train') {
  const epochs = Number(flag('epochs', '40')), patience = Number(flag('patience', '3'));
  const H1 = Number(flag('h1', '64')), H2 = Number(flag('h2', '32')), LR = Number(flag('lr', '0.001')), WD = Number(flag('wd', '1e-4'));
  const cards = flag('cards', '0') !== '0';
  // --loss=rank: softmax cross-entropy over each decision's options against softmax(deep's score / T), so
  // only the differences between moves in one position count (squared error mostly learns the position's
  // level, which every option shares). --loss=mse: the original regression.
  // --loss=mix: both, the squared error weighted by --level (default 1), so the model also knows how good a
  // position is overall, which deep's lookahead needs when it compares positions a turn apart.
  const loss = flag('loss', 'rank'), T = Number(flag('temp', '0.1')), LEVEL = Number(flag('level', '1'));
  const ranked = loss === 'rank' || loss === 'mix';
  type Ex = { e: Encoded; y: number; g: string };
  const train: Ex[] = [], val: Ex[] = [];
  // --from=a,b: train on several recorded runs (default: --run's own); the model is saved under --run.
  const from = flag('from', run).split(',').map((r) => fileURLToPath(new URL(`../../../logs/distill/${r}/`, import.meta.url)));
  for (const d of from) for (const f of readdirSync(d).filter((x) => x.endsWith('.bin'))) {
    const seed = f.replace('.bin', '');
    for (const s of deserialize(readFileSync(d + f)) as DistillSample[]) {
      const ex = { e: { dense: Float32Array.from(s.dense), idx: cards ? s.idx : [], val: cards ? s.val : [] }, y: target(s.y), g: `${seed}:${s.g}` };
      (seed.endsWith('0') ? val : train).push(ex);
    }
  }
  log(`${train.length} training and ${val.length} held-out judgements`);
  if (!train.length || !val.length) throw new Error('not enough data: record some first (distill.ts data)');

  const m = new ValueModel(H1, H2).init(7);
  if (!cards) m.W1c.fill(0);
  const P = m.params;
  const trainable = cards ? P : P.filter((p) => p !== m.W1c);
  const mom = P.map((p) => new Float32Array(p.length)), vel = P.map((p) => new Float32Array(p.length));
  const decay = new Set<Float32Array>([m.W1d, m.W1c, m.W2, m.w3]);
  let step = 0;

  /** Mean squared error, and how often the top-scored option of each decision is deep's top option. */
  const evaluateOn = (xs: Ex[], score: (e: Encoded) => number) => {
    let se = 0;
    const groups = new Map<string, { y: number; p: number }[]>();
    for (const x of xs) {
      const p = score(x.e);
      se += (p - x.y) ** 2;
      let g = groups.get(x.g);
      if (!g) groups.set(x.g, (g = []));
      g.push({ y: x.y, p });
    }
    let agree = 0, n = 0, regret = 0;
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      const best = Math.max(...g.map((o) => o.y));
      if (g.every((o) => o.y === best)) continue; // deep saw no difference
      const top = g.reduce((a, b) => (b.p > a.p ? b : a));
      n++;
      regret += best - top.y;
      if (top.y === best) agree++;
    }
    return { mse: se / xs.length, agree: n ? agree / n : 0, regret: n ? (10 * regret) / n : 0, decisions: n };
  };
  const formula = (e: Encoded) => e.dense[FORMULA];
  const f0 = evaluateOn(val, formula);
  // --compare=<model.json>: an earlier model's showing on these same held-out decisions, to beat.
  const cmp = process.argv.find((x) => x.startsWith('--compare='))?.slice(10);
  let c0: ReturnType<typeof evaluateOn> | null = null;
  if (cmp) {
    const old = ValueModel.fromFile(JSON.parse(readFileSync(cmp, 'utf8')));
    c0 = evaluateOn(val, (e) => old.forward(old.features(e)).logit);
    log(`${cmp}: picks deep's move in ${(100 * c0.agree).toFixed(1)}%, giving up ${c0.regret.toFixed(2)}`);
  }
  log(`smart's evaluation alone: held-out error ${f0.mse.toFixed(4)}, picks deep's move in ${(100 * f0.agree).toFixed(1)}% of ${f0.decisions} decisions, giving up ${f0.regret.toFixed(2)} of deep's score per decision`);

  const BATCH = 128;
  const groupsOf = (xs: Ex[]) => { const m = new Map<string, Ex[]>(); for (const x of xs) { let g = m.get(x.g); if (!g) m.set(x.g, (g = [])); g.push(x); } return m; };
  const softmax = (v: number[]) => { const mx = Math.max(...v), e = v.map((x) => Math.exp(x - mx)), z = e.reduce((a, b) => a + b, 0); return e.map((x) => x / z); };
  let best = { mse: Infinity, agree: 0, regret: 0, epoch: 0, params: P.map((p) => Float32Array.from(p)) };
  for (let epoch = 1; epoch <= epochs; epoch++) {
    const units: Ex[][] = ranked ? [...groupsOf(train).values()].filter((g) => g.length > 1) : train.map((x) => [x]);
    for (let i = units.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [units[i], units[j]] = [units[j], units[i]]; }
    const per = ranked ? 16 : BATCH;
    for (let b = 0; b < units.length; b += per) {
      const batch = units.slice(b, b + per);
      const g = P.map((p) => new Float32Array(p.length));
      for (const u of batch) {
        const fs = u.map((x) => m.forward(x.e));
        if (!ranked) { m.backward(u[0].e, fs[0], (fs[0].logit - u[0].y) / batch.length, g); continue; }
        // Both sides at temperature T, so the model stays on deep's scale (score / 10), as the gate's
        // margin against passing expects; only its level within a position is left free.
        const q = softmax(fs.map((f) => f.logit / T)), t = softmax(u.map((x) => x.y / T));
        const lv = loss === 'mix' ? LEVEL / u.length : 0;
        u.forEach((x, i) => m.backward(x.e, fs[i], ((q[i] - t[i]) / T + lv * (fs[i].logit - x.y)) / batch.length, g));
      }
      step++;
      const b1 = 0.9, b2 = 0.999, c1 = 1 - b1 ** step, c2 = 1 - b2 ** step;
      P.forEach((p, k) => {
        if (!trainable.includes(p)) return;
        const gk = g[k], mk = mom[k], vk = vel[k], wd = decay.has(p) ? WD : 0;
        for (let i = 0; i < p.length; i++) {
          const gi = gk[i] + wd * p[i];
          if (!gi && !mk[i]) continue;
          mk[i] = b1 * mk[i] + (1 - b1) * gi;
          vk[i] = b2 * vk[i] + (1 - b2) * gi * gi;
          p[i] -= (LR * mk[i] / c1) / (Math.sqrt(vk[i] / c2) + 1e-8);
        }
      });
    }
    const r = evaluateOn(val, (e) => m.forward(e).logit);
    log(`epoch ${epoch}: held-out error ${r.mse.toFixed(4)}, picks deep's move in ${(100 * r.agree).toFixed(1)}%, giving up ${r.regret.toFixed(2)}`);
    if (ranked ? r.agree > best.agree : r.mse < best.mse) best = { mse: r.mse, agree: r.agree, regret: r.regret, epoch, params: P.map((p) => Float32Array.from(p)) };
    else if (epoch - best.epoch >= patience) break;
  }
  P.forEach((p, k) => p.set(best.params[k]));
  mkdirSync(dir, { recursive: true });
  const out = `${dir}model.json`;
  writeFileSync(out, JSON.stringify(m.toFile(`distilled from deep, run ${run}: ${train.length} judgements, epoch ${best.epoch}`)));
  log(`best epoch ${best.epoch}: held-out error ${best.mse.toFixed(4)} (smart's evaluation: ${f0.mse.toFixed(4)}), agrees with deep ${(100 * best.agree).toFixed(1)}% (smart: ${(100 * f0.agree).toFixed(1)}%), giving up ${best.regret.toFixed(2)} (smart ${f0.regret.toFixed(2)}${c0 ? `, compared model ${c0.regret.toFixed(2)}` : ''}). Saved ${out}`);
  log(`gate it: npx tsx src/bot/tune/match.ts distilled:${out} smart`);
} else {
  console.error('usage: distill.ts data|train --run=<name> (see the top of the file)');
  process.exit(1);
}
