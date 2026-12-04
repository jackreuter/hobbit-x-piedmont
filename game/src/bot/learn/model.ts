// The learned scoring model: a small neural network that reads an encoded position (see features.ts)
// and predicts how likely `me` is to win. Plain TypeScript, no libraries, so it trains on a laptop
// with tsx and runs unchanged inside the Worker.
//
//   input (dense numbers + present cards) -> 64 ReLU -> 32 ReLU -> 1 (logit of P(win))
//   plus a direct link from the hand-written evaluation (the 'formula' feature) to the output, starting
//   at weight 1: the network learns corrections to the formula rather than a whole judgement from scratch.
//
// The first layer is "sparse" for cards: only the handful of cards actually in the position are read,
// so a position costs about the same however big the card pool is.
import { cardIndexMap, DENSE, DENSE_NAMES, encode, numCards, SLOTS, type Encoded } from './features';
import type { GameState, PlayerId } from '../../engine/types';

const FORMULA = DENSE_NAMES.indexOf('formula');

export interface ModelFile {
  version: 2;
  h1: number; h2: number;
  dense: string[];
  slots: string[];
  /** Card keys in index order (index = position + 1); 0 is "unknown". */
  cards: string[];
  /** Float32 parameters, base64, in the order of ValueModel.params. */
  params: string;
  trainedOn?: string;
}

export class ValueModel {
  readonly nc: number;
  readonly W1d: Float32Array; readonly W1c: Float32Array; readonly b1: Float32Array;
  readonly W2: Float32Array; readonly b2: Float32Array; readonly w3: Float32Array; readonly b3: Float32Array;
  /** Weight of the direct link from the formula feature to the output. */
  readonly wf = new Float32Array(1);
  /** Maps this pool's card feature index to the model's (cards added since training read as "unknown"). */
  private remap: Int32Array | null = null;
  private identity: boolean | undefined;

  constructor(readonly h1 = 64, readonly h2 = 32, readonly cardKeys: string[] = [...cardIndexMap().keys()]) {
    this.nc = cardKeys.length + 1;
    const nCard = SLOTS.length * this.nc;
    this.W1d = new Float32Array(DENSE * h1); this.W1c = new Float32Array(nCard * h1); this.b1 = new Float32Array(h1);
    this.W2 = new Float32Array(h1 * h2); this.b2 = new Float32Array(h2); this.w3 = new Float32Array(h2); this.b3 = new Float32Array(1);
  }

  get params(): Float32Array[] { return [this.W1d, this.W1c, this.b1, this.W2, this.b2, this.w3, this.b3, this.wf]; }

