import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { getDef, hasDef } from '../src/engine/registry';
import { VINTAGE_KEYS } from '../src/cards/vintage';
import { supportMarkdown } from '../src/cards/support';
import cube from '../src/cubes/vintage.json';

describe('card support ledger', () => {
  it('CARD_SUPPORT.md is current (run npm run support)', () => {
    expect(readFileSync(new URL('../CARD_SUPPORT.md', import.meta.url), 'utf8')).toBe(supportMarkdown());
  });
  it('every vintage cube card has a definition with its own name', () => {
    expect(VINTAGE_KEYS.length).toBe(cube.cards.length);
    for (const c of cube.cards) {
      expect(hasDef(c.key), c.name).toBe(true);
      expect(getDef(c.key).name, c.key).toBe(c.name);
    }
  });
});
