// Puts the cube site's pages (the repo root: index.html, cube.html, draft.html and their data) beside the
// built game (dist/play/), so one Worker serves both: the site at /, the game at /play/.
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const game = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(game, '..');
const dist = join(game, 'dist');
const SITE = ['index.html', 'cube.html', 'draft.html', 'cards.json', 'art', 'data'];

// Clear anything left from an earlier build except the game itself.
for (const f of readdirSync(dist)) if (f !== 'play') rmSync(join(dist, f), { recursive: true, force: true });
for (const f of SITE) {
  if (!existsSync(join(root, f))) throw new Error(`site file missing: ${f}`);
  cpSync(join(root, f), join(dist, f), { recursive: true });
}
console.log(`site: copied ${SITE.join(', ')} into dist/`);
