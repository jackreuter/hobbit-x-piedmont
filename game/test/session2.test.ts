import { BASICS } from '../src/cards';
import { chars, obj } from '../src/engine/state';
import type { GameState, ObjId, PlayerId } from '../src/engine/types';
import { act, fails, find, findAll, passBoth, passUntil, scenario, tgt } from './helpers';

const W = BASICS.W, U = BASICS.U, B = BASICS.B, R = BASICS.R, G = BASICS.G;
const q = (s: GameState) => (s.pending as { kind: string; player: PlayerId; question: { kind: string; options: unknown[]; prompt: string } });
const pickTarget = (s: GameState, id: ObjId) => q(s).question.options.findIndex((o) => (o as { id: number }).id === id);
const pt = (s: GameState, id: ObjId) => { const c = chars(s, obj(s, id)); return [c.power, c.toughness]; };
/** Answer a trigger's target question with its only (first) option. */
const pickOnly = (s: GameState) => {
  expect(q(s)).toMatchObject({ question: { kind: 'targets' } });
  return act(s, q(s).player, { type: 'answer', value: [0] });
};

describe('equipment and ward', () => {
  it('Spatula: gain 2 on entering, equip {1} gives +1/+1, falls off when the creature dies', () => {
    let s = scenario({ p0: { battlefield: [W, W, 'iko-8'], hand: ['hob-180'] }, p1: { battlefield: [B, B, B], hand: ['hob-62'] } });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0] });
    s = passBoth(s);
    s = passBoth(s);
    expect(s.players[0].life).toBe(22);
    const spatula = find(s, 0, 'battlefield', 'hob-180');
    const marshal = find(s, 0, 'battlefield', 'iko-8');
    s = act(s, 0, { type: 'activate', source: spatula, ability: 0, targets: [[tgt(marshal)]] });
    s = passBoth(s);
    expect(pt(s, marshal)).toEqual([4, 4]);
    s = act(s, 0, { type: 'pass' });
    s = act(s, 1, { type: 'cast', card: s.players[1].hand[0], targets: [[tgt(marshal)]] });
    s = passBoth(s);
    expect(obj(s, spatula).attachedTo).toBeNull();
  });

  it("Dwarven Mattock attaches to a Dwarf; ward {1} counters a spell whose caster can't pay", () => {
    let s = scenario({ p0: { battlefield: [R, R, 'hob-88'], hand: ['hob-172'] }, p1: { battlefield: [B, B, B], hand: ['spm-65', 'spm-65'] } });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0] });
    s = passBoth(s);
    s = pickOnly(s); // attach trigger: the only Dwarf, but you still choose it
    s = passBoth(s);
    const bombur = find(s, 0, 'battlefield', 'hob-88');
    expect(pt(s, bombur)).toEqual([7, 5]);
    s = act(s, 0, { type: 'pass' });
    const [sting1, sting2] = s.players[1].hand;
    s = act(s, 1, { type: 'cast', card: sting1, targets: [[tgt(bombur)]] }); // 2 of 3 Swamps
    s = act(s, 1, { type: 'pass' });
    s = act(s, 0, { type: 'pass' }); // ward trigger resolves
    expect(q(s)).toMatchObject({ player: 1, question: { kind: 'yesno' } });
    s = act(s, 1, { type: 'answer', value: true }); // pays with the last Swamp
    s = passBoth(s);
    expect(pt(s, bombur)).toEqual([4, 2]);
    s = act(s, s.pending!.kind === 'priority' ? (s.pending as { player: PlayerId }).player : 1, { type: 'pass' });
    // second Sting with no mana left: can't even be cast
    expect(fails(s, 1, { type: 'cast', card: sting2, targets: [[tgt(bombur)]] })).toMatch(/pay/);
  });

  it("ward counters when the caster declines to pay", () => {
    let s = scenario({ p0: { battlefield: ['hob-88', 'hob-172'] }, p1: { battlefield: [B, B, B], hand: ['spm-65'] } });
    const bombur = find(s, 0, 'battlefield', 'hob-88');
    s.objects[find(s, 0, 'battlefield', 'hob-172')].attachedTo = bombur;
    s = act(s, 0, { type: 'pass' });
    s = act(s, 1, { type: 'cast', card: s.players[1].hand[0], targets: [[tgt(bombur)]] });
    s = act(s, 1, { type: 'pass' });
    s = act(s, 0, { type: 'pass' });
    s = act(s, 1, { type: 'answer', value: false });
    expect(s.stack).toHaveLength(0);
    expect(s.log.some((l) => l.includes('countered'))).toBe(true);
  });
});

