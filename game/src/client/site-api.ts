// The client side of saved decks and draft tables (worker/deck-store.ts, worker/draft-room.ts).
import type { DraftClientMsg, DraftLobbyEntry, DraftServerMsg, DraftTableMsg } from '../draft';
import type { DeckSummary, SavedDeck } from '../saved-decks';

async function call<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((out as { error?: string }).error ?? `server error ${res.status}`);
  return out as T;
}

// ---- Saved decks

let deckCache: DeckSummary[] | null = null;
export const cachedDecks = () => deckCache;
export async function listDecks(): Promise<DeckSummary[]> {
  deckCache = (await call<{ decks: DeckSummary[] }>('/api/decks')).decks;
  return deckCache;
}
export const getDeck = async (id: string) => (await call<{ deck: SavedDeck }>(`/api/decks/${encodeURIComponent(id)}`)).deck;
export type DeckInput = Pick<SavedDeck, 'name' | 'owner' | 'main' | 'side'> & Partial<Pick<SavedDeck, 'companion' | 'notes' | 'record' | 'source' | 'layout'>>;
export async function saveDeck(d: DeckInput, id?: string): Promise<SavedDeck> {
  const out = (await call<{ deck: SavedDeck }>(id ? `/api/decks/${encodeURIComponent(id)}` : '/api/decks', d)).deck;
  deckCache = null;
  return out;
}
export async function deleteDeck(id: string): Promise<void> {
  await call(`/api/decks/${encodeURIComponent(id)}/delete`, {});
  deckCache = null;
}
export async function restoreDeck(id: string): Promise<SavedDeck> {
  deckCache = null;
  return (await call<{ deck: SavedDeck }>(`/api/decks/${encodeURIComponent(id)}/restore`, {})).deck;
}

// ---- Draft tables

export const listDrafts = async () => (await call<{ drafts: DraftLobbyEntry[] }>('/api/drafts')).drafts;
export const createDraftTable = (o: { name: string; host: string; seats: number; timer: number }) => call<{ id: string; seat: string }>('/api/drafts', o);
export const joinDraftTable = (id: string, name: string) => call<{ seat: string }>(`/api/drafts/${id}/join`, { name });
export const draftSeatLink = (id: string, seat: number) => call<{ seat: string }>(`/api/drafts/${id}/seat`, { seat });
export const cancelDraftTable = (id: string) => call<{ ok: boolean }>(`/api/drafts/${id}/cancel`, {});

/** Draft tables this device sat at (id → seat token), so the draft lobby can offer "Back to the table". */
const SEATS_KEY = 'vintage-draft-seats';
export function savedDraftSeats(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(SEATS_KEY) ?? '{}') as Record<string, string>; } catch { return {}; }
}
export function rememberDraftSeat(id: string, token: string): void {
  try {
    const all = Object.entries({ [id]: token, ...savedDraftSeats() }).slice(0, 30);
    localStorage.setItem(SEATS_KEY, JSON.stringify(Object.fromEntries(all)));
  } catch { /* storage unavailable */ }
}

/** A live connection to one draft table seat; reconnects with backoff. */
export class DraftConnection {
  table: DraftTableMsg | null = null;
  status: 'connecting' | 'open' | 'closed' = 'connecting';
  error: string | null = null;
  private ws: WebSocket | null = null;
  private retry = 0;
  private closed = false;
  private subs = new Set<() => void>();

  constructor(readonly id: string, readonly token: string) { this.connect(); }

  subscribe(fn: () => void): () => void { this.subs.add(fn); return () => this.subs.delete(fn); }
  private emit(): void { this.subs.forEach((f) => f()); }

  send(msg: DraftClientMsg): void {
    this.error = null;
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    else { this.error = 'Not connected — reconnecting…'; this.emit(); }
  }

  close(): void {
    this.closed = true;
    try { this.ws?.close(); } catch { /* gone */ }
  }

  private connect(): void {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/drafts/${this.id}/ws?seat=${encodeURIComponent(this.token)}`);
    this.ws = ws;
    this.status = 'connecting';
    this.emit();
    ws.onopen = () => { this.retry = 0; this.status = 'open'; this.emit(); };
    ws.onmessage = (ev) => {
      let msg: DraftServerMsg;
      try { msg = JSON.parse(String(ev.data)) as DraftServerMsg; } catch { return; }
      if (msg.t === 'table') { this.table = msg; this.error = null; } else if (msg.t === 'error') this.error = msg.msg;
      this.emit();
    };
    ws.onclose = (ev) => {
      this.status = 'closed';
      if (ev.reason === 'cancelled') { this.closed = true; this.error = 'The host cancelled this table.'; }
      this.emit();
      if (this.closed) return;
      setTimeout(() => !this.closed && this.connect(), Math.min(10000, 500 * 2 ** this.retry++));
    };
  }
}