  /** Small random starting weights (He initialisation), deterministic from `seed`. */
  init(seed = 1): this {
    let x = seed >>> 0;
    const rnd = () => { x = (x + 0x6d2b79f5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
    const fill = (a: Float32Array, fanIn: number) => { const sd = Math.sqrt(2 / fanIn); for (let i = 0; i < a.length; i++) a[i] = gauss() * sd; };
    fill(this.W1d, DENSE + 30); fill(this.W1c, DENSE + 30); fill(this.W2, this.h1); fill(this.w3, this.h2);
    for (let j = 0; j < this.h2; j++) this.w3[j] *= 0.1; // start close to the formula alone
    this.wf[0] = 1;
    return this;
  }

  /** Features from the current card pool, renumbered to this model's cards. */
  features(e: Encoded): Encoded {
    const cur = numCards();
    if (!this.remap) {
      const mine = new Map(this.cardKeys.map((k, i) => [k, i + 1]));
      const table = new Int32Array(cur);
      for (const [k, i] of cardIndexMap()) table[i] = mine.get(k) ?? 0;
      this.remap = table;
    }
    if (this.identity ??= cur === this.nc && this.remap.every((v, i) => v === i)) return e;
    const bag = new Map<number, number>();
    e.idx.forEach((k, j) => {
      const slot = Math.floor(k / cur), ci = this.remap![k % cur];
      const nk = slot * this.nc + ci;
      bag.set(nk, (bag.get(nk) ?? 0) + e.val[j]);
    });
    const idx = [...bag.keys()].sort((a, b) => a - b);
    return { dense: e.dense, idx, val: idx.map((k) => bag.get(k)!) };
  }

  /** Forward pass. Returns the logit and the activations backward() needs. */
  forward(e: Encoded): { logit: number; z1: Float32Array; a1: Float32Array; z2: Float32Array; a2: Float32Array } {
    const { h1, h2 } = this;
    const z1 = Float32Array.from(this.b1);
    for (let i = 0; i < DENSE; i++) { const x = e.dense[i]; if (x) { const o = i * h1; for (let j = 0; j < h1; j++) z1[j] += x * this.W1d[o + j]; } }
    for (let n = 0; n < e.idx.length; n++) { const x = e.val[n], o = e.idx[n] * h1; for (let j = 0; j < h1; j++) z1[j] += x * this.W1c[o + j]; }
    const a1 = z1.map((v) => (v > 0 ? v : 0));
    const z2 = Float32Array.from(this.b2);
    for (let i = 0; i < h1; i++) { const x = a1[i]; if (x) { const o = i * h2; for (let j = 0; j < h2; j++) z2[j] += x * this.W2[o + j]; } }
    const a2 = z2.map((v) => (v > 0 ? v : 0));
    let logit = this.b3[0] + this.wf[0] * e.dense[FORMULA];
    for (let j = 0; j < h2; j++) logit += a2[j] * this.w3[j];
    return { logit, z1, a1, z2, a2 };
  }

  /** Add the gradient of the loss (given d loss / d logit) into `g` (same shapes as params). */
  backward(e: Encoded, f: ReturnType<ValueModel['forward']>, dlogit: number, g: Float32Array[]): void {
    const { h1, h2 } = this;
    const [gW1d, gW1c, gb1, gW2, gb2, gw3, gb3, gwf] = g;
    gb3[0] += dlogit;
    gwf[0] += dlogit * e.dense[FORMULA];
    const d2 = new Float32Array(h2);
    for (let j = 0; j < h2; j++) { gw3[j] += dlogit * f.a2[j]; d2[j] = f.z2[j] > 0 ? dlogit * this.w3[j] : 0; }
    const d1 = new Float32Array(h1);
    for (let i = 0; i < h1; i++) {
      const x = f.a1[i], o = i * h2;
      let s = 0;
      for (let j = 0; j < h2; j++) { if (x) gW2[o + j] += x * d2[j]; s += this.W2[o + j] * d2[j]; }
      d1[i] = f.z1[i] > 0 ? s : 0;
    }
    for (let j = 0; j < h2; j++) gb2[j] += d2[j];
    for (let j = 0; j < h1; j++) gb1[j] += d1[j];
    for (let i = 0; i < DENSE; i++) { const x = e.dense[i]; if (x) { const o = i * h1; for (let j = 0; j < h1; j++) gW1d[o + j] += x * d1[j]; } }
    for (let n = 0; n < e.idx.length; n++) { const x = e.val[n], o = e.idx[n] * h1; for (let j = 0; j < h1; j++) gW1c[o + j] += x * d1[j]; }
  }

  /** P(me wins) as a logit, for a game in progress; a finished game is decided. */
  score(s: GameState, me: PlayerId): number {
    if (s.over) return s.winner === me ? 20 : s.winner === null ? 0 : -20;
    return this.forward(this.features(encode(s, me))).logit;
  }

  toFile(trainedOn?: string): ModelFile {
    const total = this.params.reduce((n, p) => n + p.length, 0);
    const all = new Float32Array(total);
    let o = 0;
    for (const p of this.params) { all.set(p, o); o += p.length; }
    return { version: 2, h1: this.h1, h2: this.h2, dense: [...DENSE_NAMES], slots: [...SLOTS], cards: this.cardKeys, params: toBase64(new Uint8Array(all.buffer)), trainedOn };
  }

  static fromFile(f: ModelFile): ValueModel {
    if (f.version !== 2 || f.dense.join() !== DENSE_NAMES.join() || f.slots.join() !== SLOTS.join()) throw new Error('model was trained on different features; retrain it');
    const m = new ValueModel(f.h1, f.h2, f.cards);
    const bytes = fromBase64(f.params);
    const all = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    let o = 0;
    for (const p of m.params) { p.set(all.subarray(o, o + p.length)); o += p.length; }
    if (o !== all.length) throw new Error('model file has the wrong number of parameters');
    return m;
  }
}

function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return b;
}
