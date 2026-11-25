import { expect, it } from 'vitest';
import { BASICS } from '../src/cards';
import { deckStats } from '../src/client/deck-stats';
import { register } from '../src/engine/registry';

it('counts printed pips per copy and separates lands from nonlands', () => {
  register({ key: 'test-stats-pips', name: 'Pip test', types: ['Creature'], cost: '{2}{W}{W}{U/R}' });
  const s = deckStats(['test-stats-pips', 'test-stats-pips', BASICS.W]);
  expect(s.pips).toEqual({ W: 4, U: 2, B: 0, R: 2, G: 0 });
  expect([s.lands, s.nonlands]).toEqual([1, 2]);
});
it('counts duals and bounce lands once per color, not by mana amount', () => {
  const s = deckStats([BASICS.W, BASICS.W, 'dsk-258', 'dsc-270']);
  expect(s.sources).toEqual({ W: 3, U: 1, B: 1, R: 0, G: 1 });
});
it('distinguishes restricted, filter, vivid and fetch sources', () => {
  const s = deckStats([BASICS.W, 'msc-240', 'ncc-445', 'ltr-254', 'spm-179']);
  expect(s.sources).toEqual({ W: 1, U: 0, B: 0, R: 0, G: 1 });
  expect(s.conditional).toEqual({ W: 4, U: 3, B: 3, R: 3, G: 2 });
  expect(deckStats(['msc-240']).conditional).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0 });
});
it('counts rainbow lands but excludes nonland mana producers', () => {
  const s = deckStats(['cmr-499', 'hob-173']);
  expect(s.sources).toEqual({ W: 1, U: 1, B: 1, R: 1, G: 1 });
  expect(s.lands).toBe(1);
});
