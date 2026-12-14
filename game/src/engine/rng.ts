import type { GameState } from './types';

/** Seeded PRNG (mulberry32). The state lives in GameState so games replay exactly. */
export function random(s: GameState): number {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function randInt(s: GameState, n: number): number {
  return Math.floor(random(s) * n);
}

export function shuffle<T>(s: GameState, arr: T[]): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(s, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  // Nobody knows where the cards they'd seen in it are any more (markSeen in engine.ts).
  for (const x of arr) {
    const o = typeof x === 'number' ? s.objects?.[x] : undefined;
    if (o?.zone === 'library' && o.memory) { delete o.memory.seen0; delete o.memory.seen1; }
  }
}
