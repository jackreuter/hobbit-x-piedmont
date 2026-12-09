// Fair guesses of hidden cards (src/bot/worlds.ts) and the deep bot that searches them: guesses come from
// the cube list and shown cards only (no deck lists), and nothing hidden may influence a decision.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chooseAction, getPolicy, mulberry } from '../src/bot';
import { deepPolicy } from '../src/bot/policies/deep';
import { UNKNOWN } from '../src/bot/sim';
import { cube, sampleWorld, shownCards, shownColors } from '../src/bot/worlds';
import { DECKS, withBasics } from '../src/decks';
import { defColors, getDef } from '../src/engine/registry';
import { apply, newGame } from '../src/engine/engine';
import type { GameState } from '../src/engine/types';
import { redact } from '../src/engine/view';

const MINE = withBasics(DECKS['d1-tim'].cards), THEIRS = withBasics(DECKS['kmvujchlc'].cards);

/** Basic vs basic until seat 0 is at priority in its main phase on turn 3 or later (some cards shown). */
async function midGame(): Promise<GameState> {
  let s = newGame({ decks: [MINE, THEIRS], seed: 3, first: 0 });
  for (let i = 0; i < 600; i++) {
    const p = (s.pending as { player: 0 | 1 }).player;
    if (p === 0 && s.turn >= 3 && s.pending?.kind === 'priority' && s.active === 0 && s.step === 'main1' && !s.stack.length) return s;
    s = apply(s, p, (await chooseAction(s, p, getPolicy('basic'), mulberry(i))).action).state;
  }
  throw new Error('never reached a later main phase');
}

/** The same game with the opponent's hidden cards (hand and library) and our library shuffled among themselves. */
function reshuffleHidden(s: GameState, seed: number): GameState {
  const t = structuredClone(s), rnd = mulberry(seed);
  const mix = (ids: number[]) => {
    const defs = ids.map((id) => t.objects[id].def);
    for (let i = defs.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [defs[i], defs[j]] = [defs[j], defs[i]]; }
    ids.forEach((id, i) => { t.objects[id].def = defs[i]; });
  };
  mix([...t.players[1].hand, ...t.players[1].library]);
  mix(t.players[0].library);
  return t;
}

describe('fair worlds', () => {
  it('fills every hidden card with a real card, keeping what is shown', async () => {
    const s = await midGame();
    const w = sampleWorld(redact(s, 0), mulberry(1));
    for (const p of w.players) {
      expect(p.hand.length).toBe(s.players[p.id].hand.length);
      expect(p.library.length).toBe(s.players[p.id].library.length);
      for (const id of [...p.hand, ...p.library]) expect(w.objects[id].def).not.toBe(UNKNOWN);
    }
    expect(w.players[0].hand.map((id) => w.objects[id].def)).toEqual(s.players[0].hand.map((id) => s.objects[id].def));
  });

  it('guesses from the cube list alone, in the colors a player has shown', async () => {
    const s = await midGame();
    const view = redact(s, 0);
    // worlds.ts never reads deck lists (it doesn't import decks): only the cube, from the card registry.
    {
      const cubeKeys = new Set(cube().map((d) => d.key));
      const shown = new Set([...shownCards(view, 0), ...shownCards(view, 1)]);
      const colors = shownColors(shownCards(view, 1));
      for (let seed = 1; seed <= 5; seed++) {
        const w = sampleWorld(view, mulberry(seed));
        const guessed = [...w.players[1].hand, ...w.players[1].library].map((id) => w.objects[id].def);
        const spells = guessed.filter((k) => !(getDef(k).supertypes ?? []).includes('Basic'));
        for (const k of spells) {
          expect(cubeKeys.has(k), k).toBe(true);
          expect(shown.has(k), `${k} was already shown`).toBe(false); // one of each card in the cube
          if (colors.length >= 2) expect(defColors(getDef(k)).every((c) => colors.includes(c)), k).toBe(true);
        }
        expect(new Set(spells).size).toBe(spells.length);
        expect(guessed.length - spells.length).toBeGreaterThan(0); // some lands among the hidden cards
      }
    }
  });

  it('deals our own library exactly from our deck list, in some order', async () => {
    const s = await midGame();
    const deck = Object.values(s.objects).filter((o) => o.owner === 0 && !o.token).map((o) => o.def);
    const w = sampleWorld(redact(s, 0), mulberry(4), { seat: 0, deck });
    const sorted = (ids: number[], st: GameState) => ids.map((id) => st.objects[id].def).sort();
    expect(sorted(w.players[0].library, w)).toEqual(sorted(s.players[0].library, s));
  });

  it('decides the same whatever the hidden cards really are', async () => {
    const s = await midGame();
    const bot = deepPolicy('deep-test', 'Deep', undefined, { worlds: 2, rolloutBudget: 60_000 });
    const a = await chooseAction(s, 0, bot, mulberry(9));
    for (const seed of [1, 2]) {
      const b = await chooseAction(reshuffleHidden(s, seed), 0, bot, mulberry(9));
      expect(b.action).toEqual(a.action);
    }
    expect(redact(reshuffleHidden(s, 1), 0)).toEqual(redact(s, 0)); // the view itself is unchanged
  }, 60_000);
});