describe('static abilities', () => {
  it("Bombur doesn't untap until you have an enduring story", () => {
    let s = scenario({ p0: { battlefield: ['hob-88', W, 'woe-249'] } });
    const bombur = find(s, 0, 'battlefield', 'hob-88');
    s.objects[bombur].tapped = true;
    s = passUntil(s, (x) => x.turn === 5 && x.step === 'main1');
    expect(obj(s, bombur).tapped).toBe(true);
    // a third artifact/legendary gives the enduring story for the rest of the game
    s.objects[find(s, 0, 'battlefield', 'woe-249')].tapped = false;
    s = scenario({ p0: { battlefield: ['hob-88', 'woe-249', 'c21-245'] } });
    s.objects[find(s, 0, 'battlefield', 'hob-88')].tapped = true;
    s = passUntil(s, (x) => x.turn === 5 && x.step === 'main1');
    expect(s.players[0].enduringStory).toBe(true);
    expect(obj(s, find(s, 0, 'battlefield', 'hob-88')).tapped).toBe(false);
  });

  it("Enchanted River's Grasp: taps, removes counters, strips abilities, keeps it tapped", () => {
    let s = scenario({ p0: { battlefield: [U, U, U], hand: ['hob-39'] }, p1: { battlefield: ['spm-137', 'tdm-193'] } });
    const morbius = find(s, 1, 'battlefield', 'spm-137');
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[tgt(morbius)]] });
    s = passBoth(s);
    s = passBoth(s);
    expect(obj(s, morbius).tapped).toBe(true);
    expect(chars(s, obj(s, morbius)).keywords.size).toBe(0);
    s = passUntil(s, (x) => x.turn === 4 && x.step === 'main1');
    expect(obj(s, morbius).tapped).toBe(true);
  });

  it('Doc Ock is 8/8 with eight cards in your graveyard', () => {
    const s = scenario({ p0: { battlefield: ['msc-783'], graveyard: Array(8).fill(W) } });
    expect(pt(s, find(s, 0, 'battlefield', 'msc-783'))).toEqual([8, 8]);
  });

  it('Desert Were-Worm gets +2/+0 per Mountain', () => {
    const s = scenario({ p0: { battlefield: ['hob-92', R, R, R] } });
    expect(pt(s, find(s, 0, 'battlefield', 'hob-92'))).toEqual([6, 5]);
  });

  it('Highspire Bell-Ringer: the second spell each turn costs {1} less', () => {
    let s = scenario({ p0: { battlefield: ['tdm-47', B, B, B], hand: ['spm-65', 'spm-65'] }, p1: { battlefield: ['rtr-99'] } });
    const crew = find(s, 1, 'battlefield', 'rtr-99');
    const [a, b] = s.players[0].hand;
    s = act(s, 0, { type: 'cast', card: a, targets: [[tgt(crew)]] });
    s = act(s, 0, { type: 'cast', card: b, targets: [[tgt(crew)]] }); // {B} only
    expect(s.stack).toHaveLength(2);
  });

  it("Thranduil's Company: landfall puts two counters; extra land with another Elf", () => {
    let s = scenario({ p0: { battlefield: ['hob-168', 'hob-36'], hand: [U, U, U] } });
    s = act(s, 0, { type: 'playLand', card: s.players[0].hand[0] });
    s = act(s, 0, { type: 'answer', value: [pickTarget(s, find(s, 0, 'battlefield', 'hob-168'))] });
    s = passBoth(s);
    expect(pt(s, find(s, 0, 'battlefield', 'hob-168'))).toEqual([5, 6]);
    s = act(s, 0, { type: 'playLand', card: s.players[0].hand[0] }); // second land: Elrond is another Elf
    s = act(s, 0, { type: 'answer', value: [0] });
    s = passBoth(s);
    expect(fails(s, 0, { type: 'playLand', card: s.players[0].hand[0] })).toMatch(/already/);
  });
});

