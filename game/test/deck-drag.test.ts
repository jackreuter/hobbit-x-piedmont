import { expect, it } from 'vitest';
import { insertionSlot } from '../src/client/deck-drag';
const cards = [{ id: 1, top: 100, bottom: 240 }, { id: 2, top: 128, bottom: 268 }, { id: 3, top: 156, bottom: 296 }];
it('selects both sides of an overlapping card using its exposed title strip', () => {
  expect(insertionSlot(cards, 105, 100).before).toBe(1);
  expect(insertionSlot(cards, 120, 100).before).toBe(2);
  expect(insertionSlot(cards, 135, 100).before).toBe(2);
  expect(insertionSlot(cards, 150, 100).before).toBe(3);
});
it('allows dropping before or after the last card', () => {
  expect(insertionSlot(cards, 180, 100).before).toBe(3);
  expect(insertionSlot(cards, 260, 100)).toEqual({ before: undefined, top: 184 });
});
it('handles an empty column and a source removed from its own column', () => {
  expect(insertionSlot([], 300, 100)).toEqual({ before: undefined, top: 100 });
  expect(insertionSlot(cards.filter(c => c.id !== 2), 150, 100).before).toBe(3);
});
