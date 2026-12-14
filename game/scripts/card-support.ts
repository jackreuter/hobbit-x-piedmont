// Write CARD_SUPPORT.md: every card the engine knows and how much of it is automated.
// Run from game/: npm run support
import { writeFileSync } from 'node:fs';
import '../src/cards';
import { supportMarkdown } from '../src/cards/support';

writeFileSync(new URL('../CARD_SUPPORT.md', import.meta.url), supportMarkdown());
console.log('wrote CARD_SUPPORT.md');
