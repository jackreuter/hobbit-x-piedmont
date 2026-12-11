import { describe, expect, it } from 'vitest';
import { BASICS } from '../src/cards';
import { VINTAGE_KEYS } from '../src/cards/vintage';
import { getDef } from '../src/engine/registry';
import { importDeck, parseDeckList } from '../src/deck-import';

const names = (keys: string[]) => keys.map((k) => getDef(k).name);

describe('deck import (CubeCobra exports)', () => {
  it('reads a plain list with a blank line before the sideboard (MTGO text)', () => {
    const r = importDeck('1 Black Lotus\n1 Ancestral Recall\n7 Island\n\n1 Mox Pearl\n', VINTAGE_KEYS);
    expect(names(r.main)).toEqual(['Black Lotus', 'Ancestral Recall', ...Array(7).fill('Island')]);
    expect(r.main.filter((k) => k === BASICS.U)).toHaveLength(7);
    expect(names(r.side)).toEqual(['Mox Pearl']);
    expect(r.unknown).toEqual([]);
  });
  it('reads Arena, XMage and Forge lines and headings', () => {
    expect(parseDeckList('Deck\n1 Lightning Bolt (LEA) 161\n2x Counterspell\n\nSideboard\n1 Duress (M19) 94')).toEqual({
      main: [{ name: 'Lightning Bolt', count: 1 }, { name: 'Counterspell', count: 2 }],
      side: [{ name: 'Duress', count: 1 }],
    });
    expect(parseDeckList('1 [LEA:161] Lightning Bolt\nSB: 1 [M19:94] Duress')).toEqual({
      main: [{ name: 'Lightning Bolt', count: 1 }], side: [{ name: 'Duress', count: 1 }],
    });
    expect(parseDeckList('[metadata]\nName=My Deck\n[Main]\n1 Lightning Bolt|LEA\n[Sideboard]\n1 Duress|M19')).toEqual({
      main: [{ name: 'Lightning Bolt', count: 1 }], side: [{ name: 'Duress', count: 1 }],
    });
  });
  it('reads MTGO .dek and Cockatrice XML', () => {
    const dek = '<?xml version="1.0"?><Deck><Cards CatID="1" Quantity="1" Sideboard="false" Name="Sol Ring" /><Cards CatID="2" Quantity="2" Sideboard="true" Name="Swords to Plowshares" /></Deck>';
    expect(parseDeckList(dek)).toEqual({ main: [{ name: 'Sol Ring', count: 1 }], side: [{ name: 'Swords to Plowshares', count: 2 }] });
    const cod = '<?xml version="1.0"?><cockatrice_deck><zone name="main"><card number="1" name="Sol Ring"/></zone><zone name="side"><card number="1" name="Brainstorm"/></zone></cockatrice_deck>';
    expect(parseDeckList(cod)).toEqual({ main: [{ name: 'Sol Ring', count: 1 }], side: [{ name: 'Brainstorm', count: 1 }] });
  });
  it('matches names loosely and by front face, and reports what it cannot find', () => {
    const r = importDeck("1 lorien revealed\n1 Fable of the Mirror-Breaker // Reflection of Kiki-Jiki\n1 Makdee and Itla, Skysnarers\n1 Not A Real Card", VINTAGE_KEYS);
    expect(names(r.main)).toEqual(['Lórien Revealed', 'Fable of the Mirror-Breaker', 'Makdee and Itla, Skysnarers']);
    expect(r.unknown).toEqual([{ name: 'Not A Real Card', count: 1 }]);
  });
  it('uses the vintage cube printing for cards both cubes share', () => {
    const r = importDeck('1 Llanowar Elves', VINTAGE_KEYS);
    expect(VINTAGE_KEYS).toContain(r.main[0]);
  });
  it('puts a conspiracy in the sideboard, where it works from', () => {
    const r = importDeck('1 Black Lotus\n1 Advantageous Proclamation', VINTAGE_KEYS);
    expect([r.main, r.side]).toEqual([['lea-232'], ['cns-1']]);
  });
});
