// Emblems (rule 114): Dack Fayden, Teferi, Tezzeret, Kaito, Nissa and Wrenn and Six; and retrace (Six, Wrenn and Six).
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { draw } from '../src/engine/effects';
import { chars, giveEmblem } from '../src/engine/state';
import type { Question } from '../src/engine/types';
import { activate, cast, defaultAnswer, inZone, on, player, settle, tgt } from './cardkit';
import { menuFor } from '../src/client/logic';
import { apply } from '../src/engine/engine';
import { find, passUntil, scenario } from './helpers';

const [BEAR, BOLT, ORB, SOL_RING, SHINOBI, KAITO, SIX] = ['hob-133', 'lea-161', '30a-528', 'lea-269', 'mh1-199', 'dsk-220', 'mh3-169'];
const [MOUNTAIN, FOREST] = ['basic-mountain', 'basic-forest'];
const pick = (id: number) => (q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === id)] : defaultAnswer(q));

describe('emblems', () => {
  it("Kaito's +1 gives an emblem: Ninjas you control get +1/+1 (only yours)", () => {
    let s = scenario({ p0: { battlefield: [KAITO, SHINOBI] }, p1: { battlefield: [SHINOBI] } });
    s.objects[on(s, 0, KAITO)].counters.loyalty = 3;
    const mine = on(s, 0, SHINOBI), theirs = on(s, 1, SHINOBI);
    s = settle(activate(s, 0, KAITO, 1)); // 0 is ninjutsu (from hand), 1 is the +1
    expect(s.players[0].emblems?.map((e) => e.def)).toEqual(['emblem-kaito']);
    expect([chars(s, s.objects[mine]).power, chars(s, s.objects[mine]).toughness]).toEqual([6, 5]);
    expect(chars(s, s.objects[theirs]).power).toBe(5);
  });

  it("Nissa's emblem: lands you control have indestructible", () => {
    let s = scenario({ p0: { battlefield: [ORB, MOUNTAIN, FOREST] }, p1: { battlefield: [FOREST] } });
    giveEmblem(s, 1, 'emblem-nissa');
    const land = on(s, 1, FOREST);
    expect(chars(s, s.objects[land]).keywords.has('indestructible')).toBe(true);
    expect(chars(s, s.objects[on(s, 0, FOREST)]).keywords.has('indestructible')).toBe(false);
    s = settle(activate(s, 0, ORB, 0, { targets: [[tgt(land)]] }));
    expect(on(s, 1, FOREST)).toBe(land);
  });

  it("Jace, Telepath Unbound's emblem: whenever you cast a spell, target opponent mills five", () => {
    let s = scenario({ p0: { hand: [BOLT], battlefield: [MOUNTAIN] }, p1: { library: Array(8).fill(BOLT), battlefield: [BEAR] } });
    giveEmblem(s, 0, 'emblem-jace-telepath');
    s = settle(cast(s, 0, BOLT, { targets: [[tgt(on(s, 1, BEAR))]] }));
    expect(s.players[1].library.length).toBe(3);
    expect(s.players[1].graveyard.filter((id) => s.objects[id].def === BOLT).length).toBe(5);
  });

  it("Teferi's emblem: whenever you draw a card, exile target permanent an opponent controls", () => {
    let s = scenario({ p0: { library: [BOLT, BOLT] }, p1: { battlefield: [BEAR] } });
    giveEmblem(s, 0, 'emblem-teferi');
    const bear = on(s, 1, BEAR);
    draw(s, 0, 1);
    s = settle(s, [pick(bear)]);
    expect(inZone(s, 1, 'exile', BEAR)).toBe(true);
  });

  it("Dack's emblem: casting a spell that targets a permanent gains control of it", () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN], hand: [BOLT] }, p1: { battlefield: [BEAR] } });
    giveEmblem(s, 0, 'emblem-dack');
    const bear = on(s, 1, BEAR);
    s = settle(cast(s, 0, BOLT, { targets: [[tgt(bear)]] }));
    expect(s.objects[bear].controller).toBe(0); // a 4/5 survives the Bolt
    expect(s.objects[bear].damage).toBe(3);
  });

  it("Dack's emblem ignores spells that only target players", () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN], hand: [BOLT] }, p1: { battlefield: [BEAR] } });
    giveEmblem(s, 0, 'emblem-dack');
    s = settle(cast(s, 0, BOLT, { targets: [[player(1)]] }));
    expect(s.objects[on(s, 1, BEAR)].controller).toBe(1);
    expect(s.players[1].life).toBe(17);
  });

  it("Tezzeret's emblem: three +1/+1 counters on an artifact at the beginning of your combat, a 0/0 Robot if it wasn't a creature", () => {
    let s = scenario({ p0: { battlefield: [SOL_RING] } });
    giveEmblem(s, 0, 'emblem-tezzeret');
    const ring = on(s, 0, SOL_RING);
    s = passUntil(s, (x) => x.step === 'beginCombat', 20);
    s = settle(s, [pick(ring)]);
    const ch = chars(s, s.objects[ring]);
    expect([ch.power, ch.toughness]).toEqual([3, 3]);
    expect(ch.subtypes).toContain('Robot');
    expect(ch.types).toContain('Creature');
  });

  it('emblems last for the rest of the game', () => {
    let s = scenario({ p0: { battlefield: [SHINOBI] } });
    giveEmblem(s, 0, 'emblem-kaito');
    const start = s.turn;
    s = passUntil(s, (x) => x.turn > start + 1, 400, true);
    expect(s.players[0].emblems).toHaveLength(1);
    expect(chars(s, s.objects[on(s, 0, SHINOBI)]).power).toBe(6);
  });

  it('Six: on your turn, cast a permanent card from your graveyard by discarding a land card', () => {
    let s = scenario({ p0: { battlefield: [SIX, FOREST, FOREST, FOREST, FOREST, FOREST], hand: [MOUNTAIN], graveyard: [BEAR] } });
    const bear = s.players[0].graveyard[0];
    const land = s.players[0].hand[0];
    expect(menuFor(s, 0, bear).some((m) => m.label.includes('retrace, discarding a land card'))).toBe(true);
    expect(apply(s, 0, { type: 'cast', card: bear }).error).toBeDefined(); // the discard is required
    s = settle(cast(s, 0, BEAR, { sacrifice: [land] }, 'graveyard'));
    expect(on(s, 0, BEAR)).toBeDefined();
    expect(inZone(s, 0, 'graveyard', MOUNTAIN)).toBe(true);
    expect(s.players[0].hand).toHaveLength(0);
  });

  it("Six doesn't give lands or instants retrace", () => {
    const s = scenario({ p0: { battlefield: [SIX, MOUNTAIN, MOUNTAIN], hand: [FOREST], graveyard: [BOLT, MOUNTAIN] } });
    const [bolt, mountain] = s.players[0].graveyard;
    expect(menuFor(s, 0, bolt).filter((m) => m.group === 'cast')).toEqual([]);
    expect(menuFor(s, 0, mountain).filter((m) => m.group === 'cast')).toEqual([]);
  });

  it("Wrenn and Six's emblem: instants and sorceries in your graveyard have retrace, and go back to the graveyard", () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN], hand: [FOREST], graveyard: [BOLT] } });
    giveEmblem(s, 0, 'emblem-wrenn-and-six');
    s = settle(cast(s, 0, BOLT, { sacrifice: [find(s, 0, 'hand', FOREST)], targets: [[player(1)]] }, 'graveyard'));
    expect(s.players[1].life).toBe(17);
    expect(inZone(s, 0, 'graveyard', BOLT)).toBe(true);
    expect(inZone(s, 0, 'graveyard', FOREST)).toBe(true);
  });
});
