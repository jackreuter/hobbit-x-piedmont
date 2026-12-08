// Vintage cube partial cards made fully automated: ward—pay life, cost discounts, channel, Adventures, and more.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { becomeMonarch, discard, draw, makeTokens } from '../src/engine/effects';
import { chars } from '../src/engine/state';
import { getDef } from '../src/engine/registry';
import { apply } from '../src/engine/engine';
import { activatedOf } from '../src/engine/abilities';
import type { Question } from '../src/engine/types';
import { activate, cast, defaultAnswer, inZone, on, player, settle, tgt } from './cardkit';
import { act, find, passUntil, scenario } from './helpers';

const [WITCH, VIRTUE, TOUCH, OTAWARA, GADGETEER, ZIRDA, FOMO, JAILER, LEOVOLD, BLIGHTSTEEL, VAULT, COMET] =
  ['stx-306', 'woe-38', 'neo-40', 'neo-271', 'mkm-57', 'iko-233', 'dsk-136', 'cn2-18', 'cn2-77', 'mbs-99', 'me4-234', 'mb2-79'];
const [BEAR, BOLT, ORB, SOL_RING] = ['hob-133', 'lea-161', '30a-528', 'lea-269'];
const [GORYO, BREACH, NOG] = ['bok-67', 'chk-193', 'trk-249'];
const [WINDS, RHONAS, METAMORPHOSIS, CRAB, KAPPA, SASH] = ['mh1-37', 'mh3-152', 'dsc-21', 'mh3-85', 'nec-14', 'neo-26'];
const SWAMP = 'basic-swamp';
const [SPELLBINDER, PEACEKEEPER, CHARIOT, SAHEELI, JEWEL, RIDDLER, ROBBER] = ['stx-17', 'dmu-383', 'khm-169', 'war-234', 'c18-54', 'eoe-72', 'eld-138'];
const [MOUNTAIN, PLAINS, ISLAND, FOREST] = ['basic-mountain', 'basic-plains', 'basic-island', 'basic-forest'];
const yes = (q: Question) => (q.kind === 'yesno' ? true : defaultAnswer(q));
const no = (q: Question) => (q.kind === 'yesno' ? false : defaultAnswer(q));

