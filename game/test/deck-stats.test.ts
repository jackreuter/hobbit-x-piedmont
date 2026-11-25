import { expect, it } from 'vitest';
import { DATA } from '../src/cards/lib';
import { BASIC_FETCHES, OTHER_MANA, TREASURE_MAKERS, TYPED_FETCHES } from '../src/client/deck-source-hints';
import { BASICS } from '../src/cards';
import { deckStats } from '../src/client/deck-stats';
import { getDef, register } from '../src/engine/registry';

it('counts printed pips per copy and separates lands from nonlands', () => {
  register({ key: 'test-stats-pips', name: 'Pip test', types: ['Creature'], cost: '{2}{W}{W}{U/R}' });
  const s = deckStats(['test-stats-pips', 'test-stats-pips', BASICS.W]);
  expect(s.pips).toEqual({ W: 4, U: 2, B: 0, R: 2, G: 0, C: 0 });
  expect([s.lands, s.nonlands]).toEqual([1, 2]);
});
it('counts duals and bounce lands once per color, not by mana amount', () => {
  const s = deckStats([BASICS.W, BASICS.W, 'dsk-258', 'dsc-270']);
  expect(s.sources).toEqual({ W: 3, U: 1, B: 1, R: 0, G: 1, C: 0 });
});
it('distinguishes restricted, filter, vivid and fetch sources', () => {
  const s = deckStats([BASICS.W, 'msc-240', 'ncc-445', 'ltr-254', 'spm-179']);
  expect(s.sources).toEqual({ W: 1, U: 0, B: 0, R: 0, G: 1, C: 2 });
  expect(s.conditional).toEqual({ W: 4, U: 3, B: 3, R: 3, G: 2, C: 0 });
  expect(deckStats(['msc-240']).conditional).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
});
it('counts nonland mana filters alongside rainbow lands', () => {
  const s = deckStats(['cmr-499', 'hob-173']);
  expect(s.sources).toEqual({ W: 1, U: 1, B: 1, R: 1, G: 1, C: 0 });
  expect(s.conditional).toEqual({ W: 1, U: 1, B: 1, R: 1, G: 1, C: 0 });
  expect(s.lands).toBe(1);
});

it('counts mana creatures, artifacts and colorless without treating any color as colorless', () => {
  const s = deckStats(['fdn-227', 'ltr-190', 'spm-164', 'cmr-340']);
  expect(s.sources).toEqual({ W: 2, U: 2, B: 2, R: 2, G: 3, C: 1 });
  expect(s.lands).toBe(0);
});
it('counts each Treasure maker once per color, regardless of token quantity', () => {
  const s = deckStats(['hob-94', 'tdc-229', 'hob-104', 'hob-94']);
  expect(s.conditional).toEqual({ W: 4, U: 4, B: 4, R: 4, G: 4, C: 0 });
  expect(deckStats(['hob-164', 'hob-177', 'hob-15']).conditional.W).toBe(3);
});
it('counts triggered mana and the transformed face without double counting', () => {
  const s = deckStats(['dmr-196', 'hob-99', 'hob-90', 'ltc-498', '2xm-237', 'ecl-7']);
  expect(s.sources.G).toBe(1);
  expect(s.conditional).toEqual({ W: 1, U: 0, B: 0, R: 3, G: 2, C: 1 });
});
it('restricts land searches and landcycling to matching lands actually in the deck', () => {
  expect(deckStats(['hob-142', BASICS.W]).conditional.G).toBe(0);
  expect(deckStats(['hoc-199', 'hob-187']).conditional.R).toBe(1);
  expect(deckStats(['spm-84', 'hob-187']).conditional.R).toBe(0);
  expect(deckStats(['spm-84', BASICS.R]).conditional.R).toBe(1);
  expect(deckStats(['moc-336', 'hob-179', BASICS.U]).conditional.U).toBe(2);
});
it('does not count Food or generic token creators as rainbow sources', () => {
  expect(deckStats(['spm-164']).conditional.W).toBe(0);
  expect(deckStats(['hob-29']).sources.W).toBe(0);
  expect(deckStats(['hob-29']).conditional.W).toBe(0);
});
it('deduplicates multiple abilities for the same color and classifies restricted mana', () => {
  const s = deckStats(['ncc-445', 'hob-149', 'iko-160', 'soc-273']);
  expect(s.sources.G).toBe(1);
  expect(s.conditional).toEqual({ W: 3, U: 3, B: 4, R: 4, G: 2, C: 0 });
});
it('only counts borrowed Elf mana abilities present in the deck', () => {
  register({ key: 'test-borrower', name: 'Borrower', types: ['Creature'], borrowsElfAbilities: true });
  expect(deckStats(['test-borrower']).conditional.G).toBe(0);
  expect(deckStats(['test-borrower', 'fdn-227']).conditional.G).toBe(1);
});

it('keeps supplemental source metadata tied to real cards and covers every Treasure maker', () => {
  for (const key of [...TREASURE_MAKERS, ...BASIC_FETCHES, ...Object.keys(OTHER_MANA), ...Object.keys(TYPED_FETCHES)]) {
    expect(getDef(key).key).toBe(key);
  }
  for (const [key, d] of Object.entries(DATA)) {
    if (/create[^.\n]*treasure/i.test(d.text)) expect(TREASURE_MAKERS.has(key), d.name).toBe(true);
  }
});
