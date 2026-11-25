import { BASICS } from './cards';
import { getDef, hasDef } from './engine/registry';
import type { PlayerId } from './engine/types';

export interface PreparedSeat { name: string; deckName: string; deck: string[]; pool?: string[]; ready?: boolean; inLobby?: boolean }
export interface WaitingRoom {
  seat: PlayerId;
  players: ({ name: string; deckName: string; ready: boolean; inLobby?: boolean } | null)[];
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
export function validateDeck(deck: unknown, pool: readonly string[]): string | null {
  if (!Array.isArray(deck) || deck.length !== 40) return 'Confirm a deck of exactly 40 cards.';
  const rest = [...pool];
  for (const k of deck) {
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
  if (!player) return 'Waiting for opponent';
  return `${player.name}: ${player.inLobby ? 'in lobby' : player.ready ? 'deck confirmed' : 'joined'}`;
}
