// End-to-end check of Winston drafts and lobby games against a local worker:
//   npx tsx scripts/test-winston.mts [port]   (creates disposable local tables and games)
import '../src/cards';
import { WinstonView } from '../src/winston';
import { withBasics } from '../src/decks';
import { VINTAGE_KEYS } from '../src/cards/vintage';
const BASE = `http://localhost:${process.argv[2] ?? 8787}`, WS = BASE.replace('http', 'ws');
const post = async (path: string, body: unknown) => { const r = await fetch(BASE + path, { method: 'POST', body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(`${path}: ${JSON.stringify(j)}`); return j as any; };
const ok = (c: unknown, m: string) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m); };

/** A websocket that keeps the latest message of each type. */
function open(url: string) {
  const ws = new WebSocket(url);
  const last: Record<string, any> = {};
  let wake: (() => void)[] = [];
  ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); last[m.t] = m; wake.splice(0).forEach((f) => f()); };
  const until = async (f: () => boolean, what: string) => {
    const end = Date.now() + 15000;
    while (!f()) { if (Date.now() > end) throw new Error(`timed out: ${what} (${JSON.stringify(last.error ?? '')})`); await new Promise<void>((r) => { wake.push(r); setTimeout(r, 300); }); }
  };
  return { ws, last, until, send: (m: unknown) => ws.send(JSON.stringify(m)), ready: new Promise((r) => { ws.onopen = r; }) };
}

async function winston() {
  const { id, seat } = await post('/api/drafts', { host: 'Ann', seats: 2, format: 'winston', poolSize: 60 });
  const a = open(`${WS}/api/drafts/${id}/ws?seat=${seat}`); await a.ready;
  const { seat: s1 } = await post(`/api/drafts/${id}/join`, { name: 'Bob' });
  const b = open(`${WS}/api/drafts/${id}/ws?seat=${s1}`); await b.ready;
  const listed = (await (await fetch(BASE + '/api/drafts')).json()).drafts.find((d: any) => d.id === id);
  ok(listed?.format === 'winston' && listed.poolSize === 60, 'listed as a 60-card Winston table');
  a.send({ t: 'start' });
  await a.until(() => !!a.last.table?.winston, 'start');
  let w: WinstonView = a.last.table.winston;
  ok(w.deck === 57 && w.piles.join() === '1,1,1' && w.looking?.length === 1, 'three one-card piles, 57 in the deck; Ann looks at pile 1');
  await b.until(() => !!b.last.table?.winston, 'b view');
  ok(b.last.table.winston.looking === null, 'Bob cannot see the pile');
  // Ann passes all three: she draws blind, Bob sees three 2-card piles.
  for (let i = 0; i < 3; i++) { const n = JSON.stringify(a.last.table.winston.piles) + a.last.table.winston.turn; a.send({ t: 'winston', move: 'pass' }); await a.until(() => JSON.stringify(a.last.table.winston.piles) + a.last.table.winston.turn !== n, 'pass'); }
  await b.until(() => b.last.table.winston.turn === 1, "Bob's turn");
  w = b.last.table.winston;
  ok(w.piles.join() === '2,2,2' && w.looking?.length === 2 && a.last.table.winston.picks.length === 1, 'Ann drew one; Bob sees three piles of two');
  // Play it out: whoever's turn takes the pile.
  for (let guard = 0; guard < 200; guard++) {
    const t = a.last.table.winston as WinstonView;
    if (t.done) break;
    const who = t.turn === 0 ? a : b;
    const taken = (x: WinstonView) => x.seats.reduce((n, s) => n + s.picks, 0);
    const before = taken(t);
    who.send({ t: 'winston', move: 'take' });
    await a.until(() => taken(a.last.table.winston) !== before || a.last.table.winston.done, 'take');
  }
  await a.until(() => !!a.last.table.decks, 'decks saved');
  w = a.last.table.winston;
  const bw = b.last.table.winston as WinstonView;
  ok(w.done && w.picks.length + (bw?.picks.length ?? 0) === 60, `all 60 drafted (${w.picks.length} + ${bw.picks.length})`);
  const deck = (await (await fetch(`${BASE}/api/decks/${a.last.table.decks[0]}`)).json()).deck;
  ok(deck.main.length + deck.side.length === w.picks.length, 'Ann\'s picks saved as a deck to build');
  a.ws.close(); b.ws.close();
}

async function lobbyGames() {
  const deck = withBasics(VINTAGE_KEYS.filter((k) => !k.startsWith('x')).slice(0, 23));
  const { id, seat } = await post('/api/games', { name: 'Ann', deckName: 'A', deck, pool: deck });
  const a = open(`${WS}/api/games/${id}/ws?seat=${seat}`); await a.ready;
  await a.until(() => !!a.last.waiting, 'waiting for an opponent');
  const { seat: s1 } = await post(`/api/games/${id}/join`, { name: 'Bob', deckName: 'B', deck, pool: deck });
  await a.until(() => !!a.last.state, 'game start');
  ok(true, 'the game starts as soon as both sit down (no preparation table)');
  const b = open(`${WS}/api/games/${id}/ws?seat=${s1}`); await b.ready;
  a.send({ t: 'act', action: { type: 'concede' } });
  await a.until(() => a.last.state?.state?.over, 'game over');
  a.send({ t: 'nextGame' });
  await b.until(() => !!b.last.state?.next, 'next game offered to Bob');
  const next = a.last.state.next ?? (await a.until(() => !!a.last.state?.next, 'next for Ann'), a.last.state.next);
  const n = open(`${WS}/api/games/${next.id}/ws?seat=${next.token}`); await n.ready;
  await n.until(() => !!n.last.waiting || !!n.last.state, 'next game');
  ok(!!n.last.waiting && n.last.waiting.pool.length > 0, 'the next game opens with the sideboarding table');
  a.ws.close(); b.ws.close(); n.ws.close();
}

await winston();
await lobbyGames();
console.log('all good');
process.exit(0);
