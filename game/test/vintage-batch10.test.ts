// Vintage cube cards, batch 10: the last manual cards.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { apply, manaCostOf } from '../src/engine/engine';
import { activatedOf } from '../src/engine/abilities';
import { destroy, makeTokens, tap } from '../src/engine/effects';
import { chars } from '../src/engine/state';
import type { Question } from '../src/engine/types';
import { activate, cast, defaultAnswer, inZone, on, settle, tgt } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const [BEAR, ORB, SKYDIVER, SOL_RING, JITTE, NOG] = ['hob-133', '30a-528', 'otc-118', 'lea-269', 'bok-163', 'trk-249'];
const PILLAGE = 'otj-224', NANTUKO = 'mh3-171', MACHINES = 'tmt-34', AVATAR = 'fra-122', JACE = 'token-jace-empower';
const [SWAMP, FOREST] = ['basic-swamp', 'basic-forest'];
const ISLAND = 'basic-island';
/** Answer a targets question with the option that is object `id`. */
const pick = (id: number) => (q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === id)] : defaultAnswer(q));

describe('vintage batch 10', () => {
  it('Chaos Orb (house errata) destroys target permanent, then itself', () => {
    let s = scenario({ p0: { battlefield: [ORB, ISLAND] }, p1: { battlefield: [BEAR] } });
    const bear = on(s, 1, BEAR);
    s = settle(activate(s, 0, ORB, 0, { targets: [[tgt(bear)]] }));
    expect(inZone(s, 1, 'graveyard', BEAR)).toBe(true);
    expect(inZone(s, 0, 'graveyard', ORB)).toBe(true);
  });

  it('Thieving Skydiver kicked with X = 2 steals an artifact with mana value 2 or less and attaches Equipment', () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND, ISLAND], hand: [SKYDIVER] }, p1: { battlefield: [JITTE] } });
    const jitte = on(s, 1, JITTE);
    s = settle(cast(s, 0, SKYDIVER, { kicked: 2 }), [pick(jitte)]);
    expect(s.objects[jitte].controller).toBe(0);
    expect(s.objects[jitte].attachedTo).toBe(on(s, 0, SKYDIVER));
  });

  it("Thieving Skydiver can't take an artifact whose mana value is above X", () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND], hand: [SKYDIVER] }, p1: { battlefield: [JITTE, SOL_RING] } });
    const jitte = on(s, 1, JITTE), ring = on(s, 1, SOL_RING);
    const seen: number[][] = [];
    s = settle(cast(s, 0, SKYDIVER, { kicked: 1 }), [(q: Question) => {
      if (q.kind === 'targets') seen.push(q.options.flatMap((t) => (t.kind === 'object' ? [t.id] : [])));
      return pick(ring)(q);
    }]);
    expect(seen[0]).toContain(ring);
    expect(seen[0]).not.toContain(jitte);
    expect(s.objects[ring].controller).toBe(0);
    expect(s.objects[jitte].controller).toBe(1);
  });

  it("Thieving Skydiver unkicked doesn't trigger", () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND], hand: [SKYDIVER] }, p1: { battlefield: [SOL_RING] } });
    s = settle(cast(s, 0, SKYDIVER));
    expect(on(s, 0, SKYDIVER)).toBeDefined();
    expect(s.objects[on(s, 1, SOL_RING)].controller).toBe(1);
  });

  it('Nog becomes a 3/4 Ferengi Scout for {1}, and surveils 2 when he becomes tapped', () => {
    let s = scenario({ p0: { battlefield: [NOG, ISLAND], library: [BEAR, BEAR, BEAR] } });
    const nog = on(s, 0, NOG);
    s = settle(activate(s, 0, NOG, 0));
    const ch = chars(s, s.objects[nog]);
    expect([ch.power, ch.toughness]).toEqual([3, 4]);
    expect(ch.subtypes).toEqual(['Ferengi', 'Scout']);
    tap(s, nog);
    let surveilled = false;
    s = settle(s, [(q: Question) => { if (q.kind === 'objects' && /surveil/i.test(q.prompt)) surveilled = true; return defaultAnswer(q); }]);
    expect(surveilled).toBe(true);
  });

  it("Nog's {3} does nothing while he's still a Rogue", () => {
    let s = scenario({ p0: { battlefield: [NOG, ISLAND, ISLAND, ISLAND] } });
    const nog = on(s, 0, NOG);
    s = settle(activate(s, 0, NOG, 1));
    expect(chars(s, s.objects[nog]).subtypes).toEqual(['Ferengi', 'Rogue']);
    expect(chars(s, s.objects[nog]).power).toBe(2);
  });

  it('Nog as an Officer plays lands from the graveyard and an extra land each turn', () => {
    let s = scenario({ p0: { battlefield: [NOG, ISLAND, ISLAND, ISLAND, ISLAND], hand: [ISLAND], graveyard: [ISLAND] } });
    const nog = on(s, 0, NOG);
    s = settle(activate(s, 0, NOG, 0));
    s = settle(activate(s, 0, NOG, 1));
    expect(chars(s, s.objects[nog]).subtypes).toEqual(['Ferengi', 'Officer']);
    expect(chars(s, s.objects[nog]).power).toBe(3);
    let r = apply(s, 0, { type: 'playLand', card: s.players[0].graveyard[0] });
    expect(r.error).toBeUndefined();
    s = settle(r.state!);
    r = apply(s, 0, { type: 'playLand', card: s.players[0].hand[0] });
    expect(r.error).toBeUndefined();
    expect(r.state!.battlefield.filter((id) => r.state!.objects[id].def === ISLAND)).toHaveLength(6);
  });

  it('Pillage the Bog looks at twice your lands, takes one and bottoms the rest', () => {
    const lib = [BEAR, ORB, SOL_RING, JITTE, NOG, SKYDIVER];
    let s = scenario({ p0: { battlefield: [SWAMP, FOREST], hand: [PILLAGE], library: lib } });
    let offered = 0;
    s = settle(cast(s, 0, PILLAGE), [(q: Question) => {
      if (q.kind === 'objects') { offered = q.options.length; return [q.options.find((id) => s.objects[id]?.def === SOL_RING) ?? q.options[1]]; }
      return defaultAnswer(q);
    }]);
    expect(offered).toBe(4);
    expect(s.players[0].hand).toHaveLength(1);
    expect(s.players[0].library).toHaveLength(5);
    expect(s.objects[s.players[0].library[0]].def).toBe(NOG); // the two unseen cards stay on top
  });

  it('Pillage the Bog can be plotted, then cast free on a later turn (not the same turn)', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, FOREST, FOREST], hand: [PILLAGE], library: [BEAR, BEAR, BEAR, BEAR, BEAR, BEAR, BEAR, BEAR] } });
    s = activate(s, 0, PILLAGE, 0, {}, 'hand');
    expect(s.stack).toHaveLength(0); // a special action: no stack
    expect(inZone(s, 0, 'exile', PILLAGE)).toBe(true);
    expect(s.battlefield.every((id) => s.objects[id].tapped || !s.objects[id].def.startsWith('basic'))).toBe(true);
    expect(() => cast(s, 0, PILLAGE, {}, 'exile')).toThrow();
    const plotted = s.turn;
    s = passUntil(s, (x) => x.active === 0 && x.turn > plotted && x.step === 'main1' && !x.stack.length);
    const hand = s.players[0].hand.length;
    const exiled = s.players[0].exile.find((id) => s.objects[id].def === PILLAGE)!;
    const cost = manaCostOf(s, 0, { type: 'cast', card: exiled })!;
    expect(cost.generic ?? 0).toBe(0);
    expect(Object.values(cost.colored ?? {}).reduce((a, b) => a + (b ?? 0), 0)).toBe(0);
    s = settle(cast(s, 0, PILLAGE, {}, 'exile'), [(q: Question) => (q.kind === 'objects' && q.options.length ? [q.options[0]] : defaultAnswer(q))]);
    expect(inZone(s, 0, 'graveyard', PILLAGE)).toBe(true);
    expect(s.players[0].hand.length).toBe(hand + 1);
  });

  it('Springheart Nantuko bestowed is an Aura giving +1/+1, and becomes a creature when the creature leaves', () => {
    let s = scenario({ p0: { battlefield: [FOREST, FOREST, FOREST, BEAR, ORB], hand: [NANTUKO] } });
    const bear = on(s, 0, BEAR);
    const base = chars(s, s.objects[bear]);
    s = settle(cast(s, 0, NANTUKO, { alt: 'bestow', targets: [[tgt(bear)]] }));
    const nan = on(s, 0, NANTUKO);
    expect(s.objects[nan].attachedTo).toBe(bear);
    expect(chars(s, s.objects[nan]).types).toEqual(['Enchantment']);
    expect(chars(s, s.objects[nan]).subtypes).toEqual(['Aura']);
    expect(chars(s, s.objects[bear]).power).toBe(base.power + 1);
    expect(chars(s, s.objects[bear]).toughness).toBe(base.toughness + 1);
    s = settle(activate(s, 0, ORB, 0, { targets: [[tgt(bear)]] })); // a real action, so state-based actions run
    expect(inZone(s, 0, 'graveyard', BEAR)).toBe(true);
    expect(on(s, 0, NANTUKO)).toBe(nan);
    expect(s.objects[nan].attachedTo).toBeNull();
    expect(chars(s, s.objects[nan]).types).toContain('Creature');
    expect([chars(s, s.objects[nan]).power, chars(s, s.objects[nan]).toughness]).toEqual([1, 1]);
  });

  it('Springheart Nantuko enters as a creature if its bestow target is gone', () => {
    let s = scenario({ p0: { battlefield: [FOREST, FOREST, BEAR], hand: [NANTUKO] } });
    const bear = on(s, 0, BEAR);
    s = cast(s, 0, NANTUKO, { alt: 'bestow', targets: [[tgt(bear)]] });
    destroy(s, bear);
    s = settle(s);
    const nan = on(s, 0, NANTUKO);
    expect(nan).toBeDefined();
    expect(s.objects[nan].attachedTo).toBeNull();
    expect(chars(s, s.objects[nan]).types).toContain('Creature');
  });

  it('Springheart Nantuko: landfall pays {1}{G} to copy the enchanted creature, else makes an Insect', () => {
    let s = scenario({ p0: { battlefield: [FOREST, FOREST, FOREST, FOREST, BEAR], hand: [NANTUKO, FOREST] } });
    const bear = on(s, 0, BEAR);
    s = settle(cast(s, 0, NANTUKO, { alt: 'bestow', targets: [[tgt(bear)]] }));
    const land = s.players[0].hand.find((id) => s.objects[id].def === FOREST)!;
    s = settle(apply(s, 0, { type: 'playLand', card: land }).state!, [(q: Question) => (q.kind === 'yesno' ? true : defaultAnswer(q))]);
    expect(s.battlefield.filter((id) => s.objects[id].def === BEAR)).toHaveLength(2);
    expect(s.battlefield.some((id) => s.objects[id].def === 'token-insect-g')).toBe(false);
  });

  it('Springheart Nantuko unbestowed makes a 1/1 green Insect on landfall', () => {
    let s = scenario({ p0: { battlefield: [NANTUKO], hand: [FOREST] } });
    s = settle(apply(s, 0, { type: 'playLand', card: s.players[0].hand[0] }).state!);
    const insect = s.battlefield.find((id) => s.objects[id].def === 'token-insect-g');
    expect(insect).toBeDefined();
    expect(chars(s, s.objects[insect!]).colors).toEqual(['G']);
  });

  it('Does Machines enters: mill two, draw two, discard two', () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND], hand: [MACHINES], library: [BEAR, ORB, SOL_RING, JITTE, NOG, BEAR] } });
    s = settle(cast(s, 0, MACHINES));
    expect(s.players[0].graveyard).toHaveLength(4); // two milled, two discarded
    expect(s.players[0].hand).toHaveLength(0);
    expect(s.players[0].library).toHaveLength(2);
  });

  it('Does Machines level 2 returns up to two artifact cards; level 3 can only follow level 2', () => {
    let s = scenario({ p0: { battlefield: [MACHINES, ISLAND, ISLAND, ISLAND, ISLAND, ISLAND, ISLAND, ISLAND], graveyard: [SOL_RING, JITTE, BEAR] } });
    expect(() => activate(s, 0, MACHINES, 1)).toThrow(); // level 3 from level 1
    s = settle(activate(s, 0, MACHINES, 0), [(q: Question) => (q.kind === 'targets' ? q.options.map((_, i) => i).slice(0, 2) : defaultAnswer(q))]);
    expect(inZone(s, 0, 'hand', SOL_RING)).toBe(true);
    expect(inZone(s, 0, 'hand', JITTE)).toBe(true);
    expect(inZone(s, 0, 'graveyard', BEAR)).toBe(true);
    expect(() => activate(s, 0, MACHINES, 0)).toThrow(); // already level 2
    s = settle(activate(s, 0, MACHINES, 1));
    expect(s.objects[on(s, 0, MACHINES)].memory?.classLevel).toBe(3);
  });

  it('Does Machines level 3 makes a noncreature artifact a 3/3 Robot at the beginning of combat', () => {
    let s = scenario({ p0: { battlefield: [MACHINES, SOL_RING] } });
    const m = on(s, 0, MACHINES), ring = on(s, 0, SOL_RING);
    s.objects[m].memory = { classLevel: 3 };
    s = passUntil(s, (x) => x.step === 'beginCombat', 20);
    s = settle(s, [pick(ring)]);
    expect(s.objects[ring].counters['+1/+1']).toBe(3);
    const ch = chars(s, s.objects[ring]);
    expect(ch.types).toEqual(expect.arrayContaining(['Artifact', 'Creature']));
    expect(ch.subtypes).toContain('Robot');
    expect([ch.power, ch.toughness]).toEqual([3, 3]);
  });

  it('Avatar of Burgeoning Echoes: landfall creates a Jace token with two loyalty, then adds two to it', () => {
    let s = scenario({ p0: { battlefield: [AVATAR], hand: [FOREST] } });
    s = settle(apply(s, 0, { type: 'playLand', card: s.players[0].hand[0] }).state!);
    const jace = on(s, 0, JACE);
    expect(jace).toBeDefined();
    expect(s.objects[jace].counters.loyalty).toBe(2);
    expect(chars(s, s.objects[jace]).colors).toEqual(['U']);

    s = scenario({ p0: { battlefield: [AVATAR], hand: [FOREST] } });
    const [j2] = makeTokens(s, JACE, 0, 1); // scenario() doesn't mark token defs as tokens
    s.objects[j2].counters.loyalty = 1;
    s = settle(apply(s, 0, { type: 'playLand', card: s.players[0].hand[0] }).state!);
    expect(s.battlefield.filter((id) => s.objects[id].def === JACE)).toHaveLength(1);
    expect(s.objects[j2].counters.loyalty).toBe(3);
  });

  it("The Jace token's −3 draws a card", () => {
    let s = scenario({ p0: { battlefield: [JACE], library: [BEAR, BEAR] } });
    const jace = on(s, 0, JACE);
    s.objects[jace].counters.loyalty = 4;
    s = settle(activate(s, 0, JACE, 1));
    expect(s.players[0].hand).toHaveLength(1);
    expect(s.objects[jace].counters.loyalty).toBe(1);
  });

  it('Avatar of Burgeoning Echoes gives your planeswalkers a −10 (but not itself)', () => {
    let s = scenario({ p0: { battlefield: [AVATAR, JACE, BEAR, FOREST, FOREST, FOREST] } });
    const jace = on(s, 0, JACE), bear = on(s, 0, BEAR);
    s.objects[jace].counters.loyalty = 10;
    expect(activatedOf(s, s.objects[on(s, 0, AVATAR)]).some(({ ab }) => ab.text.startsWith('−10'))).toBe(false);
    const abilities = activatedOf(s, s.objects[jace]);
    const i = abilities.findIndex(({ ab }) => ab.text.startsWith('−10'));
    expect(i).toBe(2);
    s = settle(activate(s, 0, JACE, i, { targets: [[tgt(bear)]] }));
    expect(s.objects[bear].counters['+1/+1']).toBe(3);
  });

  it('Springheart Nantuko cast for bestow is an Aura spell on the stack, not a creature spell', () => {
    const [PIERCE, SCATTER] = ['zen-67', 'sos-47'];
    const offered = (bestowed: boolean) => {
      let s = scenario({ p0: { battlefield: [FOREST, FOREST, BEAR], hand: [NANTUKO] }, p1: { battlefield: [ISLAND, ISLAND], hand: [PIERCE, SCATTER] } });
      s = cast(s, 0, NANTUKO, bestowed ? { alt: 'bestow', targets: [[tgt(on(s, 0, BEAR))]] } : {});
      const spell = s.stack[0].obj;
      const ch = chars(s, s.objects[spell]);
      s = act(s, 0, { type: 'pass' }); // player 1 gets priority with the spell on the stack
      const canTarget = (key: string) => {
        try { cast(s, 1, key, { targets: [[tgt(spell)]] }); return true; } catch (e) { if (!/legal|target/i.test(String(e))) throw e; return false; }
      };
      return { types: ch.types, subtypes: ch.subtypes, pierce: canTarget(PIERCE), scatter: canTarget(SCATTER) };
    };
    expect(offered(true)).toEqual({ types: ['Enchantment'], subtypes: ['Aura'], pierce: true, scatter: false });
    expect(offered(false)).toMatchObject({ pierce: false, scatter: true });
  });
});