describe('sagas and delayed triggers', () => {
  it('Burn, Burn, Tree and Fern runs all four chapters, then is sacrificed', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R] , hand: ['hob-90'] }, p1: { battlefield: ['iko-8', 'woe-249'] } });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0] });
    s = passBoth(s); // saga resolves, chapter I triggers
    s = pickOnly(s); // one legal target, still chosen by the player
    s = passBoth(s);
    expect(s.players[1].graveyard.map((id) => obj(s, id).def)).toEqual(['iko-8']);
    s = passUntil(s, (x) => x.turn === 5 && x.step === 'main1');
    s = pickOnly(s);
    s = passBoth(s); // chapter II: destroy the Prism
    expect(findAll(s, 1, 'woe-249')).toHaveLength(0);
    s = passUntil(s, (x) => x.turn === 7 && x.step === 'main1');
    s = passBoth(s);
    expect(s.players[0].manaPool.R).toBe(1);
    s = passUntil(s, (x) => x.turn === 9 && x.step === 'main1');
    s = passBoth(s);
    expect(findAll(s, 0, 'hob-90')).toHaveLength(0);
    expect(s.players[0].graveyard.map((id) => obj(s, id).def)).toContain('hob-90');
  });

  it('Roll-Roll-Roll-Roll blinks a creature until the end step (Captain re-enters with a counter)', () => {
    let s = scenario({ p0: { battlefield: [U, U, U, 'msc-774', 'iko-8'], hand: ['hob-54'] } });
    const cap = find(s, 0, 'battlefield', 'msc-774');
    s.objects[cap].counters['+1/+1'] = 1;
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0] });
    s = passBoth(s);
    s = act(s, 0, { type: 'answer', value: [pickTarget(s, cap)] });
    s = passBoth(s); // exiled; Captain's leave trigger: choose Marshal
    s = pickOnly(s);
    s = passBoth(s);
    expect(findAll(s, 0, 'msc-774')).toHaveLength(0);
    expect(obj(s, find(s, 0, 'battlefield', 'iko-8')).counters['+1/+1']).toBe(1);
    s = passUntil(s, (x) => x.step === 'end' && x.stack.length > 0, 200, true);
    s = passBoth(s);
    const back = find(s, 0, 'battlefield', 'msc-774');
    expect(obj(s, back).counters['+1/+1']).toBe(1);
  });

  it('Nightblade Brigade mobilizes an attacking Warrior that is sacrificed at the end step', () => {
    let s = scenario({ p0: { battlefield: ['tdm-85'] } });
    s = passUntil(s, (x) => x.pending?.kind === 'attackers');
    s = act(s, 0, { type: 'attack', attackers: [find(s, 0, 'battlefield', 'tdm-85')] });
    s = passBoth(s);
    expect(findAll(s, 0, 'token-warrior')).toHaveLength(1);
    s = passUntil(s, (x) => x.step === 'main2');
    expect(s.players[1].life).toBe(18);
    s = passUntil(s, (x) => x.turn === 4);
    expect(findAll(s, 0, 'token-warrior')).toHaveLength(0);
  });

  it('Elrond draws once per turn when you activate a creature ability', () => {
    let s = scenario({ p0: { battlefield: ['hob-36', 'iko-50', 'akh-69', U, U], hand: [] } });
    s = act(s, 0, { type: 'activate', source: find(s, 0, 'battlefield', 'iko-50'), ability: 0 });
    expect(s.stack).toHaveLength(2);
    s = passBoth(s); // Elrond draw
    expect(s.players[0].hand).toHaveLength(1);
    s = passBoth(s); // loot: draw then discard
    s = act(s, 0, { type: 'answer', value: [s.players[0].hand[0]] });
    expect(s.players[0].hand).toHaveLength(1);
  });

  it('Desert Were-Worm: 12 power attack untaps it and adds a combat phase', () => {
    let s = scenario({ p0: { battlefield: ['hob-92', R, R, R, R, R, R] } });
    s = passUntil(s, (x) => x.pending?.kind === 'attackers');
    const worm = find(s, 0, 'battlefield', 'hob-92');
    s = act(s, 0, { type: 'attack', attackers: [worm] });
    s = passBoth(s); // trigger
    expect(obj(s, worm).tapped).toBe(false);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers');
    expect(s.step).toBe('declareAttackers');
    s = act(s, 0, { type: 'attack', attackers: [worm] });
    s = passUntil(s, (x) => x.step === 'main2');
    expect(s.players[1].life).toBe(-4);
  });
});

