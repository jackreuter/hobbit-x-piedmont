// Vintage cube partial cards made fully automated ("quick fixes" from VINTAGE_HANDOFF.md).
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { dealDamage, gainLife, makeTokens } from '../src/engine/effects';
import { protectFrom } from '../src/engine/protection';
import { apply, canBlock } from '../src/engine/engine';
import { chars, snapshot } from '../src/engine/state';
import type { GameState, PlayerId, Question, Target } from '../src/engine/types';
import { activate, cast, defaultAnswer, inZone, on, settle, tgt } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const [BEAR, BEAST, DESTINY, FABLE, BOLT, ORB] = ['hob-133', 'eld-171', 'eve-139', 'ecl-372', 'lea-161', '30a-528'];
const [GUIDE, DRC, URSINE, SOL_RING] = ['mh3-29', 'mh2-121', 'dsc-36', 'lea-269'];
const [PRIMUS, EVANGELIST, GSZ, TRACKER, NEMESIS, DISCHARGE, GREAVES, BORROWER, SKYDIVER, WST_SPIRIT] =
  ['shm-135', 'lci-34', 'mbs-81', 'soi-233', 'dsk-157', 'mh3-122', 'mrd-199', 'eld-39', 'otc-118', 'token-spirit-wst'];
const [PYROMANCER, VACUUM, SKYCLAVE, SPHINX, PARAGON, FASTBOND] = ['mh1-145', 'dsk-326', 'znr-39', 'fra-338', 'dmu-32', 'lea-192'];
const PLAINS = 'basic-plains';
const [NECROMANCY, CITY, OKOYE, DRAIN, RELIC, ONCE] = ['vis-64', 'tmc-62', 'msc-410', 'leg-65', 'eoe-52', 'eld-169'];
const [SWAMP, ISLAND] = ['basic-swamp', 'basic-island'];
const [HEXDRINKER, RING, EMRAKUL, DUNGEONEER] = ['mh1-168', 'ltr-246', 'roe-4', 'clb-660'];
/** Can player p's spell in hand target this object? (p needs priority) */
const canTargetWith = (s: GameState, p: PlayerId, id: number, target: Target) => !apply(s, p, { type: 'cast', card: id, targets: [[target]] }).error;
const [MOUNTAIN, FOREST] = ['basic-mountain', 'basic-forest'];

/** Answer a targets question with object `id`. */
const pickTarget = (id: number) => (q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === id)] : defaultAnswer(q));

