import { describe, expect, it } from 'vitest';
import { BASICS } from '../src/cards';
import { DECKS, withBasics } from '../src/decks';
import sideboards from '../src/sideboards.json';
import { hasDef } from '../src/engine/registry';
import { bothReady, deckSizeWarning, preparationStatus, remainingPool, validateDeck } from '../src/preparation';

describe('deck preparation', () => {
  const main = DECKS['kmvuixtqu'].cards;
  const side = sideboards.kmvuixtqu;
  const pool = [...main, ...side];
  const deck = withBasics(main);
  it('imports playable sideboards for every saved deck', () => {
    for (const key of Object.keys(DECKS)) for (const card of (sideboards as Record<string, string[]>)[key]) expect(hasDef(card), `${key}: ${card}`).toBe(true);
  });
  it('accepts forty cards, sideboard swaps, and different basic land choices', () => {
    expect(validateDeck(deck, pool)).toBeNull();
    expect(validateDeck([side[0], ...deck.slice(1)], pool)).toBeNull();
    expect(validateDeck(Array(40).fill(BASICS.G), pool)).toBeNull();
  });
  it('allows other deck sizes with a warning (Advantageous Proclamation)', () => {
    expect(validateDeck(deck.slice(5), pool)).toBeNull();
    expect(validateDeck([...deck, BASICS.W], pool)).toBeNull();
    expect(deckSizeWarning(35)).toMatch(/35 cards/);
    expect(deckSizeWarning(40)).toBeNull();
    // Advantageous Proclamation in the sideboard: 35 is right, 40 still fine.
    expect(deckSizeWarning(35, ['cns-1'])).toBeNull();
    expect(deckSizeWarning(40, ['cns-1'])).toBeNull();
    expect(deckSizeWarning(34, ['cns-1'])).toMatch(/34 cards, not 35/);
  });
  it('rejects empty decks, unknown cards, tokens, and extra drafted copies', () => {
    for (const cards of [[], ['not-a-card', ...deck.slice(1)], ['token-treasure', ...deck.slice(1)], Array(40).fill(main[0])]) expect(validateDeck(cards, pool)).not.toBeNull();
  });
  it('preserves copies when finding cards left in the sideboard', () => {
    expect(remainingPool(['a', 'a', 'b'], ['a'])).toEqual(['a', 'b']);
    expect(remainingPool(pool, deck)).toEqual(side);
  });
  it('starts only when both players have confirmed valid decks', () => {
    const player = { name: 'Player', deckName: 'Deck', deck, pool, ready: true };
    expect(bothReady([player, null])).toBe(false);
    expect(bothReady([player, { ...player, ready: false }])).toBe(false);
    expect(bothReady([player, { ...player, deck: [] }])).toBe(false);
    expect(bothReady([player, { ...player, deck: deck.slice(5) }])).toBe(true); // a short deck is only a warning
    expect(bothReady([player, player])).toBe(true);
  });
});

it('shows preparation status for empty, joined and confirmed seats', () => {
  const eric = { name: 'Eric', deckName: 'Elves', ready: false };
  expect(preparationStatus(null)).toBe('No opponent');
  expect(preparationStatus(eric)).toBe('Eric joined');
  expect(preparationStatus({ ...eric, ready: true })).toBe('Eric confirmed deck');
});
