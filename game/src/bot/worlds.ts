import { clone } from '../engine/clone';
// Guessing hidden cards fairly, for lookahead. A bot sees a redacted view: the opponent's hand and both
// libraries are blank. `sampleWorld` fills them with real cards, knowing only:
//   - the list of the cube being played (anything a deck could hold; which cube shows from the known cards), and
//   - the cards shown this game (battlefield, graveyards, exile, stack; for the bot, its own hand), and
//   - the bot's own deck list (a player knows what's in their deck, though not the library's order).
// It knows nothing about individual decks: not the lobby's deck catalog, not the deck name shown in the
// lobby, not the real hand or library order. It must work against a deck it has never seen.
//
// The bot's own library is dealt exactly from its deck list, less the cards it can see, shuffled.
// For the opponent the model is a generic limited deck: two colors, about 17 lands in 40 cards. For each player it
//   1. infers their colors from the cards they've shown, filling any unknown ones at random (so two
//      colors in all; more if they've shown more);
//   2. counts how many of their hidden cards should be lands (17/40 of their deck, less lands shown);
//   3. deals those as basics of their colors, and the rest as cube cards of their colors (or colorless)
//      that nobody has shown yet (the cube has one of each card).
//
// Searching several such worlds and averaging (Cowling, Ward & Powley 2012, "Ensemble determinization",
// on Magic: The Gathering) is far steadier than one guess, and much better than blank placeholder cards,
// with which the opponent can never cast anything.
import { BASICS } from '../cards';
import { CUBES, cubeOfCards, onlyVintage, type CubeId } from '../cubes';
import { allDefs, defColors, getDef } from '../engine/registry';
import type { CardDef } from '../engine/def';
import type { Color, GameObject, GameState, PlayerId } from '../engine/types';
import { UNKNOWN } from './sim';
import type { Rnd } from './types';

const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];
const BASIC_OF: Record<Color, string> = { W: BASICS.W, U: BASICS.U, B: BASICS.B, R: BASICS.R, G: BASICS.G };
const COLOR_OF_BASIC: Record<string, Color> = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };
/** Lands per 40 cards in a typical limited deck. */
const LAND_SHARE = 17 / 40;

const isBasic = (d: CardDef) => (d.supertypes ?? []).includes('Basic');
const cubeCache: Partial<Record<CubeId, CardDef[]>> = {};
/** A cube's list: every playable card the game knows that could be in it, except basics and tokens. */
export function cube(id: CubeId = 'hobbit'): CardDef[] {
  return (cubeCache[id] ??= allDefs().filter((d) => !d.token && !isBasic(d) && d.key !== UNKNOWN && d.types.length > 0
    && (id === 'vintage' ? CUBES.vintage.keys.includes(d.key) : !onlyVintage(d.key))));
}

/** Cards a player owns that are visible in this view (tokens and face-down cards excluded). */
export function shownCards(view: GameState, p: PlayerId): string[] {
  return Object.values(view.objects).filter((o) => o.owner === p && !o.token && !o.faceDown && o.def !== UNKNOWN && o.def !== 'token-manifest').map((o) => o.def);
}

/** Colors a player has shown: their spells' colors and their basic lands' types. */
export function shownColors(shown: string[]): Color[] {
  const seen = new Set<Color>();
  for (const k of shown) {
    const d = getDef(k);
    if (d.types.includes('Land')) { for (const t of d.subtypes ?? []) if (COLOR_OF_BASIC[t]) seen.add(COLOR_OF_BASIC[t]); }
    else for (const c of defColors(d)) seen.add(c);
  }
  return COLORS.filter((c) => seen.has(c));
}

function shuffle<T>(xs: T[], rnd: Rnd): T[] {
  for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [xs[i], xs[j]] = [xs[j], xs[i]]; }
  return xs;
}

/** A guess at one player's hidden cards (`hidden` of them), given what they and everyone else have shown. */
export function guessHidden(shown: string[], hidden: number, taken: Set<string>, rnd: Rnd, from: CubeId = cubeOfCards([...shown, ...taken])): string[] {
  const colors = shownColors(shown);
  for (const c of shuffle(COLORS.filter((x) => !colors.includes(x)), rnd)) { if (colors.length >= 2) break; colors.push(c); }
  const deckSize = shown.length + hidden;
  const landsShown = shown.filter((k) => getDef(k).types.includes('Land')).length;
  const lands = Math.max(0, Math.min(hidden, Math.round(deckSize * LAND_SHARE) - landsShown));
  const fits = (d: CardDef) => !taken.has(d.key) && (d.types.includes('Land') ? false : defColors(d).every((c) => colors.includes(c)));
  const spells = shuffle(cube(from).filter(fits).map((d) => d.key), rnd).slice(0, hidden - lands);
  const basics = Array.from({ length: hidden - spells.length }, (_, i) => BASIC_OF[colors[(i + Math.floor(rnd() * colors.length)) % colors.length]]);
  return shuffle([...spells, ...basics], rnd);
}

/** `deck` less the cards in `shown`, shuffled. */
function rest(deck: string[], shown: string[], rnd: Rnd): string[] {
  const left = [...deck];
  for (const k of shown) { const i = left.indexOf(k); if (i >= 0) left.splice(i, 1); }
  return shuffle(left, rnd);
}

/**
 * A playable copy of a redacted view with every hidden card replaced by a fair guess (see above). With
 * `own` (a seat and its deck list), that seat's hidden cards are dealt from its own deck.
 */
export function sampleWorld(view: GameState, rnd: Rnd, own?: { seat: PlayerId; deck: string[] }): GameState {
  const s = clone(view);
  s.autoPay = true; // inside the simulation both sides pay their costs automatically
  s.simulated = true;
  const shown = s.players.map((p) => shownCards(view, p.id));
  const taken = new Set([...shown.flat(), ...(own?.deck ?? [])]); // one of each cube card: ours aren't theirs
  const from = cubeOfCards(taken);
  for (const p of s.players) {
    const slots = [...p.hand, ...p.library].filter((id) => !s.objects[id]).length;
    const guess = own && own.seat === p.id ? rest(own.deck, shown[p.id], rnd) : guessHidden(shown[p.id], slots, taken, rnd, from);
    for (const k of guess) taken.add(k);
    for (const zone of ['hand', 'library'] as const) {
      p[zone] = p[zone].map((id) => {
        if (s.objects[id]) return id;
        const o: GameObject = {
          id: s.nextId++, def: guess.pop() ?? UNKNOWN, owner: p.id, controller: p.id, zone, token: false, tapped: false, damage: 0,
          deathtouchDamage: false, counters: {}, attachedTo: null, controlSince: 0, timestamp: s.timestamp++,
        };
        s.objects[o.id] = o;
        return o.id;
      });
    }
  }
  return s;
}
