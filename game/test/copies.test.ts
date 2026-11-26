// Spell copying: Storm of Saruman, conspire, replicate, storm.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chars, obj } from '../src/engine/state';
import { scenario } from './helpers';
import { B, cast, count, G, mine, on, player, R, settle, tgt, U } from './cardkit';

const lands = (c: string, n: number) => Array(n).fill(c);

describe('spell copies', () => {
  it('Storm of Saruman copies your second spell; a legendary creature copy is a non-legendary token', () => {
    let s = scenario({ p0: { battlefield: ['ltr-72', ...lands(R, 8)], hand: ['thb-133', 'ltr-121'], library: lands(R, 3) } });
    s = settle(cast(s, 0, 'thb-133', { targets: [[player(1)]] }));
    expect(s.players[1].life).toBe(17); // first spell: no copy
    s = settle(cast(s, 0, 'ltr-121'));
    const eomers = mine(s, 0, 'ltr-121');
    expect(eomers).toHaveLength(2); // both stay: the copy isn't legendary
    const tok = eomers.find((id) => obj(s, id).token)!;
    expect(tok).toBeDefined();
    expect(chars(s, obj(s, tok)).supertypes).not.toContain('Legendary');
  });

  it('Storm of Saruman: an instant copy can take a new target', () => {
    let s = scenario({ p0: { battlefield: ['ltr-72', ...lands(R, 6)], hand: ['thb-133', 'thb-133'], library: lands(R, 3) }, p1: { battlefield: ['hob-18'] } });
    s = settle(cast(s, 0, 'thb-133', { targets: [[player(1)]] }));
    s = settle(cast(s, 0, 'thb-133', { targets: [[player(1)]] }), [true, (q: { kind: string; options: { kind: string; id: number }[] }) => q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object')] : []]);
    expect(count(s, 1, 'hob-18')).toBe(0);
    expect(s.players[1].life).toBe(14);
  });

  it('Rally the Galadhrim: conspire taps two creatures to copy it', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 2), ...lands(U, 2), 'hob-133', 'hob-130', 'hob-130'] } });
    s = scenario({ p0: { battlefield: [...lands(G, 2), ...lands(U, 2), 'hob-133', 'hob-130', 'hob-130'], hand: ['ltc-499'] } });
    const rabbits = mine(s, 0, 'hob-130');
    s = settle(cast(s, 0, 'ltc-499', { targets: [[tgt(on(s, 0, 'hob-133'))]] }), [true, rabbits, false]);
    expect(count(s, 0, 'hob-133')).toBe(3);
    expect(rabbits.every((id) => obj(s, id).tapped)).toBe(true);
  });

  it('Rally the Galadhrim: declining conspire makes one copy', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 2), ...lands(U, 2), 'hob-133', 'hob-130', 'hob-130'], hand: ['ltc-499'] } });
    s = settle(cast(s, 0, 'ltc-499', { targets: [[tgt(on(s, 0, 'hob-133'))]] }), [false]);
    expect(count(s, 0, 'hob-133')).toBe(2);
  });

  it('Empty the Warrens: storm copies it for each earlier spell', () => {
    let s = scenario({ p0: { battlefield: lands(R, 7), hand: ['thb-133', 'plst-dmr-118'], library: lands(R, 3) } });
    s = settle(cast(s, 0, 'thb-133', { targets: [[player(1)]] }));
    s = settle(cast(s, 0, 'plst-dmr-118'));
    expect(count(s, 0, 'token-goblin')).toBe(4);
  });

  it('Mordor on the March: storm makes a token copy per earlier spell', () => {
    let s = scenario({ p0: { battlefield: [...lands(R, 6), ...lands(B, 2)], hand: ['thb-133', 'ltc-512'], graveyard: ['hob-133', 'hob-130'], library: lands(R, 3) } });
    s = settle(cast(s, 0, 'thb-133', { targets: [[player(1)]] }));
    s = settle(cast(s, 0, 'ltc-512'));
    expect(mine(s, 0, 'hob-133').length + mine(s, 0, 'hob-130').length).toBe(2);
  });
});
