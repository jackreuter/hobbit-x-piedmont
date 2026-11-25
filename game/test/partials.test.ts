// The cards that used to be only partly automated.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chars, obj } from '../src/engine/state';
import { act, fails, find, passUntil, scenario } from './helpers';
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

describe('sneak', () => {
  const toBlocks = (s: import('../src/engine/types').GameState) => {
    s = act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: [on(s, 0, 'hob-130')] });
    s = passUntil(s, (x) => x.pending?.kind === 'blockers' || x.step === 'declareBlockers');
    if (s.pending?.kind === 'blockers') s = act(s, (s.pending as { player: 0 | 1 }).player, { type: 'block', blocks: [] });
    return passUntil(s, (x) => x.step === 'declareBlockers' && x.pending?.kind === 'priority' && (x.pending as { player: number }).player === 0);
  };
  it('Leonardo sneaks in for an unblocked attacker: tapped, attacking, team +2/+0', () => {
    let s = scenario({ p0: { battlefield: ['hob-130', ...lands(W, 5)], hand: ['tmt-16'] } });
    s = toBlocks(s);
    expect(s.step).toBe('declareBlockers');
    s = settle(act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'tmt-16'), alt: 'sneak', returned: [on(s, 0, 'hob-130')] }));
    const leo = on(s, 0, 'tmt-16');
    expect(obj(s, leo).tapped).toBe(true);
    expect(s.combat?.attackers).toContain(leo);
    expect(inZone(s, 0, 'hand', 'hob-130')).toBe(true);
    expect(chars2(s, leo)).toBe(4); // 2 + 2
  });

  it("Karai: sneaked in, she returns a creature card to the battlefield when she connects", () => {
    let s = scenario({ p0: { battlefield: ['hob-130', ...lands(W, 2), ...lands(B, 2)], hand: ['tmt-151'], graveyard: ['hob-133'] } });
    s = toBlocks(s);
    s = settle(act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'tmt-151'), alt: 'sneak', returned: [on(s, 0, 'hob-130')] }));
    while (!(s.pending?.kind === 'priority' && s.step === 'end') && s.pending?.kind !== 'gameOver') {
      const d = s.pending as { kind: string; player: 0 | 1 };
      s = d.kind === 'question' ? settle(s) : act(s, d.player, { type: 'pass' });
      if (count(s, 0, 'hob-133')) break;
    }
    expect(count(s, 0, 'hob-133')).toBe(1);
  });
});
const chars2 = (s: import('../src/engine/types').GameState, id: number) => chars(s, s.objects[id]).power;