describe('casting options', () => {
  it('Shredded Sails: modes check their own targets; cycling draws', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R], hand: ['iko-136', 'iko-136'] }, p1: { battlefield: ['spm-137', 'iko-8'] } });
    const [a, b] = s.players[0].hand;
    expect(fails(s, 0, { type: 'cast', card: a, mode: 1, targets: [[tgt(find(s, 1, 'battlefield', 'iko-8'))]] })).toMatch(/illegal/);
    s = act(s, 0, { type: 'cast', card: a, mode: 1, targets: [[tgt(find(s, 1, 'battlefield', 'spm-137'))]] });
    s = passBoth(s);
    expect(findAll(s, 1, 'spm-137')).toHaveLength(0);
    s = act(s, 0, { type: 'activate', source: b, ability: 0 });
    s = passBoth(s);
    expect(s.players[0].hand).toHaveLength(1);
  });

  it('Vizier cycling also untaps a target permanent', () => {
    let s = scenario({ p0: { battlefield: [U, U, 'iko-8'], hand: ['cmm-131'] } });
    const m = find(s, 0, 'battlefield', 'iko-8');
    s.objects[m].tapped = true;
    s = act(s, 0, { type: 'activate', source: s.players[0].hand[0], ability: 1 });
    s = act(s, 0, { type: 'answer', value: [pickTarget(s, m)] });
    s = passBoth(s); // untap trigger
    s = passBoth(s); // cycling draw
    expect(obj(s, m).tapped).toBe(false);
    expect(s.players[0].hand).toHaveLength(1);
  });

  it("Sound the Trumpets counters a 2-drop and recruits; Big Bear can't be countered", () => {
    let s = scenario({ active: 1, p0: { battlefield: [U, U, U, U, U, U], hand: ['hob-55', 'hob-55'], library: ['iko-8', W, W] }, p1: { battlefield: [R, R, G, G, G, G, G, G, G], hand: ['hob-100', 'hob-126'] } });
    s = act(s, 1, { type: 'cast', card: find(s, 1, 'hand', 'hob-100') });
    s = act(s, 1, { type: 'pass' });
    const spell = s.stack[0].obj;
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[tgt(spell)]] });
    s = passBoth(s);
    expect(q(s)).toMatchObject({ player: 0, question: { kind: 'objects' } }); // recruit discard
    s = act(s, 0, { type: 'answer', value: [find(s, 0, 'hand', 'iko-8')] });
    expect(findAll(s, 0, 'token-human-soldier')).toHaveLength(1);
    expect(s.players[1].graveyard.map((id) => obj(s, id).def)).toEqual(['hob-100']);
    s = act(s, 1, { type: 'cast', card: find(s, 1, 'hand', 'hob-126') });
    s = act(s, 1, { type: 'pass' });
    s = act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'hob-55'), targets: [[tgt(s.stack[0].obj)]] });
    s = passBoth(s);
    s = passBoth(s);
    expect(findAll(s, 1, 'hob-126')).toHaveLength(1);
  });

  it('Final Vengeance needs a sacrifice', () => {
    let s = scenario({ p0: { battlefield: [B, 'iko-8'], hand: ['dsk-99'] }, p1: { battlefield: ['hob-11'] } });
    const card = s.players[0].hand[0];
    const eagle = find(s, 1, 'battlefield', 'hob-11');
    expect(fails(s, 0, { type: 'cast', card, targets: [[tgt(eagle)]] })).toMatch(/Sacrifice/);
    s = act(s, 0, { type: 'cast', card, targets: [[tgt(eagle)]], sacrifice: [find(s, 0, 'battlefield', 'iko-8')] });
    s = passBoth(s);
    expect(s.players[1].exile).toHaveLength(1);
  });

  it("Restart Sequence returns a creature card; freerunning needs an Assassin's combat damage", () => {
    let s = scenario({ p0: { battlefield: [B, B, B, B], hand: ['acr-30'], graveyard: ['iko-8'] } });
    const card = s.players[0].hand[0];
    const dead = s.players[0].graveyard[0];
    expect(fails(s, 0, { type: 'cast', card, alt: 'freerunning', targets: [[tgt(dead)]] })).toMatch(/freerunning/);
    s = act(s, 0, { type: 'cast', card, targets: [[tgt(dead)]] });
    s = passBoth(s);
    expect(findAll(s, 0, 'iko-8')).toHaveLength(1);
  });

  it('Snowslope Hunter: play the exiled card until the end of your next turn', () => {
    let s = scenario({ p0: { battlefield: ['hob-112', 'woe-249'], library: [R, W, W, W, W] } });
    s = act(s, 0, { type: 'activate', source: find(s, 0, 'battlefield', 'hob-112'), ability: 0, sacrifice: [find(s, 0, 'battlefield', 'woe-249')] });
    expect(fails(s, 0, { type: 'activate', source: find(s, 0, 'battlefield', 'hob-112'), ability: 0, sacrifice: [] })).toBeTruthy();
    s = passBoth(s);
    const exiled = s.players[0].exile[0];
    s = act(s, 0, { type: 'playLand', card: exiled });
    expect(findAll(s, 0, R)).toHaveLength(1);
  });

  it('Getaway Barrel puts a random creature from the top 13 onto the battlefield', () => {
    let s = scenario({ p0: { battlefield: ['hob-98'], library: [W, W, 'iko-8', W] }, p1: { battlefield: [B, B, B, B, B, B, B, B], hand: ['hob-173'] } });
    s.objects[find(s, 0, 'battlefield', 'hob-98')].counters = {};
    s = act(s, 0, { type: 'pass' });
    s = act(s, 1, { type: 'pass' });
    s = passUntil(s, (x) => x.turn === 4 && x.step === 'main1');
    s = act(s, 1, { type: 'cast', card: s.players[1].hand[0] });
    s = passBoth(s);
    s = passBoth(s);
    s = act(s, 1, { type: 'answer', value: [] }); // scry: keep
    s = act(s, 1, { type: 'activate', source: find(s, 1, 'battlefield', 'hob-173'), ability: 1, targets: [[tgt(find(s, 0, 'battlefield', 'hob-98'))]] });
    s = passBoth(s);
    s = passBoth(s);
    expect(findAll(s, 0, 'iko-8')).toHaveLength(1);
  });

  it('Vivid Creek: enters tapped with two charge counters, removes one for any color', () => {
    let s = scenario({ p0: { hand: ['ncc-444'], battlefield: ['ncc-444'] } });
    const creek = find(s, 0, 'battlefield', 'ncc-444');
    s.objects[creek].counters.charge = 2;
    s = act(s, 0, { type: 'activate', source: creek, ability: 1, color: 'R' });
    expect(s.players[0].manaPool.R).toBe(1);
    expect(obj(s, creek).counters.charge).toBe(1);
    s = act(s, 0, { type: 'playLand', card: s.players[0].hand[0] });
    const newCreek = s.battlefield[s.battlefield.length - 1];
    expect(obj(s, newCreek)).toMatchObject({ tapped: true, counters: { charge: 2 } });
  });

  it('Murky Sewer enters untapped only once someone is at 13 or less', () => {
    let s = scenario({ p0: { hand: ['dsk-263'] } });
    s = act(s, 0, { type: 'playLand', card: s.players[0].hand[0] });
    expect(obj(s, s.battlefield[s.battlefield.length - 1]).tapped).toBe(true);
    s = scenario({ p0: { hand: ['dsk-263'] } });
    s.players[1].life = 13;
    s = act(s, 0, { type: 'playLand', card: s.players[0].hand[0] });
    expect(obj(s, s.battlefield[s.battlefield.length - 1]).tapped).toBe(false);
  });

  it('Duskfang Mentor gives a lifelink counter, then grows lifelinkers', () => {
    let s = scenario({ p0: { battlefield: [B, B, B, B, B, 'hob-11'], hand: ['iko-86'] } });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0] });
    s = passBoth(s);
    s = pickOnly(s);
    s = passBoth(s);
    const eagle = find(s, 0, 'battlefield', 'hob-11');
    expect(chars(s, obj(s, eagle)).keywords.has('lifelink')).toBe(true);
  });

  it('Host of the Hereafter passes counters on when a creature with counters dies', () => {
    let s = scenario({ p0: { battlefield: ['tdm-193', 'iko-8', B, B, B], hand: ['hob-62'] } });
    const host = find(s, 0, 'battlefield', 'tdm-193');
    s.objects[host].counters['+1/+1'] = 2;
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[tgt(host)]] });
    s = passBoth(s);
    s = act(s, 0, { type: 'answer', value: [pickTarget(s, find(s, 0, 'battlefield', 'iko-8'))] });
    s = passBoth(s);
    expect(pt(s, find(s, 0, 'battlefield', 'iko-8'))).toEqual([5, 5]);
  });
});

