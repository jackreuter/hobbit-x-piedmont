// Discard costs when a spell is cast by an effect; hand cards that can do more than be cast.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { menuFor, menuItemOk } from '../src/client/logic';
import { costOptions } from '../src/engine/engine';
import { getDef } from '../src/engine/registry';
import { scenario } from './helpers';

const BITTER_TRIUMPH = 'lci-91', SIMIAN = 'plc-122', ZIATORA = 'snc-261', BEAR = 'hob-133';

describe('a discard cost offers cards in hand, never permanents', () => {
  it('Bitter Triumph: the other cards in hand, not itself, not the battlefield', () => {
    const s = scenario({ p0: { hand: [BITTER_TRIUMPH, 'basic-swamp'], battlefield: [BEAR, 'basic-swamp'] } });
    const [bt, swamp] = s.players[0].hand;
    expect(costOptions(s, 0, getDef(BITTER_TRIUMPH).additionalCost!.sacrifice!, bt)).toEqual([swamp]);
  });
});

describe('clicking a hand card with more than one thing to do opens the menu', () => {
  const ways = (key: string) => {
    const s = scenario({ p0: { hand: [key], battlefield: ['basic-mountain', 'basic-mountain', 'basic-mountain'] } });
    return menuFor(s, 0, s.players[0].hand[0]).filter((m) => m.group !== 'manual' && menuItemOk(s, 0, m)).map((m) => m.group);
  };
  it("Simian Spirit Guide: cast it, or exile it for mana", () => expect(ways(SIMIAN)).toEqual(['cast', 'ability']));
  it("Ziatora's Proving Ground: play it, or cycle it", () => expect(ways(ZIATORA)).toEqual(['cast', 'ability']));
  it('a basic land: just play it', () => expect(ways('basic-forest')).toEqual(['cast']));
});
