// Drafted decks and sideboards, synced from Sheets with npm run sync:catalog.
import snapshot from './deck-catalog.json';
import type { DeckCatalog } from './deck-catalog';
import { BASICS } from './cards';
import { getDef, hasDef } from './engine/registry';
import type { Color } from './engine/types';

/** Offline snapshot for the arena; the browser replaces it with the server catalog on load. */
export let DECKS: DeckCatalog = snapshot.decks;
export function setDeckCatalog(decks: DeckCatalog): void { DECKS = decks; }

/**
 * Fill a deck to `size` cards with basic lands, split by the colored mana symbols in its spells
 * (every color that appears gets at least one). A starting point the players can edit before a game.
 */
export function withBasics(cards: readonly string[], size = 40): string[] {
  const need = size - cards.length;
  if (need <= 0) return [...cards];
  const pips: Record<Color, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  for (const k of cards) {
    for (const m of (getDef(k).cost ?? '').matchAll(/\{([WUBRG])(?:\/([WUBRGP2]))?\}/g)) {
      // A hybrid symbol ({R/W}) counts half for each of its colors.
      const [a, b] = [m[1], m[2]] as [Color, string | undefined];
      if (b && b in pips) { pips[a] += 0.5; pips[b as Color] += 0.5; } else pips[a]++;
    }
  }
  const colors = (Object.keys(pips) as Color[]).filter((c) => pips[c] > 0);
  if (!colors.length) return [...cards, ...Array(need).fill(BASICS.R)];
  const total = colors.reduce((n, c) => n + pips[c], 0);
  const counts = colors.map((c) => ({ c, n: Math.max(1, Math.floor((need * pips[c]) / total)) }));
  let sum = counts.reduce((n, x) => n + x.n, 0);
  counts.sort((a, b) => pips[b.c] - pips[a.c]);
  for (let i = 0; sum < need; i = (i + 1) % counts.length, sum++) counts[i].n++;
  // Fewer basics needed than colors: the colors with the fewest symbols go without.
  for (let i = counts.length - 1; sum > need; sum--) { while (counts[i].n <= 0) i--; counts[i].n--; }
  return [...cards, ...counts.flatMap((x) => Array(x.n).fill(BASICS[x.c]))];
}

/** Cards in a deck the game can't play yet (not built). Empty means the deck is ready. */
export function unbuilt(cards: readonly string[]): string[] {
  return [...new Set(cards.filter((k) => !hasDef(k) || getDef(k).token))];
}

/** Hide legacy owner suffixes outside the deck picker, including saved rooms/results. */
export function deckDisplayName(label: string): string {
  return Object.values(DECKS).find(d => `${d.name} (${d.pilot})` === label)?.name ?? label;
}
