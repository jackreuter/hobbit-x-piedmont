// The cubes on the site. Drafts, sealed events and saved decks each belong to one; those made before there was a
// choice have no cube recorded and are vintage (`cubeOf`).
import { VINTAGE_KEYS } from '../cards/vintage';
import hobbit from './hobbit.json';

export type CubeId = 'vintage' | 'hobbit';
export interface Cube { id: CubeId; name: string; /** Every card, as engine keys. */ keys: readonly string[] }

export const CUBES: Record<CubeId, Cube> = {
  vintage: { id: 'vintage', name: 'Vintage Cube', keys: VINTAGE_KEYS },
  hobbit: { id: 'hobbit', name: 'Hobbit Cube', keys: hobbit.cards.map((c) => c.key) },
};
export const CUBE_IDS = Object.keys(CUBES) as CubeId[];
export const isCubeId = (x: unknown): x is CubeId => typeof x === 'string' && (CUBE_IDS as string[]).includes(x);
export const cubeOf = (x: unknown): CubeId => (isCubeId(x) ? x : 'vintage');

const vintageKeys = new Set(CUBES.vintage.keys), hobbitKeys = new Set(CUBES.hobbit.keys);
export const onlyVintage = (key: string): boolean => vintageKeys.has(key) && !hobbitKeys.has(key);
/** Which cube a game or deck is from, going by some of its cards. */
export function cubeOfCards(cards: Iterable<string>): CubeId {
  for (const k of cards) if (onlyVintage(k)) return 'vintage';
  return 'hobbit';
}

/** A cube's Best and Worst cards, as its page shows them. */
export interface CubeTiers { top: string[]; bottom: string[] }
