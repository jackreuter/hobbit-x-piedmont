import { describe, expect, it } from 'vitest';
import { pageGroups } from '../src/paginate';

const group = (key: string, n: number) => ({ key, items: Array.from({ length: n }, (_, i) => `${key}${i}`) });
const shape = (groups: ReturnType<typeof group>[], size: number) => pageGroups(groups, size).map((p) => p.map((g) => `${g.key}${g.items.length}`).join(' '));

describe('pageGroups', () => {
  it('keeps a group on one page when it fits on one', () => {
    expect(shape([group('a', 4), group('b', 4), group('c', 4)], 10)).toEqual(['a4 b4', 'c4']);
    expect(shape([group('a', 10), group('b', 1)], 10)).toEqual(['a10', 'b1']);
  });
  it('splits a group only when it is bigger than a page', () => {
    expect(shape([group('a', 3), group('b', 25), group('c', 2)], 10)).toEqual(['a3 b7', 'b10', 'b8 c2']);
  });
  it('loses nothing, and has no empty pages', () => {
    const gs = [group('a', 7), group('b', 0), group('c', 33), group('d', 9), group('e', 10)];
    const pages = pageGroups(gs, 10);
    expect(pages.flat().flatMap((g) => g.items)).toEqual(gs.flatMap((g) => g.items));
    expect(pages.every((p) => p.length > 0)).toBe(true);
    expect(pageGroups([], 10)).toEqual([]);
  });
});
