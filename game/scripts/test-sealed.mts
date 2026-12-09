// End-to-end check of Four Deck Sealed against a local worker: npx tsx scripts/test-sealed.mts [port] (creates disposable local events).
import '../src/cards';
import { botDecks, type SealedTableMsg } from '../src/fds';
const BASE = `http://localhost:${process.argv[2] ?? 8787}`;
const post = async (path: string, body: unknown) => { const r = await fetch(BASE + path, { method: 'POST', body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(`${path}: ${JSON.stringify(j)}`); return j as any; };

class Seat {
  table: SealedTableMsg | null = null; errors: string[] = []; ws: WebSocket; waiters: (() => void)[] = [];
  constructor(id: string, tok: string) {
    this.ws = new WebSocket(`${BASE.replace('http', 'ws')}/api/sealed/${id}/ws?seat=${tok}`);
    this.ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.t === 'table') this.table = m; else this.errors.push(m.msg); this.waiters.splice(0).forEach((f) => f()); };
  }
  open() { return new Promise<void>((r) => { if (this.ws.readyState === 1) r(); else this.ws.onopen = () => r(); }); }
  send(m: unknown) { this.ws.send(JSON.stringify(m)); }
  async until(f: (t: SealedTableMsg) => boolean, what: string) {
    const end = Date.now() + 15000;
    while (!(this.table && f(this.table))) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}; phase ${this.table?.view?.phase}; errors ${this.errors}`);
      await new Promise<void>((r) => { this.waiters.push(r); setTimeout(r, 300); });
    }
    return this.table!;
  }
}
const ok = (c: unknown, m: string) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m); };

async function humans() {
  const { id, seat: t0 } = await post('/api/sealed', { host: 'Ann', name: 'E2E humans' });
  const a = new Seat(id, t0); await a.open();
  let t = await a.until((t) => !!t, 'table');
  ok(t.view === null && t.joined[1] === null, 'waiting for an opponent');
  const { seat: t1 } = await post(`/api/sealed/${id}/join`, { name: 'Bob' });
  const b = new Seat(id, t1); await b.open();
  t = await a.until((t) => t.view?.phase === 'build', 'deal');
  ok(t.view!.pile.length === 270, 'dealt 270 cards each');
  const tb = await b.until((t) => t.view?.phase === 'build', 'deal b');
  ok(!tb.view!.pile.some((k) => t.view!.pile.includes(k)), 'piles are disjoint');
  for (const s of [a, b]) { s.send({ t: 'decks', decks: botDecks(s.table!.view!.pile) }); s.send({ t: 'ready', ready: true }); }
  t = await a.until((t) => t.view?.phase === 'steal', 'steal');
  const die = t.view!.die!;
  ok(die >= 1 && die <= 6 && t.view!.stealCount === die, `die rolled ${die}`);
  a.send({ t: 'steal', cards: t.view!.stealFrom!.slice(0, die) });
  await b.until((t) => t.view?.phase === 'steal', 'b steal');
  b.send({ t: 'steal', cards: b.table!.view!.stealFrom!.slice(0, die) });
  t = await a.until((t) => t.view?.phase === 'rework', 'rework');
  ok(t.view!.took!.length === die && t.view!.lost!.length === die, 'cards changed hands');
  await b.until((t) => t.view?.phase === 'rework', 'b rework');
  for (const s of [a, b]) s.send({ t: 'ready', ready: true });
  t = await a.until((t) => t.view?.phase === 'matches' && !!t.game, 'matches + first game');
  await b.until((t) => !!t.game && t.game.id === a.table!.game!.id, 'b has the same game');
  ok(t.view!.matches.length === 4, 'four matches');
  // The game room: preparation table with the deck and the unused cards to sideboard from.
  const g = new WebSocket(`${BASE.replace('http', 'ws')}/api/games/${t.game!.id}/ws?seat=${t.game!.token}`);
  const waiting: any = await new Promise((r) => { g.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.t === 'waiting') r(m); }; });
  ok(waiting.deck.length === 40 && waiting.pool.length > 150, `game prep: deck ${waiting.deck.length}, sideboard pool ${waiting.pool.length}`);
  g.close();
  await new Promise((r) => setTimeout(r, 300));
  // Cancel the game room from the lobby (nobody in it): the event voids it and makes a new one.
  const first = t.game!.id;
  await post(`/api/games/${first}/cancel`, {});
  t = await a.until((t) => !!t.game && t.game.id !== first, 'replacement game after cancel');
  ok(t.view!.matches[0].games[0].void === true, 'cancelled game is void, a new one started');
  // Restart by hand.
  const second = t.game!.id;
  a.send({ t: 'restartGame', game: second });
  t = await a.until((t) => !!t.game && t.game.id !== second, 'replacement game after restart');
  ok(true, 'restart made a new game');
  // Results by hand: player 0 wins matches 1 and 2, player 1 wins 3 and 4 → showdown.
  for (const w of [0, 0, 0, 0, 1, 1, 1, 1]) {
    const before = a.table!.game!.id;
    a.send({ t: 'result', game: before, winner: w });
    await a.until((t) => !t.game || t.game.id !== before, 'next game');
  }
  t = await a.until((t) => t.view?.phase === 'showdown', 'showdown');
  ok(t.view!.score[0] === 2 && t.view!.score[1] === 2, 'tied 2–2: showdown');
  a.send({ t: 'showdown', deck: 3 });
  await b.until((t) => t.view!.theyPicked, 'b sees a picked');
  b.send({ t: 'showdown', deck: 1 });
  t = await a.until((t) => !!t.game && t.view!.matches.length === 5, 'showdown game');
  ok(JSON.stringify(t.view!.matches[4].decks) === '[3,1]', 'showdown decks as picked');
  b.send({ t: 'result', game: t.game!.id, winner: 1 });
  t = await a.until((t) => t.view?.phase === 'done', 'done');
  ok(t.view!.winner === 1, 'Bob wins the event');
  const decks = (await (await fetch(BASE + '/api/decks')).json()).decks.filter((d: any) => d.draft?.id === id);
  ok(decks.length === 8, `8 decks saved (${decks.map((d: any) => `${d.owner}:${d.record.w}-${d.record.l}`).join(' ')})`);
  const list = (await (await fetch(BASE + '/api/sealed')).json()).events.find((e: any) => e.id === id);
  ok(list?.status === 'done', 'listed as finished');
  a.ws.close(); b.ws.close();
}

async function bot() {
  const { id, seat } = await post('/api/sealed', { host: 'Cat', bot: true });
  const a = new Seat(id, seat); await a.open();
  let t = await a.until((t) => t.view?.phase === 'build', 'deal');
  ok(t.view!.ready[1], 'bot locked in at once');
  a.send({ t: 'decks', decks: botDecks(t.view!.pile) }); a.send({ t: 'ready', ready: true });
  t = await a.until((t) => t.view?.phase === 'steal', 'steal');
  ok(t.view!.stealChosen[1], 'bot chose its steal');
  a.send({ t: 'steal', cards: t.view!.stealFrom!.slice(0, t.view!.stealCount) });
  t = await a.until((t) => t.view?.phase === 'rework' && t.view.ready[1], 'rework, bot ready');
  a.send({ t: 'ready', ready: true });
  t = await a.until((t) => !!t.game, 'bot game');
  const g = new WebSocket(`${BASE.replace('http', 'ws')}/api/games/${t.game!.id}/ws?seat=${t.game!.token}`);
  const waiting: any = await new Promise((r) => { g.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.t === 'waiting') r(m); }; });
  ok(waiting.players[1]?.ready === true, 'bot seat confirmed in the game room');
  g.close(); a.ws.close();
}

await humans();
await bot();
console.log('all good');
process.exit(0);
