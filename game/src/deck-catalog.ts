/** Shared Sheets contract. Importing this module never makes a network request. */
export const SHEETS_API = 'https://script.google.com/macros/s/AKfycbxFdb2bvsBVpN58jxoZFIOgIcxyCRuXZNTA7jNLoZF7BEgJUg7eMwhZ_LOj3IPB_h8/exec';
export interface DraftDeck { name: string; pilot: string; date: string; cards: string[]; sideboard: string[] }
export type DeckCatalog = Record<string, DraftDeck>;
export interface CatalogSnapshot { syncedAt: string; decks: DeckCatalog }
export interface CatalogResponse extends CatalogSnapshot { stale: boolean }

/** Reject malformed responses as a whole, retaining the last good catalog. Unknown card IDs are
 * preserved: the game can show unavailable decks instead of silently dropping their cards. */
export function parseDeckCatalog(value: unknown): DeckCatalog {
  const decks = (value as { decks?: unknown } | null)?.decks;
  if (!decks || typeof decks !== 'object' || Array.isArray(decks)) throw new Error('Missing deck catalog');
  const entries = Object.entries(decks);
  if (!entries.length) throw new Error('Empty deck catalog');
  const strings = (x: unknown): x is string[] => Array.isArray(x) && x.length <= 300 && x.every(k => typeof k === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(k));
  const parsed = entries.map(([key, raw]): [string, DraftDeck] => {
    const d = raw as Partial<DraftDeck> | null;
    if (!/^[a-z0-9][a-z0-9-]*$/i.test(key) || !d || typeof d.name !== 'string' || !d.name.trim() ||
      typeof d.pilot !== 'string' || typeof d.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.date) ||
      !strings(d.cards) || !strings(d.sideboard)) throw new Error(`Invalid deck: ${key}`);
    return [key, { name: d.name, pilot: d.pilot, date: d.date, cards: [...d.cards], sideboard: [...d.sideboard] }];
  });
  parsed.sort(([ka, a], [kb, b]) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name) || ka.localeCompare(kb));
  return Object.fromEntries(parsed);
}

/** Detect edits between selecting a deck and taking a seat (not a security credential). */
export function deckRevision(deck: DraftDeck): string {
  let h = 2166136261;
  const s = JSON.stringify(deck);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16);
}
