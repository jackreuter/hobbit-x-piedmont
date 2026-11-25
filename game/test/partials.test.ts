// The cards that used to be only partly automated.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { obj } from '../src/engine/state';
import { act, fails, find, scenario } from './helpers';
import { activate, B, cast, count, G, inZone, on, player, R, settle, tgt, U, W } from './cardkit';

const lands = (c: string, n: number) => Array(n).fill(c);

describe('formerly partial cards', () => {
  it('Call Forth the Tempest cascades twice', () => {
    let s = scenario({ p0: { battlefield: lands(R, 8), hand: ['ltc-509'], library: [R, 'hob-100', R, 'hob-130', W, W] } });
    s = settle(cast(s, 0, 'ltc-509'), [true, true]);
    expect(count(s, 0, 'hob-100')).toBe(1);
    expect(count(s, 0, 'hob-130')).toBe(1);
    expect(s.players[0].library.length).toBe(4); // the two lands went to the bottom, the two Ws stay
  });

  it('Planetarium of Wan Shi Tong casts the top card free after you scry, once a turn', () => {
    let s = scenario({ p0: { battlefield: ['tla-259', W], library: ['hob-133', W, W] } });
    s = settle(activate(s, 0, 'tla-259', 0), [[], (q: { options: number[] }) => q.options]);
    expect(count(s, 0, 'hob-133')).toBe(1);
  });

  it('Sorcerous Squall: delve pays generic; cast a milled instant free, then it is exiled', () => {
    let s = scenario({ p0: { battlefield: lands(U, 3), hand: ['ltc-504'], graveyard: lands(W, 6) }, p1: { library: ['thb-133', ...lands(B, 9)], battlefield: [] } });
    s = settle(cast(s, 0, 'ltc-504', { targets: [[player(1)]] }), [(q: { options: number[] }) => q.options.slice(0, 1), (q: { kind: string; options: unknown[] }) => q.kind === 'targets' ? [q.options.findIndex((t) => (t as { kind: string; id: number }).kind === 'player' && (t as { id: number }).id === 1)] : []]);
    expect(s.players[0].exile.length).toBeGreaterThanOrEqual(6); // delved
    expect(s.players[1].life).toBe(17);
    expect(inZone(s, 1, 'exile', 'thb-133')).toBe(true);
  });

  it('Legolas, Counter of Kills untaps when you scry (once a turn)', () => {
    let s = scenario({ p0: { battlefield: ['ltr-212', 'tla-259', W] } });
    obj(s, on(s, 0, 'ltr-212')).tapped = true;
    s = settle(activate(s, 0, 'tla-259', 0), [[], 0, true]);
    expect(obj(s, on(s, 0, 'ltr-212')).tapped).toBe(false);
  });

  it('Proctor of Potential returns only if you scried or surveilled this turn', () => {
    let s = scenario({ p0: { battlefield: [W, U, 'tla-259', W], graveyard: ['fra-145'], library: [W, W] } });
    expect(fails(s, 0, { type: 'activate', source: find(s, 0, 'graveyard', 'fra-145'), ability: 0 })).toBeTruthy();
    s = settle(activate(s, 0, 'tla-259', 0), [[], []]);
    s = settle(act(s, 0, { type: 'activate', source: find(s, 0, 'graveyard', 'fra-145'), ability: 0 }));
    expect(count(s, 0, 'fra-145')).toBe(1);
    void [G, tgt];
  });
});