describe('trigger ordering', () => {
  it('asks the controller to order different simultaneous triggers', () => {
    let s = scenario({ p0: { battlefield: ['2xm-237', 'fdn-252'] } });
    s.objects[find(s, 0, 'battlefield', '2xm-237')].damage = 3;
    s.objects[find(s, 0, 'battlefield', 'fdn-252')].damage = 4;
    s = act(s, 0, { type: 'pass' }); // state-based actions kill both
    expect(q(s)).toMatchObject({ player: 0, question: { kind: 'option' } });
    expect(q(s).question.options).toHaveLength(2);
    s = act(s, 0, { type: 'answer', value: 1 });
    expect(s.stack).toHaveLength(2);
  });
});

describe('trigger targets', () => {
  it('always asks for a trigger target, even with one option, and logs when there is none', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R], hand: ['hob-90'] }, p1: { battlefield: ['iko-8'] } });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0] });
    s = passBoth(s);
    expect(q(s)).toMatchObject({ player: 0, question: { kind: 'targets', prompt: 'Target creature an opponent controls' } });
    expect(q(s).question.options).toHaveLength(1);

    let e = scenario({ p0: { battlefield: [R, R, R, R], hand: ['hob-90'] } });
    e = act(e, 0, { type: 'cast', card: e.players[0].hand[0] });
    e = passBoth(e);
    expect(e.stack).toHaveLength(0);
    expect(e.log.some((l) => l.includes('no legal targets, so it does nothing'))).toBe(true);
  });
});