describe('vintage batch 11', () => {
  it('Sedgemoor Witch: ward—pay 3 life, or the spell is countered', () => {
    const start = scenario({ p0: { battlefield: [WITCH] }, p1: { battlefield: [MOUNTAIN], hand: [BOLT] } });
    const witch = on(start, 0, WITCH);
    let s = act(start, 0, { type: 'pass' });
    s = settle(cast(s, 1, BOLT, { targets: [[tgt(witch)]] }), [yes, yes, yes]);
    expect(s.players[1].life).toBe(17);
    expect(inZone(s, 0, 'graveyard', WITCH)).toBe(true);
    s = act(start, 0, { type: 'pass' });
    s = settle(cast(s, 1, BOLT, { targets: [[tgt(witch)]] }), [no, no, no]);
    expect(s.players[1].life).toBe(20);
    expect(s.battlefield.includes(witch)).toBe(true);
  });

  it('Virtue of Loyalty: its Adventure makes a 2/2 vigilant Knight, then the card waits in exile', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS], hand: [VIRTUE] } });
    s = settle(cast(s, 0, VIRTUE, { adventure: true }));
    expect(s.battlefield.some((id) => s.objects[id].def === 'token-knight-vigilance')).toBe(true);
    expect(inZone(s, 0, 'exile', VIRTUE)).toBe(true);
  });

  it('Touch the Spirit Realm: channel exiles an artifact or creature until the next end step', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS], hand: [TOUCH] }, p1: { battlefield: [BEAR] } });
    s = settle(activate(s, 0, TOUCH, 0, { targets: [[tgt(on(s, 1, BEAR))]] }, 'hand'));
    expect(inZone(s, 1, 'exile', BEAR)).toBe(true);
    s = passUntil(s, (x) => x.step === 'end' && !x.stack.length && !x.triggerQueue.length && x.battlefield.some((id) => x.objects[id].def === BEAR), 60, true);
    expect(on(s, 1, BEAR)).toBeDefined();
  });

  it('Otawara: channel costs {1} less for each legendary creature you control', () => {
    const without = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND], hand: [OTAWARA] }, p1: { battlefield: [BEAR] } });
    const card = (s: typeof without) => find(s, 0, 'hand', OTAWARA);
    const channelIndex = 1; // 0 is "{T}: Add {U}." (battlefield)
    expect(apply(without, 0, { type: 'activate', source: card(without), ability: channelIndex, targets: [[tgt(on(without, 1, BEAR))]] }).error).toBeDefined();
    const withZirda = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND, ZIRDA], hand: [OTAWARA] }, p1: { battlefield: [BEAR] } });
    expect(apply(withZirda, 0, { type: 'activate', source: card(withZirda), ability: channelIndex, targets: [[tgt(on(withZirda, 1, BEAR))]] }).error).toBeUndefined();
  });

  it("Forensic Gadgeteer and Zirda discount activated abilities, never below one mana", () => {
    for (const [helper, lands] of [[GADGETEER, 1], [ZIRDA, 1]] as const) {
      const s = scenario({ p0: { battlefield: [helper, ...Array(lands).fill(ISLAND)], library: [BEAR, BEAR] } });
      const [clue] = makeTokens(s, 'token-clue', 0, 1);
      const r = apply(s, 0, { type: 'activate', source: clue, ability: 0 });
      expect(r.error).toBeUndefined(); // {2} became {1}
    }
    const both = scenario({ p0: { battlefield: [GADGETEER, ZIRDA] }, p1: {} });
    const [clue] = makeTokens(both, 'token-clue', 0, 1);
    expect(apply(both, 0, { type: 'activate', source: clue, ability: 0 }).error).toBeDefined(); // still {1}
  });

  it('Fear of Missing Out with delirium: untap a creature, and an additional combat phase', () => {
    let s = scenario({ p0: { battlefield: [FOMO], graveyard: [BEAR, BOLT, FOREST, SOL_RING] } });
    const fomo = on(s, 0, FOMO);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers', 20);
    s = settle(act(s, 0, { type: 'attack', attackers: [fomo] }));
    expect(s.objects[fomo].tapped).toBe(false);
    expect(s.extraCombats).toBe(1);
  });

  it('Palace Jailer: the creature returns when an opponent becomes the monarch, even after Jailer has left', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS, PLAINS, ORB, MOUNTAIN], hand: [JAILER] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, JAILER));
    expect(inZone(s, 1, 'exile', BEAR)).toBe(true);
    s = settle(activate(s, 0, ORB, 0, { targets: [[tgt(on(s, 0, JAILER))]] }));
    becomeMonarch(s, 1);
    expect(on(s, 1, BEAR)).toBeDefined();
  });

  it('Leovold: being targeted yourself by an opponent draws a card', () => {
    let s = scenario({ p0: { battlefield: [LEOVOLD], library: [BEAR, BEAR] }, p1: { battlefield: [MOUNTAIN], hand: [BOLT] } });
    s = act(s, 0, { type: 'pass' });
    s = settle(cast(s, 1, BOLT, { targets: [[player(0)]] }), [yes]);
    expect(s.players[0].hand).toHaveLength(1);
  });

  it('Blightsteel Colossus is shuffled into the library instead of going to a graveyard (a replacement)', () => {
    const s = scenario({ p0: { hand: [BLIGHTSTEEL], library: [BEAR, BEAR, BEAR] } });
    discard(s, s.players[0].hand[0]);
    expect(inZone(s, 0, 'graveyard', BLIGHTSTEEL)).toBe(false);
    expect(inZone(s, 0, 'library', BLIGHTSTEEL)).toBe(true);
    expect(s.players[0].library).toHaveLength(4);
  });

  it('Time Vault: skip your turn to untap it', () => {
    let s = scenario({ p0: { library: [BEAR, BEAR, BEAR] }, p1: { battlefield: [VAULT], library: [BEAR, BEAR, BEAR] } });
    const vault = on(s, 1, VAULT);
    s.objects[vault].tapped = true;
    const turn = s.turn;
    s = passUntil(s, (x) => x.pending?.kind === 'question', 60, true);
    s = settle(s, [yes]);
    s = passUntil(s, (x) => x.step === 'main1', 30, true);
    expect(s.active).toBe(0); // player 1's turn was skipped
    expect(s.turn).toBe(turn + 2);
    expect(s.objects[vault].tapped).toBe(false);
  });

  it("Comet's extra loyalty activations: two more this turn", () => {
    let s = scenario({ p0: { battlefield: [COMET], library: Array(10).fill(BEAR) } });
    const comet = on(s, 0, COMET);
    s.objects[comet].counters.loyalty = 5;
    s = settle(activate(s, 0, COMET, 0), [(q: Question) => defaultAnswer(q)]);
    expect(apply(s, 0, { type: 'activate', source: comet, ability: 0 }).error).toBeDefined(); // normally once
    s.turnFlags[`extraLoyalty:${comet}`] = 2; // what a 6 sets (the roll itself is random)
    const paid = activate(s, 0, COMET, 0); // allowed again; one extra used as it's paid (before its die roll)
    expect(paid.turnFlags[`extraLoyalty:${comet}`]).toBe(1);
    s.turnFlags[`extraLoyalty:${comet}`] = 0;
    expect(apply(s, 0, { type: 'activate', source: comet, ability: 0 }).error).toBeDefined();
  });

  it('Elite Spellbinder: the exiled card stays playable by its owner for {2} more', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS], hand: [SPELLBINDER] }, p1: { battlefield: [MOUNTAIN, MOUNTAIN], hand: [BOLT] } });
    const exileFirst = (q: Question) => (q.kind === 'objects' && q.options.length ? [q.options[0]] : defaultAnswer(q));
    s = settle(cast(s, 0, SPELLBINDER), [exileFirst, exileFirst]);
    const bolt = find(s, 1, 'exile', BOLT);
    s = act(s, 0, { type: 'pass' });
    expect(apply(s, 1, { type: 'cast', card: bolt, targets: [[player(0)]] }).error).toBeDefined(); // {R} + {2} with two Mountains: not enough
    s.players[1].manaPool.C = 1;
    expect(apply(s, 1, { type: 'cast', card: bolt, targets: [[player(0)]] }).error).toBeUndefined();
  });

  it("Anointed Peacekeeper: the chosen name costs opponents {2} more, spells and abilities", () => {
    const s = scenario({ p0: { battlefield: [PEACEKEEPER] }, p1: { battlefield: [MOUNTAIN, MOUNTAIN, ORB], hand: [BOLT] } });
    s.objects[on(s, 0, PEACEKEEPER)].memory = { chosenName: 'Lightning Bolt' };
    let t = act(s, 0, { type: 'pass' });
    expect(apply(t, 1, { type: 'cast', card: t.players[1].hand[0], targets: [[player(0)]] }).error).toBeDefined();
    s.objects[on(s, 0, PEACEKEEPER)].memory = { chosenName: 'Chaos Orb' };
    t = act(s, 0, { type: 'pass' });
    expect(apply(t, 1, { type: 'cast', card: t.players[1].hand[0], targets: [[player(0)]] }).error).toBeUndefined();
    expect(apply(t, 1, { type: 'activate', source: on(t, 1, ORB), ability: 0, targets: [[tgt(on(t, 0, PEACEKEEPER))]] }).error).toBeDefined(); // its {1} becomes {3}: two Mountains aren't enough
  });

  it("Esika's Chariot: crew 4, and attacking copies a token you control", () => {
    let s = scenario({ p0: { battlefield: [CHARIOT, BEAR] } });
    const chariot = on(s, 0, CHARIOT);
    const [cat] = makeTokens(s, 'token-cat', 0, 1);
    s = settle(act(s, 0, { type: 'activate', source: chariot, ability: 0, crew: [on(s, 0, BEAR)] }));
    expect(chars(s, s.objects[chariot]).types).toContain('Creature');
    s = passUntil(s, (x) => x.pending?.kind === 'attackers', 20);
    s = settle(act(s, 0, { type: 'attack', attackers: [chariot] }), [(q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === cat)] : defaultAnswer(q))]);
    expect(s.battlefield.filter((id) => s.objects[id].def === 'token-cat')).toHaveLength(2);
  });

  it("Saheeli's −2: an artifact becomes a copy of another permanent until end of turn, still an artifact", () => {
    let s = scenario({ p0: { battlefield: [SAHEELI, SOL_RING, BEAR] } });
    s.objects[on(s, 0, SAHEELI)].counters.loyalty = 5;
    const ring = on(s, 0, SOL_RING);
    s = settle(activate(s, 0, SAHEELI, 0, { targets: [[tgt(ring)], [tgt(on(s, 0, BEAR))]] }));
    expect(s.objects[ring].def).toBe(BEAR);
    expect(chars(s, s.objects[ring]).types).toEqual(expect.arrayContaining(['Creature', 'Artifact']));
    s = passUntil(s, (x) => x.active === 1, 60, true);
    expect(s.objects[ring].def).toBe(SOL_RING);
  });

  it('Coveted Jewel: unblocked attackers give their player three cards and the Jewel', () => {
    let s = scenario({ p0: { battlefield: [BEAR], library: [BOLT, BOLT, BOLT] }, p1: { battlefield: [JEWEL] } });
    const jewel = on(s, 1, JEWEL);
    s.objects[jewel].tapped = true;
    s = passUntil(s, (x) => x.pending?.kind === 'attackers', 20);
    s = act(s, 0, { type: 'attack', attackers: [on(s, 0, BEAR)] });
    s = passUntil(s, (x) => x.step === 'combatDamage' || x.objects[jewel].controller === 0, 30);
    s = settle(s);
    expect(s.objects[jewel].controller).toBe(0);
    expect(s.objects[jewel].tapped).toBe(false);
    expect(s.players[0].hand).toHaveLength(3);
  });

  it('Quantum Riddler: with one or fewer cards in hand, draws one more', () => {
    const s = scenario({ p0: { battlefield: [RIDDLER], hand: [BOLT], library: [BEAR, BEAR, BEAR, BEAR] } });
    draw(s, 0, 1);
    expect(s.players[0].hand).toHaveLength(3);
    draw(s, 0, 1); // three in hand now: no extra
    expect(s.players[0].hand).toHaveLength(4);
  });

  it('Robber of the Rich: the exiled card stays castable on later turns you attack with a Rogue', () => {
    let s = scenario({ p0: { battlefield: [ROBBER, MOUNTAIN] }, p1: { hand: [BOLT, BOLT, BOLT], library: [BOLT, BEAR] } });
    const robber = on(s, 0, ROBBER);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers', 20);
    s = settle(act(s, 0, { type: 'attack', attackers: [robber] }));
    const exiled = s.players[1].exile[0];
    expect(s.mayPlay.find((m) => m.id === exiled)?.rogueTurnsOnly).toBe(true);
    s = passUntil(s, (x) => x.active === 0 && x.turn > 3 && x.step === 'main1', 200, true);
    expect(apply(s, 0, { type: 'cast', card: exiled, targets: [[player(1)]] }).error).toBeDefined(); // no Rogue attack yet this turn
  });

  it("Splice onto Arcane: Goryo's Vengeance spliced onto Through the Breach", () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN, ...Array(7).fill('basic-swamp')], hand: [BREACH, GORYO, BEAR], graveyard: [NOG] } }); // {4}{R} + splice {2}{B}
    const nog = s.players[0].graveyard[0];
    s = settle(cast(s, 0, BREACH), [yes, (q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === nog)] : defaultAnswer(q)),
      (q: Question) => (q.kind === 'objects' && q.options.length ? [q.options[0]] : defaultAnswer(q)), yes, yes, yes]);
    expect(on(s, 0, NOG)).toBeDefined(); // Goryo's part
    expect(on(s, 0, BEAR)).toBeDefined(); // Through the Breach
    expect(inZone(s, 0, 'hand', GORYO)).toBe(true); // a spliced card stays in hand
  });

  it("Splice onto Arcane needs an Arcane spell", () => {
    const s = scenario({ p0: { battlefield: [MOUNTAIN, 'basic-swamp', 'basic-swamp', 'basic-swamp'], hand: [BOLT, GORYO], graveyard: [NOG] } });
    const r = apply(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[player(1)]] });
    expect(r.error).toBeUndefined();
    expect(r.state!.pending?.kind).not.toBe('question'); // no splice offered onto Lightning Bolt
  });

  it('Winds of Abandon overloaded exiles each creature you don\'t control; they search for basics', () => {
    let s = scenario({ p0: { battlefield: Array(6).fill(PLAINS), hand: [WINDS] }, p1: { battlefield: [BEAR, BEAR], library: [FOREST, FOREST, ISLAND] } });
    s = settle(cast(s, 0, WINDS, { alt: 'overload', targets: [] }), [(q: Question) => (q.kind === 'objects' ? q.options.slice(0, q.max) : defaultAnswer(q))]);
    expect(s.battlefield.filter((id) => s.objects[id].def === BEAR)).toHaveLength(0);
    expect(s.battlefield.filter((id) => s.objects[id].controller === 1 && s.objects[id].tapped)).toHaveLength(2);
  });

  it('Fanatic of Rhonas: eternalize makes a 4/4 black Zombie token copy', () => {
    let s = scenario({ p0: { battlefield: Array(4).fill(FOREST), graveyard: [RHONAS] } });
    s = settle(activate(s, 0, RHONAS, 1, {}, 'graveyard')); // 0 is its parsed "{T}: Add {G}."
    const token = on(s, 0, RHONAS);
    const ch = chars(s, s.objects[token]);
    expect(s.objects[token].token).toBe(true);
    expect([ch.power, ch.toughness, ch.colors, ch.subtypes.includes('Zombie')]).toEqual([4, 4, ['B'], true]);
    expect(inZone(s, 0, 'exile', RHONAS)).toBe(true);
  });

  it('Metamorphosis Fanatic: miracle when it is the first card you draw this turn', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, SWAMP], library: [METAMORPHOSIS, BEAR] } });
    draw(s, 0, 1);
    s = settle(s, [yes, yes, yes]);
    expect(on(s, 0, METAMORPHOSIS)).toBeDefined();
  });

  it('Crabomination: emerge by sacrificing an artifact, cost reduced by its mana value', () => {
    const s = scenario({ p0: { battlefield: [...Array(6).fill(SWAMP), 'lea-232'], hand: [CRAB] } }); // Black Lotus: mana value 0
    const lotus = on(s, 0, 'lea-232');
    expect(apply(s, 0, { type: 'cast', card: s.players[0].hand[0], alt: 'emerge', sacrifice: [lotus] }).error).toBeDefined(); // {5}{B}{B} is seven
    const s2 = scenario({ p0: { battlefield: [...Array(6).fill(SWAMP), 'mh2-227'], hand: [CRAB] } }); // Kaldra Compleat: mana value 7
    expect(apply(s2, 0, { type: 'cast', card: s2.players[0].hand[0], alt: 'emerge', sacrifice: [on(s2, 0, 'mh2-227')] }).error).toBeUndefined();
  });

  it('Kappa Cannoneer: improvise lets artifacts tap to help pay', () => {
    let s = scenario({ p0: { battlefield: [ISLAND, SOL_RING, ORB, 'lea-232', 'lea-269', 'bok-163'], hand: [KAPPA] } });
    for (const id of s.battlefield.filter((x) => ['30a-528', 'lea-232', 'bok-163'].includes(s.objects[x].def))) {
      const i = activatedOf(s, s.objects[id]).findIndex(({ ab }) => ab.mana?.restrict === 'improvise');
      expect(i).toBeGreaterThan(-1);
      s = act(s, 0, { type: 'activate', source: id, ability: i });
    }
    const r = apply(s, 0, { type: 'cast', card: s.players[0].hand[0] }); // {5}{U}: three improvise {C}, the Island and a Sol Ring
    expect(r.error).toBeUndefined();
  });

  it('Lion Sash: reconfigure attaches it (no longer a creature) and unattaches it', () => {
    let s = scenario({ p0: { battlefield: [SASH, BEAR, PLAINS, PLAINS, PLAINS, PLAINS] } });
    const sash = on(s, 0, SASH), bear = on(s, 0, BEAR);
    s.objects[sash].counters['+1/+1'] = 2;
    const base = chars(s, s.objects[bear]).power;
    s = settle(activate(s, 0, SASH, 0, { targets: [[tgt(bear)]] }));
    expect(s.objects[sash].attachedTo).toBe(bear);
    expect(chars(s, s.objects[sash]).types).not.toContain('Creature');
    expect(chars(s, s.objects[bear]).power).toBe(base + 2);
    s = settle(activate(s, 0, SASH, 1));
    expect(s.objects[sash].attachedTo).toBeNull();
    expect(chars(s, s.objects[sash]).types).toContain('Creature');
  });

  it('Invert Polarity: on a won flip you take the spell and may choose new targets', () => {
    // Force the flip: try seeds until it's won (the flip is the only random draw here).
    for (let seed = 1; seed < 40; seed++) {
      let s = scenario({ p0: { battlefield: [MOUNTAIN] , hand: [BOLT] }, p1: { battlefield: [ISLAND, ISLAND, MOUNTAIN], hand: ['mh3-190'] } });
      s.rng = seed;
      s = cast(s, 0, BOLT, { targets: [[player(1)]] });
      s = act(s, 0, { type: 'pass' });
      s = settle(cast(s, 1, 'mh3-190', { targets: [[tgt(s.stack[0].obj)]] }), [yes, (q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'player' && t.id === 0)] : defaultAnswer(q))]);
      if (s.players[0].life === 17) { expect(s.players[1].life).toBe(20); return; }
    }
    throw new Error('never won the flip');
  });

  it("Ertai Resurrected can counter target ability, and its controller draws", () => {
    let s = scenario({ p0: { battlefield: ['ulg-14', BEAR], library: [BEAR, BEAR] }, p1: { battlefield: ['basic-island', 'basic-island', SWAMP, SWAMP], hand: ['dmu-199'] } });
    s = activate(s, 0, 'ulg-14', 0, { targets: [[tgt(on(s, 0, BEAR))]] }); // Mother of Runes
    const standIn = s.stack[0].abilityObj!;
    s = act(s, 0, { type: 'pass' });
    const answer = (q: Question) => (q.kind === 'option' ? 0 : q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === standIn)] : defaultAnswer(q));
    s = settle(cast(s, 1, 'dmu-199'), Array(6).fill(answer));
    expect(s.players[0].hand).toHaveLength(1); // Mother's controller drew
    expect(chars(s, s.objects[on(s, 0, BEAR)]).protectionFromColors).toHaveLength(0);
  });

  it('Etali casts the exiled spells for free as its trigger resolves', () => {
    let s = scenario({ p0: { battlefield: Array(7).fill(MOUNTAIN), hand: ['mom-137'], library: [FOREST, SOL_RING] }, p1: { library: [SOL_RING, BEAR] } });
    s = settle(cast(s, 0, 'mom-137'), Array(8).fill((q: Question) => (q.kind === 'objects' && q.options.length ? [q.options[0]] : defaultAnswer(q))));
    expect(s.battlefield.filter((id) => s.objects[id].def === SOL_RING && s.objects[id].controller === 0)).toHaveLength(2);
    expect(s.mayPlay).toHaveLength(0); // nothing left castable later
  });

  it('Channel: until end of turn, pay 1 life for {C} any time (the channel action)', () => {
    let s = scenario({ p0: { battlefield: [FOREST, FOREST], hand: ['lea-188'] } });
    expect(apply(s, 0, { type: 'channel' }).error).toBeDefined();
    s = settle(cast(s, 0, 'lea-188'));
    for (let i = 0; i < 3; i++) s = act(s, 0, { type: 'channel' });
    expect(s.players[0].life).toBe(17);
    expect(s.players[0].manaPool.C).toBe(3);
  });

  it("Yawgmoth's Will: play lands and cast spells from your graveyard this turn; cards going there are exiled", () => {
    let s = scenario({ p0: { battlefield: [SWAMP, SWAMP, SWAMP, MOUNTAIN], hand: ['usg-171', BEAR], graveyard: [BOLT, FOREST] } });
    s = settle(cast(s, 0, 'usg-171'));
    expect(inZone(s, 0, 'exile', 'usg-171')).toBe(true); // Will itself is exiled
    s = settle(cast(s, 0, BOLT, { targets: [[player(1)]] }, 'graveyard'));
    expect(s.players[1].life).toBe(17);
    expect(inZone(s, 0, 'exile', BOLT)).toBe(true);
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'graveyard', FOREST) }));
    expect(on(s, 0, FOREST)).toBeDefined();
    discard(s, s.players[0].hand[0]);
    expect(inZone(s, 0, 'exile', BEAR)).toBe(true);
  });

  it('Collective Brutality: escalate discards are paid as it is cast', () => {
    const modes = getDef('emn-85').spell!.modes!;
    const mode = modes.findIndex((m) => /escalate: discard 1/.test(m.text) && /reveals/.test(m.text) && /loses 2 life/.test(m.text));
    expect(mode).toBeGreaterThan(-1);
    let s = scenario({ p0: { battlefield: [SWAMP, SWAMP], hand: ['emn-85', BEAR] }, p1: { hand: [BOLT] } });
    s = act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'emn-85'), mode, targets: [[player(1)], [player(1)]] });
    expect(s.pending?.kind === 'question' && s.pending.question.kind === 'objects' && /Escalate/.test(s.pending.question.prompt)).toBe(true);
    s = act(s, 0, { type: 'answer', value: [find(s, 0, 'hand', BEAR)] });
    expect(s.stack).toHaveLength(1); // still on the stack, and the discard is already paid
    expect(inZone(s, 0, 'graveyard', BEAR)).toBe(true);
    s = settle(s, Array(4).fill((q: Question) => (q.kind === 'objects' && q.options.length ? [q.options[0]] : defaultAnswer(q))));
    expect(s.players[1].life).toBe(18);
    expect(inZone(s, 1, 'graveyard', BOLT)).toBe(true);
    const lonely = scenario({ p0: { battlefield: [SWAMP, SWAMP], hand: ['emn-85'] } });
    expect(apply(lonely, 0, { type: 'cast', card: lonely.players[0].hand[0], mode, targets: [[player(1)], [player(1)]] }).error).toBeDefined();
  });

  it("Tamiyo, Collector of Tales: opponents' spells can't make you discard or sacrifice; your own still can", () => {
    const TAMIYO = 'war-220';
    const pickAll = Array(6).fill((q: Question) => (q.kind === 'objects' && q.options.length ? q.options.slice(0, Math.max(q.min, 1)) : q.kind === 'option' ? 0 : defaultAnswer(q)));
    // Thoughtseize from the opponent: nothing is discarded.
    const loyal = (st: ReturnType<typeof scenario>, p: 0 | 1) => { st.objects[on(st, p, TAMIYO)].counters.loyalty = 2; return st; }; // scenario() skips entry counters
    let s = loyal(scenario({ p0: { battlefield: [SWAMP], hand: ['lrw-145'] }, p1: { battlefield: [TAMIYO], hand: [BOLT, BEAR] } }), 1);
    s = settle(cast(s, 0, 'lrw-145', { targets: [[player(1)]] }), pickAll);
    expect(s.players[1].hand).toHaveLength(2);
    // Sheoldred's Edict from the opponent: nothing is sacrificed.
    s = loyal(scenario({ p0: { battlefield: [SWAMP, SWAMP], hand: ['one-108'] }, p1: { battlefield: [TAMIYO, BEAR] } }), 1);
    s = settle(cast(s, 0, 'one-108', { mode: 0 }), pickAll); // "Each opponent sacrifices a nontoken creature."
    expect(on(s, 1, BEAR)).toBeDefined();
    // Your own Chain of Smog on yourself: you discard.
    s = loyal(scenario({ p0: { battlefield: [TAMIYO, SWAMP, SWAMP], hand: ['ons-132', BOLT, BEAR] } }), 0);
    s = settle(cast(s, 0, 'ons-132', { targets: [[player(0)]] }), pickAll);
    expect(s.players[0].hand).toHaveLength(0);
  });
});
