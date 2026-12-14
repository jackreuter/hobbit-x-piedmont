// A hand-arranged card layout: columns of cards (the main deck, or draft picks so far) plus a
// sideboard pile. Used at the draft table, saved with the drafted deck, and shown by the builder.
// Pure: the client arranges as the player drags, the server checks what it's sent with `arrange`.
import { getDef, hasDef } from './engine/registry';
import { manaValue } from './engine/mana';

export const MIN_COLUMNS = 4;
export const MAX_COLUMNS = 14;
export const DEFAULT_COLUMNS = 9;

export interface PileLayout { cols: string[][]; side: string[]; /** A companion set aside from the picks (it starts outside the game). */ companion?: string }

/** Where a card goes by default: 'L' for lands, else its mana value (6 = 6 or more). */
export function bucketOf(k: string): string {
  if (!hasDef(k)) return '?';
  const d = getDef(k);
  return d.types.includes('Land') ? 'L' : String(Math.min(6, manaValue(d.cost)));
}

/** The default column for a card among n: mana value 0-1, 2, 3, ... with lands in the last column. */
export function defaultColumn(k: string, n: number): number {
  const b = bucketOf(k);
  if (b === 'L' || b === '?') return n - 1;
  return Math.max(0, Math.min(Number(b) - 1, n - 2));
}

/**
 * Arrange `cards` (a multiset of keys) as close to `prev` as it allows: cards no longer there are
 * taken out, cards not yet placed go to the column already holding most cards like them (same mana
 * value, or lands), else to their default column. `side` lists cards set aside: they stay there
 * when `sideAllowed`; otherwise they go back into the columns.
 */
export function arrange(prev: Partial<PileLayout> | null | undefined, cards: readonly string[], opts: { columns?: number; sideAllowed?: boolean } = {}): PileLayout {
  const left = new Map<string, number>();
  for (const k of cards) left.set(k, (left.get(k) ?? 0) + 1);
  const take = (k: unknown): k is string => {
    if (typeof k !== 'string') return false;
    const n = left.get(k) ?? 0;
    if (!n) return false;
    left.set(k, n - 1);
    return true;
  };
  // The companion first, so the card isn't also placed in a column (only a real companion card).
  const companion = typeof prev?.companion === 'string' && hasDef(prev.companion) && getDef(prev.companion).companion && take(prev.companion) ? prev.companion : undefined;
  const prevCols = Array.isArray(prev?.cols) ? prev!.cols.filter(Array.isArray).slice(0, MAX_COLUMNS) : [];
  const n = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, opts.columns ?? (prevCols.length || DEFAULT_COLUMNS)));
  const cols: string[][] = Array.from({ length: n }, (_, i) => (prevCols[i] ?? []).filter(take));
  // Columns past the count (fewer columns asked for) fold into the last one.
  for (const extra of prevCols.slice(n)) cols[n - 1].push(...extra.filter(take));
  const side = opts.sideAllowed !== false && Array.isArray(prev?.side) ? prev!.side.filter(take) : [];
  for (const k of cards) {
    if (!(left.get(k) ?? 0)) continue;
    left.set(k, left.get(k)! - 1);
    const b = bucketOf(k);
    let best = -1, most = 0;
    cols.forEach((c, i) => {
      const like = c.filter((x) => bucketOf(x) === b).length;
      if (like > most) { most = like; best = i; }
    });
    cols[best >= 0 ? best : defaultColumn(k, n)].push(k);
  }
  return { cols, side, ...(companion ? { companion } : {}) };
}

/**
 * Make `k` the companion (null: none). The card comes out of the sideboard pile or a column (it must be in one);
 * the old companion goes to the sideboard pile.
 */
export function withCompanion(l: PileLayout, k: string | null): PileLayout {
  if (k === (l.companion ?? null)) return l;
  const cols = l.cols.map((c) => [...c]);
  const side = [...l.side];
  if (k) {
    const s = side.indexOf(k);
    if (s >= 0) side.splice(s, 1);
    else {
      const col = cols.find((c) => c.includes(k));
      if (!col) return l;
      col.splice(col.indexOf(k), 1);
    }
  }
  if (l.companion) side.push(l.companion);
  return { cols, side, ...(k ? { companion: k } : {}) };
}

/** Change the number of columns: a new one is empty, a removed one's cards join the column before it. */
export function withColumnCount(l: PileLayout, n: number): PileLayout {
  n = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, n));
  if (n >= l.cols.length) return { ...l, cols: [...l.cols.map((c) => [...c]), ...Array.from({ length: n - l.cols.length }, () => [] as string[])] };
  const cols = l.cols.slice(0, n).map((c) => [...c]);
  for (const extra of l.cols.slice(n)) cols[n - 1].push(...extra);
  return { ...l, cols };
}