describe('vintage quick fixes', () => {
  it("Questing Beast: your creatures' combat damage can't be prevented, even by protection", () => {
    const s = scenario({ p0: { battlefield: [BEAST, BEAR] }, p1: { battlefield: [BEAR] } });
    const beast = on(s, 0, BEAST), myBear = on(s, 0, BEAR), theirBear = on(s, 1, BEAR);
    protectFrom(s, theirBear, [], ['G']);
    expect(dealDamage(s, snapshot(s, s.objects[myBear]), { kind: 'object', id: theirBear }, 2, true)).toBe(2); // combat: goes through
    expect(dealDamage(s, snapshot(s, s.objects[beast]), { kind: 'object', id: theirBear }, 2, false)).toBe(0); // not combat: prevented
    protectFrom(s, myBear, [], ['G']);
    expect(dealDamage(s, snapshot(s, s.objects[theirBear]), { kind: 'object', id: myBear }, 2, true)).toBe(0); // the opponent's creatures: still prevented
  });

  it('Figure of Destiny: each stage sets its creature types; flying and first strike stay if it goes back to 2/2', () => {
    let s = scenario({ p0: { battlefield: [DESTINY, ...Array(10).fill(MOUNTAIN)] } });
    const fig = on(s, 0, DESTINY);
    s = settle(activate(s, 0, DESTINY, 0));
    expect(chars(s, s.objects[fig]).subtypes).toEqual(['Kithkin', 'Spirit']);
    s = settle(activate(s, 0, DESTINY, 1));
    expect(chars(s, s.objects[fig]).subtypes).toEqual(['Kithkin', 'Spirit', 'Warrior']);
    s = settle(activate(s, 0, DESTINY, 2));
    let ch = chars(s, s.objects[fig]);
    expect(ch.subtypes).toEqual(['Kithkin', 'Spirit', 'Warrior', 'Avatar']);
    expect([ch.power, ch.toughness, ch.keywords.has('flying'), ch.keywords.has('first strike')]).toEqual([8, 8, true, true]);
    s.players[0].manaPool.R = 1;
    s = settle(activate(s, 0, DESTINY, 0));
    ch = chars(s, s.objects[fig]);
    expect([ch.power, ch.toughness, ch.keywords.has('flying')]).toEqual([2, 2, true]);
    expect(ch.subtypes).toEqual(['Kithkin', 'Spirit']);
  });

  it('Figure of Fable at its last stage is a 7/8 Kithkin Avatar with protection from each opponent', () => {
    let s = scenario({ p0: { battlefield: [FABLE, ...Array(10).fill(FOREST)] }, p1: { battlefield: [MOUNTAIN], hand: [BOLT] } });
    const fig = on(s, 0, FABLE);
    for (const i of [0, 1, 2]) s = settle(activate(s, 0, FABLE, i));
    const ch = chars(s, s.objects[fig]);
    expect(ch.subtypes).toEqual(['Kithkin', 'Avatar']);
    expect([ch.power, ch.toughness]).toEqual([7, 8]);
    expect(ch.protectionFrom).toEqual([1]);
    s = act(s, 0, { type: 'pass' });
    expect(apply(s, 1, { type: 'cast', card: s.players[1].hand[0], targets: [[tgt(fig)]] }).error).toMatch(/target/i);
  });

  it('Guide of Souls: paying {E}{E}{E} as you attack gives two +1/+1 counters, a flying counter, and makes it an Angel', () => {
    let s = scenario({ p0: { battlefield: [GUIDE, BEAR] } });
    s.players[0].energy = 3;
    const bear = on(s, 0, BEAR);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers', 20);
    s = act(s, 0, { type: 'attack', attackers: [bear] });
    s = settle(s, [(q: Question) => (q.kind === 'objects' ? [bear] : defaultAnswer(q))]);
    expect(s.objects[bear].counters['+1/+1']).toBe(2);
    expect(chars(s, s.objects[bear]).keywords.has('flying')).toBe(true);
    expect(chars(s, s.objects[bear]).subtypes).toContain('Angel');
    expect(s.players[0].energy).toBe(0);
  });

  it("Dragon's Rage Channeler attacks each combat if able, but only with delirium", () => {
    const attackStep = (gy: string[]) => {
      const s = scenario({ p0: { battlefield: [DRC], graveyard: gy } });
      return { s: passUntil(s, (x) => x.pending?.kind === 'attackers', 20), drc: on(s, 0, DRC) };
    };
    let { s, drc } = attackStep([FOREST, BEAR, BOLT, SOL_RING]);
    expect(apply(s, 0, { type: 'attack', attackers: [] }).error).toMatch(/must attack/);
    expect(apply(s, 0, { type: 'attack', attackers: [drc] }).error).toBeUndefined();
    ({ s } = attackStep([FOREST, BEAR]));
    expect(apply(s, 0, { type: 'attack', attackers: [] }).error).toBeUndefined();
  });

  it('Ursine Monstrosity attacks this combat if able after its beginning-of-combat trigger', () => {
    let s = scenario({ p0: { battlefield: [URSINE], library: [BEAR, BEAR, BEAR] } });
    s = passUntil(s, (x) => x.pending?.kind === 'attackers', 30);
    expect(apply(s, 0, { type: 'attack', attackers: [] }).error).toMatch(/must attack/);
  });

  it('Woodfall Primus has persist: it comes back once with a -1/-1 counter', () => {
    let s = scenario({ p0: { battlefield: [PRIMUS] }, p1: { battlefield: [ORB, MOUNTAIN, MOUNTAIN] } });
    s = act(s, 0, { type: 'pass' });
    s = settle(activate(s, 1, ORB, 0, { targets: [[tgt(on(s, 0, PRIMUS))]] })); // it comes back, and its ETB destroys a Mountain
    const back = on(s, 0, PRIMUS);
    expect(back).toBeDefined();
    expect(s.objects[back].counters['-1/-1']).toBe(1);
  });

  it('Sanguine Evangelist has battle cry', () => {
    let s = scenario({ p0: { battlefield: [EVANGELIST, BEAR] } });
    const bear = on(s, 0, BEAR), evangelist = on(s, 0, EVANGELIST);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers', 20);
    s = settle(act(s, 0, { type: 'attack', attackers: [evangelist, bear] }));
    expect(chars(s, s.objects[bear]).power).toBe(5);
    expect(chars(s, s.objects[evangelist]).power).toBe(2); // a 2/1: not itself
  });

  it("Green Sun's Zenith shuffles itself into its owner's library", () => {
    let s = scenario({ p0: { battlefield: [FOREST, FOREST, FOREST, FOREST], hand: [GSZ], library: [TRACKER, BEAR] } });
    s = settle(cast(s, 0, GSZ, { x: 3 }), [(q: Question) => (q.kind === 'objects' && q.options.length ? [q.options[0]] : defaultAnswer(q))]);
    expect(on(s, 0, TRACKER)).toBeDefined();
    expect(inZone(s, 0, 'library', GSZ)).toBe(true);
    expect(inZone(s, 0, 'graveyard', GSZ)).toBe(false);
  });

  it('Tireless Tracker gets a +1/+1 counter when you sacrifice a Clue', () => {
    let s = scenario({ p0: { battlefield: [TRACKER, FOREST, FOREST], library: [BEAR, BEAR] } });
    const [clue] = makeTokens(s, 'token-clue', 0, 1);
    s = settle(act(s, 0, { type: 'activate', source: clue, ability: 0 }));
    expect(s.objects[on(s, 0, TRACKER)].counters['+1/+1']).toBe(1);
    expect(s.players[0].hand).toHaveLength(1);
  });

  it("Screaming Nemesis: a player it damages this way can't gain life for the rest of the game", () => {
    let s = scenario({ p0: { battlefield: [NEMESIS] }, p1: { battlefield: [MOUNTAIN], hand: [BOLT] } });
    s = act(s, 0, { type: 'pass' });
    s = settle(cast(s, 1, BOLT, { targets: [[tgt(on(s, 0, NEMESIS))]] }), [(q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'player' && t.id === 1)] : defaultAnswer(q))]);
    expect(s.players[1].life).toBe(17);
    expect(s.players[1].noLifeGain).toBe(true);
    gainLife(s, 1, 5);
    expect(s.players[1].life).toBe(17);
  });

  it('Galvanic Discharge: get three energy, pay any amount for that much damage, keep the rest', () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN], hand: [DISCHARGE] }, p1: { battlefield: [BEAR] } });
    s.players[0].energy = 1;
    const bear = on(s, 1, BEAR);
    s = settle(cast(s, 0, DISCHARGE, { targets: [[tgt(bear)]] }), [(q: Question) => (q.kind === 'option' ? q.options.indexOf('2') : defaultAnswer(q))]);
    expect(s.objects[bear].damage).toBe(2);
    expect(s.players[0].energy).toBe(2);
  });

  it('Lightning Greaves gives shroud: not even its controller can target the creature', () => {
    const s = scenario({ p0: { battlefield: [GREAVES, BEAR, MOUNTAIN], hand: [BOLT] } });
    const bear = on(s, 0, BEAR);
    s.objects[on(s, 0, GREAVES)].attachedTo = bear;
    expect(chars(s, s.objects[bear]).keywords.has('shroud')).toBe(true);
    expect(apply(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[tgt(bear)]] }).error).toMatch(/target/i);
  });

  it("Brazen Borrower blocks only flyers; Wan Shi Tong's Spirits can't block non-Spirits", () => {
    const s = scenario({ p0: { battlefield: [BORROWER, BEAR] }, p1: { battlefield: [BEAR, SKYDIVER] } });
    const borrower = s.objects[on(s, 0, BORROWER)];
    expect(canBlock(s, borrower, s.objects[on(s, 1, BEAR)])).toBe(false);
    expect(canBlock(s, borrower, s.objects[on(s, 1, SKYDIVER)])).toBe(true);
    const [spirit] = makeTokens(s, WST_SPIRIT, 0, 1);
    expect(canBlock(s, s.objects[spirit], s.objects[on(s, 1, BEAR)])).toBe(false);
  });

  it('Seasoned Pyromancer: {3}{R}{R}, exile it from your graveyard: two 1/1 Elementals', () => {
    let s = scenario({ p0: { battlefield: Array(5).fill(MOUNTAIN), graveyard: [PYROMANCER] } });
    s = settle(activate(s, 0, PYROMANCER, 0, {}, 'graveyard'));
    expect(s.battlefield.filter((id) => s.objects[id].def === 'token-elemental-red')).toHaveLength(2);
    expect(inZone(s, 0, 'exile', PYROMANCER)).toBe(true);
  });

  it('Ghost Vacuum returns creature cards as 1/1 Spirits with flying', () => {
    let s = scenario({ p0: { battlefield: [VACUUM, ...Array(6).fill(MOUNTAIN)] }, p1: { graveyard: [BEAR] } });
    s = settle(activate(s, 0, VACUUM, 0, { targets: [[tgt(s.players[1].graveyard[0])]] }));
    s.objects[on(s, 0, VACUUM)].tapped = false;
    s = settle(activate(s, 0, VACUUM, 1));
    const bear = on(s, 0, BEAR);
    const ch = chars(s, s.objects[bear]);
    expect([ch.power, ch.toughness, ch.keywords.has('flying')]).toEqual([1, 1, true]);
    expect(ch.subtypes).toContain('Spirit');
  });

  it("Skyclave Apparition: when it leaves, the exiled card's owner gets an X/X Illusion", () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS, ORB, MOUNTAIN], hand: [SKYCLAVE] }, p1: { battlefield: [SOL_RING] } });
    const ring = on(s, 1, SOL_RING);
    s = settle(cast(s, 0, SKYCLAVE), [pickTarget(ring)]);
    expect(inZone(s, 1, 'exile', SOL_RING)).toBe(true);
    s = settle(activate(s, 0, ORB, 0, { targets: [[tgt(on(s, 0, SKYCLAVE))]] }));
    const illusion = s.battlefield.find((id) => s.objects[id].def === 'token-illusion-x');
    expect(illusion).toBeDefined();
    expect(s.objects[illusion!].controller).toBe(1);
    expect(chars(s, s.objects[illusion!]).power).toBe(1);
    expect(inZone(s, 1, 'exile', SOL_RING)).toBe(true); // it stays exiled
  });

  it("Sphinx of False Conclusions: when it dies, if it isn't a token, a token copy", () => {
    let s = scenario({ p0: { battlefield: [SPHINX, ORB, MOUNTAIN] } });
    s = settle(activate(s, 0, ORB, 0, { targets: [[tgt(on(s, 0, SPHINX))]] }));
    const copy = on(s, 0, SPHINX);
    expect(copy).toBeDefined();
    expect(s.objects[copy].token).toBe(true);
  });

  it('Serra Paragon: a land played from the graveyard is exiled when it goes to a graveyard, and you gain 2 life', () => {
    let s = scenario({ p0: { battlefield: [PARAGON, ORB, MOUNTAIN], graveyard: [PLAINS] } });
    s = settle(act(s, 0, { type: 'playLand', card: s.players[0].graveyard[0] }));
    const plains = on(s, 0, PLAINS);
    expect(s.objects[plains].memory?.paragon).toBe(1);
    s = settle(activate(s, 0, ORB, 0, { targets: [[tgt(plains)]] }));
    expect(inZone(s, 0, 'exile', PLAINS)).toBe(true);
    expect(s.players[0].life).toBe(22);
  });

  it('Fastbond: 1 damage for each land played after the first this turn', () => {
    let s = scenario({ p0: { battlefield: [FASTBOND], hand: [FOREST, FOREST, FOREST] } });
    for (let i = 0; i < 3; i++) s = settle(act(s, 0, { type: 'playLand', card: s.players[0].hand[0] }));
    expect(s.players[0].life).toBe(18);
  });

  it('Necromancy cast at instant speed: it and its creature are sacrificed at the cleanup step', () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN] }, p1: { battlefield: [SWAMP, SWAMP, SWAMP], hand: [NECROMANCY], graveyard: [BEAR] } });
    s = act(s, 0, { type: 'pass' }); // player 1 casts it on player 0's turn
    s = settle(cast(s, 1, NECROMANCY, { targets: [[tgt(s.players[1].graveyard[0])]] }));
    expect(on(s, 1, BEAR)).toBeDefined();
    s = passUntil(s, (x) => x.active === 1, 60, true);
    expect(s.battlefield.some((id) => s.objects[id].def === BEAR || s.objects[id].def === NECROMANCY)).toBe(false); // on() throws when missing
    expect(inZone(s, 1, 'graveyard', BEAR)).toBe(true);
  });

  it('Necromancy cast as a sorcery stays', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, SWAMP, SWAMP], hand: [NECROMANCY], graveyard: [BEAR] } });
    s = settle(cast(s, 0, NECROMANCY, { targets: [[tgt(s.players[0].graveyard[0])]] }));
    s = passUntil(s, (x) => x.active === 1, 60, true);
    expect(on(s, 0, BEAR)).toBeDefined();
  });

  it('City of Brass deals 1 damage whenever it becomes tapped (not only for mana)', () => {
    let s = scenario({ p0: { battlefield: [CITY] } });
    const city = on(s, 0, CITY);
    s = settle(activate(s, 0, CITY, 0, { color: 'R' }));
    expect(s.players[0].life).toBe(19);
    s.objects[city].tapped = false;
    s = act(s, 0, { type: 'pass' });
    s = settle(act(s, 1, { type: 'pass' }));
    expect(s.players[0].life).toBe(19);
  });

  it('Okoye: the chosen creature gets double strike and trample when it attacks the monarch', () => {
    let s = scenario({ p0: { battlefield: [OKOYE, BEAR] } });
    s.monarch = 1;
    const bear = on(s, 0, BEAR);
    s = passUntil(s, (x) => x.step === 'beginCombat', 20);
    s = settle(s, [pickTarget(bear)]);
    expect(s.objects[bear].counters['+1/+1']).toBe(1);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers', 20);
    s = settle(act(s, 0, { type: 'attack', attackers: [bear] }));
    const ch = chars(s, s.objects[bear]);
    expect(ch.keywords.has('double strike') && ch.keywords.has('trample')).toBe(true);
  });

  it('Mana Drain adds {C} equal to the countered spell\'s mana value at your next main phase', () => {
    let s = scenario({ p0: { battlefield: [SWAMP], hand: [SOL_RING] }, p1: { battlefield: [ISLAND, ISLAND], hand: [DRAIN] } });
    s = cast(s, 0, SOL_RING);
    s = act(s, 0, { type: 'pass' });
    s = settle(cast(s, 1, DRAIN, { targets: [[tgt(s.stack[0].obj)]] }));
    expect(inZone(s, 0, 'graveyard', SOL_RING)).toBe(true);
    s = passUntil(s, (x) => x.active === 1 && x.step === 'main1' && !x.stack.length && !x.triggerQueue.length, 200, true);
    expect(s.players[1].manaPool.C).toBe(1);
  });

  it('Cryogen Relic: {1}{U}, sacrifice: a stun counter on up to one target tapped creature', () => {
    let s = scenario({ p0: { battlefield: [RELIC, ISLAND, ISLAND], library: [BEAR, BEAR] }, p1: { battlefield: [BEAR] } });
    const bear = on(s, 1, BEAR);
    s.objects[bear].tapped = true;
    s = settle(activate(s, 0, RELIC, 0, { targets: [[tgt(bear)]] }));
    expect(s.objects[bear].counters.stun).toBe(1);
    expect(s.players[0].hand).toHaveLength(1); // it left: draw a card
  });

  it('Once Upon a Time is free as your first spell of the game, not after', () => {
    let s = scenario({ p0: { hand: [ONCE, ONCE], library: [BEAR, BEAR, BEAR, BEAR, BEAR, BEAR] } });
    s = settle(cast(s, 0, ONCE, { alt: 'free (your first spell this game)' }));
    expect(apply(s, 0, { type: 'cast', card: s.players[0].hand.find((id) => s.objects[id].def === ONCE)!, alt: 'free (your first spell this game)' }).error).toBeDefined();
  });

  it('Hexdrinker: protection from instants at level 3, from everything at level 8', () => {
    let s = scenario({ p0: { battlefield: [HEXDRINKER, MOUNTAIN, MOUNTAIN, ORB], hand: [BOLT] }, p1: { battlefield: [BEAR] } });
    const hex = on(s, 0, HEXDRINKER), bolt = s.players[0].hand[0];
    expect(canTargetWith(s, 0, bolt, tgt(hex))).toBe(true);
    s.objects[hex].counters.level = 3;
    expect(canTargetWith(s, 0, bolt, tgt(hex))).toBe(false);
    expect(apply(s, 0, { type: 'activate', source: on(s, 0, ORB), ability: 0, targets: [[tgt(hex)]] }).error).toBeUndefined(); // an artifact's ability: fine
    s.objects[hex].counters.level = 8;
    expect(apply(s, 0, { type: 'activate', source: on(s, 0, ORB), ability: 0, targets: [[tgt(hex)]] }).error).toBeDefined();
    expect(canBlock(s, s.objects[on(s, 1, BEAR)], s.objects[hex])).toBe(false);
    expect(dealDamage(s, snapshot(s, s.objects[on(s, 1, BEAR)]), tgt(hex), 3, true)).toBe(0);
  });

  it('The One Ring: cast, you have protection from everything until your next turn', () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN, MOUNTAIN, MOUNTAIN, MOUNTAIN], hand: [RING] }, p1: { battlefield: [MOUNTAIN], hand: [BOLT] } });
    s = settle(cast(s, 0, RING));
    expect(s.players[0].protectedFromEverything).toBe(true);
    s = passUntil(s, (x) => x.active === 1 && x.step === 'main1', 60, true);
    expect(canTargetWith(s, 1, s.players[1].hand.find((id) => s.objects[id].def === BOLT)!, { kind: 'player', id: 0 })).toBe(false);
    s = passUntil(s, (x) => x.active === 0 && x.step === 'main1', 60, true);
    expect(s.players[0].protectedFromEverything).toBe(false);
  });

  it("Emrakul has protection from colored spells, but not from colorless ones or abilities", () => {
    const s = scenario({ p0: { battlefield: [EMRAKUL] }, p1: { battlefield: [MOUNTAIN, ORB], hand: [BOLT] } });
    const emrakul = on(s, 0, EMRAKUL);
    const t = act(s, 0, { type: 'pass' });
    expect(canTargetWith(t, 1, t.players[1].hand[0], tgt(emrakul))).toBe(false);
    expect(apply(t, 1, { type: 'activate', source: on(t, 1, ORB), ability: 0, targets: [[tgt(emrakul)]] }).error).toBeUndefined();
  });

  it('Seasoned Dungeoneer gives protection from creatures: it can\'t be blocked by creatures', () => {
    let s = scenario({ p0: { battlefield: [DUNGEONEER], library: [BEAR, BEAR] }, p1: { battlefield: [BEAR] } });
    const dungeoneer = on(s, 0, DUNGEONEER);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers', 30);
    s = settle(act(s, 0, { type: 'attack', attackers: [dungeoneer] }), [pickTarget(dungeoneer)]);
    expect(chars(s, s.objects[dungeoneer]).protectionFromTypes).toContain('Creature');
    expect(canBlock(s, s.objects[on(s, 1, BEAR)], s.objects[dungeoneer])).toBe(false);
  });
});
