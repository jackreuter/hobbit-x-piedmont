// Decks saved on the site: drafted at a draft table, built by hand, or pasted in.
// The Worker's DeckStore keeps them; anyone in the group can browse, edit and play them.
import { CUBE_IDS, CUBES, cubeOf, type CubeId } from './cubes';
import { withBasics } from './decks';
import { hasDef, getDef } from './engine/registry';
import { arrange } from './pile-layout';
import { COMPANION_PREFIX } from './engine/engine';
import { isBasic, MAX_DECK_SIZE } from './preparation';

export type DeckSource = 'draft' | 'built' | 'import';

export interface SavedDeck {
  id: string;
  name: string;
  /** Who made or drafted it. */
  owner: string;
  source: DeckSource;
  /** The cube it's built from. Missing: vintage. Fixed once saved. */
  cube?: CubeId;
  /** For a drafted deck: the draft it came from and the seat it had. */
  draft?: { id: string; name: string; seat: number; date: string };
  /** Main deck, basics included (card keys; repeats allowed for basics). */
  main: string[];
  /** Sideboard: the rest of a draft pool, or cards set aside. */
  side: string[];
  /** The main deck as arranged by hand: columns of card keys (the same cards as `main`). */
  layout?: string[][];
  /** A companion picked from the sideboard, if any. */
  companion?: string | null;
  notes?: string;
  /** Wins and losses, kept by hand. */
  record?: { w: number; l: number };
  /** A bot drafted it (made at the end of a draft with bots). */
  bot?: boolean;
  created: string;
  updated: string;
}

/** A deck as the list endpoint returns it: everything but notes. */
export type DeckSummary = Omit<SavedDeck, 'notes'>;

const IN_CUBE = Object.fromEntries(CUBE_IDS.map((c) => [c, new Set(CUBES[c].keys)])) as Record<CubeId, Set<string>>;
export const MAX_SIDE = 600;

/** Can this card go in a saved deck of this cube? (The cube's cards and basic lands.) */
export const deckCardOk = (k: unknown, cube: CubeId): k is string => typeof k === 'string' && (IN_CUBE[cube].has(k) || isBasic(k)) && hasDef(k) && !getDef(k).token;

export const newDeckId = () => `v${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, '0')}`;

/** Check and clean a deck sent by a client. `prev` is the stored deck when editing one. */
export function cleanDeck(body: unknown, prev?: SavedDeck): SavedDeck | { error: string } {
  const b = (body ?? {}) as Partial<SavedDeck>;
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 60) : '';
  if (!name) return { error: 'give the deck a name' };
  const owner = typeof b.owner === 'string' ? b.owner.trim().slice(0, 24) : '';
  if (!owner) return { error: 'say whose deck it is' };
  if (!Array.isArray(b.main) || b.main.length > MAX_DECK_SIZE) return { error: `a deck has at most ${MAX_DECK_SIZE} cards` };
  if (!Array.isArray(b.side) || b.side.length > MAX_SIDE) return { error: `a sideboard has at most ${MAX_SIDE} cards` };
  const cube = cubeOf(prev ? prev.cube : b.cube);
  // A card that has left the cube since stays in the decks that have it.
  const had = new Set(prev ? [...prev.main, ...prev.side] : []);
  for (const k of [...b.main, ...b.side]) if (!deckCardOk(k, cube) && !had.has(k)) return { error: `not a ${CUBES[cube].name} card: ${String(k).slice(0, 40)}` };
  const companion = typeof b.companion === 'string' && b.side.includes(b.companion) && getDef(b.companion).companion ? b.companion : null;
  const source: DeckSource = prev?.source ?? (b.source === 'import' ? 'import' : 'built');
  const rec = b.record && Number.isInteger(b.record.w) && Number.isInteger(b.record.l) && b.record.w >= 0 && b.record.l >= 0 && b.record.w < 1000 && b.record.l < 1000
    ? { w: b.record.w, l: b.record.l } : prev?.record;
  const now = new Date().toISOString();
  return {
    id: prev?.id ?? newDeckId(),
    name, owner, source, cube,
    ...(prev?.draft ? { draft: prev.draft } : {}),
    ...(prev?.bot ? { bot: true } : {}),
    main: b.main as string[], side: b.side as string[], companion,
    ...(Array.isArray(b.layout) ? { layout: arrange({ cols: b.layout }, b.main as string[], { sideAllowed: false }).cols } : {}),
    notes: typeof b.notes === 'string' ? b.notes.slice(0, 4000) : prev?.notes ?? '',
    ...(rec ? { record: rec } : {}),
    created: prev?.created ?? now, updated: now,
  };
}

/**
 * What a game seat needs from a saved deck: the deck (with its companion), its pool and a name. A short
 * deck gets basics (the game room takes 30-80 cards). Games start with the deck as brought; a rematch's
 * preparation table can sideboard from the pool.
 */
export function seatDeck(d: Pick<SavedDeck, 'main' | 'side' | 'name' | 'owner'> & { companion?: string | null }): { deck: string[]; pool: string[]; deckName: string } {
  const main = d.main.length >= 30 ? [...d.main].slice(0, 80) : withBasics(d.main);
  return {
    // The game starts as brought (no preparation table), so the deck's companion comes along.
    deck: d.companion ? [...main, COMPANION_PREFIX + d.companion] : main,
    pool: [...d.main, ...d.side].filter((k) => !isBasic(k)),
    deckName: `${d.name} (${d.owner})`,
  };
}

/** A deck list in the plain "1 Card Name" format CubeCobra and most tools read. */
export function deckText(d: Pick<SavedDeck, 'main' | 'side'>): string {
  const lines = (keys: readonly string[]) => {
    const n = new Map<string, number>();
    for (const k of keys) n.set(getDef(k).name, (n.get(getDef(k).name) ?? 0) + 1);
    return [...n].map(([name, c]) => `${c} ${name}`);
  };
  return [...lines(d.main), ...(d.side.length ? ['', 'Sideboard', ...lines(d.side)] : [])].join('\n');
}
