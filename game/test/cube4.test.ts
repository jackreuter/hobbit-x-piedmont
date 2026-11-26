// Behaviour tests for the cube cards nobody has drafted yet (part 4).
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chars, obj } from '../src/engine/state';
import type { GameState, Question } from '../src/engine/types';
import { act, fails, find, passUntil, scenario } from './helpers';
import { activate, B, cast, count, defaultAnswer, G, inZone, on, player, pt, R, settle, target, tgt, U, W } from './cardkit';

const attackWith = (s: GameState, ids: number[]) => act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: ids });
const first = (q: { options: number[] }) => [q.options[0]];
const lands = (c: string, n: number) => Array(n).fill(c);
const army = (s: GameState, p: 0 | 1) => obj(s, on(s, p, 'token-army')).counters['+1/+1'];
const murder = (s: GameState, victim: number) => settle(cast(s, 1, 'dsk-110', { targets: [[tgt(victim)]] }));
const theirTurn = (p0: Record<string, string[]>) => scenario({ p0, p1: { battlefield: lands(B, 3), hand: ['dsk-110'] }, active: 1 });
const unblocked = (s: GameState) => settle(passUntil(s, (x) => x.step === 'end' || x.pending?.kind === 'question', 40));

describe('cube cards (part 4)', () => {
  it("Saruman's Trickery counters and amasses", () => {
    let s = scenario({ p0: { battlefield: lands(R, 3), hand: ['thb-133'] }, p1: { battlefield: lands(U, 3), hand: ['ltr-68'] } });
    s = cast(s, 0, 'thb-133', { targets: [[player(1)]] });
    s = act(s, 0, { type: 'pass' });
    s = settle(act(s, 1, { type: 'cast', card: find(s, 1, 'hand', 'ltr-68'), targets: [[tgt(s.stack[0].obj)]] }));
    expect([s.players[1].life, army(s, 1)]).toEqual([20, 1]);
  });

  it('Storm of Saruman has ward 3', () => {
    const s = scenario({ p0: { battlefield: ['ltr-72'] } });
    expect(chars(s, obj(s, on(s, 0, 'ltr-72'))).ward).toBe(3);
  });

  it('Dunland Crebain and Gothmog amass; Gothmog gives tokens deathtouch', () => {
    let s = scenario({ p0: { battlefield: lands(B, 7), hand: ['ltr-82', 'ltr-87'] } });
    s = settle(cast(s, 0, 'ltr-82'));
    s = settle(cast(s, 0, 'ltr-87'));
    expect(army(s, 0)).toBe(3);
    expect(chars(s, obj(s, on(s, 0, 'token-army'))).keywords.has('deathtouch')).toBe(true);
  });

  it('Gorbag: an Orc that hits may be sacrificed for a card', () => {
    let s = scenario({ p0: { battlefield: ['ltr-86'], library: [W] } });
    s = attackWith(s, [on(s, 0, 'ltr-86')]);
    s = settle(passUntil(s, (x) => x.pending?.kind === 'question' || x.step === 'end', 40), [true, 0]);
    expect(count(s, 0, 'ltr-86')).toBe(0);
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Lash of the Balrog: sacrifice, or pay {4} more', () => {
    let s = scenario({ p0: { battlefield: [B, 'hob-130'], hand: ['ltr-92'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'ltr-92', { targets: [[tgt(on(s, 1, 'hob-133'))]], sacrifice: [on(s, 0, 'hob-130')] }));
    expect([count(s, 0, 'hob-130'), count(s, 1, 'hob-133')]).toEqual([0, 0]);
    let t = scenario({ p0: { battlefield: lands(B, 5), hand: ['ltr-92'] }, p1: { battlefield: ['hob-133'] } });
    t = settle(cast(t, 0, 'ltr-92', { alt: 'paying {4} instead of sacrificing', targets: [[tgt(on(t, 1, 'hob-133'))]] }));
    expect(count(t, 1, 'hob-133')).toBe(0);
  });

  it('March from the Black Gate amasses on entering and when the Army attacks', () => {
    let s = scenario({ p0: { battlefield: lands(B, 2), hand: ['ltr-94'] } });
    s = settle(cast(s, 0, 'ltr-94'));
    expect(army(s, 0)).toBe(1);
    obj(s, on(s, 0, 'token-army')).controlSince = 0;
    s = settle(attackWith(s, [on(s, 0, 'token-army')]));
    expect(army(s, 0)).toBe(2);
  });

  it('Mirkwood Bats drain when you create or sacrifice tokens', () => {
    let s = scenario({ p0: { battlefield: ['ltr-95', ...lands(B, 2)], hand: ['ltr-94'] } });
    s = settle(cast(s, 0, 'ltr-94'));
    expect(s.players[1].life).toBe(19);
  });

  it('Morgul-Knife Wound: -3/-0; exile at upkeep unless 2 life is paid', () => {
    let s = scenario({ p0: { battlefield: lands(B, 2), hand: ['ltr-98'] }, p1: { battlefield: ['ltr-121'] } });
    s = settle(cast(s, 0, 'ltr-98', { targets: [[tgt(on(s, 1, 'ltr-121'))]] }));
    expect(pt(s, on(s, 1, 'ltr-121'))[0]).toBe(2);
    s = settle(passUntil(s, (x) => x.pending?.kind === 'question', 60, true), [false]);
    expect(inZone(s, 1, 'exile', 'ltr-121')).toBe(true);
  });

  it('Nasty End draws two (three for a legend)', () => {
    let s = scenario({ p0: { battlefield: [...lands(B, 2), 'ltr-121'], hand: ['ltr-99'], library: [W, W, W] } });
    s = settle(cast(s, 0, 'ltr-99', { sacrifice: [on(s, 0, 'ltr-121')] }));
    expect(s.players[0].hand.length).toBe(3);
  });

  it('Infectious Horror drains 2 when it attacks', () => {
    let s = scenario({ p0: { battlefield: ['m19-101'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(attackWith(s, [on(s, 0, 'm19-101')]));
    expect(s.players[1].life).toBe(18);
  });

  it('Track Down draws when the top is a land or creature', () => {
    let s = scenario({ p0: { battlefield: lands(G, 2), hand: ['m21-211'], library: [W, W, W] } });
    s = settle(cast(s, 0, 'm21-211'));
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Swiftfoot Boots: hexproof and haste', () => {
    const s = scenario({ p0: { battlefield: ['mbc-77', 'hob-130'] } });
    obj(s, on(s, 0, 'mbc-77')).attachedTo = on(s, 0, 'hob-130');
    const c = chars(s, obj(s, on(s, 0, 'hob-130')));
    expect([c.keywords.has('hexproof'), c.keywords.has('haste')]).toEqual([true, true]);
  });

  it('Fertilid: enters with two counters; removes one to ramp', () => {
    let s = scenario({ p0: { battlefield: lands(G, 5), hand: ['moc-296'], library: [G] } });
    s = settle(cast(s, 0, 'moc-296'));
    expect(pt(s, on(s, 0, 'moc-296'))).toEqual([2, 2]);
    s = settle(activate(s, 0, 'moc-296', 0, { targets: [[player(0)]] }), [first]);
    expect(s.battlefield.filter((id) => obj(s, id).def === G).length).toBe(6);
    expect(pt(s, on(s, 0, 'moc-296'))).toEqual([1, 1]);
  });

  it('Tri-lands and Foot Headquarters enter tapped; Headquarters gains 1', () => {
    for (const key of ['msc-237', 'trc-513', 'trc-543']) {
      let s = scenario({ p0: { hand: [key] } });
      s = act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', key) });
      expect(obj(s, on(s, 0, key)).tapped).toBe(true);
    }
    let s = scenario({ p0: { hand: ['tmt-185'] } });
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', 'tmt-185') }));
    expect([obj(s, on(s, 0, 'tmt-185')).tapped, s.players[0].life]).toEqual([true, 21]);
  });

  it('Common Crook, Runewing and Doomed Dissenter leave value when they die', () => {
    let s = theirTurn({ battlefield: ['msc-792'] });
    s = murder(s, on(s, 0, 'msc-792'));
    expect(count(s, 0, 'token-treasure')).toBe(1);
    let r = theirTurn({ battlefield: ['rtr-48'], library: [W] });
    r = murder(r, on(r, 0, 'rtr-48'));
    expect(r.players[0].hand.length).toBe(1);
    let d = theirTurn({ battlefield: ['vow-106'] });
    d = murder(d, on(d, 0, 'vow-106'));
    expect(count(d, 0, 'token-zombie')).toBe(1);
  });

  it('Mob Lookout connives', () => {
    let s = scenario({ p0: { battlefield: [U, B, 'hob-130'], hand: ['msc-821'], library: ['hob-133'] } });
    s = settle(cast(s, 0, 'msc-821'), [target(on(s, 0, 'hob-130')), first]);
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(1);
  });

  it('H.E.R.B.I.E. draws and drops a land tapped', () => {
    let s = scenario({ p0: { battlefield: lands(W, 4), hand: ['msh-247'], library: [G] } });
    s = settle(cast(s, 0, 'msh-247'), [first]);
    expect(obj(s, on(s, 0, G)).tapped).toBe(true);
  });

  it('Shorikai: loot two and make a Pilot', () => {
    let s = scenario({ p0: { battlefield: ['nec-4', W], library: [W, W] } });
    s = settle(activate(s, 0, 'nec-4', 0), [first]);
    expect([s.players[0].hand.length, count(s, 0, 'token-pilot')]).toEqual([1, 1]);
  });

  it('Invigorating Hot Spring moves counters and hastes modified creatures', () => {
    let s = scenario({ p0: { battlefield: ['neo-223', 'hob-130'] } });
    obj(s, on(s, 0, 'neo-223')).counters['+1/+1'] = 4;
    obj(s, on(s, 0, 'hob-130')).controlSince = s.turn;
    s = settle(activate(s, 0, 'neo-223', 0, { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(1);
    expect(chars(s, obj(s, on(s, 0, 'hob-130'))).keywords.has('haste')).toBe(true);
    expect(fails(s, 0, { type: 'activate', source: on(s, 0, 'neo-223'), ability: 0, targets: [[tgt(on(s, 0, 'hob-130'))]] })).toBeTruthy();
  });

  it('Naomi makes a Samurai with an artifact and an enchantment', () => {
    let s = scenario({ p0: { battlefield: [...lands(W, 3), ...lands(B, 2), 'woe-249', 'ltr-94'], hand: ['neo-229'] } });
    s = settle(cast(s, 0, 'neo-229'));
    expect(count(s, 0, 'token-samurai')).toBe(1);
  });

  it('Towashi Guide-Bot: counter; draw cheaper per modified creature', () => {
    let s = scenario({ p0: { battlefield: [...lands(W, 7), 'hob-130'], hand: ['neo-262'], library: [W] } });
    s = settle(cast(s, 0, 'neo-262'), [target(on(s, 0, 'hob-130'))]);
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(1);
    obj(s, on(s, 0, 'neo-262')).controlSince = 0;
    s = settle(activate(s, 0, 'neo-262', 0));
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Smash to Smithereens destroys an artifact and burns its controller', () => {
    let s = scenario({ p0: { battlefield: lands(R, 2), hand: ['ori-163'] }, p1: { battlefield: ['woe-249'] } });
    s = settle(cast(s, 0, 'ori-163', { targets: [[tgt(on(s, 1, 'woe-249'))]] }));
    expect([count(s, 1, 'woe-249'), s.players[1].life]).toEqual([0, 17]);
  });

  it('Baleful Strix draws', () => {
    let s = scenario({ p0: { battlefield: [U, B], hand: ['otc-215'], library: [W] } });
    s = settle(cast(s, 0, 'otc-215'));
    expect(s.players[0].hand.length).toBe(1);
  });

  it("Coursers' Accord: a Centaur, then populate", () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 3), ...lands(W, 3)], hand: ['rtr-154'] } });
    s = settle(cast(s, 0, 'rtr-154'), [first]);
    expect(count(s, 0, 'token-centaur')).toBe(2);
  });

  it("Heroes' Reunion gains 7", () => {
    let s = scenario({ p0: { battlefield: [G, W], hand: ['rtr-168'] } });
    s = settle(cast(s, 0, 'rtr-168', { targets: [[player(0)]] }));
    expect(s.players[0].life).toBe(27);
  });

  it("Inaction Injunction detains: it can't attack on its controller's next turn", () => {
    let s = scenario({ p0: { battlefield: lands(U, 2), hand: ['rtr-41'], library: [W] }, p1: { battlefield: ['hob-133'], library: [B, B] } });
    s = settle(cast(s, 0, 'rtr-41', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    expect(s.players[0].hand.length).toBe(1);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers' && x.active === 1, 80, true);
    expect(fails(s, 1, { type: 'attack', attackers: [on(s, 1, 'hob-133')] })).toBeTruthy();
  });

  it('Izzet Charm: 2 damage, or loot two', () => {
    let s = scenario({ p0: { battlefield: [U, R], hand: ['rvr-190'] }, p1: { battlefield: ['hob-18'] } });
    s = settle(cast(s, 0, 'rvr-190', { mode: 1, targets: [[tgt(on(s, 1, 'hob-18'))]] }));
    expect(count(s, 1, 'hob-18')).toBe(0);
  });

  it('Kami of Whispered Hopes adds a counter and taps for its power', () => {
    let s = scenario({ p0: { battlefield: ['soc-273', ...lands(W, 3), 'hob-130'], hand: ['ltr-104'] } });
    s = scenario({ p0: { battlefield: ['soc-273', ...lands(B, 2), 'hob-130'], hand: ['ltr-104'] } });
    s = settle(cast(s, 0, 'ltr-104', { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(army(s, 0)).toBe(2);
    obj(s, on(s, 0, 'soc-273')).counters['+1/+1'] = 1;
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'soc-273'), ability: 0, color: 'G' });
    expect(s.players[0].manaPool.G).toBe(2);
  });

  it('Containment Construct lets you play a discarded card', () => {
    let s = scenario({ p0: { battlefield: ['soc-344', ...lands(U, 2), R], hand: ['rvr-190', 'hob-130'], library: [W, W] } });
    s = settle(cast(s, 0, 'rvr-190', { mode: 2 }));
    expect(s.mayPlay.length).toBeGreaterThan(0);
  });

  it('Silver Sable: counter on entering; lifelink to a modified attacker', () => {
    let s = scenario({ p0: { battlefield: [...lands(W, 3), 'hob-130'], hand: ['spm-13'] } });
    s = settle(cast(s, 0, 'spm-13'), [target(on(s, 0, 'hob-130'))]);
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(1);
  });

  it('Spider-Girl flies on your turn and leaves a Citizen', () => {
    let s = theirTurn({ battlefield: ['spm-149'] });
    expect(chars(s, obj(s, on(s, 0, 'spm-149'))).keywords.has('flying')).toBe(false);
    s = murder(s, on(s, 0, 'spm-149'));
    expect(count(s, 0, 'token-citizen')).toBe(1);
  });

  it('Living Brain animates an artifact at combat', () => {
    let s = scenario({ p0: { battlefield: ['spm-167', 'woe-249'] } });
    s = settle(passUntil(s, (x) => x.step === 'beginCombat'), [target(on(s, 0, 'woe-249'))]);
    expect(pt(s, on(s, 0, 'woe-249'))).toEqual([3, 3]);
    expect(chars(s, obj(s, on(s, 0, 'woe-249'))).types).toContain('Creature');
  });

  it('Spider-Byte bounces a nonland permanent', () => {
    let s = scenario({ p0: { battlefield: lands(U, 3), hand: ['spm-44'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'spm-44'), [target(on(s, 1, 'hob-133'))]);
    expect(inZone(s, 1, 'hand', 'hob-133')).toBe(true);
  });

  it('Shocker deals 2 to a creature and 2 to its controller', () => {
    let s = scenario({ p0: { battlefield: lands(R, 6), hand: ['spm-89'] }, p1: { battlefield: ['hob-18'] } });
    s = settle(cast(s, 0, 'spm-89'), [target(on(s, 1, 'hob-18'))]);
    expect([count(s, 1, 'hob-18'), s.players[1].life]).toEqual([0, 18]);
    expect(chars(s, obj(s, on(s, 0, 'spm-89'))).keywords.has('first strike')).toBe(true);
  });

  it('Novice Dissector sacrifices another creature for a counter', () => {
    let s = scenario({ p0: { battlefield: ['stx-79', 'hob-130', W] } });
    s = settle(activate(s, 0, 'stx-79', 0, { sacrifice: [on(s, 0, 'hob-130')], targets: [[tgt(on(s, 0, 'stx-79'))]] }));
    expect(obj(s, on(s, 0, 'stx-79')).counters['+1/+1']).toBe(1);
  });

  it('Wall of Roots makes {G} with a -0/-1 counter once a turn', () => {
    let s = scenario({ p0: { battlefield: ['tdc-278'] } });
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'tdc-278'), ability: 0 });
    expect(s.players[0].manaPool.G).toBe(1);
    expect(pt(s, on(s, 0, 'tdc-278'))).toEqual([0, 4]);
    expect(fails(s, 0, { type: 'activate', source: on(s, 0, 'tdc-278'), ability: 0 })).toBeTruthy();
  });

  it('Hardened Tactician sacrifices a token to draw', () => {
    let s = scenario({ p0: { battlefield: ['tdm-191', W, 'token-food'], library: [W] } });
    obj(s, on(s, 0, 'token-food')).token = true;
    s = settle(activate(s, 0, 'tdm-191', 0, { sacrifice: [on(s, 0, 'token-food')] }));
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Whirlwing Stormbrood: Dynamic Soar puts three counters', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 3), 'hob-130'], hand: ['tdm-234'] } });
    s = settle(cast(s, 0, 'tdm-234', { adventure: true, targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(3);
  });

  it("Lampad of Death's Vigil drains 1 per sacrifice", () => {
    let s = scenario({ p0: { battlefield: ['thb-103', 'hob-130', W] } });
    s = settle(activate(s, 0, 'thb-103', 0, { sacrifice: [on(s, 0, 'hob-130')] }));
    expect([s.players[0].life, s.players[1].life]).toEqual([21, 19]);
  });

  it('Relentless Pursuit keeps a creature and a land', () => {
    let s = scenario({ p0: { battlefield: lands(G, 3), hand: ['thb-195'], library: ['hob-130', G, 'thb-133', W] } });
    s = settle(cast(s, 0, 'thb-195'), [(q: { options: number[] }) => q.options.slice(0, 1), (q: { options: number[] }) => q.options.slice(0, 1)]);
    expect(s.players[0].hand.length).toBe(2);
    expect(s.players[0].graveyard.length).toBe(3);
  });

  it('The Cave of Two Lovers chapter I makes two Allies', () => {
    let s = scenario({ p0: { battlefield: lands(R, 4), hand: ['tla-126'] } });
    s = settle(cast(s, 0, 'tla-126'));
    expect(count(s, 0, 'token-ally')).toBe(2);
  });

  it('The Earth King: a 4/4 Bear; big attackers ramp', () => {
    let s = scenario({ p0: { battlefield: lands(G, 4), hand: ['tla-172'], library: [G, G] } });
    s = settle(cast(s, 0, 'tla-172'));
    obj(s, on(s, 0, 'token-bear4')).controlSince = 0;
    s = settle(attackWith(s, [on(s, 0, 'token-bear4')]), [(q: { options: number[] }) => q.options.slice(0, 1)]);
    expect(s.battlefield.filter((id) => obj(s, id).def === G).length).toBe(5);
  });

  it('Sandbender Scavengers grow on sacrifices', () => {
    let s = scenario({ p0: { battlefield: ['tla-239', 'thb-103', 'hob-130', W] } });
    s = settle(activate(s, 0, 'thb-103', 0, { sacrifice: [on(s, 0, 'hob-130')] }));
    expect(obj(s, on(s, 0, 'tla-239')).counters['+1/+1']).toBe(1);
  });

  it('Frog Butler taps for any color and buys reach', () => {
    let s = scenario({ p0: { battlefield: ['tmt-114', W, W] } });
    s = settle(activate(s, 0, 'tmt-114', 1));
    expect(chars(s, obj(s, on(s, 0, 'tmt-114'))).keywords.has('reach')).toBe(true);
  });

  it('Michelangelo makes Mutagens; Baxter makes a Robot', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 4), ...lands(U, 3), ...lands(R, 2)], hand: ['tmt-120', 'tmt-139'] } });
    s = settle(cast(s, 0, 'tmt-120'));
    s = settle(cast(s, 0, 'tmt-139'));
    expect([count(s, 0, 'token-mutagen'), count(s, 0, 'token-robot')]).toEqual([1, 1]);
  });

  it('Karai returns a creature card when she connects', () => {
    let s = scenario({ p0: { battlefield: ['tmt-151'], graveyard: ['hob-130'] } });
    s = attackWith(s, [on(s, 0, 'tmt-151')]);
    s = unblocked(s);
    expect(inZone(s, 0, 'hand', 'hob-130')).toBe(true);
  });

  it('Leonardo buys first strike', () => {
    let s = scenario({ p0: { battlefield: ['tmt-16', W, W] } });
    s = settle(activate(s, 0, 'tmt-16', 0));
    expect(chars(s, obj(s, on(s, 0, 'tmt-16'))).keywords.has('first strike')).toBe(true);
  });

  it('Anchovy & Banana Pizza destroys a creature, then is Food', () => {
    let s = scenario({ p0: { battlefield: lands(B, 6), hand: ['tmt-57'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'tmt-57'), [target(on(s, 1, 'hob-133'))]);
    expect(count(s, 1, 'hob-133')).toBe(0);
    obj(s, on(s, 0, 'tmt-57')).controlSince = 0;
    s = settle(activate(s, 0, 'tmt-57', 0));
    expect(s.players[0].life).toBe(23);
  });

  it('Shredder gives another creature deathtouch', () => {
    let s = scenario({ p0: { battlefield: [...lands(B, 5), 'hob-130'], hand: ['tmt-74'] } });
    s = settle(cast(s, 0, 'tmt-74'), [target(on(s, 0, 'hob-130'))]);
    expect(chars(s, obj(s, on(s, 0, 'hob-130'))).keywords.has('deathtouch')).toBe(true);
  });

  it('Quest for the Goblin Lord counts Goblins; five gives +2/+0', () => {
    let s = scenario({ p0: { battlefield: ['wwk-86', ...lands(R, 5)], hand: ['jmp-329'] } });
    s = settle(cast(s, 0, 'jmp-329'), [true, true, true, true]);
    expect(obj(s, on(s, 0, 'wwk-86')).counters.quest).toBe(4);
    obj(s, on(s, 0, 'wwk-86')).counters.quest = 5;
    expect(pt(s, on(s, 0, 'token-goblin'))[0]).toBe(3);
  });
});
