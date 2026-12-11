/**
 * Split groups into pages of about `size` items without breaking a group across pages (a draft's decks stay together).
 * Only a group too big for any page is split; its parts keep its other fields, so the heading repeats.
 */
export function pageGroups<T, G extends { items: T[] }>(groups: readonly G[], size: number): G[][] {
  const pages: G[][] = [];
  let room = 0;
  for (const g of groups) {
    for (let i = 0; i < g.items.length;) {
      const left = g.items.length - i;
      if (room === 0 || (left > room && left <= size)) { pages.push([]); room = size; }
      const n = Math.min(left, room);
      pages[pages.length - 1].push({ ...g, items: g.items.slice(i, i + n) });
      room -= n;
      i += n;
    }
  }
  return pages;
}
