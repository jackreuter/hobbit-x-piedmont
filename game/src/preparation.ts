import { BASICS } from './cards';
import { COMPANION_PREFIX } from './engine/engine';
import { getDef, hasDef } from './engine/registry';
import type { PlayerId } from './engine/types';

export interface PreparedSeat { name: string; deckName: string; deck: string[]; pool?: string[]; ready?: boolean }
export interface WaitingRoom {
  seat: PlayerId;
  players: ({ name: string; deckName: string; ready: boolean } | null)[];
  deck: string[];
  pool: string[];
}
export const isBasic = (k: string) => Object.values(BASICS).includes(k as typeof BASICS[keyof typeof BASICS]);
/** Count copies: moving a card never creates an extra copy of a drafted card. */
export function remainingPool(pool: readonly string[], deck: readonly string[]): string[] {
  const rest = [...pool];
  for (const k of deck) { const i = rest.indexOf(k); if (i >= 0) rest.splice(i, 1); }
  return rest;
}
/** Decks are 40 cards, but other sizes are allowed: only a warning. */
export const DECK_SIZE = 40;
const PROCLAMATION = 'cns-1';
/** The size a deck with this sideboard should be: Advantageous Proclamation works from there, and takes 5 off. */
export const deckSizeFor = (side: readonly string[]): number => DECK_SIZE - 5 * side.filter((k) => k === PROCLAMATION).length;
export const MAX_DECK_SIZE = 250;
/** (Count the main deck only: a companion isn't part of it.) */
export function deckSizeWarning(n: number, side: readonly string[] = []): string | null {
  const size = deckSizeFor(side);
  return n === size || n === DECK_SIZE ? null : `This deck has ${n} cards, not ${size}.`;
}
/** A deck's main cards and its companion (the `companion:<key>` entry), if any. */
export function splitCompanion(deck: readonly string[]): { main: string[]; companion: string | null } {
  const c = deck.find((k) => k.startsWith(COMPANION_PREFIX));
  return { main: deck.filter((k) => !k.startsWith(COMPANION_PREFIX)), companion: c ? c.slice(COMPANION_PREFIX.length) : null };
}
/** Why this card can't be this deck's companion (null if it can). Players are warned, and may play it anyway. */
export function companionProblem(key: string, main: readonly string[]): string | null {
  const c = hasDef(key) ? getDef(key).companion : undefined;
  if (!c) return `${hasDef(key) ? getDef(key).name : key} isn't a companion.`;
  return c.ok([...main]) ? null : `${getDef(key).name} can't be your companion: ${c.text}`;
}
export function validateDeck(deck: unknown, pool: readonly string[]): string | null {
  if (!Array.isArray(deck) || deck.length < 1 || deck.length > MAX_DECK_SIZE) return `Confirm a deck of 1 to ${MAX_DECK_SIZE} cards.`;
  if (deck.some((k) => typeof k !== 'string')) return 'That deck contains an unavailable card.';
  const { main, companion } = splitCompanion(deck as string[]);
  if (deck.filter((k) => (k as string).startsWith(COMPANION_PREFIX)).length > 1) return 'A deck can have only one companion.';
  if (companion !== null && !(hasDef(companion) && getDef(companion).companion)) return companionProblem(companion, main);
  const rest = [...pool];
  for (const raw of deck as string[]) {
    const k = raw.startsWith(COMPANION_PREFIX) ? raw.slice(COMPANION_PREFIX.length) : raw; // the companion comes from your pool too
    if (typeof k !== 'string' || !hasDef(k) || getDef(k).token) return 'That deck contains an unavailable card.';
    if (isBasic(k)) continue;
    const i = rest.indexOf(k);
    if (i < 0) return 'Use only cards from your drafted pool (and basic lands).';
    rest.splice(i, 1);
  }
  return null;
}
export function bothReady(players: (PreparedSeat | null)[]): boolean {
  return players.length === 2 && players.every(p => p && p.ready && !validateDeck(p.deck, p.pool ?? p.deck));
}

export function preparationStatus(player: WaitingRoom['players'][number]): string {
  if (!player) return 'No opponent';
  return `${player.name} ${player.ready ? 'confirmed deck' : 'joined'}`;
}
