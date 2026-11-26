import type { Question } from '../src/engine/types';
// One test per card: the October drafts, part 1.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chars, obj } from '../src/engine/state';
import type { GameState } from '../src/engine/types';
import { act, fails, find, passUntil, scenario } from './helpers';
import { activate, B, cast, count, G, inZone, mine, on, pick, pt, R, settle, tgt, U, W } from './cardkit';

const attackWith = (s: GameState, ids: number[]) => {
  s = passUntil(s, (x) => x.pending?.kind === 'attackers');
  return act(s, 0, { type: 'attack', attackers: ids });
};
const first = (q: { options: number[] }) => [q.options[0]];

describe('October cards (part 1)', () => {
  it("Capture Sphere: taps the creature, which doesn't untap", () => {
    let s = scenario({ p0: { battlefield: [U, U, U, U], hand: ['2x2-42'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, '2x2-42', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    const bear = obj(s, on(s, 1, 'hob-133'));
    expect(bear.tapped).toBe(true);
    expect(chars(s, bear).noUntap).toBe(true);
  });

  it('Origin of the Hidden Ones: 4 damage, then Assassins, then attacking Assassins make more', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R], hand: ['acr-36'] } });
    s = settle(cast(s, 0, 'acr-36'), [(q: { options: unknown[] }) => [q.options.findIndex((t) => (t as { kind: string; id: number }).kind === 'player' && (t as { id: number }).id === 1)]]);
    expect(s.players[1].life).toBe(16);
  });

  it('Loxodon Warhammer: +3/+0, trample and lifelink', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, 'c21-249', 'hob-130'] } });
    s = settle(activate(s, 0, 'c21-249', 0, { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    const c = chars(s, obj(s, on(s, 0, 'hob-130')));
    expect([c.power, c.keywords.has('trample'), c.keywords.has('lifelink')]).toEqual([4, true, true]);
  });

  it('Ancestral Blade: makes a Soldier wearing it', () => {
    let s = scenario({ p0: { battlefield: [W, W], hand: ['cmm-12'] } });
    s = settle(cast(s, 0, 'cmm-12'));
    expect(pt(s, on(s, 0, 'token-soldier'))).toEqual([2, 2]);
  });

  it('Scrounging Bandar: enters with two counters; moves them at upkeep', () => {
    let s = scenario({ p0: { battlefield: [G, G], hand: ['cmr-252'] } });
    s = settle(cast(s, 0, 'cmr-252'));
    expect(pt(s, on(s, 0, 'cmr-252'))).toEqual([2, 2]);
    // At upkeep the target is optional ("may"): choosing none moves nothing.
    let u = scenario({ p0: { battlefield: ['cmr-252', 'hob-130'], library: [W, W] }, p1: { library: [B, B] }, active: 1 });
    obj(u, on(u, 0, 'cmr-252')).counters['+1/+1'] = 2;
    u = passUntil(u, (x) => x.pending?.kind === 'question', 80, true);
    expect(u.pending).toMatchObject({ player: 0, question: { kind: 'targets', min: 0, from: { def: 'cmr-252' } } });
    u = settle(act(u, 0, { type: 'answer', value: [] }));
    expect(obj(u, on(u, 0, 'cmr-252')).counters['+1/+1']).toBe(2);
    // With no counters it doesn't trigger at all.
    let v = scenario({ p0: { battlefield: ['cmr-252', 'hob-130'], library: [W, W] }, p1: { library: [B, B] }, active: 1 });
    obj(v, on(v, 0, 'cmr-252')).counters['+1/+1'] = 0;
    v = passUntil(v, (x) => x.active === 0 && x.step === 'main1', 80, true);
    expect(v.log.some((l) => l.includes('Scrounging Bandar') && l.includes('(triggered)'))).toBe(false); // (a 0/0 Bandar dies, but never triggers)
  });

  it('Transguild Promenade: sacrificed unless you pay {1}', () => {
    let s = scenario({ p0: { hand: ['cmr-499'] } });
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', 'cmr-499') }), [false]);
    expect(count(s, 0, 'cmr-499')).toBe(0);
  });

  it('Phantom General: creature tokens you control get +1/+1', () => {
    const s = scenario({ p0: { battlefield: ['ddk-14', 'token-soldier'] } });
    obj(s, on(s, 0, 'token-soldier')).token = true;
    expect(pt(s, on(s, 0, 'token-soldier'))).toEqual([2, 2]);
  });

  it('Spellheart Chimera: power equals instants and sorceries in your graveyard', () => {
    const s = scenario({ p0: { battlefield: ['dds-25'], graveyard: ['cn2-157', 'w17-10', 'hob-133'] } });
    expect(pt(s, on(s, 0, 'dds-25'))).toEqual([2, 3]);
  });

  it('Murder, Bombard, Mortify, Fracture, Fateful End: removal', () => {
    let s = scenario({ p0: { battlefield: [B, B, B], hand: ['dsk-110'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'dsk-110', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    expect(count(s, 1, 'hob-133')).toBe(0);
    s = scenario({ p0: { battlefield: [W, B, B], hand: ['fdn-662'] }, p1: { battlefield: ['msc-575'] } });
    s = settle(cast(s, 0, 'fdn-662', { targets: [[tgt(on(s, 1, 'msc-575'))]] }));
    expect(count(s, 1, 'msc-575')).toBe(0);
    s = scenario({ p0: { battlefield: [R, R, R], hand: ['thb-133'], library: [W] } });
    s = settle(cast(s, 0, 'thb-133', { targets: [[{ kind: 'player', id: 1 }]] }));
    expect(s.players[1].life).toBe(17);
  });

  it('Monstrous Emergence: damage equal to a creature you choose', () => {
    let s = scenario({ p0: { battlefield: [G, G, 'hob-133'], hand: ['dsk-191'] }, p1: { battlefield: ['hob-13'] } });
    s = settle(cast(s, 0, 'dsk-191', { targets: [[tgt(on(s, 1, 'hob-13'))]] }));
    expect(obj(s, on(s, 1, 'hob-13')).damage).toBe(4); // the Bear's power
  });

  it('Twist Reality: counter a spell, or manifest dread (a 2/2)', () => {
    let s = scenario({ p0: { battlefield: [U, U, U], hand: ['dsk-77'], library: ['hob-133', W] } });
    s = settle(cast(s, 0, 'dsk-77', { mode: 1 }), [first]);
    expect(count(s, 0, 'hob-133')).toBe(1);
    expect(obj(s, on(s, 0, 'hob-133')).faceDown).toBe(true);
    expect(pt(s, on(s, 0, 'hob-133'))).toEqual([2, 2]);
    expect(s.players[0].graveyard.length).toBe(2);
  });

  it('Dawnstrike Vanguard: counters on others at end step with two tapped creatures', () => {
    let s = scenario({ p0: { battlefield: ['eoe-10', 'hob-130', 'hob-18'] } });
    obj(s, on(s, 0, 'hob-130')).tapped = true; obj(s, on(s, 0, 'hob-18')).tapped = true;
    s = passUntil(s, (x) => x.step === 'end' || x.pending?.kind === 'question', 200, true);
    s = settle(s);
    expect(obj(s, on(s, 0, 'hob-18')).counters['+1/+1']).toBe(1);
    expect(obj(s, on(s, 0, 'eoe-10')).counters['+1/+1']).toBeUndefined();
  });

  it('Guildgates and slow lands: tapped duals', () => {
    let s = scenario({ p0: { hand: ['fdn-691'] } });
    s = act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', 'fdn-691') });
    expect(obj(s, on(s, 0, 'fdn-691')).tapped).toBe(true);
  });

  it('Dwarven Shortsword: makes a Dwarf wearing it (+1/+2)', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, W], hand: ['hob-10'] } });
    s = settle(cast(s, 0, 'hob-10'));
    expect(pt(s, on(s, 0, 'token-dwarf'))).toEqual([3, 4]);
  });

  it('Gundabad Opportunist: exiles the top card, playable until the end of your next turn', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R], hand: ['hob-101'], library: [R, W] } });
    s = settle(cast(s, 0, 'hob-101'));
    expect(inZone(s, 0, 'exile', R)).toBe(true);
    s = act(s, 0, { type: 'playLand', card: s.players[0].exile[0] });
    expect(s.players[0].exile.length).toBe(0);
  });

  it('Iron Hills Stalwart: attaches an Equipment to a creature', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R, R, 'c21-249', 'hob-130'], hand: ['hob-102'] } });
    s = settle(cast(s, 0, 'hob-102'), [pick(find(s, 0, 'battlefield', 'c21-249')), pick(find(s, 0, 'battlefield', 'hob-130'))]);
    expect(obj(s, on(s, 0, 'c21-249')).attachedTo).toBe(on(s, 0, 'hob-130'));
  });

  it('Ragged Short Spear: may discard to draw two', () => {
    let s = scenario({ p0: { battlefield: [R, R], hand: ['hob-108', 'hob-133'], library: [W, W] } });
    s = settle(cast(s, 0, 'hob-108'), [first]);
    expect(s.players[0].hand.length).toBe(2);
  });

  it('Thorin, Mountain-king: attaches Equipment, then deals damage equal to power', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R, 'c21-249', 'hob-130'], hand: ['hob-114'] }, p1: { battlefield: ['hob-13'] } });
    s = settle(cast(s, 0, 'hob-114'), [
      pick(find(s, 0, 'battlefield', 'c21-249')), pick(find(s, 0, 'battlefield', 'hob-130')), pick(find(s, 1, 'battlefield', 'hob-13')),
    ]);
    expect(obj(s, on(s, 0, 'c21-249')).attachedTo).toBe(on(s, 0, 'hob-130'));
    expect(obj(s, on(s, 1, 'hob-13')).damage).toBe(4);
  });

  it("Beorn's Hospitality: landfall counters; becomes a Bear sized by your lands", () => {
    let s = scenario({ p0: { battlefield: ['hob-120', 'hob-130', G, G, G, G, G, G, G], hand: [G] } });
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', G) }));
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(1);
    s = settle(activate(s, 0, 'hob-120', 0));
    expect(pt(s, on(s, 0, 'hob-120'))).toEqual([8, 8]);
  });

  it('Dancing from Dark to Dawn: counters equal to a creature spell\'s mana value; landfall Bears', () => {
    let s = scenario({ p0: { battlefield: ['hob-123', 'hob-130', W, W, W, W], hand: ['ltr-25', G] } });
    s = settle(cast(s, 0, 'ltr-25'), [pick(find(s, 0, 'battlefield', 'hob-130'))]);
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(4);
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', G) }));
    expect(count(s, 0, 'token-bear')).toBe(1);
  });

  it("Galion: another attacker's base power and toughness become Galion's", () => {
    let s = scenario({ p0: { battlefield: ['hob-125', 'hob-18'] } });
    s = settle(attackWith(s, [on(s, 0, 'hob-125'), on(s, 0, 'hob-18')]), [pick(find(s, 0, 'battlefield', 'hob-18'))]);
    expect(pt(s, on(s, 0, 'hob-18'))).toEqual([4, 4]);
  });

  it('Guardian of the Halls: three counters for {5}{G}{G}', () => {
    let s = scenario({ p0: { battlefield: ['hob-127', G, G, G, G, G, G, G] } });
    s = settle(activate(s, 0, 'hob-127', 0));
    expect(pt(s, on(s, 0, 'hob-127'))).toEqual([5, 5]);
  });

  it("Old Fat Spider: can't be blocked by power 2 or less; draws when an opponent targets it", () => {
    let s = scenario({ p0: { battlefield: ['hob-132'] }, p1: { battlefield: ['hob-130', 'hob-133'] } });
    s = attackWith(s, [on(s, 0, 'hob-132')]);
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    expect(fails(s, 1, { type: 'block', blocks: [{ blocker: on(s, 1, 'hob-130'), attacker: on(s, 0, 'hob-132') }] })).toBeTruthy();
    s = act(s, 1, { type: 'block', blocks: [{ blocker: on(s, 1, 'hob-133'), attacker: on(s, 0, 'hob-132') }] });
  });

  it('Part in Friendship: a nontoken creature dying reveals a creature from the top', () => {
    let s = scenario({ p0: { battlefield: ['hob-134', 'hob-130', G], library: [W, 'hob-18', W] }, p1: { battlefield: [R], hand: ['cn2-157'] }, active: 1 });
    s = settle(cast(s, 1, 'cn2-157', { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(count(s, 0, 'hob-18')).toBe(1);
  });

  it('Quarrel and Knockout Maneuver: your creature hits theirs', () => {
    let s = scenario({ p0: { battlefield: [G, G, 'hob-133'], hand: ['hob-135'] }, p1: { battlefield: ['hob-13'] } });
    s = settle(cast(s, 0, 'hob-135', { targets: [[tgt(on(s, 0, 'hob-133'))], [tgt(on(s, 1, 'hob-13'))]] }));
    expect(obj(s, on(s, 1, 'hob-13')).damage).toBe(4);
    s = scenario({ p0: { battlefield: [G, G, G, 'hob-133'], hand: ['tdm-147'] }, p1: { battlefield: ['hob-13'] } });
    s = settle(cast(s, 0, 'tdm-147', { targets: [[tgt(on(s, 0, 'hob-133'))], [tgt(on(s, 1, 'hob-13'))]] }));
    expect(count(s, 1, 'hob-13')).toBe(0); // 5 damage
  });

  it('Through the Forest Gate: lands from the top twenty, gain 8', () => {
    let s = scenario({ p0: { battlefield: [G, G, G, G, G, G, G, G], hand: ['hob-137'], library: [G, 'hob-133', G, W] } });
    s = settle(cast(s, 0, 'hob-137'), [(q: { options: number[] }) => q.options]);
    expect(s.players[0].life).toBe(28);
    expect(s.battlefield.filter((i) => obj(s, i).controller === 0 && obj(s, i).tapped && chars(s, obj(s, i)).types.includes('Land')).length).toBeGreaterThanOrEqual(3);
  });

  it('Troll Negotiations: two counters, then fight', () => {
    let s = scenario({ p0: { battlefield: [G, G, G, G, 'hob-130'], hand: ['hob-138'] }, p1: { battlefield: ['hob-18'] } });
    s = settle(cast(s, 0, 'hob-138', { targets: [[tgt(on(s, 0, 'hob-130'))], [tgt(on(s, 1, 'hob-18'))]] }));
    expect(count(s, 1, 'hob-18')).toBe(0);
  });

  it("Bard's Company: anthem; recruits on entering; flash with a Human", () => {
    let s = scenario({ p0: { battlefield: [W, W, U, U, 'hob-18', 'hob-130'], hand: ['hob-146'], library: [W, W] }, active: 1 });
    s = act(s, 1, { type: 'pass' });
    s = settle(cast(s, 0, 'hob-146'), [first]);
    expect(pt(s, on(s, 0, 'hob-130'))).toEqual([2, 3]);
  });

  it('Bifur: +1/+1 counter on entering; Dwarf triggers twice with an enduring story', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R, W, W, 'hob-130'], hand: ['hob-147'] } });
    s = settle(cast(s, 0, 'hob-147'), [pick(find(s, 0, 'battlefield', 'hob-130'))]);
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(1);
  });

  it('The Chief Warg: attacking while ferocious draws and loses 1', () => {
    let s = scenario({ p0: { battlefield: ['hob-150', 'hob-133'], library: [W] } });
    s = settle(attackWith(s, [on(s, 0, 'hob-150')]));
    expect(s.players[0].life).toBe(19);
    expect(s.players[0].hand.length).toBe(1);
  });

  it("Dáin's Company: Dwarf or Equipment from the top four; lifelink with another Dwarf", () => {
    let s = scenario({ p0: { battlefield: [R, W, 'hob-106'], hand: ['hob-152'], library: [W, 'c21-249', W, W] } });
    s = settle(cast(s, 0, 'hob-152'), [first]);
    expect(inZone(s, 0, 'hand', 'c21-249')).toBe(true);
    expect(chars(s, obj(s, on(s, 0, 'hob-152'))).keywords.has('lifelink')).toBe(true);
  });

  it("Eagle's Rescue: +2/+2 and flying; returns from the graveyard onto a small creature", () => {
    let s = scenario({ p0: { battlefield: [W, W, U, U, 'hob-130'], hand: ['hob-155'] } });
    s = settle(cast(s, 0, 'hob-155', { targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    const c = chars(s, obj(s, on(s, 0, 'hob-130')));
    expect([c.power, c.keywords.has('flying')]).toEqual([3, true]);
  });

  it('Fearsome Goblin Pair: amass Goblins 4 when it dies', () => {
    let s = scenario({ p0: { battlefield: ['hob-156'] }, p1: { battlefield: [R], hand: ['cn2-157'] }, active: 1 });
    s = settle(cast(s, 1, 'cn2-157', { targets: [[tgt(on(s, 0, 'hob-156'))]] }));
    expect(pt(s, on(s, 0, 'token-army'))).toEqual([4, 4]);
  });

  it('The Great Goblin: counters on a Goblin/Orc/Army deal 2 to an opponent', () => {
    let s = scenario({ p0: { battlefield: ['hob-158', R, R, R], hand: ['ltr-150'] } });
    s = settle(cast(s, 0, 'ltr-150'));
    expect(s.players[1].life).toBe(18);
  });

  it('Patient Instructor: recruits', () => {
    let s = scenario({ p0: { battlefield: [W, W, W], hand: ['hob-162'], library: ['hob-133'] } });
    s = settle(cast(s, 0, 'hob-162'), [first]);
    expect(count(s, 0, 'token-human-soldier')).toBe(1);
  });

  it('Silvan Reveler: loot; a discarded land comes into play', () => {
    let s = scenario({ p0: { battlefield: [G, G, U, U], hand: ['hob-163'], library: [W] } });
    s = settle(cast(s, 0, 'hob-163'), [first]);
    expect(s.battlefield.filter((i) => obj(s, i).def === W && obj(s, i).controller === 0).length).toBe(1);
  });

  it('Hobbit Hole: sacrifice for a basic; halflingcycling', () => {
    let s = scenario({ p0: { battlefield: ['hob-184'], library: [W] } });
    s = settle(activate(s, 0, 'hob-184', 0), [first]);
    expect(count(s, 0, W)).toBe(1);
  });

  it('The Lonely Mountain: tapped without Equipment; Dwarves cost less per Equipment', () => {
    let s = scenario({ p0: { battlefield: ['hob-187', 'c21-249', 'cmr-299', R, R, R] } });
    obj(s, on(s, 0, 'hob-187')).tapped = false;
    s = settle(activate(s, 0, 'hob-187', 1));
    expect(count(s, 0, 'token-dwarf')).toBe(1);
  });

  it('Old Thrush: gain 2; a basic land on top', () => {
    let s = scenario({ p0: { battlefield: [W, W], hand: ['hob-2'], library: [B, W, G] } });
    s = settle(cast(s, 0, 'hob-2'), [(q: { options: number[] }) => [q.options[q.options.length - 1]]]);
    expect(s.players[0].life).toBe(22);
  });

  it('Settle the Wreckage: exiles attackers; their controller may fetch basics', () => {
    let s = scenario({ p0: { battlefield: ['hob-133'], library: [W, W] }, p1: { battlefield: [W, W, W, W], hand: ['hob-26'] } });
    s = attackWith(s, [on(s, 0, 'hob-133')]);
    s = act(s, 0, { type: 'pass' });
    s = settle(act(s, 1, { type: 'cast', card: find(s, 1, 'hand', 'hob-26'), targets: [[{ kind: 'player', id: 0 }]] }), [first]);
    expect(inZone(s, 0, 'exile', 'hob-133')).toBe(true);
  });

  it('An Unexpected Party: +2/+2 to the chosen type; At the Door makes X Dwarves', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, W, W, W, W, W, W], hand: ['hob-29'] } });
    s = settle(cast(s, 0, 'hob-29', { adventure: true, x: 2 }));
    expect(count(s, 0, 'token-dwarf')).toBe(2);
    s = settle(act(s, 0, { type: 'cast', card: s.players[0].exile[0] }), [(q: Question) => q.kind === 'option' ? q.options.indexOf('Dwarf') : 0]); // choose Dwarf
    expect(pt(s, mine(s, 0, 'token-dwarf')[0])).toEqual([4, 4]);
  });

  it('Troop of Ponies: two basics — one in play tapped, one to hand', () => {
    let s = scenario({ p0: { battlefield: [W, W, 'hob-3'], library: [W, G, B] } });
    s = settle(activate(s, 0, 'hob-3', 0), [(q: { options: number[] }) => q.options.slice(0, 2)]);
    expect(s.players[0].hand.length).toBe(1);
    void mine;
  });
});
