/** Choose an insertion slot using the visible part of each overlapping card. */
export function insertionSlot(cards: { id: number; top: number; bottom: number }[], y: number, emptyTop: number) {
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const visibleBottom = Math.min(card.bottom, cards[i + 1]?.top ?? card.bottom);
    if (y < (card.top + visibleBottom) / 2) return { before: card.id as number | undefined, top: card.top };
  }
  const last = cards[cards.length - 1];
  return { before: undefined as number | undefined, top: last ? last.top + 28 : emptyTop };
}
