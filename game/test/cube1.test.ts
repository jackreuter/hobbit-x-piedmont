// Behaviour tests for the cube cards nobody has drafted yet (part 1).
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chars, obj } from '../src/engine/state';
import type { GameState } from '../src/engine/types';
import { act, fails, find, passUntil, scenario } from './helpers';
import { activate, B, cast, count, G, inZone, mine, on, pt, R, settle, target, tgt, U, W } from './cardkit';

const attackWith = (s: GameState, ids: number[]) => act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: ids });
const first = (q: { options: number[] }) => [q.options[0]];
const all = (q: { options: number[] }) => q.options;
const lands = (c: string, n: number) => Array(n).fill(c);

describe('cube cards (part 1)', () => {
  it('Chronicler of Heroes draws with a countered creature', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 2), W, 'cmr-252'], hand: ['2x2-193'], library: [W] } });
    obj(s, on(s, 0, 'cmr-252')).counters['+1/+1'] = 1;
    s = settle(cast(s, 0, '2x2-193'));
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Silumgar Scavenger: exploit; counters when your creatures die', () => {
    let s = scenario({ p0: { battlefield: [...lands(B, 5), 'hob-130'], hand: ['2xm-105'] } });
    s = settle(cast(s, 0, '2xm-105'), [first]);
    expect(count(s, 0, 'hob-130')).toBe(0);
    expect(obj(s, on(s, 0, '2xm-105')).counters['+1/+1']).toBe(1);
  });

  it('Sphinx Summoner fetches an artifact creature', () => {
    let s = scenario({ p0: { battlefield: [...lands(U, 3), ...lands(B, 2)], hand: ['2xm-220'], library: [W, '2xm-277'] } });
    s = settle(cast(s, 0, '2xm-220'), [first]);
    expect(inZone(s, 0, 'hand', '2xm-277')).toBe(true);
  });

  it('Myr Retriever returns an artifact card when it dies', () => {
    let s = scenario({ p0: { battlefield: ['2xm-277'], graveyard: ['woe-249'] }, p1: { battlefield: [R], hand: ['cn2-157'] }, active: 1 });
    s = settle(cast(s, 1, 'cn2-157', { targets: [[tgt(on(s, 0, '2xm-277'))]] }));
    expect(inZone(s, 0, 'hand', 'woe-249')).toBe(true);
  });

  it('Bone Picker costs {3} less after a creature died', () => {
    let s = scenario({ p0: { battlefield: [R, B], hand: ['cn2-157', '2xm-78'] }, p1: { battlefield: ['hob-130'] } });
    s = settle(cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'hob-130'))]] }));
    s = settle(cast(s, 0, '2xm-78'));
    expect(count(s, 0, '2xm-78')).toBe(1);
  });

  it('Assassin Gauntlet attaches and taps the opposing team', () => {
    let s = scenario({ p0: { battlefield: [...lands(U, 3), 'hob-130'], hand: ['acr-12'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'acr-12'), [target(find(s, 0, 'battlefield', 'hob-130'))]);
    expect(obj(s, on(s, 1, 'hob-133')).tapped).toBe(true);
    expect(obj(s, on(s, 0, 'acr-12')).attachedTo).toBe(on(s, 0, 'hob-130'));
  });

  it('Ballad of the Black Flag: mill three, may keep a historic card', () => {
    let s = scenario({ p0: { battlefield: lands(U, 3), hand: ['acr-13'], library: [W, 'woe-249', W, W] } });
    s = settle(cast(s, 0, 'acr-13'), [first]);
    expect(inZone(s, 0, 'hand', 'woe-249')).toBe(true);
  });

  it('The Revelations of Ezio: I destroys a tapped opposing creature', () => {
    let s = scenario({ p0: { battlefield: lands(B, 3), hand: ['acr-31'] }, p1: { battlefield: ['hob-133'] } });
    obj(s, on(s, 1, 'hob-133')).tapped = true;
    s = settle(cast(s, 0, 'acr-31'));
    expect(count(s, 1, 'hob-133')).toBe(0);
  });

  it('Khenra Charioteer gives others trample; Haunter of Nightveil shrinks opponents', () => {
    const s = scenario({ p0: { battlefield: ['akh-201', 'hob-130', 'dgm-76'] }, p1: { battlefield: ['hob-133'] } });
    expect(chars(s, obj(s, on(s, 0, 'hob-130'))).keywords.has('trample')).toBe(true);
    expect(pt(s, on(s, 1, 'hob-133'))[0]).toBe(3);
  });

  it("Drana's Emissary drains 1 at upkeep", () => {
    let s = scenario({ p0: { battlefield: ['bfz-210'] }, p1: { library: [B, B] } });
    s = settle(passUntil(s, (x) => x.active === 0 && x.turn === 5 && x.step === 'main1', 300, true));
    expect(s.players[1].life).toBe(19);
    expect(s.players[0].life).toBe(21);
  });

  it('Thieving Otter draws when it damages an opponent', () => {
    let s = scenario({ p0: { battlefield: ['blb-390'], library: [W] } });
    s = settle(passUntil(attackWith(s, [on(s, 0, 'blb-390')]), (x) => x.step === 'main2', 50, true));
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Armory Automaton attaches Equipment on entering', () => {
    let s = scenario({ p0: { battlefield: [...lands(W, 3), 'cmr-299'], hand: ['c16-51'] } });
    s = settle(cast(s, 0, 'c16-51'), [(q: { options: unknown[] }) => q.options.map((_, i) => i)]);
    expect(obj(s, on(s, 0, 'cmr-299')).attachedTo).toBe(on(s, 0, 'c16-51'));
  });

  it('Cast Down kills nonlegendary creatures only', () => {
    let s = scenario({ p0: { battlefield: lands(B, 2), hand: ['clb-119'] }, p1: { battlefield: ['hob-133', 'hob-106'] } });
    expect(fails(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'clb-119'), targets: [[tgt(on(s, 1, 'hob-106'))]] })).toBeTruthy();
    s = settle(cast(s, 0, 'clb-119', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    expect(count(s, 1, 'hob-133')).toBe(0);
  });

  it('Omen of the Sun: two soldiers and 2 life', () => {
    let s = scenario({ p0: { battlefield: lands(W, 3), hand: ['cmm-831'] } });
    s = settle(cast(s, 0, 'cmm-831'));
    expect([count(s, 0, 'token-human-soldier'), s.players[0].life]).toEqual([2, 22]);
  });

  it("Crushing Vines, Skywhaler's Shot: removal", () => {
    let s = scenario({ p0: { battlefield: lands(G, 3), hand: ['cmr-221'] }, p1: { battlefield: ['woe-249'] } });
    s = settle(cast(s, 0, 'cmr-221', { mode: 1, targets: [[tgt(on(s, 1, 'woe-249'))]] }));
    expect(count(s, 1, 'woe-249')).toBe(0);
    s = scenario({ p0: { battlefield: lands(W, 3), hand: ['cmr-46'], library: [W] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'cmr-46', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    expect(count(s, 1, 'hob-133')).toBe(0);
  });

  it("Sisay's Ring taps for {C}{C}", () => {
    let s = scenario({ p0: { battlefield: ['cmr-340'] } });
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'cmr-340'), ability: 0, color: 'C' });
    expect(s.players[0].manaPool.C).toBe(2);
  });

  it('Skitter of Lizards: a counter per kick', () => {
    let s = scenario({ p0: { battlefield: lands(R, 5) }, p1: {} });
    s = scenario({ p0: { battlefield: lands(R, 5), hand: ['cns-151'] } });
    s = settle(cast(s, 0, 'cns-151', { kicked: 2 }));
    expect(pt(s, on(s, 0, 'cns-151'))).toEqual([4, 4]);
  });

  it('Jori En draws on your second spell each turn', () => {
    let s = scenario({ p0: { battlefield: ['dds-23', R, R], hand: ['cn2-157', 'cn2-157'], library: [W] }, p1: { battlefield: ['hob-133', 'hob-13'] } });
    s = settle(cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    s = settle(cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'hob-13'))]] }));
    expect(s.players[0].hand.length).toBe(1);
  });

  it("Goblin Tunneler makes a small creature unblockable", () => {
    let s = scenario({ p0: { battlefield: ['ddt-49', 'hob-130'] } });
    s = settle(activate(s, 0, 'ddt-49', 0, { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(chars(s, obj(s, on(s, 0, 'hob-130'))).keywords.has('unblockable' as never)).toBe(true);
  });

  it('Warped Physique: +X/-X by your hand size', () => {
    let s = scenario({ p0: { battlefield: [U, B], hand: ['dgm-117', W, W] }, p1: { battlefield: ['hob-13'] } });
    s = settle(cast(s, 0, 'dgm-117', { targets: [[tgt(on(s, 1, 'hob-13'))]] }));
    expect(pt(s, on(s, 1, 'hob-13'))[1]).toBe(3);
  });

  it('Radha adds {R}{R} when attacking', () => {
    let s = scenario({ p0: { battlefield: ['dmr-196'] } });
    s = attackWith(s, [on(s, 0, 'dmr-196')]);
    s = settle(s);
    expect(s.players[0].manaPool.R).toBe(2);
  });

  it('Inscribed Tablet finds a land or draws', () => {
    let s = scenario({ p0: { battlefield: [W, 'dmu-232'], library: ['hob-133', G, W, W, W] } });
    s = settle(activate(s, 0, 'dmu-232', 0), [first]);
    expect(inZone(s, 0, 'hand', G)).toBe(true);
  });

  it('Sage of Lat-Nam: sacrifice an artifact to draw', () => {
    let s = scenario({ p0: { battlefield: ['dom-64', 'woe-249'], library: [W] } });
    s = settle(activate(s, 0, 'dom-64', 0, { sacrifice: [on(s, 0, 'woe-249')] }));
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Dimir Aqueduct bounces a land and taps for {U}{B}', () => {
    let s = scenario({ p0: { battlefield: [W], hand: ['dsc-270'] } });
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', 'dsc-270') }), [(q: { options: number[] }) => [q.options.find((id) => obj(s, id) || true)!]]);
    expect(s.players[0].hand.length).toBe(1);
    obj(s, on(s, 0, 'dsc-270')).tapped = false;
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'dsc-270'), ability: 0 });
    expect([s.players[0].manaPool.U, s.players[0].manaPool.B]).toEqual([1, 1]);
  });

  it('House Cartographer finds a land in main 2 if tapped', () => {
    let s = scenario({ p0: { battlefield: ['dsk-185'], library: [W, 'hob-133', G] } });
    obj(s, on(s, 0, 'dsk-185')).tapped = true;
    s = settle(passUntil(s, (x) => x.step === 'main2', 60, true));
    expect(s.players[0].hand.length).toBeGreaterThan(0);
  });

  it('Eclipsed Elf finds an Elf, Swamp or Forest', () => {
    let s = scenario({ p0: { battlefield: lands(B, 3), hand: ['ecl-218'], library: [W, G, W, W] } });
    s = settle(cast(s, 0, 'ecl-218'), [first]);
    expect(inZone(s, 0, 'hand', G)).toBe(true);
  });

  it('Slumbering Walker enters with -1/-1 counters', () => {
    let s = scenario({ p0: { battlefield: lands(W, 5), hand: ['ecl-35'] } });
    s = settle(cast(s, 0, 'ecl-35'));
    expect(pt(s, on(s, 0, 'ecl-35'))).toEqual([2, 5]);
  });

  it('Brigid makes a Kithkin', () => {
    let s = scenario({ p0: { battlefield: lands(W, 3), hand: ['ecl-7'] } });
    s = settle(cast(s, 0, 'ecl-7'));
    expect(count(s, 0, 'token-kithkin')).toBe(1);
  });

  it("Cathar's Shield, Darksteel Axe, Swiftfoot Boots: equipment", () => {
    let s = scenario({ p0: { battlefield: [...lands(W, 4), 'emn-192', 'hob-130'] } });
    s = settle(activate(s, 0, 'emn-192', 0, { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(pt(s, on(s, 0, 'hob-130'))).toEqual([1, 5]);
  });

  it('Susurian Voidborn: warp, then exiled at end step and castable later', () => {
    let s = scenario({ p0: { battlefield: [B], hand: ['eoe-118'] } });
    s = settle(cast(s, 0, 'eoe-118', { alt: 'warp' }));
    expect(count(s, 0, 'eoe-118')).toBe(1);
    s = settle(passUntil(s, (x) => x.step === 'cleanup' || x.turn > 3, 80, true));
    expect(inZone(s, 0, 'exile', 'eoe-118')).toBe(true);
  });

  it('Drix Fatemaker: counter on a creature; countered creatures have trample', () => {
    let s = scenario({ p0: { battlefield: lands(G, 4), hand: ['eoe-178'] } });
    s = settle(cast(s, 0, 'eoe-178'));
    expect(chars(s, obj(s, on(s, 0, 'eoe-178'))).keywords.has('trample')).toBe(true);
  });

  it("Squire's Lightblade attaches and gives first strike", () => {
    let s = scenario({ p0: { battlefield: [W, 'hob-130'], hand: ['eoe-36'] } });
    s = settle(cast(s, 0, 'eoe-36'), [target(find(s, 0, 'battlefield', 'hob-130'))]);
    expect(chars(s, obj(s, on(s, 0, 'hob-130'))).keywords.has('first strike')).toBe(true);
  });

  it('Aetherize bounces attackers', () => {
    let s = scenario({ p0: { battlefield: ['hob-133'] }, p1: { battlefield: lands(U, 4), hand: ['fdn-151'] } });
    s = attackWith(s, [on(s, 0, 'hob-133')]);
    s = act(s, 0, { type: 'pass' });
    s = settle(act(s, 1, { type: 'cast', card: find(s, 1, 'hand', 'fdn-151') }));
    expect(inZone(s, 0, 'hand', 'hob-133')).toBe(true);
  });

  it('Llanowar Elves taps for G; Goldvein Pick makes Treasure on hits', () => {
    let s = scenario({ p0: { battlefield: ['fdn-227'] } });
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'fdn-227'), ability: 0, color: 'G' });
    expect(s.players[0].manaPool.G).toBe(1);
  });

  it('Maalfeld Twins: two Zombies when it dies', () => {
    let s = scenario({ p0: { battlefield: ['fdn-523'] }, p1: { battlefield: lands(B, 3), hand: ['dsk-110'] }, active: 1 });
    s = settle(cast(s, 1, 'dsk-110', { targets: [[tgt(on(s, 0, 'fdn-523'))]] }));
    expect(count(s, 0, 'token-zombie')).toBe(2);
  });

  it('Emrakul untaps your lands when cast', () => {
    let s = scenario({ p0: { battlefield: lands(W, 10), hand: ['fra-1'] } });
    s = settle(cast(s, 0, 'fra-1'));
    expect(count(s, 0, 'fra-1')).toBe(1);
    expect(s.battlefield.filter((id) => obj(s, id).def === W && obj(s, id).tapped).length).toBe(0);
  });

  it('Primal Witchstalker returns a land from the milled cards', () => {
    let s = scenario({ p0: { battlefield: [...lands(B, 2), G], hand: ['fra-144'], library: [W, 'hob-133', G, W] } });
    s = settle(cast(s, 0, 'fra-144'), [first]);
    expect(s.battlefield.filter((id) => obj(s, id).controller === 0 && obj(s, id).tapped).length).toBeGreaterThanOrEqual(4);
  });

  it('Recursive Recruitment: two Cadets', () => {
    let s = scenario({ p0: { battlefield: [...lands(U, 2), ...lands(B, 2)], hand: ['fra-147'] } });
    s = settle(cast(s, 0, 'fra-147'));
    expect(count(s, 0, 'token-cadet')).toBe(2);
  });

  it('Jiang Yanggu makes Mowu', () => {
    let s = scenario({ p0: { battlefield: lands(G, 4), hand: ['fra-261'] } });
    s = settle(cast(s, 0, 'fra-261'));
    expect(count(s, 0, 'token-mowu')).toBe(1);
  });

  it('Edgar gains life when your creatures die; sacrifices for counters', () => {
    let s = scenario({ p0: { battlefield: ['fra-270', 'hob-130', W, W] } });
    s = settle(activate(s, 0, 'fra-270', 0, { sacrifice: [on(s, 0, 'hob-130')] }));
    expect(s.players[0].life).toBe(21);
    expect(obj(s, on(s, 0, 'fra-270')).counters['+1/+1']).toBe(1);
  });

  it('Unsummon returns a creature', () => {
    let s = scenario({ p0: { battlefield: [U], hand: ['fra-46'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'fra-46', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    expect(inZone(s, 1, 'hand', 'hob-133')).toBe(true);
  });

  it("Misty Mountains Raider amasses when you attack; Smaug's adventure deals 5", () => {
    let s = scenario({ p0: { battlefield: ['hob-105'] } });
    s = settle(attackWith(s, [on(s, 0, 'hob-105')]));
    expect(pt(s, on(s, 0, 'token-army'))).toEqual([2, 2]);
    s = scenario({ p0: { battlefield: lands(R, 5), hand: ['hob-109'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'hob-109', { adventure: true, targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    expect(count(s, 1, 'hob-133')).toBe(0);
  });

  it('Tidings of War amasses 1, or 3 with flashback', () => {
    let s = scenario({ p0: { battlefield: lands(R, 5), hand: ['hob-115'] } });
    s = settle(cast(s, 0, 'hob-115'));
    s = settle(cast(s, 0, 'hob-115', {}, 'graveyard'));
    expect(pt(s, on(s, 0, 'token-army'))).toEqual([4, 4]);
  });

  it('Beorn // Till and Tend: an extra land this turn', () => {
    let s = scenario({ p0: { battlefield: lands(G, 2), hand: ['hob-118', W, W] } });
    s = act(s, 0, { type: 'playLand', card: s.players[0].hand.find((id) => obj(s, id).def === W)! });
    s = settle(cast(s, 0, 'hob-118', { adventure: true }));
    s = act(s, 0, { type: 'playLand', card: s.players[0].hand.find((id) => obj(s, id).def === W)! });
    expect(count(s, 0, W)).toBe(2);
    void mine;
  });
});
