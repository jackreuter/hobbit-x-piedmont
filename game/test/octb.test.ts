// One test per card: the October drafts, part 2.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chars, obj } from '../src/engine/state';
import type { GameState } from '../src/engine/types';
import { act, fails, find, passUntil, scenario } from './helpers';
import { activate, B, cast, count, G, inZone, on, pick, pt, R, settle, target, tgt, U, W } from './cardkit';

const attackWith = (s: GameState, ids: number[]) => {
  s = passUntil(s, (x) => x.pending?.kind === 'attackers');
  return act(s, 0, { type: 'attack', attackers: ids });
};
const first = (q: { options: number[] }) => [q.options[0]];

describe('October cards (part 2)', () => {
  it('Bilbo, Thief in the Night: spells from outside your hand cost {1} less; attacking lets you recast from the graveyard', () => {
    let s = scenario({ p0: { battlefield: ['hob-33', U, U, U], graveyard: ['hob-51'], library: [W, W, W] } });
    s = settle(cast(s, 0, 'hob-51', {}, 'graveyard')); // flashback {3}{U} costs {2}{U}
    expect(s.players[0].hand.length).toBe(2);
    expect(s.battlefield.filter((i) => obj(s, i).controller === 0 && obj(s, i).tapped).length).toBe(3);
  });

  it('Bilbo Baggins, Burglar // Take a Glance: scry 2, then cast Bilbo from exile to draw', () => {
    let s = scenario({ p0: { battlefield: [U, U, U, U], hand: ['hob-34'], library: [W, W, W] } });
    s = settle(cast(s, 0, 'hob-34', { adventure: true }), [[]]);
    s = settle(act(s, 0, { type: 'cast', card: s.players[0].exile[0] }));
    expect(s.players[0].hand.length).toBe(1);
  });

  it("Elvenking's Harper: target creature can't be blocked", () => {
    let s = scenario({ p0: { battlefield: ['hob-38', U, U, U, U, U, 'hob-133'] }, p1: { battlefield: ['hob-13'] } });
    s = settle(activate(s, 0, 'hob-38', 0, { targets: [[tgt(on(s, 0, 'hob-133'))]] }));
    s = attackWith(s, [on(s, 0, 'hob-133')]);
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    expect(fails(s, 1, { type: 'block', blocks: [{ blocker: on(s, 1, 'hob-13'), attacker: on(s, 0, 'hob-133') }] })).toBeTruthy();
  });

  it('Belladonna Took: first token → 1 life, second → a card', () => {
    let s = scenario({ p0: { battlefield: ['hob-4', W, W, W, W, W, W, W, W], hand: ['ltr-25', 'ltr-25'], library: [W] } });
    s = settle(cast(s, 0, 'ltr-25'));
    expect(s.players[0].life).toBe(21);
    s = settle(cast(s, 0, 'ltr-25'));
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Gandalf, Wandering Wizard: ward 3; {6} shuffles him in and draws three', () => {
    let s = scenario({ p0: { battlefield: ['hob-41', U, U, U, U, U, U], library: [W, W, W] } });
    expect(chars(s, obj(s, on(s, 0, 'hob-41'))).ward).toBe(3);
    s = settle(activate(s, 0, 'hob-41', 0));
    expect(s.players[0].hand.length).toBe(3);
    expect(count(s, 0, 'hob-41')).toBe(0);
  });

  it('Lakeshore Apothecary: a counter on your second draw', () => {
    let s = scenario({ p0: { battlefield: ['hob-43', U, U, U, U], hand: ['w17-10'], library: [W, W] } });
    s = settle(cast(s, 0, 'w17-10', { targets: [[{ kind: 'player', id: 0 }]] }));
    expect(obj(s, on(s, 0, 'hob-43')).counters['+1/+1']).toBe(1);
  });

  it('Plunder the Trollshaws: one card; two with flashback', () => {
    let s = scenario({ p0: { battlefield: [U, U, U, U, U, U], hand: ['hob-51'], library: [W, W, W] } });
    s = settle(cast(s, 0, 'hob-51'));
    expect(s.players[0].hand.length).toBe(1);
    s = settle(cast(s, 0, 'hob-51', {}, 'graveyard'));
    expect(s.players[0].hand.length).toBe(3);
    expect(inZone(s, 0, 'exile', 'hob-51')).toBe(true);
  });

  it('Riddles in the Dark: the opponent picks a pile; that pile to hand, the other to graveyard', () => {
    let s = scenario({ p0: { battlefield: [U, U, U], hand: ['hob-53'], library: [W, W, B, B] } });
    s = settle(cast(s, 0, 'hob-53'), [(q: { options: number[] }) => q.options.slice(0, 1), 1]); // opponent takes the face-up pile (3)
    expect(s.players[0].hand.length).toBe(3);
    expect(s.players[0].graveyard.length).toBe(2); // the face-down card and Riddles
  });

  it("Thranduil's Decree: counters; a permanent spell is exiled and castable for free", () => {
    let s = scenario({ p0: { battlefield: [R, R], hand: ['hob-100'] }, p1: { battlefield: [U, U, U, U, U, U], hand: ['hob-56'] } });
    s = cast(s, 0, 'hob-100');
    s = act(s, 0, { type: 'pass' });
    s = settle(act(s, 1, { type: 'cast', card: find(s, 1, 'hand', 'hob-56'), targets: [[tgt(s.stack[0].obj)]] }));
    expect(inZone(s, 0, 'exile', 'hob-100')).toBe(true);
    s = passUntil(s, (x) => x.active === 1 && x.step === 'main1', 300, true);
    s = settle(act(s, 1, { type: 'cast', card: s.players[0].exile[0] }));
    expect(count(s, 1, 'hob-100')).toBe(1);
  });

  it('Bofur // Concerted Care: hexproof and indestructible until end of turn', () => {
    let s = scenario({ p0: { battlefield: [W, W, 'hob-133'], hand: ['hob-6'] } });
    s = settle(cast(s, 0, 'hob-6', { adventure: true, targets: [[tgt(on(s, 0, 'hob-133'))]] }));
    const c = chars(s, obj(s, on(s, 0, 'hob-133')));
    expect(c.keywords.has('indestructible') && c.keywords.has('hexproof')).toBe(true);
  });

  it('Desolation Prowler: pay 2 life for +2/+2, once a turn', () => {
    let s = scenario({ p0: { battlefield: ['hob-64'] } });
    s = settle(activate(s, 0, 'hob-64', 0));
    expect(pt(s, on(s, 0, 'hob-64'))).toEqual([4, 4]);
    expect(s.players[0].life).toBe(18);
    expect(fails(s, 0, { type: 'activate', source: on(s, 0, 'hob-64'), ability: 0 })).toMatch(/once/);
  });

  it('Down, Down to Goblin-town: I takes a nonland card from their hand', () => {
    let s = scenario({ p0: { battlefield: [B, B, B], hand: ['hob-65'] }, p1: { hand: ['hob-133', W] } });
    s = settle(cast(s, 0, 'hob-65'));
    expect(inZone(s, 1, 'graveyard', 'hob-133')).toBe(true);
  });

  it('Gathering of Darkness: a creature card back, amass Goblins 3', () => {
    let s = scenario({ p0: { battlefield: [B, B, B, B], hand: ['hob-68'], graveyard: ['hob-133'] } });
    s = settle(cast(s, 0, 'hob-68', { targets: [[tgt(s.players[0].graveyard[0])]] }));
    expect(inZone(s, 0, 'hand', 'hob-133')).toBe(true);
    expect(pt(s, on(s, 0, 'token-army'))).toEqual([3, 3]);
  });

  it('Gnashing of Teeth: -5/-5 and exiled if it dies; or -1/-1 to a team', () => {
    let s = scenario({ p0: { battlefield: [B, B, B], hand: ['hob-69'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'hob-69', { mode: 0, targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    expect(inZone(s, 1, 'exile', 'hob-133')).toBe(true);
  });

  it('Celebrate the Mountain-king: exiles until it leaves; recruits', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, W], hand: ['hob-7'], library: [W] }, p1: { battlefield: ['hob-133'] } });
    const bear = on(s, 1, 'hob-133');
    s = settle(cast(s, 0, 'hob-7'), [target(bear), target(bear), target(bear)]);
    expect(inZone(s, 1, 'exile', 'hob-133')).toBe(true);
    s = settle(act(s, 0, { type: 'override', override: { op: 'move', obj: on(s, 0, 'hob-7'), to: 'graveyard' } }));
    expect(count(s, 1, 'hob-133')).toBe(1);
  });

  it('Great Ugly-Looking Goblin // Clap! Snap!: amass Goblins 2; countered creatures have menace', () => {
    let s = scenario({ p0: { battlefield: [B, B], hand: ['hob-74'] } });
    s = settle(cast(s, 0, 'hob-74', { adventure: true }));
    expect(pt(s, on(s, 0, 'token-army'))).toEqual([2, 2]);
  });

  it('Head of the Hunt: opposing creatures that would die are exiled; you get a Wolf', () => {
    let s = scenario({ p0: { battlefield: ['hob-75', R], hand: ['cn2-157'] }, p1: { battlefield: ['hob-130'] } });
    s = settle(cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'hob-130'))]] }));
    expect(inZone(s, 1, 'exile', 'hob-130')).toBe(true);
    expect(count(s, 0, 'token-wolf')).toBe(1);
  });

  it('Rage into the Valley: draw, lose 1, amass 2', () => {
    let s = scenario({ p0: { battlefield: [B, B, B], hand: ['hob-79'], library: [W] } });
    s = settle(cast(s, 0, 'hob-79'));
    expect([s.players[0].life, s.players[0].hand.length]).toEqual([19, 1]);
  });

  it('Ravening Warg: gain 2 attacking while ferocious', () => {
    let s = scenario({ p0: { battlefield: ['hob-80', 'hob-133'] } });
    s = settle(attackWith(s, [on(s, 0, 'hob-80')]));
    expect(s.players[0].life).toBe(22);
  });

  it('Balin: discard your hand and draw that many when a Dwarf enters', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R, R], hand: ['hob-87', W, W], library: [B, B, B] } });
    s = settle(cast(s, 0, 'hob-87'), [true]);
    expect(s.players[0].hand.map((i) => obj(s, i).def)).toEqual([B, B]);
  });

  it('Dori: a Treasure; Rapacious Dragon: two Treasures', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R, R, R, R, R], hand: ['hob-94', 'tdc-229'] } });
    s = settle(cast(s, 0, 'hob-94'));
    s = settle(cast(s, 0, 'tdc-229'));
    expect(count(s, 0, 'token-treasure')).toBe(3);
  });

  it('Spelleater Wolverine: double strike with three instants/sorceries in the graveyard', () => {
    const s = scenario({ p0: { battlefield: ['iko-137'], graveyard: ['cn2-157', 'w17-10', 'hob-51'] } });
    expect(chars(s, obj(s, on(s, 0, 'iko-137'))).keywords.has('double strike')).toBe(true);
  });

  it('Almighty Brushwagg: +3/+3', () => {
    let s = scenario({ p0: { battlefield: ['iko-143', G, G, G, G] } });
    s = settle(activate(s, 0, 'iko-143', 0));
    expect(pt(s, on(s, 0, 'iko-143'))).toEqual([4, 4]);
  });

  it('Jhessian Thief: prowess', () => {
    let s = scenario({ p0: { battlefield: ['ima-61', R], hand: ['cn2-157'] }, p1: { battlefield: ['hob-130'] } });
    s = settle(cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'hob-130'))]] }));
    expect(pt(s, on(s, 0, 'ima-61'))).toEqual([2, 4]);
  });

  it('Eternal Thirst: lifelink; a counter when an opposing creature dies', () => {
    let s = scenario({ p0: { battlefield: [B, B, R, 'hob-130'], hand: ['jmp-229', 'cn2-157'] }, p1: { battlefield: ['hob-18'] } });
    s = settle(cast(s, 0, 'jmp-229', { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    s = settle(cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'hob-18'))]] }));
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(1);
  });

  it('Unruly Mob: a counter when another of your creatures dies', () => {
    let s = scenario({ p0: { battlefield: ['mid-40', 'hob-18'] }, p1: { battlefield: [R], hand: ['cn2-157'] }, active: 1 });
    s = settle(cast(s, 1, 'cn2-157', { targets: [[tgt(on(s, 0, 'hob-18'))]] }));
    expect(obj(s, on(s, 0, 'mid-40')).counters['+1/+1']).toBe(1);
  });

  it('Return to Nature: exile a card from a graveyard', () => {
    let s = scenario({ p0: { battlefield: [G, G], hand: ['moc-309'] }, p1: { graveyard: ['hob-133'] } });
    s = settle(cast(s, 0, 'moc-309', { mode: 2, targets: [[tgt(s.players[1].graveyard[0])]] }));
    expect(inZone(s, 1, 'exile', 'hob-133')).toBe(true);
  });

  it('Migratory Route: four Birds; basic landcycling', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, U, U], hand: ['moc-336'] } });
    s = settle(cast(s, 0, 'moc-336'));
    expect(count(s, 0, 'token-bird')).toBe(4);
  });

  it('Evolving Wilds: fetches a basic tapped', () => {
    let s = scenario({ p0: { battlefield: ['msc-240'], library: [G] } });
    s = settle(activate(s, 0, 'msc-240', 0), [first]);
    expect(count(s, 0, G)).toBe(1);
  });

  it('Spider-Man, Web-Slinger: web-slinging for {W}', () => {
    let s = scenario({ p0: { battlefield: [W, 'hob-130'], hand: ['msc-776'] } });
    obj(s, on(s, 0, 'hob-130')).tapped = true;
    s = settle(cast(s, 0, 'msc-776', { alt: 'web-slinging', returned: [on(s, 0, 'hob-130')] }));
    expect(count(s, 0, 'msc-776')).toBe(1);
  });

  it('Web Up: exiles until it leaves', () => {
    let s = scenario({ p0: { battlefield: [W, W, W], hand: ['msh-41'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'msh-41'));
    expect(inZone(s, 1, 'exile', 'hob-133')).toBe(true);
  });

  it('Vivid Grove: two charge counters for any color', () => {
    let s = scenario({ p0: { battlefield: ['ncc-445'] } });
    obj(s, on(s, 0, 'ncc-445')).counters.charge = 2;
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'ncc-445'), ability: 1, color: 'R' });
    expect(s.players[0].manaPool.R).toBe(1);
    expect(obj(s, on(s, 0, 'ncc-445')).counters.charge).toBe(1);
  });

  it('Cliffhaven Vampire: your life gain drains 1', () => {
    let s = scenario({ p0: { battlefield: ['ogw-153'], hand: ['tdm-265'] } });
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', 'tdm-265') })); // gain 1
    expect(s.players[1].life).toBe(19);
  });

  it('Common Bond: two counters (may be the same creature)', () => {
    let s = scenario({ p0: { battlefield: [G, W, W, 'hob-130'], hand: ['rtr-151'] } });
    s = settle(cast(s, 0, 'rtr-151', { targets: [[tgt(on(s, 0, 'hob-130'))], [tgt(on(s, 0, 'hob-130'))]] }));
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(2);
  });

  it('Guy in the Chair: any color; counters on a Spider', () => {
    let s = scenario({ p0: { battlefield: ['spm-102', G, G, G, 'hob-116'] } });
    s = settle(activate(s, 0, 'spm-102', 1, { targets: [[tgt(on(s, 0, 'hob-116'))]] }));
    expect(obj(s, on(s, 0, 'hob-116')).counters['+1/+1']).toBe(1);
  });

  it("Kraven: power equals the greatest mana value among your permanents", () => {
    const s = scenario({ p0: { battlefield: ['spm-132', 'hob-113'] } });
    expect(pt(s, on(s, 0, 'spm-132'))[0]).toBe(7);
  });

  it('Rhino: draws when attacking after a big spell this turn', () => {
    let s = scenario({ p0: { battlefield: ['spm-140'], library: [W] } });
    s = settle(attackWith(s, [on(s, 0, 'spm-140')]));
    expect(s.players[0].hand.length).toBe(0);
    s = scenario({ p0: { battlefield: ['spm-140', G, G, G, G], hand: ['hob-133'], library: [W] } });
    s = settle(cast(s, 0, 'hob-133'));
    s = settle(attackWith(s, [on(s, 0, 'spm-140')]));
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Spider Manifestation: untaps after a mana value 4+ spell', () => {
    let s = scenario({ p0: { battlefield: ['spm-148', G, G, G, G], hand: ['hob-133'] } });
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'spm-148'), ability: 0, color: 'G' });
    s = settle(cast(s, 0, 'hob-133'));
    expect(obj(s, on(s, 0, 'spm-148')).tapped).toBe(false);
  });

  it('Spider-Man Noir: attacking alone adds a counter and surveils', () => {
    let s = scenario({ p0: { battlefield: ['spm-67'], library: [W, W] } });
    s = settle(attackWith(s, [on(s, 0, 'spm-67')]), [[]]);
    expect(obj(s, on(s, 0, 'spm-67')).counters['+1/+1']).toBe(1);
  });

  it('Leyline Invocation and Serpentine Curve: Fractals', () => {
    let s = scenario({ p0: { battlefield: [G, G, G, G, G, G], hand: ['stx-136'] } });
    s = settle(cast(s, 0, 'stx-136'));
    expect(pt(s, on(s, 0, 'token-fractal'))).toEqual([6, 6]);
    s = scenario({ p0: { battlefield: [U, U, U, U], hand: ['stx-52'], graveyard: ['cn2-157'] } });
    s = settle(cast(s, 0, 'stx-52'));
    expect(pt(s, on(s, 0, 'token-fractal'))).toEqual([2, 2]);
  });

  it('Goblin Electromancer: instants and sorceries cost {1} less', () => {
    let s = scenario({ p0: { battlefield: ['tdc-99', U, U, U], hand: ['w17-10'], library: [W, W] } });
    s = settle(cast(s, 0, 'w17-10', { targets: [[{ kind: 'player', id: 0 }]] }));
    expect(s.players[0].hand.length).toBe(2);
  });

  it('Boulderborn Dragon: surveil 1 when attacking', () => {
    let s = scenario({ p0: { battlefield: ['tdm-239'], library: [W] } });
    s = settle(attackWith(s, [on(s, 0, 'tdm-239')]), [(q: { options: number[] }) => q.options]);
    expect(s.players[0].graveyard.length).toBe(1);
  });

  it('Starry-Eyed Skyrider: gives another attacker flying; attacking tokens fly', () => {
    let s = scenario({ p0: { battlefield: ['tdm-25', 'hob-133'] } });
    s = settle(attackWith(s, [on(s, 0, 'tdm-25'), on(s, 0, 'hob-133')]), [pick(find(s, 0, 'battlefield', 'hob-133'))]);
    expect(chars(s, obj(s, on(s, 0, 'hob-133'))).keywords.has('flying')).toBe(true);
  });

  it('Dragonback Lancer: mobilize 1', () => {
    let s = scenario({ p0: { battlefield: ['tdm-9'] } });
    s = settle(attackWith(s, [on(s, 0, 'tdm-9')]));
    expect(count(s, 0, 'token-warrior')).toBe(1);
  });

  it('Flicker of Fate: exile and return', () => {
    let s = scenario({ p0: { battlefield: [W, W, 'hob-130'], hand: ['thb-16'] } });
    const before = on(s, 0, 'hob-130');
    s = settle(cast(s, 0, 'thb-16', { targets: [[tgt(before)]] }));
    expect(on(s, 0, 'hob-130')).not.toBe(before);
  });
});
