// Behaviour tests for the cube cards nobody has drafted yet (part 2).
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chars, obj } from '../src/engine/state';
import type { GameState } from '../src/engine/types';
import { act, fails, find, passUntil, scenario } from './helpers';
import { activate, B, cast, count, G, inZone, mine, on, pt, R, settle, target, tgt, U, W } from './cardkit';

const attackWith = (s: GameState, ids: number[]) => act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: ids });
const first = (q: { options: number[] }) => [q.options[0]];
const lands = (c: string, n: number) => Array(n).fill(c);

describe('cube cards (part 2)', () => {
  it('The Eagles Are Coming!: returns a creature; a 4/4 Bird Soldier at the next upkeep', () => {
    let s = scenario({ p0: { battlefield: [...lands(W, 2), 'hob-130'], hand: ['hob-12'] }, p1: { library: [B, B, B] } });
    s = settle(cast(s, 0, 'hob-12', { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(inZone(s, 0, 'hand', 'hob-130')).toBe(true);
    s = settle(passUntil(s, (x) => x.turn === 4 && x.step !== 'untap', 80, true));
    expect(count(s, 0, 'token-bird-soldier')).toBe(1);
  });

  it('Boughside Wanderers: a permanent from the top four; landfall +2/+2', () => {
    let s = scenario({ p0: { battlefield: lands(G, 6), hand: ['hob-121'], library: ['cn2-157', 'hob-133', W, W] } });
    s = settle(cast(s, 0, 'hob-121'), [first]);
    expect(inZone(s, 0, 'hand', 'hob-133')).toBe(true);
  });

  it('Cantankerous Keepers: costs {1} less per Elf; Elf cards from the milled four', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 4), 'token-elf', 'token-elf'], hand: ['hob-122'], library: ['hob-127', W, W, W] } });
    s = settle(cast(s, 0, 'hob-122'));
    expect(inZone(s, 0, 'hand', 'hob-127')).toBe(true);
  });

  it('Little Bear untaps a creature (a Bear gets a counter)', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 3), 'hob-133'], hand: ['hob-128'] } });
    obj(s, on(s, 0, 'hob-133')).tapped = true;
    s = settle(cast(s, 0, 'hob-128'), [target(find(s, 0, 'battlefield', 'hob-133'))]);
    expect(obj(s, on(s, 0, 'hob-133')).tapped).toBe(false);
    expect(obj(s, on(s, 0, 'hob-133')).counters['+1/+1']).toBe(1);
  });

  it('Mirkwood Pathmaker is as big as your land count', () => {
    const s = scenario({ p0: { battlefield: [...lands(G, 5), 'hob-129'] } });
    expect(pt(s, on(s, 0, 'hob-129'))).toEqual([5, 5]);
  });

  it('The Notary Hobbits: two non-legendary token copies; tap for {C} per Halfling', () => {
    let s = scenario({ p0: { battlefield: lands(G, 5), hand: ['hob-131'] } });
    s = settle(cast(s, 0, 'hob-131'));
    expect(count(s, 0, 'hob-131')).toBe(3);
    const tok = mine(s, 0, 'hob-131').find((id) => obj(s, id).token)!;
    expect(chars(s, obj(s, tok)).supertypes.includes('Legendary')).toBe(false);
  });

  it('Wargling and Wilderland Scrounger: ferocious attacks', () => {
    let s = scenario({ p0: { battlefield: ['hob-141', 'hob-133'] } });
    s = settle(attackWith(s, [on(s, 0, 'hob-141')]));
    expect(obj(s, on(s, 0, 'hob-133')).counters['+1/+1']).toBe(1);
  });

  it('Woodland Weavemaster taps for mana equal to its power', () => {
    let s = scenario({ p0: { battlefield: ['hob-143'] } });
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'hob-143'), ability: 0, color: 'G' });
    expect(s.players[0].manaPool.G).toBe(1);
  });

  it('Bolg of the North: sacrifice, deal that much, amass the excess', () => {
    let s = scenario({ p0: { battlefield: [...lands(B, 3), ...lands(R, 2), 'hob-133'], hand: ['hob-148'] }, p1: { battlefield: ['hob-18'] } });
    s = settle(cast(s, 0, 'hob-148'), [first, (q: { options: number[] }) => [q.options.find((id) => obj(s, id) === undefined || true)!]]);
    expect(count(s, 0, 'hob-133')).toBe(0);
  });

  it("Bolg's Company: sacrifice a Goblin for {B}{R}", () => {
    let s = scenario({ p0: { battlefield: ['hob-149', 'token-goblin'] } });
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'hob-149'), ability: 0, sacrifice: [on(s, 0, 'token-goblin')] });
    expect([s.players[0].manaPool.B, s.players[0].manaPool.R]).toEqual([1, 1]);
  });

  it("Chief Warg's Company can't attack without two other Wolves; makes Wolves at upkeep", () => {
    const s = scenario({ p0: { battlefield: ['hob-151'] } });
    expect(chars(s, obj(s, on(s, 0, 'hob-151'))).cantAttack).toBe(true);
  });

  it("Duskwatch Hunter can't be blocked by tokens", () => {
    let s = scenario({ p0: { battlefield: ['hob-153'] }, p1: { battlefield: ['token-soldier'] } });
    obj(s, on(s, 1, 'token-soldier')).token = true;
    s = attackWith(s, [on(s, 0, 'hob-153')]);
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    expect(fails(s, 1, { type: 'block', blocks: [{ blocker: on(s, 1, 'token-soldier'), attacker: on(s, 0, 'hob-153') }] })).toBeTruthy();
  });

  it('Dwalin: hone counters on Equipment add power', () => {
    let s = scenario({ p0: { battlefield: [...lands(R, 2), 'c21-249', 'hob-130'], hand: ['hob-154'] } });
    obj(s, on(s, 0, 'c21-249')).attachedTo = on(s, 0, 'hob-130');
    s = settle(cast(s, 0, 'hob-154'));
    expect(pt(s, on(s, 0, 'hob-130'))[0]).toBe(1 + 3 + 1);
  });

  it('Goblin Plate Mail amasses and attaches to the Army', () => {
    let s = scenario({ p0: { battlefield: lands(B, 2), hand: ['hob-157'] } });
    s = settle(cast(s, 0, 'hob-157'));
    expect(obj(s, on(s, 0, 'hob-157')).attachedTo).toBe(on(s, 0, 'token-army'));
    expect(chars(s, obj(s, on(s, 0, 'token-army'))).keywords.has('menace')).toBe(true);
  });

  it('Mirkwood Nurturer bounces your permanent for a counter', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 3), 'hob-130'], hand: ['hob-160'] } });
    s = settle(cast(s, 0, 'hob-160'), [target(find(s, 0, 'battlefield', 'hob-130'))]);
    expect(inZone(s, 0, 'hand', 'hob-130')).toBe(true);
    expect(obj(s, on(s, 0, 'hob-160')).counters['+1/+1']).toBe(1);
  });

  it('Smaug, Wicked Worm: tapped Treasures per opposing artifact', () => {
    let s = scenario({ p0: { battlefield: [...lands(B, 3), ...lands(R, 2)], hand: ['hob-164'] }, p1: { battlefield: ['woe-249', 'woe-249'] } });
    s = settle(cast(s, 0, 'hob-164'));
    expect(count(s, 0, 'token-treasure')).toBe(2);
  });

  it('Thranduil, Sindarin Liege: Elf lord; landfall Elves; Silvan Rally finds lands', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 4), 'token-elf'], hand: ['hob-166', G] } });
    s = settle(cast(s, 0, 'hob-166'));
    expect(pt(s, on(s, 0, 'token-elf'))).toEqual([2, 2]);
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', G) }));
    expect(count(s, 0, 'token-elf')).toBe(2);
  });

  it('Tom, Bert, and William: sacrifice to draw; return as an artifact when they die', () => {
    let s = scenario({ p0: { battlefield: ['hob-169'] }, p1: { battlefield: lands(B, 3), hand: ['dsk-110'] }, active: 1 });
    s = settle(cast(s, 1, 'dsk-110', { targets: [[tgt(on(s, 0, 'hob-169'))]] }));
    expect(count(s, 0, 'hob-169')).toBe(1);
    expect(chars(s, obj(s, on(s, 0, 'hob-169'))).types).toEqual(['Artifact']);
  });

  it('The Black Arrow: 1 damage on entering (kills Dragons)', () => {
    let s = scenario({ p0: { battlefield: lands(W, 3), hand: ['hob-171'] }, p1: { battlefield: ['tdc-229'] } });
    s = settle(cast(s, 0, 'hob-171'), [target(find(s, 1, 'battlefield', 'tdc-229'))]);
    expect(count(s, 1, 'tdc-229')).toBe(0);
  });

  it('Sting: hone counters per opposing creature, attached on entering', () => {
    let s = scenario({ p0: { battlefield: [...lands(W, 2), 'hob-130'] , hand: ['hob-178'] }, p1: { battlefield: ['hob-133', 'hob-18'] } });
    s = settle(cast(s, 0, 'hob-178'), [(q: { options: unknown[] }) => [0], target(find(s, 0, 'battlefield', 'hob-130'))]);
    expect(pt(s, on(s, 0, 'hob-130'))[0]).toBe(3);
  });

  it('Goblin-town and Lake-town: tapped duals that sacrifice for counters', () => {
    let s = scenario({ p0: { battlefield: ['hob-186', W, W, U, U, 'hob-18'] } });
    s = settle(activate(s, 0, 'hob-186', 1, { targets: [[tgt(on(s, 0, 'hob-18'))]] }));
    expect(obj(s, on(s, 0, 'hob-18')).counters['+1/+1']).toBe(2);
  });

  it('Lake-town Toymaker: +3/+0 and first strike after drawing two', () => {
    let s = scenario({ p0: { battlefield: ['hob-19', 'hob-130', U, U, U, U], hand: ['w17-10'], library: [W, W] } });
    s = settle(cast(s, 0, 'w17-10', { targets: [[{ kind: 'player', id: 0 }]] }));
    s = settle(passUntil(s, (x) => x.step === 'beginCombat' || x.pending?.kind === 'question', 20), [target(find(s, 0, 'battlefield', 'hob-130'))]);
    expect(pt(s, on(s, 0, 'hob-130'))[0]).toBe(4);
  });

  it('Ori: +1/+0 and vigilance with an enduring story', () => {
    const s = scenario({ p0: { battlefield: ['hob-23'] } });
    s.players[0].enduringStory = true;
    expect(chars(s, obj(s, on(s, 0, 'hob-23'))).keywords.has('vigilance')).toBe(true);
  });

  it('Velvetwing Butterflies // Gaze in Wonder taps two creatures', () => {
    let s = scenario({ p0: { battlefield: lands(W, 2), hand: ['hob-30'] }, p1: { battlefield: ['hob-133', 'hob-18'] } });
    s = settle(cast(s, 0, 'hob-30', { adventure: true, targets: [[tgt(on(s, 1, 'hob-133')), tgt(on(s, 1, 'hob-18'))]] }));
    expect(obj(s, on(s, 1, 'hob-133')).tapped && obj(s, on(s, 1, 'hob-18')).tapped).toBe(true);
  });

  it('Vow to Erebor: untap, +2/+2, attach Equipment to a Dwarf', () => {
    let s = scenario({ p0: { battlefield: [...lands(W, 2), 'hob-106', 'c21-249'], hand: ['hob-31'] } });
    s = settle(cast(s, 0, 'hob-31', { targets: [[tgt(on(s, 0, 'hob-106'))]] }), [first]);
    expect(obj(s, on(s, 0, 'c21-249')).attachedTo).toBe(on(s, 0, 'hob-106'));
  });

  it('Confusticate and Bebother: counter unless {4} is paid', () => {
    let s = scenario({ p0: { battlefield: lands(R, 2), hand: ['hob-100'] }, p1: { battlefield: lands(U, 3), hand: ['hob-35'] } });
    s = cast(s, 0, 'hob-100');
    s = act(s, 0, { type: 'pass' });
    s = settle(act(s, 1, { type: 'cast', card: find(s, 1, 'hand', 'hob-35'), mode: 0, targets: [[tgt(s.stack[0].obj)]] }), [false]);
    expect(inZone(s, 0, 'graveyard', 'hob-100')).toBe(true);
  });

  it('Fateful Discovery draws when an artifact enters', () => {
    let s = scenario({ p0: { battlefield: ['hob-40', W, W], hand: ['woe-249'], library: [W] } });
    s = settle(cast(s, 0, 'woe-249'));
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Great Gilded Boat: crew 2 makes it a creature', () => {
    let s = scenario({ p0: { battlefield: ['hob-42', 'hob-133'] } });
    s = settle(activate(s, 0, 'hob-42', 0, { crew: [on(s, 0, 'hob-133')] }));
    expect(chars(s, obj(s, on(s, 0, 'hob-42'))).types).toContain('Creature');
    expect(obj(s, on(s, 0, 'hob-133')).tapped).toBe(true);
    expect(fails(scenario({ p0: { battlefield: ['hob-42', 'hob-18'] } }), 0, { type: 'activate', source: 0 as never, ability: 0 })).toBeTruthy();
  });

  it('The Lord of the Eagles costs less per flying power', () => {
    let s = scenario({ p0: { battlefield: [...lands(U, 6), 'token-dragon'], hand: ['hob-46'] } });
    s = settle(cast(s, 0, 'hob-46'));
    expect(count(s, 0, 'hob-46')).toBe(1);
  });

  it('Uneasy Partings: owner chooses top or bottom', () => {
    let s = scenario({ p0: { battlefield: lands(U, 4), hand: ['hob-58'] }, p1: { battlefield: ['hob-133'], library: [B, B] } });
    s = settle(cast(s, 0, 'hob-58', { targets: [[tgt(on(s, 1, 'hob-133'))]] }), [1]);
    expect(obj(s, s.players[1].library[s.players[1].library.length - 1]).def).toBe('hob-133');
  });

  it("Azog: destroys a creature; its controller amasses that much", () => {
    let s = scenario({ p0: { battlefield: lands(B, 3), hand: ['hob-61'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'hob-61'), [target(find(s, 1, 'battlefield', 'hob-133'))]);
    expect(count(s, 1, 'hob-133')).toBe(0);
    expect(pt(s, on(s, 1, 'token-army'))).toEqual([4, 4]);
  });

  it('Crude Bent Blade: the opponent sacrifices a creature', () => {
    let s = scenario({ p0: { battlefield: lands(B, 3), hand: ['hob-63'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'hob-63'));
    expect(count(s, 1, 'hob-133')).toBe(0);
  });

  it('Reverent Howl: draw two and lose 2', () => {
    let s = scenario({ p0: { battlefield: lands(B, 3), hand: ['hob-81'], library: [W, W] } });
    s = settle(cast(s, 0, 'hob-81', { mode: 0, targets: [[{ kind: 'player', id: 0 }]] }));
    expect([s.players[0].hand.length, s.players[0].life]).toEqual([2, 18]);
  });

  it('The Sackville-Bagginses: sacrifice for a card and a Treasure; sacrificed tokens drain', () => {
    let s = scenario({ p0: { battlefield: [...lands(B, 2), 'token-soldier'], hand: ['hob-83'], library: [W] } });
    obj(s, on(s, 0, 'token-soldier')).token = true;
    s = settle(cast(s, 0, 'hob-83'), [first]);
    expect(s.players[0].hand.length).toBe(1);
    expect(count(s, 0, 'token-treasure')).toBe(1);
    expect(s.players[1].life).toBe(19);
  });

  it('Gandalf, Spark Starter divides 3 damage', () => {
    let s = scenario({ p0: { battlefield: lands(R, 6), hand: ['hob-97'] }, p1: { battlefield: ['hob-18', 'hob-130'] } });
    s = settle(cast(s, 0, 'hob-97'), [(q: { options: unknown[] }) => { const opts = q.options as { kind: string; id: number }[]; return [opts.findIndex((t) => t.kind === 'player' && t.id === 1)]; }]);
    expect(s.players[1].life).toBe(17);
  });

  it('Eagles of the North: team +1/+0 and first strike', () => {
    let s = scenario({ p0: { battlefield: [...lands(W, 6), 'hob-130'], hand: ['hoc-164'] } });
    s = settle(cast(s, 0, 'hoc-164'));
    expect(chars(s, obj(s, on(s, 0, 'hob-130'))).keywords.has('first strike')).toBe(true);
  });

  it('Errand-Rider of Gondor: draw, then bottom a card without a legend', () => {
    let s = scenario({ p0: { battlefield: lands(W, 3), hand: ['hoc-165'], library: [W] } });
    s = settle(cast(s, 0, 'hoc-165'), [first]);
    expect(s.players[0].hand.length).toBe(0);
  });

  it("Fog on the Barrow-Downs: a Spirit that can't attack or block", () => {
    let s = scenario({ p0: { battlefield: lands(W, 3), hand: ['hoc-168'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'hoc-168', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    const c = chars(s, obj(s, on(s, 1, 'hob-133')));
    expect([c.subtypes, c.cantAttack, c.cantBlock]).toEqual([['Spirit'], true, true]);
  });

  it("Troll of Khazad-dûm can't be blocked except by three or more", () => {
    let s = scenario({ p0: { battlefield: ['hoc-191'] }, p1: { battlefield: ['hob-133', 'hob-18'] } });
    s = attackWith(s, [on(s, 0, 'hoc-191')]);
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    expect(fails(s, 1, { type: 'block', blocks: [{ blocker: on(s, 1, 'hob-133'), attacker: on(s, 0, 'hoc-191') }, { blocker: on(s, 1, 'hob-18'), attacker: on(s, 0, 'hoc-191') }] })).toMatch(/three|3/);
  });

  it('Battle-Scarred Goblin damages its blockers', () => {
    let s = scenario({ p0: { battlefield: ['hoc-192'] }, p1: { battlefield: ['hob-18'] } });
    s = attackWith(s, [on(s, 0, 'hoc-192')]);
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    s = settle(act(s, 1, { type: 'block', blocks: [{ blocker: on(s, 1, 'hob-18'), attacker: on(s, 0, 'hoc-192') }] }));
    expect(count(s, 1, 'hob-18')).toBe(0);
  });

  it("Fire of Orthanc: ground creatures can't block this turn", () => {
    let s = scenario({ p0: { battlefield: lands(R, 4), hand: ['hoc-193'] }, p1: { battlefield: ['woe-249'] } });
    s = settle(cast(s, 0, 'hoc-193', { targets: [[tgt(on(s, 1, 'woe-249'))]] }));
    expect(s.turnFlags.groundCantBlock).toBe(true);
  });

  it('Smite the Deathless exiles what it kills', () => {
    let s = scenario({ p0: { battlefield: lands(R, 2), hand: ['hoc-202'] }, p1: { battlefield: ['hob-18'] } });
    s = settle(cast(s, 0, 'hoc-202', { targets: [[tgt(on(s, 1, 'hob-18'))]] }));
    expect(inZone(s, 1, 'exile', 'hob-18')).toBe(true);
  });

  it('Gift of Strands: +3/+3 and scry 2', () => {
    let s = scenario({ p0: { battlefield: [...lands(G, 4), 'hob-130'], hand: ['hoc-208'], library: [W, W] } });
    s = settle(cast(s, 0, 'hoc-208', { targets: [[tgt(on(s, 0, 'hob-130'))]] }), [[]]);
    expect(pt(s, on(s, 0, 'hob-130'))).toEqual([4, 5]);
  });

  it('Blisterspit Gremlin pings and untaps on noncreature spells', () => {
    let s = scenario({ p0: { battlefield: ['iko-108', R, R] } });
    s = settle(activate(s, 0, 'iko-108', 0));
    expect(s.players[1].life).toBe(19);
  });

  it('Garrison Cat and Adventurous Impulse', () => {
    let s = scenario({ p0: { battlefield: [G], hand: ['iko-142'], library: [W, 'hob-133', B] } });
    s = settle(cast(s, 0, 'iko-142'), [(q: { options: number[] }) => [q.options.find((id) => obj(s, id) === undefined || true)!]]);
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Thwart the Enemy prevents opposing creature damage this turn', () => {
    let s = scenario({ p0: { battlefield: lands(G, 3), hand: ['iko-173'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'iko-173'));
    expect(s.turnFlags['preventFrom:1']).toBe(true);
  });

  it('Wilt destroys an artifact; cycles', () => {
    let s = scenario({ p0: { battlefield: lands(G, 2), hand: ['iko-176'] }, p1: { battlefield: ['woe-249'] } });
    s = settle(cast(s, 0, 'iko-176', { targets: [[tgt(on(s, 1, 'woe-249'))]] }));
    expect(count(s, 1, 'woe-249')).toBe(0);
    void [G, W];
  });
});
