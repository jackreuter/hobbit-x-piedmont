// Explicit network step. Self-play/training continue to use the checked-in snapshot offline.
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { SHEETS_API, parseDeckCatalog } from '../src/deck-catalog';
import '../src/cards';
import { unbuilt } from '../src/decks';

const input = process.argv.find(a => a.startsWith('--input='))?.slice(8);
const source = input ? JSON.parse(readFileSync(input, 'utf8')) : await (async () => {
  const res = await fetch(SHEETS_API, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Sheets returned ${res.status}`);
  return res.json();
})();
const decks = parseDeckCatalog(source);
const out = new URL('../src/deck-catalog.json', import.meta.url);
const tmp = new URL('../src/deck-catalog.json.tmp', import.meta.url);
writeFileSync(tmp, JSON.stringify({ syncedAt: new Date().toISOString(), decks }, null, 2) + '\n');
renameSync(tmp, out);
console.log(`Synced ${Object.keys(decks).length} decks and sideboards to ${out.pathname}`);
for (const d of Object.values(decks)) {
  const missing = unbuilt([...d.cards, ...d.sideboard]);
  if (missing.length) console.warn(`${d.name}: unavailable cards: ${missing.join(', ')}`);
}