describe('choosing which floating mana pays', () => {
  const tapAll = (s: GameState) => {
    for (const id of s.battlefield.filter((x) => obj(s, x).controller === 0)) s = act(s, 0, { type: 'activate', source: id, ability: 0 });
    return s;
  };
  it('spends exactly the chosen mana, keeping the rest floating', () => {
    let s = scenario({ p0: { battlefield: [U, B, R], hand: ['hob-100'] } });
    s = { ...s, autoPay: false };
    s = tapAll(s);
    s = act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'hob-100'), pay: { R: 1, U: 1 } });
    expect(s.players[0].manaPool).toMatchObject({ U: 0, B: 1, R: 0 });
  });
  it("refuses mana you don't have or that doesn't pay the cost exactly", () => {
    let s = scenario({ p0: { battlefield: [U, B, R], hand: ['hob-100'] } });
    s = tapAll({ ...s, autoPay: false });
    const card = find(s, 0, 'hand', 'hob-100');
    expect(fails(s, 0, { type: 'cast', card, pay: { R: 1, G: 1 } })).toMatch(/isn't in your pool/);
    expect(fails(s, 0, { type: 'cast', card, pay: { U: 1, B: 1 } })).toMatch(/doesn't pay the cost/);
    expect(fails(s, 0, { type: 'cast', card, pay: { R: 1, U: 1, B: 1 } })).toMatch(/doesn't pay the cost/);
  });
});

describe('dividing combat damage among blockers', () => {
  it('the attacking player splits damage as they choose', () => {
    let s = scenario({ p0: { battlefield: ['iko-8'] }, p1: { battlefield: ['token-human-soldier', 'token-human-soldier'] } });
    s = passUntil(s, (x) => x.pending?.kind === 'attackers');
    const atk = find(s, 0, 'battlefield', 'iko-8');
    s = act(s, 0, { type: 'attack', attackers: [atk] });
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    const [b1, b2] = findAll(s, 1, 'token-human-soldier');
    s = act(s, 1, { type: 'block', blocks: [{ blocker: b1, attacker: atk }, { blocker: b2, attacker: atk }] });
    s = passUntil(s, (x) => x.pending?.kind === 'question');
    const d = q(s).question as unknown as { kind: string; total: number; options: unknown[] };
    expect(d.kind).toBe('divide');
    expect(d.total).toBe(3);
    expect(fails(s, 0, { type: 'answer', value: [2, 2] })).toBeTruthy(); // must add up to 3
    s = act(s, 0, { type: 'answer', value: [1, 2] });
    expect(findAll(s, 1, 'token-human-soldier')).toHaveLength(0);
  });
});

describe('Morbius from the graveyard', () => {
  it('takes one of the top three and puts the other two on the bottom in the chosen order', () => {
    let s = scenario({ p0: { battlefield: [U, B], graveyard: ['spm-137'], library: ['iko-8', 'hob-100', 'woe-249', W, W] } });
    s = { ...s, autoPay: true };
    const m = s.players[0].graveyard.find((id) => obj(s, id).def === 'spm-137')!;
    s = act(s, 0, { type: 'activate', source: m, ability: 0 });
    s = passBoth(s);
    const top3 = (q(s).question.options as number[]);
    expect(top3.map((id) => obj(s, id).def)).toEqual(['iko-8', 'hob-100', 'woe-249']);
    s = act(s, 0, { type: 'answer', value: [top3[1]] }); // Flunkies to hand
    const rest = q(s).question.options as number[];
    s = act(s, 0, { type: 'answer', value: [rest.find((id) => obj(s, id).def === 'woe-249')] }); // Prism first, Marshal at the very bottom
    const lib = s.players[0].library.map((id) => obj(s, id).def);
    expect(s.players[0].hand.map((id) => obj(s, id).def)).toContain('hob-100');
    expect(lib.slice(-2)).toEqual(['woe-249', 'iko-8']);
    expect(s.players[0].exile.map((id) => obj(s, id).def)).toContain('spm-137');
  });
});
