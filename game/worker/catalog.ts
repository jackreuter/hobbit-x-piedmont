import snapshot from '../src/deck-catalog.json';
import { SHEETS_API, parseDeckCatalog, type CatalogSnapshot, type CatalogResponse } from '../src/deck-catalog';

export const CATALOG_TTL = 5 * 60_000;
interface StoredCatalog { snapshot: CatalogSnapshot; checkedAt: number; stale: boolean }
interface Store { read(): Promise<StoredCatalog | undefined>; write(value: StoredCatalog): Promise<void> }

/** One cache in the existing Lobby object, shared by the menu and all new seats. No polling/alarm,
 * no R2: a Sheets read only when used and at most once per five minutes, including failed reads. */
export class CatalogCache {
  private pending?: Promise<CatalogResponse>;
  private cached?: StoredCatalog;
  constructor(private store: Store, private request: typeof fetch = (...args) => fetch(...args), private now = Date.now) {}

  get(): Promise<CatalogResponse> {
    if (!this.pending) this.pending = this.load().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async load(): Promise<CatalogResponse> {
    const now = this.now();
    this.cached ??= await this.store.read();
    if (!this.cached || now - this.cached.checkedAt >= CATALOG_TTL) {
      const previous = this.cached?.snapshot ?? snapshot;
      let next: StoredCatalog;
      try {
        const res = await this.request(SHEETS_API, { redirect: 'follow', signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error(`Sheets returned ${res.status}`);
        next = { snapshot: { syncedAt: new Date(now).toISOString(), decks: parseDeckCatalog(await res.json()) }, checkedAt: now, stale: false };
      } catch (error) {
        console.warn(`Deck catalog refresh failed: ${error instanceof Error ? error.message : String(error)}`);
        next = { snapshot: previous, checkedAt: now, stale: true };
      }
      this.cached = next;
      await this.store.write(next);
    }
    return { ...this.cached.snapshot, stale: this.cached.stale };
  }
}
