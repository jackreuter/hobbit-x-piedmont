// Replay every downloaded game record (logs/) with the current engine and report which still apply.
// After a rules change, this shows how many old records it broke. Run: npx tsx scripts/check-logs.ts
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import '../src/cards';
import { replayRecord, type GameRecord } from '../src/gamelog';

const root = new URL('../logs/games/', import.meta.url).pathname;
const files: string[] = [];
const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (f.endsWith('.json.gz')) files.push(p); } };
try { walk(root); } catch { console.log('No logs/ yet: run scripts/pull-logs.mjs first.'); process.exit(0); }

let ok = 0, decisions = 0;
const broken: string[] = [];
for (const f of files) {
  const rec = JSON.parse(gunzipSync(readFileSync(f)).toString()) as GameRecord;
  const r = replayRecord(rec);
  decisions += r.replayed;
  const sameEnd = !r.error && r.state.turn === rec.result.turn && r.state.players.every((p, i) => p.life === rec.result.life[i]);
  if (sameEnd) ok++;
  else broken.push(`${rec.id.slice(0, 8)} (${rec.created.slice(0, 10)}): ${r.error ? `stops at ${r.replayed}/${rec.actions.length}: ${r.error}` : 'replays but ends differently'}`);
}
console.log(`${ok}/${files.length} games replay exactly; ${decisions} usable decisions in all.`);
for (const b of broken) console.log('  ' + b);
