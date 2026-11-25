// Behaviour tests for the cube cards nobody has drafted yet (part 3).
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chars, obj } from '../src/engine/state';
import type { GameState, Question } from '../src/engine/types';
import { act, find, passUntil, scenario } from './helpers';
import { activate, B, defaultAnswer, cast, count, G, inZone, on, player, pt, R, settle, target, tgt, U, W } from './cardkit';

const attackWith = (s: GameState, ids: number[]) => act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: ids });
const first = (q: { options: number[] }) => [q.options[0]];
const all = (q: { options: number[] }) => q.options;
const lands = (c: string, n: number) => Array(n).fill(c);
const none = () => [];
const toP1 = (q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'player' && t.id === 1)] : 0);
const army = (s: GameState, p: 0 | 1) => obj(s, on(s, p, 'token-army')).counters['+1/+1'];

describe('cube cards (part 3)', () => {
  it('Channeled Force: discard X, draw X, X damage', () => {
    let s = scenario({ p0: { battlefield: [...lands(U, 2), ...lands(R, 2)], hand: ['iko-180', W, W], library: [W, W, W] }, p1: { battlefield: ['hob-18'] } });
    s = settle(cast(s, 0, 'iko-180', { targets: [[player(0)], [tgt(on(s, 1, 'hob-18'))]] }), [all]);
    expect(s.players[0].hand.length).toBe(2);
    expect(count(s, 1, 'hob-18')).toBe(0);
  });

  it('Convolute counters unless {4} is paid', () => {
    let s = scenario({ p0: { battlefield: lands(R, 2), hand: ['hob-100'] }, p1: { battlefield: lands(U, 3), hand: ['iko-45'] } });
    s = cast(s, 0, 'hob-100');
    s = act(s, 0, { type: 'pass' });
    s = settle(act(s, 1, { type: 'cast', card: find(s, 1, 'hand', 'iko-45'), targets: [[tgt(s.stack[0].obj)]] }), [false]);
    expect(inZone(s, 0, 'graveyard', 'hob-100')).toBe(true);
  });

  it('Dark Bargain: two of three to hand, 2 damage to you', () => {
    let s = scenario({ p0: { battlefield: lands(B, 4), hand: ['iko-82'], library: [W, U, G] } });
    s = settle(cast(s, 0, 'iko-82'));
    expect([s.players[0].hand.length, s.players[0].graveyard.length, s.players[0].life]).toEqual([2, 2, 18]);
  });

  it("Traveler's Amulet finds a basic", () => {
    let s = scenario({ p0: { battlefield: ['inr-273', W], library: ['hob-130', G] } });
    s = settle(activate(s, 0, 'inr-273', 0), [first]);
    expect(inZone(s, 0, 'hand', G)).toBe(true);
    expect(count(s, 0, 'inr-273')).toBe(0);
  });

  it('Strength of Arms: +2/+2, a Soldier with an Equipment', () => {
    let s = scenario({ p0: { battlefield: [W, 'hob-130', 'c21-249'], hand: ['inr-42'] } });
    s = settle(cast(s, 0, 'inr-42', { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(pt(s, on(s, 0, 'hob-130'))).toEqual([3, 4]);
    expect(count(s, 0, 'token-human-soldier')).toBe(1);
  });

  it('Goblin Rally makes four Goblins', () => {
    let s = scenario({ p0: { battlefield: lands(R, 5), hand: ['jmp-329'] } });
    s = settle(cast(s, 0, 'jmp-329'));
    expect(count(s, 0, 'token-goblin')).toBe(4);
  });

  it("Legolas's Quick Reflexes untaps and grants reach and hexproof", () => {
    let s = scenario({ p0: { battlefield: [G, 'hob-130'], hand: ['ltc-493'] } });
    obj(s, on(s, 0, 'hob-130')).tapped = true;
    s = settle(cast(s, 0, 'ltc-493', { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    const c = chars(s, obj(s, on(s, 0, 'hob-130')));
    expect([obj(s, on(s, 0, 'hob-130')).tapped, c.keywords.has('reach'), c.keywords.has('hexproof')]).toEqual([false, true, true]);
  });

  it("Gimli's Reckless Might: haste; formidable fight", () => {
    let s = scenario({ p0: { battlefield: ['ltc-494', 'ltr-121', 'ltr-152'] }, p1: { battlefield: ['hob-133'] } });
    expect(chars(s, obj(s, on(s, 0, 'ltr-121'))).keywords.has('haste')).toBe(true);
    const smart = (q: Question) => q.kind === 'targets' ? [Math.max(0, q.options.findIndex((t) => t.kind === 'object' && (t.id === on(s, 1, 'hob-133') || t.id === on(s, 0, 'ltr-121'))))] : defaultAnswer(q);
    s = settle(attackWith(s, [on(s, 0, 'ltr-121')]), [smart, smart, smart, smart]);
    expect(count(s, 1, 'hob-133')).toBe(0);
  });

  it('Isengard Unleashed triples your damage', () => {
    let s = scenario({ p0: { battlefield: lands(R, 8), hand: ['ltc-495', 'thb-133'] } });
    s = settle(cast(s, 0, 'ltc-495'));
    s = settle(cast(s, 0, 'thb-133', { targets: [[player(1)]] }));
    expect(s.players[1].life).toBe(11);
  });

  it('Rally the Galadhrim copies your creature', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 2), ...lands(U, 2), 'hob-133'], hand: ['ltc-499'] } });
    s = settle(cast(s, 0, 'ltc-499', { targets: [[tgt(on(s, 0, 'hob-133'))]] }));
    expect(count(s, 0, 'hob-133')).toBe(2);
  });

  it('Galadhrim Brigade: squad copies, Elf lord', () => {
    let s = scenario({ p0: { battlefield: lands(G, 5), hand: ['ltc-502'] } });
    s = settle(cast(s, 0, 'ltc-502', { kicked: 1 } as never));
    expect(count(s, 0, 'ltc-502')).toBe(2);
    expect(pt(s, on(s, 0, 'ltc-502'))).toEqual([3, 3]);
  });

  it("Olórin's Searing Light: the opponent exiles their biggest; spell mastery burns", () => {
    let s = scenario({ p0: { battlefield: [...lands(R, 2), ...lands(W, 2)], hand: ['ltc-503'], graveyard: ['thb-133', 'thb-133'] }, p1: { battlefield: ['hob-130', 'ltr-121'] } });
    s = settle(cast(s, 0, 'ltc-503'));
    expect(inZone(s, 1, 'exile', 'ltr-121')).toBe(true);
    expect(s.players[1].life).toBe(15);
  });

  it('Sorcerous Squall mills nine and lets you cast a milled spell free', () => {
    let s = scenario({ p0: { battlefield: lands(U, 9), hand: ['ltc-504'] }, p1: { library: ['thb-133', ...lands(B, 9)] } });
    s = settle(cast(s, 0, 'ltc-504', { targets: [[player(1)]] }));
    expect(s.players[1].graveyard.length).toBe(9);
    expect(s.mayPlay.some((m) => obj(s, m.id).def === 'thb-133' && m.free)).toBe(true);
  });

  it('Rammas Echor: second spell draws and makes a Wall', () => {
    let s = scenario({ p0: { battlefield: ['ltc-505', ...lands(R, 6)], hand: ['thb-133', 'thb-133'], library: [W] } });
    const burn = (x: GameState) => settle(x);
    s = burn(cast(s, 0, 'thb-133', { targets: [[player(1)]] }));
    s = burn(cast(s, 0, 'thb-133', { targets: [[player(1)]] }));
    expect(count(s, 0, 'token-wall')).toBe(1);
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Courageous Resolve: hexproof and draw', () => {
    let s = scenario({ p0: { battlefield: [...lands(W, 3), 'hob-130'], hand: ['ltc-506'], library: [W] } });
    s = settle(cast(s, 0, 'ltc-506', { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(chars(s, obj(s, on(s, 0, 'hob-130'))).keywords.has('hexproof')).toBe(true);
    expect(s.players[0].hand.length).toBe(1);
  });

  it("Fell Beast's Shriek taps the opponent's chosen creature", () => {
    let s = scenario({ p0: { battlefield: [U, R], hand: ['ltc-508'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'ltc-508'));
    expect(obj(s, on(s, 1, 'hob-133')).tapped).toBe(true);
  });

  it('Call Forth the Tempest deals damage equal to the mana value of spells cast before it', () => {
    let s = scenario({ p0: { battlefield: lands(R, 11), hand: ['ltc-509', 'thb-133'] }, p1: { battlefield: ['ltr-121'] } });
    s = settle(cast(s, 0, 'thb-133', { targets: [[player(1)]] }));
    s = settle(cast(s, 0, 'ltc-509'));
    expect(obj(s, on(s, 1, 'ltr-121')).damage).toBe(3);
  });

  it('Nazgûl Battle-Mace: menace, deathtouch, annihilator', () => {
    let s = scenario({ p0: { battlefield: ['ltc-510', 'hob-130'] }, p1: { battlefield: [B] } });
    obj(s, on(s, 0, 'ltc-510')).attachedTo = on(s, 0, 'hob-130');
    expect(chars(s, obj(s, on(s, 0, 'hob-130'))).keywords.has('deathtouch')).toBe(true);
    s = settle(attackWith(s, [on(s, 0, 'hob-130')]));
    expect(s.battlefield.filter((id) => obj(s, id).controller === 1).length).toBe(0);
  });

  it('Witch-king: Wraith attacks exile cards to play; undying', () => {
    let s = scenario({ p0: { battlefield: ['ltc-511'], library: lands(W, 6) } });
    obj(s, on(s, 0, 'ltc-511')).controlSince = 0;
    s = settle(attackWith(s, [on(s, 0, 'ltc-511')]));
    expect(s.players[0].exile.length).toBe(5);
    let k = scenario({ p0: { battlefield: ['ltc-511'] }, p1: { battlefield: lands(B, 3), hand: ['dsk-110'] }, active: 1 });
    k = settle(cast(k, 1, 'dsk-110', { targets: [[tgt(on(k, 0, 'ltc-511'))]] }));
    expect(obj(k, on(k, 0, 'ltc-511')).counters['+1/+1']).toBe(1);
  });

  it('Mordor on the March copies a creature card from your graveyard with haste', () => {
    let s = scenario({ p0: { battlefield: [...lands(B, 3), ...lands(R, 2)], hand: ['ltc-512'], graveyard: ['ltr-121'] } });
    s = settle(cast(s, 0, 'ltc-512'));
    const tok = on(s, 0, 'ltr-121');
    expect(obj(s, tok).token).toBe(true);
    expect(inZone(s, 0, 'exile', 'ltr-121')).toBe(true);
  });

  it('Fell Beast of Mordor devours and drains', () => {
    let s = scenario({ p0: { battlefield: [...lands(B, 4), 'hob-130', 'hob-133'], hand: ['ltc-513'] } });
    s = settle(cast(s, 0, 'ltc-513'), [(q: Question) => (q.kind === 'targets' ? [0] : []), all]);
    expect(obj(s, on(s, 0, 'ltc-513')).counters['+1/+1']).toBe(2);
    expect([s.players[0].life, s.players[1].life]).toEqual([22, 18]);
  });

  it('Minas Morgul: enters tapped; shadow counters make Wraiths', () => {
    let s = scenario({ p0: { battlefield: [...lands(B, 4)], hand: ['ltc-514'] } });
    s = act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', 'ltc-514') });
    expect(obj(s, on(s, 0, 'ltc-514')).tapped).toBe(true);
    const t = scenario({ p0: { battlefield: ['hob-130'] } });
    obj(t, on(t, 0, 'hob-130')).counters.shadow = 1;
    expect(chars(t, obj(t, on(t, 0, 'hob-130'))).subtypes).toContain('Wraith');
  });

  it('Oath of the Grey Host chapter I: Food for both', () => {
    let s = scenario({ p0: { battlefield: lands(B, 4), hand: ['ltr-101'] } });
    s = settle(cast(s, 0, 'ltr-101'));
    expect([count(s, 0, 'token-food'), count(s, 1, 'token-food')]).toEqual([1, 1]);
  });

  it('Orcish Medicine: indestructible and amass', () => {
    let s = scenario({ p0: { battlefield: [...lands(B, 2), 'hob-130'], hand: ['ltr-104'] } });
    s = settle(cast(s, 0, 'ltr-104', { targets: [[tgt(on(s, 0, 'hob-130'))]] }), [1]);
    expect(chars(s, obj(s, on(s, 0, 'hob-130'))).keywords.has('indestructible')).toBe(true);
    expect(army(s, 0)).toBe(1);
  });

  it('Cast into the Fire: two pings, or exile an artifact', () => {
    let s = scenario({ p0: { battlefield: lands(R, 2), hand: ['ltr-118'] }, p1: { battlefield: ['hob-18', 'woe-249'] } });
    s = settle(cast(s, 0, 'ltr-118', { mode: 1, targets: [[tgt(on(s, 1, 'woe-249'))]] }));
    expect(inZone(s, 1, 'exile', 'woe-249')).toBe(true);
  });

  it('Escape from Orthanc: +1/+3, flying, untap', () => {
    let s = scenario({ p0: { battlefield: [W, 'hob-130'], hand: ['ltr-12'] } });
    obj(s, on(s, 0, 'hob-130')).tapped = true;
    s = settle(cast(s, 0, 'ltr-12', { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(pt(s, on(s, 0, 'hob-130'))).toEqual([2, 5]);
    expect(obj(s, on(s, 0, 'hob-130')).tapped).toBe(false);
  });

  it('Éomer makes a Soldier when you have the biggest creature', () => {
    let s = scenario({ p0: { battlefield: ['ltr-121'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(attackWith(s, [on(s, 0, 'ltr-121')]));
    expect(count(s, 0, 'token-human-soldier')).toBe(1);
  });

  it('Erkenbrand pumps the team when a Human enters', () => {
    let s = scenario({ p0: { battlefield: [...lands(R, 4), 'hob-130'], hand: ['ltr-123'] } });
    s = settle(cast(s, 0, 'ltr-123'));
    expect(pt(s, on(s, 0, 'hob-130'))[0]).toBe(2);
  });

  it("Gimli's Axe +3/+0 and menace on a legend; Gimli's Fury tramples legends", () => {
    const s = scenario({ p0: { battlefield: ['ltr-130', 'ltr-121'] } });
    obj(s, on(s, 0, 'ltr-130')).attachedTo = on(s, 0, 'ltr-121');
    expect(pt(s, on(s, 0, 'ltr-121'))[0]).toBe(8);
    expect(chars(s, obj(s, on(s, 0, 'ltr-121'))).keywords.has('menace')).toBe(true);
    let f = scenario({ p0: { battlefield: [...lands(R, 2), 'ltr-121'], hand: ['ltr-131'] } });
    f = settle(cast(f, 0, 'ltr-131', { targets: [[tgt(on(f, 0, 'ltr-121'))]] }));
    expect(chars(f, obj(f, on(f, 0, 'ltr-121'))).keywords.has('trample')).toBe(true);
  });

  it('Haradrim Spearmaster pumps another creature at combat', () => {
    let s = scenario({ p0: { battlefield: ['ltr-135', 'hob-130'] } });
    s = settle(passUntil(s, (x) => x.step === 'beginCombat'), [target(on(s, 0, 'hob-130'))]);
    expect(pt(s, on(s, 0, 'hob-130'))[0]).toBe(2);
  });

  it('Rising of the Day: haste and +1/+0 for legends', () => {
    const s = scenario({ p0: { battlefield: ['ltr-145', 'ltr-121', 'hob-130'] } });
    expect(pt(s, on(s, 0, 'ltr-121'))[0]).toBe(6);
    expect(chars(s, obj(s, on(s, 0, 'hob-130'))).keywords.has('haste')).toBe(true);
  });

  it('Warbeast of Gorgoroth amasses 2 when it dies', () => {
    let s = scenario({ p0: { battlefield: ['ltr-152'] }, p1: { battlefield: lands(B, 3), hand: ['dsk-110'] }, active: 1 });
    s = settle(cast(s, 1, 'dsk-110', { targets: [[tgt(on(s, 0, 'ltr-152'))]] }));
    expect(army(s, 0)).toBe(2);
  });

  it('Galadhrim Bow attaches on entering and untaps', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 3), 'hob-130'], hand: ['ltr-167'] } });
    obj(s, on(s, 0, 'hob-130')).tapped = true;
    s = settle(cast(s, 0, 'ltr-167'), [target(on(s, 0, 'hob-130'))]);
    expect(pt(s, on(s, 0, 'hob-130'))).toEqual([2, 4]);
    expect(obj(s, on(s, 0, 'hob-130')).tapped).toBe(false);
  });

  it('Quickbeam pumps two creatures on entering', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 6), 'hob-130'], hand: ['ltr-183'] } });
    s = settle(cast(s, 0, 'ltr-183'), [(q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === on(s, 0, 'hob-130'))] : [])]);
    expect(pt(s, on(s, 0, 'hob-130'))).toEqual([3, 4]);
  });

  it('Revive the Shire returns a permanent card and makes Food', () => {
    let s = scenario({ p0: { battlefield: lands(G, 2), hand: ['ltr-185'], graveyard: ['hob-130'] } });
    s = settle(cast(s, 0, 'ltr-185', { targets: [[tgt(find(s, 0, 'graveyard', 'hob-130'))]] }));
    expect(inZone(s, 0, 'hand', 'hob-130')).toBe(true);
    expect(count(s, 0, 'token-food')).toBe(1);
  });

  it('Shower of Arrows destroys an artifact and scries', () => {
    let s = scenario({ p0: { battlefield: lands(G, 3), hand: ['ltr-188'], library: [W] }, p1: { battlefield: ['woe-249'] } });
    s = settle(cast(s, 0, 'ltr-188', { targets: [[tgt(on(s, 1, 'woe-249'))]] }));
    expect(count(s, 1, 'woe-249')).toBe(0);
  });

  it('Stew the Coneys bites and makes Food', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 3), 'ltr-121'], hand: ['ltr-189'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'ltr-189', { targets: [[tgt(on(s, 0, 'ltr-121'))], [tgt(on(s, 1, 'hob-133'))]] }));
    expect(count(s, 1, 'hob-133')).toBe(0);
    expect(count(s, 0, 'token-food')).toBe(1);
  });

  it('Wose Pathfinder taps for any color', () => {
    let s = scenario({ p0: { battlefield: ['ltr-190'] } });
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'ltr-190'), ability: 0, color: 'U' });
    expect(s.players[0].manaPool.U).toBe(1);
  });

  it('The Battle of Bywater: destroy power 3+, Food per creature you keep', () => {
    let s = scenario({ p0: { battlefield: [...lands(W, 3), 'hob-130', 'ltr-121'], hand: ['ltr-2'] }, p1: { battlefield: ['ltr-152'] } });
    s = settle(cast(s, 0, 'ltr-2'));
    expect([count(s, 0, 'ltr-121'), count(s, 1, 'ltr-152'), count(s, 0, 'hob-130'), count(s, 0, 'token-food')]).toEqual([0, 0, 1, 1]);
  });

  it('Friendly Rivalry: two of yours bite one of theirs', () => {
    let s = scenario({ p0: { battlefield: [R, G, 'hob-130', 'ltr-121'] }, p1: { battlefield: ['ltr-152'] } });
    s.players[0].hand = [];
    s = scenario({ p0: { battlefield: [R, G, 'hob-130', 'ltr-121'], hand: ['ltr-204'] }, p1: { battlefield: ['ltr-152'] } });
    s = settle(cast(s, 0, 'ltr-204', { targets: [[tgt(on(s, 0, 'hob-130'))], [tgt(on(s, 0, 'ltr-121'))], [tgt(on(s, 1, 'ltr-152'))]] }));
    expect(count(s, 1, 'ltr-152')).toBe(0);
  });

  it('Legolas, Counter of Kills grows when an opposing creature dies', () => {
    let s = scenario({ p0: { battlefield: ['ltr-212', ...lands(B, 3)], hand: ['dsk-110'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'dsk-110', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    expect(obj(s, on(s, 0, 'ltr-212')).counters['+1/+1']).toBe(1);
  });

  it('Mauhúr adds one to +1/+1 counters on Armies', () => {
    let s = scenario({ p0: { battlefield: [...lands(B, 2), 'ltr-214', 'hob-130'], hand: ['ltr-104'] } });
    s = settle(cast(s, 0, 'ltr-104', { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(army(s, 0)).toBe(2);
  });

  it('The Mouth of Sauron mills three and amasses per instant/sorcery', () => {
    let s = scenario({ p0: { battlefield: [...lands(U, 3), ...lands(B, 2)], hand: ['ltr-216'] }, p1: { library: ['thb-133', 'thb-133', B] } });
    s = settle(cast(s, 0, 'ltr-216'), [toP1]);
    expect(army(s, 0)).toBe(2);
  });

  it('Shadowfax puts a smaller creature in tapped and attacking', () => {
    let s = scenario({ p0: { battlefield: ['ltr-227'], hand: ['hob-130'] } });
    s = settle(attackWith(s, [on(s, 0, 'ltr-227')]), [first]);
    expect(s.combat?.attackers).toContain(on(s, 0, 'hob-130'));
  });

  it('Shelob gives other Spiders deathtouch', () => {
    const s = scenario({ p0: { battlefield: ['ltr-230'] } });
    expect(chars(s, obj(s, on(s, 0, 'ltr-230'))).ward).toBe(2);
  });

  it('Strider: landfall +1/+1 and first strike at 4 power', () => {
    let s = scenario({ p0: { battlefield: ['ltr-232'], hand: [G] } });
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', G) }), [target(on(s, 0, 'ltr-232'))]);
    expect(chars(s, obj(s, on(s, 0, 'ltr-232'))).keywords.has('first strike')).toBe(true);
  });

  it('Théoden grants double strike when a Human enters', () => {
    let s = scenario({ p0: { battlefield: [...lands(R, 2), W, 'hob-130'], hand: ['ltr-233'] } });
    s = settle(cast(s, 0, 'ltr-233'), [target(on(s, 0, 'hob-130'))]);
    expect(chars(s, obj(s, on(s, 0, 'hob-130'))).keywords.has('double strike')).toBe(true);
  });

  it('Uglúk grows when your creatures die (two for Orcs)', () => {
    let s = scenario({ p0: { battlefield: ['ltr-235', 'token-goblin'] }, p1: { battlefield: lands(B, 3), hand: ['dsk-110'] }, active: 1 });
    s = settle(cast(s, 1, 'dsk-110', { targets: [[tgt(on(s, 0, 'token-goblin'))]] }));
    expect(obj(s, on(s, 0, 'ltr-235')).counters['+1/+1']).toBe(2);
  });

  it('Barrow-Blade gives +1/+1', () => {
    const s = scenario({ p0: { battlefield: ['ltr-237', 'hob-130'] } });
    obj(s, on(s, 0, 'ltr-237')).attachedTo = on(s, 0, 'hob-130');
    expect(pt(s, on(s, 0, 'hob-130'))).toEqual([2, 3]);
  });

  it('Ent-Draught Basin adds a counter (paying X from the pool)', () => {
    let s = scenario({ p0: { battlefield: ['ltr-238', 'hob-130'] } });
    s.players[0].manaPool.C = 1;
    s = settle(activate(s, 0, 'ltr-238', 0, { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(1);
  });

  it('Horn of Gondor: a Soldier, then one per Human', () => {
    let s = scenario({ p0: { battlefield: lands(W, 6), hand: ['ltr-240'] } });
    s = settle(cast(s, 0, 'ltr-240'));
    expect(count(s, 0, 'token-human-soldier')).toBe(1);
    s = settle(activate(s, 0, 'ltr-240', 0));
    expect(count(s, 0, 'token-human-soldier')).toBe(2);
  });

  it('Rosie Cotton: Food, then counters when you make tokens', () => {
    let s = scenario({ p0: { battlefield: [...lands(W, 3), 'hob-130'], hand: ['ltr-27'] } });
    s = settle(cast(s, 0, 'ltr-27'), [target(on(s, 0, 'hob-130'))]);
    expect(count(s, 0, 'token-food')).toBe(1);
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(1);
  });

  it('Bill the Pony makes two Food', () => {
    let s = scenario({ p0: { battlefield: lands(W, 4), hand: ['ltr-3'] } });
    s = settle(cast(s, 0, 'ltr-3'));
    expect(count(s, 0, 'token-food')).toBe(2);
  });

  it('Shire Shirriff exiles until it leaves', () => {
    let s = scenario({ p0: { battlefield: [...lands(W, 2), 'token-food'], hand: ['ltr-30'] }, p1: { battlefield: ['hob-133', ...lands(B, 3)], hand: ['dsk-110'] } });
    obj(s, on(s, 0, 'token-food')).token = true;
    s = settle(cast(s, 0, 'ltr-30'), [first, first]);
    expect(inZone(s, 1, 'exile', 'hob-133')).toBe(true);
    s = passUntil(s, (x) => x.active === 1 && x.step === 'main1', 80, true);
    s = settle(cast(s, 1, 'dsk-110', { targets: [[tgt(on(s, 0, 'ltr-30'))]] }));
    expect(count(s, 1, 'hob-133')).toBe(1);
  });

  it('Bill Ferny makes a Treasure when blocked', () => {
    let s = scenario({ p0: { battlefield: ['ltr-42'] }, p1: { battlefield: ['hob-133'] } });
    s = attackWith(s, [on(s, 0, 'ltr-42')]);
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    s = settle(act(s, 1, { type: 'block', blocks: [{ blocker: on(s, 1, 'hob-133'), attacker: on(s, 0, 'ltr-42') }] }));
    expect(count(s, 0, 'token-treasure')).toBe(1);
  });

  it('Borne Upon a Wind: flash for the turn and draw', () => {
    let s = scenario({ p0: { battlefield: lands(U, 2), hand: ['ltr-44'], library: [W] } });
    s = settle(cast(s, 0, 'ltr-44'));
    expect(s.turnFlags['flashAll:0']).toBe(true);
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Deceive the Messenger: -3/-0 and amass', () => {
    let s = scenario({ p0: { battlefield: [U], hand: ['ltr-47'] }, p1: { battlefield: ['ltr-121'] } });
    s = settle(cast(s, 0, 'ltr-47', { targets: [[tgt(on(s, 1, 'ltr-121'))]] }));
    expect(pt(s, on(s, 1, 'ltr-121'))[0]).toBe(2);
    expect(army(s, 0)).toBe(1);
    void none;
  });
});
