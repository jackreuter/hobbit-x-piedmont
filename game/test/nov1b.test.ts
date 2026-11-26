// One test per card: the draft of 2026-11-01, part 2.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chars, obj } from '../src/engine/state';
import type { GameState } from '../src/engine/types';
import { act, fails, find, passUntil, scenario } from './helpers';
import { activate, B, cast, count, G, inZone, mine, on, pick, pt, question, R, settle, tgt, U, W } from './cardkit';

const toCombatDamage = (s: GameState, attackers: number[]) => {
  s = passUntil(s, (x) => x.pending?.kind === 'attackers');
  s = act(s, 0, { type: 'attack', attackers });
  return passUntil(s, (x) => x.pending?.kind === 'blockers' || x.step === 'combatDamage' || x.pending?.kind === 'question');
};

describe('Nov 1 cards (part 2)', () => {
  it('Gollum, Riddle Master: choose odd/even; the opponent casting matching spells gives each mode once', () => {
    let s = scenario({ p0: { battlefield: [B, B, B, B], hand: ['hob-70'] }, p1: { battlefield: [R], hand: ['cn2-157'] } });
    s = settle(cast(s, 0, 'hob-70'), [0]); // odd
    s = passUntil(s, (x) => x.active === 1 && x.step === 'main1', 200, true);
    s = cast(s, 1, 'cn2-157', { targets: [[tgt(on(s, 0, 'hob-70'))]] });
    expect(s.pending?.kind).toBe('question'); // choose the mode before responses
    s = settle(s, [1]); // drain 2
    expect(s.players[1].life).toBe(18);
  });

  it('Gollum, Silent Slinker // Meager Meal: counter on a creature, a player gains 2, then the creature is castable from exile', () => {
    let s = scenario({ p0: { battlefield: [B, B, B, B, B, 'hob-133'], hand: ['hob-71'] } });
    s = settle(cast(s, 0, 'hob-71', { adventure: true, targets: [[tgt(on(s, 0, 'hob-133'))], [{ kind: 'player', id: 0 }]] }));
    expect(obj(s, on(s, 0, 'hob-133')).counters['+1/+1']).toBe(1);
    expect(s.players[0].life).toBe(22);
    s = settle(cast(s, 0, 'hob-71', {}, 'exile'));
    expect(count(s, 0, 'hob-71')).toBe(1);
  });

  it("Gollum the Abandoned: can't block; exiles an opposing graveyard card and drains 2; returns from the graveyard", () => {
    let s = scenario({ p0: { battlefield: [B, B, B, B, 'hob-130'], hand: ['hob-72'] }, p1: { graveyard: ['hob-133'] } });
    s = settle(cast(s, 0, 'hob-72'), [[0]]);
    expect(s.players[1].life).toBe(18);
    expect(inZone(s, 1, 'exile', 'hob-133')).toBe(true);
    expect(chars(s, obj(s, on(s, 0, 'hob-72'))).cantBlock).toBe(true);
  });

  it('The Master of Lake-town: a player losing life mills that many', () => {
    let s = scenario({ p0: { battlefield: ['hob-77', 'tmt-182'] }, p1: { library: [B, B, B, B, B] } });
    obj(s, on(s, 0, 'tmt-182')).counters.charge = 3;
    s = settle(activate(s, 0, 'tmt-182', 2, { targets: [[{ kind: 'player', id: 1 }]] }));
    expect(s.players[1].life).toBe(17);
    expect(s.players[1].graveyard.length).toBe(3);
  });

  it('Nighthowl Pursuer: +2/+2 when attacking alongside power 4+', () => {
    let s = scenario({ p0: { battlefield: ['hob-78', 'hob-133'] } });
    s = toCombatDamage(s, [on(s, 0, 'hob-78')]);
    expect(pt(s, on(s, 0, 'hob-78'))).toEqual([3, 3]);
  });

  it('Stir Up Trouble: sacrifice, or pay {4} instead', () => {
    let s = scenario({ p0: { battlefield: [B, 'hob-130'], hand: ['hob-84'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'hob-84', { targets: [[tgt(on(s, 1, 'hob-133'))]], sacrifice: [on(s, 0, 'hob-130')] }));
    expect(count(s, 1, 'hob-133')).toBe(0);
    s = scenario({ p0: { battlefield: [B, B, B, B, B], hand: ['hob-84'] }, p1: { battlefield: ['hob-133'] } });
    expect(fails(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'hob-84'), targets: [[tgt(on(s, 1, 'hob-133'))]] })).toBeTruthy();
    s = settle(cast(s, 0, 'hob-84', { targets: [[tgt(on(s, 1, 'hob-133'))]], alt: 'paying {4} instead of sacrificing' }));
    expect(count(s, 1, 'hob-133')).toBe(0);
  });

  it('Bothersome Noisemaker: amass Goblins 1 for each noncreature spell you cast', () => {
    let s = scenario({ p0: { battlefield: ['hob-89', R], hand: ['cn2-157'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    expect(count(s, 0, 'token-army')).toBe(1);
  });

  it('Dáin Ironfoot: makes an Axe attached to a creature; equipped attackers get double strike', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, 'hob-133'], hand: ['hob-91'] } });
    s = settle(cast(s, 0, 'hob-91'), [pick(find(s, 0, 'battlefield', 'hob-133'))]);
    expect(obj(s, on(s, 0, 'token-axe')).attachedTo).toBe(on(s, 0, 'hob-133'));
  });

  it('Dwarven Mauler: equip abilities targeting it cost {2} less', () => {
    let s = scenario({ p0: { battlefield: [W, 'hob-177', 'hob-95'] } });
    s = settle(activate(s, 0, 'hob-177', 0, { targets: [[tgt(on(s, 0, 'hob-95'))]] }));
    expect(obj(s, on(s, 0, 'hob-177')).attachedTo).toBe(on(s, 0, 'hob-95'));
  });

  it.each([0, 1] as const)('Glóin: adds two red only in controller %i’s first main phase', (controller) => {
    let s = scenario({ active: controller, p0: { battlefield: controller === 0 ? ['hob-99'] : [] }, p1: { battlefield: controller === 1 ? ['hob-99'] : [] } });
    // Enter the phase through the real turn progression, rather than emitting a synthetic event.
    s.step = 'draw';
    s = passUntil(s, (x) => x.step === 'main1');
    expect(s.stack).toHaveLength(1);
    expect(s.players[controller].manaPool.R).toBe(0);
    s = settle(s);
    expect(s.players[controller].manaPool.R).toBe(2);
    expect(s.players[1 - controller].manaPool.R).toBe(0);
    s = passUntil(s, (x) => x.step === 'main2', 200, true);
    expect(s.step).toBe('main2');
    expect(s.stack).toHaveLength(0);
    expect(s.players[controller].manaPool.R).toBe(0);
    s = passUntil(s, (x) => x.step === 'main1', 200, true);
    expect(s.active).not.toBe(controller);
    expect(s.stack).toHaveLength(0);
    expect(s.players[controller].manaPool.R).toBe(0);
    s = passUntil(s, (x) => x.active === controller && x.step === 'main1', 200, true);
    expect(s.active).toBe(controller);
    expect(s.step).toBe('main1');
    s = settle(s);
    expect(s.players[controller].manaPool.R).toBe(2);
  });

  it('Glóin // Easy Pickings: 1 damage to each opposing creature', () => {
    let s = scenario({ p0: { battlefield: [R, R, R] , hand: ['hob-99'] }, p1: { battlefield: ['hob-130', 'hob-18'] } });
    s = settle(cast(s, 0, 'hob-99', { adventure: true }));
    expect(count(s, 1, 'hob-18')).toBe(0);
  });

  it('Shadow of the Enemy: exiles creature cards from a graveyard; you may cast them', () => {
    let s = scenario({ p0: { battlefield: [B, B, B, B, B, B, G, G, G, G], hand: ['hoc-190'] }, p1: { graveyard: ['hob-133', 'cn2-157'] } });
    s = settle(cast(s, 0, 'hoc-190', { targets: [[{ kind: 'player', id: 1 }]] }));
    expect(inZone(s, 1, 'exile', 'hob-133')).toBe(true);
    s = settle(act(s, 0, { type: 'cast', card: s.players[1].exile.find((id) => obj(s, id).def === 'hob-133')! }));
    expect(count(s, 0, 'hob-133')).toBe(1);
  });

  it('Unexpected Fangs: +1/+1 and lifelink counters', () => {
    let s = scenario({ p0: { battlefield: [B, B, 'hob-130'], hand: ['iko-102'] } });
    s = settle(cast(s, 0, 'iko-102', { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(chars(s, obj(s, on(s, 0, 'hob-130'))).keywords.has('lifelink')).toBe(true);
  });

  it('Frillscare Mentor: menace counter on a non-Human; counters on menace creatures', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R, R, R, 'hob-133'], hand: ['iko-121'] } });
    s = settle(cast(s, 0, 'iko-121'), [pick(find(s, 0, 'battlefield', 'hob-133'))]);
    expect(chars(s, obj(s, on(s, 0, 'hob-133'))).keywords.has('menace')).toBe(true);
  });

  it('Keep Safe: counters a spell that targets your permanent', () => {
    let s = scenario({ p0: { battlefield: [R], hand: ['cn2-157'] }, p1: { battlefield: [U, U, 'hob-133'], hand: ['iko-56'], library: [B] } });
    s = cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'hob-133'))]] });
    s = act(s, 0, { type: 'pass' });
    s = settle(act(s, 1, { type: 'cast', card: find(s, 1, 'hand', 'iko-56'), targets: [[tgt(s.stack[0].obj)]] }));
    expect(obj(s, on(s, 1, 'hob-133')).damage).toBe(0);
  });

  it('Thraben Inspector: investigates; the Clue draws for {2}', () => {
    let s = scenario({ p0: { battlefield: [W, W, W], hand: ['inr-45'], library: [W] } });
    s = settle(cast(s, 0, 'inr-45'));
    s = settle(activate(s, 0, 'token-clue', 0));
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Divine Arrow: 4 damage to an attacking or blocking creature only', () => {
    let s = scenario({ p0: { battlefield: ['hob-133'] }, p1: { battlefield: [W, W], hand: ['jmp-100'] } });
    s = passUntil(s, (x) => x.pending?.kind === 'attackers');
    s = act(s, 0, { type: 'attack', attackers: [on(s, 0, 'hob-133')] });
    s = act(s, 0, { type: 'pass' });
    s = settle(act(s, 1, { type: 'cast', card: find(s, 1, 'hand', 'jmp-100'), targets: [[tgt(on(s, 0, 'hob-133'))]] }));
    expect(obj(s, on(s, 0, 'hob-133')).damage).toBe(4);
    const idle = scenario({ p0: { battlefield: ['hob-133'] }, p1: { battlefield: [W, W], hand: ['jmp-100'] }, active: 1 });
    expect(fails(idle, 1, { type: 'cast', card: find(idle, 1, 'hand', 'jmp-100'), targets: [[tgt(on(idle, 0, 'hob-133'))]] })).toBeTruthy();
  });

  it('Andúril: equipped attacker puts a +1/+1 counter on each of your creatures', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, 'ltc-491', 'hob-133', 'hob-18'] } });
    s = settle(activate(s, 0, 'ltc-491', 0, { targets: [[tgt(on(s, 0, 'hob-133'))]] }));
    s = settle(toCombatDamage(s, [on(s, 0, 'hob-133')]));
    expect(obj(s, on(s, 0, 'hob-18')).counters['+1/+1']).toBe(1);
  });

  it('Aragorn, Hornburg Hero: attackers have first strike; renown on hitting a player', () => {
    let s = scenario({ p0: { battlefield: ['ltc-492', 'hob-133'] } });
    s = toCombatDamage(s, [on(s, 0, 'hob-133')]);
    expect(chars(s, obj(s, on(s, 0, 'hob-133'))).keywords.has('first strike')).toBe(true);
    s = settle(passUntil(s, (x) => x.step === 'combatDamage' || x.step === 'endCombat' || x.step === 'main2'));
    expect(obj(s, on(s, 0, 'hob-133')).counters['+1/+1']).toBe(1);
  });

  it('Rohirrim Chargers: exert to fetch an Equipment attached to it', () => {
    let s = scenario({ p0: { battlefield: ['ltc-496'], library: [W, 'cmr-299', W] } });
    s = settle(toCombatDamage(s, [on(s, 0, 'ltc-496')]), [true]);
    expect(obj(s, on(s, 0, 'cmr-299')).attachedTo).toBe(on(s, 0, 'ltc-496'));
  });

  it('Arboreal Alliance: X=3 makes a 3/3 Treefolk', () => {
    let s = scenario({ p0: { battlefield: [G, G, G, G, G], hand: ['ltc-497'] } });
    s = settle(cast(s, 0, 'ltc-497', { x: 3 }));
    expect(pt(s, on(s, 0, 'token-treefolk'))).toEqual([3, 3]);
  });

  it('Galadriel, Light of Valinor: a mode each time another creature enters, not repeating in a turn', () => {
    let s = scenario({ p0: { battlefield: ['ltc-498', W, W, W, W, W, W, W, W], hand: ['ltr-25'] } });
    s = settle(cast(s, 0, 'ltr-25'), [1, 0]);
    expect(obj(s, on(s, 0, 'ltc-498')).counters['+1/+1']).toBe(1);
  });

  it('Mists of Lórien: bounces the target and everything with the same mana value; replicate bounces more', () => {
    let s = scenario({ p0: { battlefield: [U, U, U, U], hand: ['ltc-501'] }, p1: { battlefield: ['hob-133', 'hob-13', 'hob-130'] } });
    // Replicate makes a copy on the stack, which takes a new target.
    s = settle(cast(s, 0, 'ltc-501', { kicked: 1, targets: [[tgt(on(s, 1, 'hob-133'))]] }), [true, pick(on(s, 1, 'hob-130'))]);
    expect(count(s, 1, 'hob-133')).toBe(0);
    expect(count(s, 1, 'hob-130')).toBe(0);
    expect(count(s, 1, 'hob-13')).toBe(1);
  });

  it('Foray of Orcs: amass Orcs 2, then that much damage', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R], hand: ['ltr-128'] }, p1: { battlefield: ['hob-130'] } });
    s = settle(cast(s, 0, 'ltr-128'), [pick(on(s, 1, 'hob-130'))]);
    expect(count(s, 1, 'hob-130')).toBe(0);
    expect(pt(s, on(s, 0, 'token-army'))).toEqual([2, 2]);
  });

  it('Gimli, Counter of Kills: 1 damage to the controller of an opposing creature that dies', () => {
    let s = scenario({ p0: { battlefield: ['ltr-129', R], hand: ['cn2-157'] }, p1: { battlefield: ['hob-130'] } });
    s = settle(cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'hob-130'))]] }));
    expect(s.players[1].life).toBe(19);
  });

  it('Swarming of Moria: a Treasure and amass Orcs 2', () => {
    let s = scenario({ p0: { battlefield: [R, R, R], hand: ['ltr-150'] } });
    s = settle(cast(s, 0, 'ltr-150'));
    expect(count(s, 0, 'token-treasure')).toBe(1);
    expect(count(s, 0, 'token-army')).toBe(1);
  });

  it("Ent's Fury: +1/+1 counter on power 4+, pump, then fight", () => {
    let s = scenario({ p0: { battlefield: [G, G, 'hob-133'], hand: ['ltr-164'] }, p1: { battlefield: ['hob-13'] } });
    s = settle(cast(s, 0, 'ltr-164', { targets: [[tgt(on(s, 0, 'hob-133'))], [tgt(on(s, 1, 'hob-13'))]] }));
    expect(obj(s, on(s, 0, 'hob-133')).counters['+1/+1']).toBe(1);
    expect(count(s, 1, 'hob-13')).toBe(0); // 6 damage kills the 0/5
  });

  it('Prince Imrahil: a Human Soldier on your second draw each turn', () => {
    let s = scenario({ p0: { battlefield: ['ltr-219', U, U, U, U], hand: ['w17-10'], library: [W, W] } });
    s = settle(cast(s, 0, 'w17-10', { targets: [[{ kind: 'player', id: 0 }]] }));
    expect(count(s, 0, 'token-human-soldier')).toBe(1);
  });

  it('Tom Bombadil: hexproof and indestructible with four lore counters among your Sagas', () => {
    const s = scenario({ p0: { battlefield: ['ltr-234', 'hob-104', 'hob-124'] } });
    obj(s, on(s, 0, 'hob-104')).counters.lore = 2;
    obj(s, on(s, 0, 'hob-124')).counters.lore = 2;
    expect(chars(s, obj(s, on(s, 0, 'ltr-234'))).keywords.has('indestructible')).toBe(true);
  });

  it('Shire Scarecrow: {1} for one mana of any color, once a turn', () => {
    let s = scenario({ p0: { battlefield: ['ltr-249', W, W] } });
    s.autoPay = true;
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'ltr-249'), ability: 0, color: 'G' });
    expect(s.players[0].manaPool.G).toBe(1);
    expect(fails(s, 0, { type: 'activate', source: on(s, 0, 'ltr-249'), ability: 0, color: 'G' })).toMatch(/once/);
  });

  it('Protector of Gondor and Gallant Citizen: their enter abilities', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, W, G, W], hand: ['ltr-25', 'msc-820'], library: [W] } });
    s = settle(cast(s, 0, 'ltr-25'));
    expect(count(s, 0, 'token-human-soldier')).toBe(1);
    s = settle(cast(s, 0, 'msc-820'));
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Reprieve: returns a spell to its owner\'s hand; draw', () => {
    let s = scenario({ p0: { battlefield: [R, R], hand: ['hob-100'] }, p1: { battlefield: [W, W], hand: ['ltr-26'], library: [B] } });
    s = cast(s, 0, 'hob-100');
    s = act(s, 0, { type: 'pass' });
    s = settle(act(s, 1, { type: 'cast', card: find(s, 1, 'hand', 'ltr-26'), targets: [[tgt(s.stack[0].obj)]] }));
    expect(inZone(s, 0, 'hand', 'hob-100')).toBe(true);
    expect(s.players[1].hand.length).toBe(1);
  });

  it('Isolation at Orthanc: second from the top of its owner\'s library', () => {
    let s = scenario({ p0: { battlefield: [U, U, U, U], hand: ['ltr-57'] }, p1: { battlefield: ['hob-133'], library: [B, B, B] } });
    s = settle(cast(s, 0, 'ltr-57', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    expect(obj(s, s.players[1].library[1]).def).toBe('hob-133');
  });

  it('Treason of Isengard: an instant or sorcery from the graveyard to the top, then amass Orcs 2', () => {
    let s = scenario({ p0: { battlefield: [U, U, U], hand: ['ltr-74'], graveyard: ['cn2-157'] } });
    s = settle(cast(s, 0, 'ltr-74', { targets: [[tgt(s.players[0].graveyard[0])]] }));
    expect(obj(s, s.players[0].library[0]).def).toBe('cn2-157');
    expect(count(s, 0, 'token-army')).toBe(1);
  });

  it('Trading Post: each of its four abilities', () => {
    let s = scenario({ p0: { battlefield: ['msc-224', W, W, W, W, 'hob-130', 'woe-249'], hand: ['hob-133'], graveyard: ['woe-249'], library: [W] } });
    s = settle(activate(s, 0, 'msc-224', 0, { discard: [find(s, 0, 'hand', 'hob-133')] }));
    expect(s.players[0].life).toBe(24);
    s.objects[on(s, 0, 'msc-224')].tapped = false;
    s = settle(activate(s, 0, 'msc-224', 1));
    expect(count(s, 0, 'token-goat')).toBe(1);
    s.objects[on(s, 0, 'msc-224')].tapped = false;
    s = settle(activate(s, 0, 'msc-224', 3, { sacrifice: [mine(s, 0, 'woe-249')[0]] }));
    expect(s.players[0].hand.length).toBe(1);
  });

  it("Pacifism: enchanted creature can't attack or block", () => {
    let s = scenario({ p0: { battlefield: [W, W], hand: ['msc-575'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'msc-575', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    const c = chars(s, obj(s, on(s, 1, 'hob-133')));
    expect(c.cantAttack && c.cantBlock).toBe(true);
  });

  it('Spider-UK: web-slinging (return a tapped creature); draw and gain 2 when two creatures entered', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, 'hob-130'], hand: ['msc-777'] } });
    obj(s, on(s, 0, 'hob-130')).tapped = true;
    s = settle(cast(s, 0, 'msc-777', { alt: 'web-slinging', returned: [on(s, 0, 'hob-130')] }));
    expect(count(s, 0, 'msc-777')).toBe(1);
    expect(inZone(s, 0, 'hand', 'hob-130')).toBe(true);
  });

  it('Bonehoard: living weapon; +X/+X for creature cards in graveyards', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, W], hand: ['nec-147'], graveyard: ['hob-133', 'hob-130'] } });
    s = settle(cast(s, 0, 'nec-147'));
    expect(pt(s, on(s, 0, 'token-germ'))).toEqual([2, 2]);
  });

  it('Blossom Prancer: a creature or enchantment from the top five, else gain 4', () => {
    let s = scenario({ p0: { battlefield: [G, G, G, G, G], hand: ['neo-175'], library: [W, 'hob-133', W, W, W, W] } });
    s = settle(cast(s, 0, 'neo-175'), [(q: { options: number[] }) => [q.options[0]]]);
    expect(inZone(s, 0, 'hand', 'hob-133')).toBe(true);
    s = scenario({ p0: { battlefield: [G, G, G, G, G], hand: ['neo-175'], library: [W, W, W, W, W] } });
    s = settle(cast(s, 0, 'neo-175'));
    expect(s.players[0].life).toBe(24);
  });

  it('Empty the Warrens: storm makes two more Goblins per earlier spell', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R, R], hand: ['cn2-157', 'plst-dmr-118'] }, p1: { battlefield: ['hob-130'] } });
    s = settle(cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'hob-130'))]] }));
    s = settle(cast(s, 0, 'plst-dmr-118'));
    expect(count(s, 0, 'token-goblin')).toBe(4);
  });

  it('Essence Scatter: counters a creature spell only', () => {
    let s = scenario({ p0: { battlefield: [R, R], hand: ['hob-100'] }, p1: { battlefield: [U, U], hand: ['sos-47'] } });
    s = cast(s, 0, 'hob-100');
    s = act(s, 0, { type: 'pass' });
    s = settle(act(s, 1, { type: 'cast', card: find(s, 1, 'hand', 'sos-47'), targets: [[tgt(s.stack[0].obj)]] }));
    expect(inZone(s, 0, 'graveyard', 'hob-100')).toBe(true);
  });

  it('Spider-Man, Brooklyn Visionary: fetches a basic land tapped', () => {
    let s = scenario({ p0: { battlefield: [G, G, G, G, G], hand: ['spm-115'], library: [W, G] } });
    s = settle(cast(s, 0, 'spm-115'), [(q: { options: number[] }) => [q.options[0]]]);
    expect(s.battlefield.filter((i) => obj(s, i).controller === 0 && obj(s, i).tapped).length).toBeGreaterThan(5);
  });

  it('Spider-Man India: casting a creature spell puts a counter on a creature and gives it flying', () => {
    let s = scenario({ p0: { battlefield: ['spm-151', W, W, W, W], hand: ['ltr-25'] } });
    s = settle(cast(s, 0, 'ltr-25'), [pick(find(s, 0, 'battlefield', 'spm-151'))]);
    expect(obj(s, on(s, 0, 'spm-151')).counters['+1/+1']).toBe(1);
  });

  it('Bagel and Schmear / Hot Dog Cart: Food abilities', () => {
    let s = scenario({ p0: { battlefield: ['spm-161', W, W], library: [W] } });
    s = settle(activate(s, 0, 'spm-161', 1));
    expect(s.players[0].life).toBe(23);
    s = scenario({ p0: { battlefield: [W, W, W], hand: ['spm-164'] } });
    s = settle(cast(s, 0, 'spm-164'));
    expect(count(s, 0, 'token-food')).toBe(1);
  });

  it('Savage Mansion / University Campus / Nomad Outpost / Rugged Highlands: tapped lands', () => {
    let s = scenario({ p0: { hand: ['tdm-265'] } });
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', 'tdm-265') }));
    expect(obj(s, on(s, 0, 'tdm-265')).tapped).toBe(true);
    expect(s.players[0].life).toBe(21);
  });

  it('Scorpion: connive at your end step if a creature died', () => {
    let s = scenario({ p0: { battlefield: ['spm-64', R], hand: ['cn2-157'], library: [W, W] }, p1: { battlefield: ['hob-130'] } });
    s = settle(cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'hob-130'))]] }));
    s = passUntil(s, (x) => x.pending?.kind === 'question' || x.step === 'end', 200, true);
    s = settle(s, [pick(find(s, 0, 'battlefield', 'spm-64')), (q: { options: number[] }) => [q.options[0]]]);
    expect(s.players[0].graveyard.length).toBeGreaterThan(1);
  });

  it("Electro's Bolt: 4 damage; mayhem from the graveyard after being discarded", () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R, R, 'hob-106'], hand: ['spm-77'], library: [W] }, p1: { battlefield: ['hob-133'] } });
    s = settle(activate(s, 0, 'hob-106', 0, { discard: [find(s, 0, 'hand', 'spm-77')] })); // Óin discards the Bolt
    s = settle(cast(s, 0, 'spm-77', { targets: [[tgt(on(s, 1, 'hob-133'))]] }, 'graveyard'));
    expect(obj(s, on(s, 1, 'hob-133')).damage).toBe(4);
    const late = scenario({ p0: { battlefield: [R, R], graveyard: ['spm-77'] }, p1: { battlefield: ['hob-133'] } });
    expect(() => cast(late, 0, 'spm-77', { targets: [[tgt(on(late, 1, 'hob-133'))]] }, 'graveyard')).toThrow(); // not discarded this turn
  });

  it('Molten Man: fetches a Mountain; +1/+1 per Mountain', () => {
    let s = scenario({ p0: { battlefield: [R, R, R], hand: ['spm-84'], library: [W, R] } });
    s = settle(cast(s, 0, 'spm-84'), [(q: { options: number[] }) => [q.options[0]]]);
    expect(pt(s, on(s, 0, 'spm-84'))).toEqual([4, 4]);
  });

  it('Tome Shredder: exile an instant or sorcery from the graveyard for a counter', () => {
    let s = scenario({ p0: { battlefield: ['stx-117'], graveyard: ['cn2-157'] } });
    s = activate(s, 0, 'stx-117', 0, { exile: [find(s, 0, 'graveyard', 'cn2-157')] });
    expect(s.players[0].graveyard).toHaveLength(0);
    expect(s.players[0].exile).toHaveLength(1);
    s = settle(s);
    expect(obj(s, on(s, 0, 'stx-117')).counters['+1/+1']).toBe(1);
    expect(inZone(s, 0, 'exile', 'cn2-157')).toBe(true);
  });

  it('Fresh Start: -5/-0 and no abilities', () => {
    let s = scenario({ p0: { battlefield: [U, U], hand: ['tdm-46'] }, p1: { battlefield: ['hob-116'] } });
    s = settle(cast(s, 0, 'tdm-46', { targets: [[tgt(on(s, 1, 'hob-116'))]] }));
    expect(pt(s, on(s, 1, 'hob-116'))).toEqual([-3, 1]);
    expect(chars(s, obj(s, on(s, 1, 'hob-116'))).keywords.size).toBe(0);
  });

  it('Vibrant Cityscape: sacrifice to fetch a basic tapped', () => {
    let s = scenario({ p0: { battlefield: ['tmc-82'], library: [W, G] } });
    s = settle(activate(s, 0, 'tmc-82', 0), [(q: { options: number[] }) => [q.options[0]]]);
    expect(count(s, 0, 'tmc-82')).toBe(0);
    expect(s.battlefield.filter((i) => obj(s, i).controller === 0).length).toBe(1);
  });

  it('Venus: counters equal to damage dealt to her', () => {
    let s = scenario({ p0: { battlefield: [R], hand: ['cn2-157'] }, p1: { battlefield: ['tmt-136'] } });
    s = settle(cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'tmt-136'))]] }));
    expect(obj(s, on(s, 1, 'tmt-136')).counters['+1/+1']).toBe(4);
  });

  it('Weather Maker: landfall charge counters; remove three for 3 damage', () => {
    let s = scenario({ p0: { battlefield: ['tmt-182'], hand: [W] } });
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', W) }));
    expect(obj(s, on(s, 0, 'tmt-182')).counters.charge).toBe(1);
    obj(s, on(s, 0, 'tmt-182')).counters.charge = 3;
    s = settle(activate(s, 0, 'tmt-182', 2, { targets: [[{ kind: 'player', id: 1 }]] }));
    expect(s.players[1].life).toBe(17);
  });

  it('Donatello, Way with Machines: +1/+1 counter when an artifact enters', () => {
    let s = scenario({ p0: { battlefield: ['tmt-38', W, W, W], hand: ['spm-164'] } });
    s = settle(cast(s, 0, 'spm-164'));
    expect(obj(s, on(s, 0, 'tmt-38')).counters['+1/+1']).toBe(2); // the cart and its Food
  });

  it('Blast of Genius: draw three, discard one, damage equal to its mana value', () => {
    let s = scenario({ p0: { battlefield: [U, U, U, U, R, R], hand: ['uma-197'], library: ['hob-133', W, W] } });
    s = settle(cast(s, 0, 'uma-197', { targets: [[{ kind: 'player', id: 1 }]] })); // discards the Bear (first drawn)
    expect(s.players[1].life).toBe(16);
  });

  it('Inspiration: target player draws two', () => {
    let s = scenario({ p0: { battlefield: [U, U, U, U], hand: ['w17-10'] }, p1: { library: [B, B] } });
    s = settle(cast(s, 0, 'w17-10', { targets: [[{ kind: 'player', id: 1 }]] }));
    expect(s.players[1].hand.length).toBe(2);
    void question;
  });

  it('Display of Power copies a spell; the copy may take a new target and then ceases to exist', () => {
    let s = scenario({ p0: { battlefield: [...Array(6).fill(R)], hand: ['thb-133', 'ltr-119'], library: [W, W] }, p1: { battlefield: ['hob-18'] } });
    s = cast(s, 0, 'thb-133', { targets: [[{ kind: 'player', id: 1 }]] });
    const burn = s.stack[0].obj;
    s = cast(s, 0, 'ltr-119', { targets: [[tgt(burn)]] });
    // Resolve Display: copy, choose a new target (the Lookout), then the copy and the original resolve.
    s = settle(s, [true, pick(on(s, 1, 'hob-18'))]);
    expect(count(s, 1, 'hob-18')).toBe(0);
    expect(s.players[1].life).toBe(17);
    expect(s.players[0].graveyard.map((id) => obj(s, id).def).sort()).toEqual(['ltr-119', 'thb-133']);
    expect(Object.values(s.objects).some((o) => o.memory?.copy)).toBe(false);
  });

  it('a countered copy of a spell ceases to exist too', () => {
    let s = scenario({ p0: { battlefield: [...Array(6).fill(R)], hand: ['thb-133', 'ltr-119'], library: [W, W] }, p1: { battlefield: [...Array(3).fill(U)], hand: ['ltr-68'] } });
    s = cast(s, 0, 'thb-133', { targets: [[{ kind: 'player', id: 1 }]] });
    s = cast(s, 0, 'ltr-119', { targets: [[tgt(s.stack[0].obj)]] });
    s = act(s, 0, { type: 'pass' });
    s = act(s, 1, { type: 'pass' }); // Display resolves
    s = act(s, 0, { type: 'answer', value: false }); // keep the copy's target
    const copy = s.stack[s.stack.length - 1];
    expect(copy.extra?.copy).toBe(1);
    s = act(s, 0, { type: 'pass' });
    s = settle(act(s, 1, { type: 'cast', card: find(s, 1, 'hand', 'ltr-68'), targets: [[tgt(copy.obj)]] }));
    expect(s.players[1].life).toBe(17); // only the original hit
    expect(s.players[0].graveyard.filter((id) => obj(s, id).def === 'thb-133')).toHaveLength(1);
  });
});
