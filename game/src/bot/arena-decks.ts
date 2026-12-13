// Decks for bot-vs-bot games of either cube: the Hobbit cube's real decks, or (vintage) decks the draft bots
// draft and build, a fresh eight-player draft for each seed.
import { createDraft, runBots, suggestDeck, type DraftSeat } from '../draft';
import { DECKS, unbuilt, withBasics } from '../decks';
import type { CubeId } from '../cubes';

export interface ArenaDeck { name: string; cards: string[] }

let hobbit: ArenaDeck[] | null = null;
const vintage = new Map<number, ArenaDeck[]>();

/** The decks to pick from for this seed. */
export function arenaDecks(cube: CubeId, seed: number): ArenaDeck[] {
  if (cube === 'hobbit') return (hobbit ??= Object.values(DECKS).filter((d) => !unbuilt(d.cards).length).map((d) => ({ name: d.name, cards: withBasics(d.cards) })));
  let decks = vintage.get(seed);
  if (!decks) {
    const st = createDraft(Array.from({ length: 8 }, (_, i): DraftSeat => ({ name: `Bot ${i + 1}`, bot: true })), seed);
    runBots(st);
    decks = st.picks.map((pool, i) => ({ name: `Drafted ${seed}.${i + 1}`, cards: suggestDeck(pool, 24, 16).main }));
    vintage.set(seed, decks);
  }
  return decks;
}
