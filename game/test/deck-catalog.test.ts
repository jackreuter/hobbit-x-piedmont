import { describe, expect, it, vi } from 'vitest';
import { parseDeckCatalog, deckRevision } from '../src/deck-catalog';
import { CatalogCache, CATALOG_TTL } from '../worker/catalog';
import { DECKS, unbuilt, withBasics } from '../src/decks';

const deck = { name: 'New deck', pilot: 'Jack', date: '2026-12-03', cards: ['hob-1', 'hob-1'], sideboard: ['hob-2'] };
const body = { decks: { new: deck } };
function store() {
  let saved: any;
  return { read: vi.fn(async () => saved), write: vi.fn(async (v: unknown) => { saved = structuredClone(v); }) };
}

describe('Sheets deck catalog', () => {
  it('preserves copies and sideboards, orders newest first, and keeps unknown cards visible', () => {
    const parsed = parseDeckCatalog({ decks: { old: { ...deck, date: '2026-11-01' }, new: { ...deck, cards: [...deck.cards, 'new-999'] } } });
    expect(Object.keys(parsed)).toEqual(['new', 'old']);
    expect(parsed.new.cards).toEqual(['hob-1', 'hob-1', 'new-999']);
    expect(parsed.new.sideboard).toEqual(['hob-2']);
    expect(unbuilt(parsed.new.cards)).toEqual(['new-999']);
  });
  it('rejects malformed responses rather than partially replacing the last good list', () => {
    for (const value of [null, {}, { decks: {} }, { decks: [] }, { decks: { new: { ...deck, cards: 'hob-1' } } }, { decks: { new: { ...deck, sideboard: [123] } } }]) {
      expect(() => parseDeckCatalog(value)).toThrow();
    }
  });
  it('changes the selection revision when a main deck or sideboard changes', () => {
    expect(deckRevision(deck)).toBe(deckRevision(structuredClone(deck)));
    expect(deckRevision({ ...deck, sideboard: [] })).not.toBe(deckRevision(deck));
    expect(deckRevision({ ...deck, cards: ['hob-1'] })).not.toBe(deckRevision(deck));
  });
  it('includes the December 3 deck in the offline training snapshot with a playable pool', () => {
    const elves = DECKS.kmx8j0zpu;
    expect(elves.name).toBe('Elves And Tokens');
    expect(elves.cards).toHaveLength(28);
    expect(elves.sideboard).toHaveLength(17);
    expect(unbuilt([...elves.cards, ...elves.sideboard])).toEqual([]);
    expect(withBasics(elves.cards)).toHaveLength(40);
  });
});

describe('shared live catalog cache', () => {
  it('coalesces requests, persists the result and refreshes after the TTL', async () => {
    let now = 1_000_000;
    const storage = store();
    const fetcher = vi.fn(async () => Response.json(body));
    const cache = new CatalogCache(storage, fetcher, () => now);
    const [a, b] = await Promise.all([cache.get(), cache.get()]);
    expect(a).toEqual(b);
    expect(a.stale).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await new CatalogCache(storage, fetcher, () => now).get();
    expect(fetcher).toHaveBeenCalledTimes(1);
    now += CATALOG_TTL;
    await cache.get();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('keeps the last good copy on invalid data or network failure and backs off retries', async () => {
    let now = 1_000_000;
    const storage = store();
    const fetcher = vi.fn(async () => Response.json(body));
    const cache = new CatalogCache(storage, fetcher, () => now);
    const good = await cache.get();
    fetcher.mockImplementationOnce(async () => Response.json({ error: 'bad response' }));
    now += CATALOG_TTL;
    expect(await cache.get()).toEqual({ ...good, stale: true });
    await cache.get();
    expect(fetcher).toHaveBeenCalledTimes(2);
    const restarted = new CatalogCache(storage, fetcher, () => now);
    expect(await restarted.get()).toEqual({ ...good, stale: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
    now += CATALOG_TTL;
    fetcher.mockRejectedValueOnce(new Error('offline'));
    expect(await restarted.get()).toEqual({ ...good, stale: true });
  });
  it('falls back to the bundled snapshot on first-run failure', async () => {
    const cache = new CatalogCache(store(), vi.fn(async () => new Response('error', { status: 503 })));
    const result = await cache.get();
    expect(result.stale).toBe(true);
    expect(result.decks.kmx8j0zpu.name).toBe('Elves And Tokens');
  });
  it('replaces deleted decks when the backend successfully returns a new catalog', async () => {
    let now = 1_000_000;
    const fetcher = vi.fn(async () => Response.json(body));
    const cache = new CatalogCache(store(), fetcher, () => now);
    await cache.get();
    now += CATALOG_TTL;
    fetcher.mockImplementationOnce(async () => Response.json({ decks: { replacement: deck } }));
    expect(Object.keys((await cache.get()).decks)).toEqual(['replacement']);
  });
});
