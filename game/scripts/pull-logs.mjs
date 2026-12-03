// Download game records (for training bots) into logs/, fetching only new or changed files.
// Run: LOGS_TOKEN=... node scripts/pull-logs.mjs            (BASE=http://127.0.0.1:8789 for a local Worker)
//      LOGS_TOKEN=... node scripts/pull-logs.mjs --backfill (once: save games played before logging existed)
// Game records land in logs/games/, reports of bad bot moves (from the ⚑ in the game log) in logs/reports/.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const base = process.env.BASE ?? 'https://hobbit.reuter.casa';
const token = process.env.LOGS_TOKEN;
if (!token) { console.error('Set LOGS_TOKEN (the Worker secret).'); process.exit(1); }
const headers = { authorization: `Bearer ${token}` };
const out = new URL('../logs/', import.meta.url).pathname;

if (process.argv.includes('--backfill')) {
  const r = await fetch(`${base}/api/logs/backfill`, { method: 'POST', headers });
  console.log('backfill:', r.status, await r.text());
}

const manifestPath = join(out, '.etags.json');
let manifest = {};
try { manifest = JSON.parse(await readFile(manifestPath, 'utf8')); } catch { /* first run */ }

let seen = 0, fetched = 0;
for (const prefix of ['games/', 'reports/']) {
let cursor = null;
do {
  const q = new URLSearchParams({ prefix, ...(cursor ? { cursor } : {}) });
  const r = await fetch(`${base}/api/logs?${q}`, { headers });
  if (!r.ok) { console.error(`list failed: ${r.status} ${await r.text()}`); process.exit(1); }
  const page = await r.json();
  for (const o of page.objects) {
    seen++;
    if (manifest[o.key] === o.etag) continue;
    const f = await fetch(`${base}/api/logs/${encodeURIComponent(o.key)}`, { headers });
    if (!f.ok) { console.warn(`skip ${o.key}: ${f.status}`); continue; }
    const file = join(out, o.key);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, Buffer.from(await f.arrayBuffer()));
    manifest[o.key] = o.etag;
    fetched++;
  }
  cursor = page.cursor;
} while (cursor);
}
await mkdir(out, { recursive: true });
await writeFile(manifestPath, JSON.stringify(manifest, null, 1));
console.log(`${seen} games and reports in the bucket, ${fetched} downloaded into logs/`);
