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

describe('restricted and any-type mana', () => {
  it('Humble Naturalist mana pays for creature spells only', () => {
    let s = scenario({ p0: { battlefield: ['iko-160', R, R], hand: ['thb-133', 'hob-100'] } });
    s.autoPay = false;
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'iko-160'), ability: 0, color: 'R' });
    s = act(s, 0, { type: 'activate', source: on(s, 0, R), ability: 0, color: 'R' });
    // Fateful End ({2}{R}) can't use the Naturalist's R even with enough mana floating... (only 2 here anyway)
    expect(fails(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'thb-133'), targets: [[player(1)]], pay: { R: 2 } })).toBeTruthy();
    // ...but a creature spell ({1}{R}) can.
    s = act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'hob-100'), pay: { R: 2 } });
    expect(s.players[0].restricted ?? []).toEqual([]);
  });

  it("Humble Naturalist's mana can't be spent on a noncreature spell", () => {
    let s = scenario({ p0: { battlefield: ['iko-160', R, R, R], hand: ['thb-133'] } });
    s.autoPay = false;
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'iko-160'), ability: 0, color: 'R' });
    for (const id of s.battlefield.filter((x) => obj(s, x).def === R).slice(0, 2)) s = act(s, 0, { type: 'activate', source: id, ability: 0, color: 'R' });
    expect(fails(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'thb-133'), targets: [[player(1)]], pay: { R: 3 } })).toBeTruthy();
  });

  it('Great Hall of the Citadel: two mana in any combination, legendary spells only', () => {
    let s = scenario({ p0: { battlefield: ['ltr-254', W, R, R, R, R], hand: ['ltr-121'] } });
    s.autoPay = false;
    s = act(s, 0, { type: 'activate', source: on(s, 0, W), ability: 0, color: 'W' });
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'ltr-254'), ability: 1, color: 'R', color2: 'G', pay: { W: 1 } });
    expect([s.players[0].manaPool.R, s.players[0].manaPool.G]).toEqual([1, 1]);
    for (const id of s.battlefield.filter((x) => obj(s, x).def === R).slice(0, 3)) s = act(s, 0, { type: 'activate', source: id, ability: 0, color: 'R' });
    s = settle(act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'ltr-121'), pay: { R: 4, G: 1 } })); // Éomer is legendary
    expect(count(s, 0, 'ltr-121')).toBe(1);
  });

  it('Shadow of the Enemy: exiled creature cards can be cast with any type of mana', () => {
    let s = scenario({ p0: { battlefield: lands(B, 10), hand: ['hoc-190'] }, p1: { graveyard: ['hob-133'] } });
    s = settle(cast(s, 0, 'hoc-190', { targets: [[player(1)]] }));
    const bear = s.players[1].exile.find((id) => obj(s, id).def === 'hob-133')!;
    s = settle(act(s, 0, { type: 'cast', card: bear })); // {3}{G}, paid with Swamps
    expect(count(s, 0, 'hob-133')).toBe(1);
  });

  it('Kotose exiles every copy of a card and lets you play one with any mana', () => {
    let s = scenario({ p0: { battlefield: [...lands(U, 3), ...lands(B, 6)], hand: ['neo-228'] }, p1: { graveyard: ['hob-133'], hand: ['hob-133'], library: ['hob-133', B, B] } });
    s = settle(cast(s, 0, 'neo-228'), [(q: { kind: string; options: { kind: string; id: number }[] }) => [0]]);
    expect(s.players[1].exile.filter((id) => obj(s, id).def === 'hob-133')).toHaveLength(3);
    const ex = s.players[1].exile.filter((id) => obj(s, id).def === 'hob-133');
    s = settle(act(s, 0, { type: 'cast', card: ex[0] })); // {3}{G} paid with Swamps
    expect(count(s, 0, 'hob-133')).toBe(1);
    expect(fails(s, 0, { type: 'cast', card: ex[1] })).toBeTruthy(); // only one of them
  });
});
