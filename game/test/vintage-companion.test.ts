// Companions: chosen in the deck editor (a `companion:<key>` deck entry), outside the game until {3} puts them in hand.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { menuFor } from '../src/client/logic';
import { apply, COMPANION_PREFIX, newGame } from '../src/engine/engine';
import { companionProblem, validateDeck } from '../src/preparation';
import { passUntil } from './helpers';

const [LURRUS, LUTRI, ZIRDA, BOLT, SOL_RING, BEAR] = ['iko-226', 'iko-227', 'iko-233', 'lea-161', 'lea-269', 'hob-133'];
const lands = (n: number) => Array(n).fill('basic-mountain');

describe('companions', () => {
  it('a companion starts outside the game and {3} puts it into your hand as a sorcery, without the stack', () => {
    let s = newGame({ decks: [[...lands(40), COMPANION_PREFIX + LURRUS], lands(40)], seed: 1, first: 0, skipMulligan: true });
    const lurrus = s.players[0].companion![0];
    expect(s.objects[lurrus].zone).toBe('companion');
    expect(s.players[0].library.some((id) => s.objects[id].def === LURRUS)).toBe(false);
    s = passUntil(s, (x) => x.active === 0 && x.step === 'main1', 20);
    const item = menuFor(s, 0, lurrus).find((m) => m.label.startsWith('Companion'));
    expect(item).toBeDefined();
    expect(apply(s, 0, { type: 'activate', source: lurrus, ability: 0 }).error).toBeDefined(); // no mana yet
    s.players[0].manaPool.R = 3;
    const r = apply(s, 0, { type: 'activate', source: lurrus, ability: 0 });
    expect(r.error).toBeUndefined();
    expect(r.state!.stack).toHaveLength(0);
    expect(r.state!.players[0].hand.some((id) => r.state!.objects[id].def === LURRUS)).toBe(true);
    expect(r.state!.players[0].companion).toHaveLength(0);
  });

  it('deck validation: the companion comes from your pool and must meet its condition', () => {
    const pool = [LURRUS, SOL_RING, BOLT];
    expect(validateDeck([SOL_RING, BOLT, COMPANION_PREFIX + LURRUS], pool)).toBeNull();
    expect(validateDeck([SOL_RING, BOLT, COMPANION_PREFIX + LURRUS, COMPANION_PREFIX + LURRUS], pool)).toMatch(/only one/);
    expect(validateDeck([SOL_RING, COMPANION_PREFIX + LUTRI], pool)).toBeTruthy(); // not in the pool
    expect(validateDeck([LURRUS, COMPANION_PREFIX + LURRUS], [LURRUS])).toBeTruthy(); // the same card can't be both
  });

  it('companion conditions: Lurrus, Lutri, Zirda', () => {
    expect(companionProblem(LURRUS, [SOL_RING, BOLT])).toBeNull();
    expect(companionProblem(LURRUS, ['lea-232', 'mh2-227'])).toMatch(/mana value 2 or less/); // Kaldra Compleat
    expect(companionProblem(LUTRI, [BOLT, SOL_RING])).toBeNull();
    expect(companionProblem(LUTRI, [BOLT, BOLT])).toMatch(/different name/);
    expect(companionProblem(ZIRDA, [SOL_RING, BOLT, 'basic-mountain'])).toBeNull(); // instants aren't permanents; lands tap for mana
    expect(companionProblem(ZIRDA, [BEAR])).toMatch(/activated ability/);
    expect(companionProblem(BOLT, [])).toMatch(/isn't a companion/);
  });
});
