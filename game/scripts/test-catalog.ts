// Integration check against an isolated local Worker: node --import tsx scripts/test-catalog.ts
import assert from 'node:assert/strict';
import { deckRevision, type CatalogResponse } from '../src/deck-catalog';
const base = 'http://127.0.0.1:8788';
const response = await fetch(`${base}/api/catalog`);
assert.equal(response.status, 200);
const catalog = await response.json() as CatalogResponse;
const key = 'kmx8j0zpu', deck = catalog.decks[key];
assert.equal(deck.name, 'Elves And Tokens');
assert.equal(deck.sideboard.length, 17);
async function create(body: unknown) {
  return fetch(`${base}/api/games`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}
const changed = await create({ name: 'Catalog test', deckKey: key, deckRevision: 'outdated' });
assert.equal(changed.status, 400);
assert.match(await changed.text(), /changed/);
const changedBot = await create({ name: 'Catalog test', deckKey: key, bot: { deckKey: key, deckRevision: 'outdated' } });
assert.equal(changedBot.status, 400);
assert.match(await changedBot.text(), /changed/);
const valid = await create({ name: 'Catalog test', deckKey: key, deckRevision: deckRevision(deck), bot: { deckKey: key, deckRevision: deckRevision(deck), policy: 'smart' } });
assert.equal(valid.status, 200, await valid.clone().text());
const { id, seat } = await valid.json() as { id: string; seat: string };
const ws = new WebSocket(`${base.replace('http', 'ws')}/api/games/${id}/ws?seat=${seat}`);
await new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => { ws.close(); reject(new Error('No waiting room')); }, 5000);
  ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WebSocket failed')); });
  ws.addEventListener('message', event => {
    try {
      const data = JSON.parse(String(event.data));
      if (data.t !== 'waiting') return;
      assert.equal(data.deck.length, 40);
      assert.deepEqual([...data.pool].sort(), [...deck.cards, ...deck.sideboard].sort());
      assert.equal(data.players[0].deckName, deck.name);
      assert.equal(data.players[1].deckName, deck.name);
      assert.equal(data.players[1].ready, true);
      clearTimeout(timer); ws.close(); resolve();
    } catch (error) { clearTimeout(timer); ws.close(); reject(error); }
  });
});
console.log(`PASS: ${Object.keys(catalog.decks).length} decks; new human/bot deck, full sideboard pool, and stale-revision rejection. Sheets cache stale=${catalog.stale}.`);
