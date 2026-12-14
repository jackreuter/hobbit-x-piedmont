// Saved decks and each cube's Best / Worst cards, one store for the whole site: a Durable Object named "main".
// Friends trust each other, like the game lobby: anyone can add, edit or delete a deck.
// Deleted decks go to a trash (kept 30 days), so a slip can be undone by hand.
import { DurableObject } from 'cloudflare:workers';
import '../src/cards';
import { CUBES, isCubeId, type CubeTiers } from '../src/cubes';
import { cleanDeck, type DeckSummary, type SavedDeck } from '../src/saved-decks';
import type { Env } from './index';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const ID = /^[a-z0-9-]{1,40}$/;

export class DeckStore extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/list' && req.method === 'GET') {
      const all = [...(await this.ctx.storage.list<SavedDeck>({ prefix: 'deck:' })).values()];
      const list: DeckSummary[] = all.map(({ notes: _notes, ...rest }) => rest).sort((a, b) => b.updated.localeCompare(a.updated));
      return json({ decks: list });
    }
    if (url.pathname === '/get' && req.method === 'GET') {
      const id = url.searchParams.get('id') ?? '';
      const d = ID.test(id) ? await this.ctx.storage.get<SavedDeck>(`deck:${id}`) : undefined;
      return d ? json({ deck: d }) : json({ error: 'no such deck' }, 404);
    }
    if (url.pathname === '/put' && req.method === 'POST') {
      const body = (await req.json().catch(() => null)) as (Partial<SavedDeck> & { id?: string }) | null;
      const id = typeof body?.id === 'string' ? body.id : null;
      const prev = id ? await this.ctx.storage.get<SavedDeck>(`deck:${id}`) : undefined;
      if (id && !prev) return json({ error: 'no such deck' }, 404);
      const d = cleanDeck(body, prev);
      if ('error' in d) return json(d, 400);
      await this.ctx.storage.put(`deck:${d.id}`, d);
      return json({ deck: d });
    }
    if (url.pathname === '/delete' && req.method === 'POST') {
      const { id } = ((await req.json().catch(() => ({}))) ?? {}) as { id?: string };
      const d = typeof id === 'string' && ID.test(id) ? await this.ctx.storage.get<SavedDeck>(`deck:${id}`) : undefined;
      if (!d) return json({ error: 'no such deck' }, 404);
      await this.ctx.storage.put(`trash:${d.id}`, { ...d, deleted: new Date().toISOString() });
      await this.ctx.storage.delete(`deck:${d.id}`);
      await this.purgeTrash();
      return json({ ok: true });
    }
    if (url.pathname === '/restore' && req.method === 'POST') {
      const { id } = ((await req.json().catch(() => ({}))) ?? {}) as { id?: string };
      const d = typeof id === 'string' && ID.test(id) ? await this.ctx.storage.get<SavedDeck & { deleted?: string }>(`trash:${id}`) : undefined;
      if (!d) return json({ error: 'not in the trash' }, 404);
      const { deleted: _deleted, ...deck } = d;
      await this.ctx.storage.put(`deck:${id}`, deck);
      await this.ctx.storage.delete(`trash:${id}`);
      return json({ deck });
    }
    if (url.pathname === '/draft-layout' && req.method === 'POST') {
      // From a draft room: a player arranged their picks after the deck was saved (the last pick).
      // Only a drafted deck nobody has edited yet takes it.
      const { id, layout } = ((await req.json().catch(() => ({}))) ?? {}) as { id?: string; layout?: { cols: string[][]; side: string[]; companion?: string } };
      const d = typeof id === 'string' && ID.test(id) ? await this.ctx.storage.get<SavedDeck>(`deck:${id}`) : undefined;
      if (!d || d.source !== 'draft' || d.updated !== d.created || !layout) return json({ ok: false });
      const main = layout.cols.flat();
      const companion = typeof layout.companion === 'string' ? layout.companion : null;
      await this.ctx.storage.put(`deck:${d.id}`, { ...d, main, side: companion ? [...layout.side, companion] : layout.side, layout: layout.cols, companion });
      return json({ ok: true });
    }
    if (url.pathname === '/save-many' && req.method === 'POST') {
      // From a draft room when its draft ends: decks it built itself (already checked).
      const { decks } = (await req.json()) as { decks: SavedDeck[] };
      for (let i = 0; i < decks.length; i += 100) {
        await this.ctx.storage.put(Object.fromEntries(decks.slice(i, i + 100).map((d) => [`deck:${d.id}`, d])));
      }
      return json({ ok: true });
    }
    if (url.pathname === '/tiers') {
      // A cube page's Best / Worst cards: GET reads them, POST { id, tier: 'top' | 'bottom' | null } moves one card.
      const cube = url.searchParams.get('cube');
      if (!isCubeId(cube)) return json({ error: 'no such cube' }, 404);
      const tiers = (await this.ctx.storage.get<CubeTiers>(`tiers:${cube}`)) ?? { top: [], bottom: [] };
      if (req.method !== 'POST') return json(tiers);
      const { id, tier } = ((await req.json().catch(() => null)) ?? {}) as { id?: unknown; tier?: unknown };
      if (typeof id !== 'string' || !CUBES[cube].keys.includes(id)) return json({ error: `not a ${CUBES[cube].name} card` }, 400);
      if (tier !== 'top' && tier !== 'bottom' && tier !== null) return json({ error: 'top, bottom or null' }, 400);
      const next: CubeTiers = { top: tiers.top.filter((k) => k !== id), bottom: tiers.bottom.filter((k) => k !== id) };
      if (tier) next[tier].push(id);
      await this.ctx.storage.put(`tiers:${cube}`, next);
      return json(next);
    }
    return json({ error: 'not found' }, 404);
  }

  private async purgeTrash(): Promise<void> {
    const old = Date.now() - 30 * 24 * 3600 * 1000;
    const trash = await this.ctx.storage.list<{ deleted?: string }>({ prefix: 'trash:' });
    const stale = [...trash].filter(([, d]) => Date.parse(d.deleted ?? '') < old).map(([k]) => k);
    if (stale.length) await this.ctx.storage.delete(stale.slice(0, 128));
  }
}
