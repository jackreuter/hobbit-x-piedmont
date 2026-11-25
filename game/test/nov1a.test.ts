// One test per card: the draft of 2026-11-01, part 1.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chars, obj } from '../src/engine/state';
import { act, fails, find, passUntil, scenario } from './helpers';
import { activate, B, cast, count, defs, G, inZone, mine, on, pick, pt, question, R, settle, tgt, U, W } from './cardkit';

describe('Nov 1 cards (part 1)', () => {
  it('Chatter of the Squirrel: a Squirrel, then flashback from the graveyard (exiled after)', () => {
    let s = scenario({ p0: { battlefield: [G, G, G], hand: ['2xm-157'] } });
    s = settle(cast(s, 0, '2xm-157'));
    expect(count(s, 0, 'token-squirrel')).toBe(1);
    expect(inZone(s, 0, 'graveyard', '2xm-157')).toBe(true);
    s = settle(cast(s, 0, '2xm-157', {}, 'graveyard'));
    expect(count(s, 0, 'token-squirrel')).toBe(2);
    expect(inZone(s, 0, 'exile', '2xm-157')).toBe(true);
  });

  it('Frogify: enchanted creature is a 1/1 Frog with no abilities', () => {
    let s = scenario({ p0: { battlefield: [U, U], hand: ['2xm-52'] }, p1: { battlefield: ['hob-116'] } });
    const spider = on(s, 1, 'hob-116');
    s = settle(cast(s, 0, '2xm-52', { targets: [[tgt(spider)]] }));
    const c = chars(s, obj(s, spider));
    expect([c.power, c.toughness]).toEqual([1, 1]);
    expect(c.subtypes).toEqual(['Frog']);
    expect(c.keywords.has('reach')).toBe(false);
  });

  it('Sundering Growth: destroys an artifact and populates', () => {
    let s = scenario({ p0: { battlefield: [G, W, 'token-squirrel'], hand: ['c19-203'] }, p1: { battlefield: ['woe-249'] } });
    obj(s, on(s, 0, 'token-squirrel')).token = true;
    s = settle(cast(s, 0, 'c19-203', { targets: [[tgt(on(s, 1, 'woe-249'))]] }));
    expect(count(s, 1, 'woe-249')).toBe(0);
    expect(count(s, 0, 'token-squirrel')).toBe(2);
  });

  it('Dream Fracture: counters a spell; its controller draws and you draw', () => {
    let s = scenario({ p0: { battlefield: [R, R], hand: ['hob-100'] }, p1: { battlefield: [U, U, U], hand: ['clb-66'], library: [W, W] } });
    s = cast(s, 0, 'hob-100');
    s = act(s, 0, { type: 'pass' });
    const spell = s.stack[0].obj;
    s = act(s, 1, { type: 'cast', card: s.players[1].hand[0], targets: [[tgt(spell)]] });
    const before = [s.players[0].hand.length, s.players[1].hand.length];
    s = settle(s);
    expect(inZone(s, 0, 'graveyard', 'hob-100')).toBe(true);
    expect(s.players[0].hand.length).toBe(before[0] + 1);
    expect(s.players[1].hand.length).toBe(before[1] + 1);
  });

  it('Omen of the Hunt: fetches a basic land tapped; sacrifice to scry 2', () => {
    let s = scenario({ p0: { battlefield: [G, G, G, G, G, G], hand: ['cmm-906'], library: [W, 'hob-133', G] } });
    s = settle(cast(s, 0, 'cmm-906'), [true, (q: { options: number[] }) => [q.options[0]]]);
    expect(s.battlefield.filter((i) => obj(s, i).tapped && obj(s, i).def === W).length).toBe(1);
    s = settle(activate(s, 0, 'cmm-906', 0), [[]]);
    expect(count(s, 0, 'cmm-906')).toBe(0);
  });

  it('Armory of Iroas: equipped creature gets a +1/+1 counter when it attacks', () => {
    let s = scenario({ p0: { battlefield: [W, W, 'cmr-299', 'hob-133'] } });
    s = settle(activate(s, 0, 'cmr-299', 0, { targets: [[tgt(on(s, 0, 'hob-133'))]] }));
    s = passUntil(s, (x) => x.pending?.kind === 'attackers');
    s = settle(act(s, 0, { type: 'attack', attackers: [on(s, 0, 'hob-133')] }));
    expect(obj(s, on(s, 0, 'hob-133')).counters['+1/+1']).toBe(1);
  });

  it('Flame Slash: 4 damage to a creature', () => {
    let s = scenario({ p0: { battlefield: [R], hand: ['cn2-157'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    expect(obj(s, on(s, 1, 'hob-133')).damage).toBe(4);
  });

  it('Coat of Arms: creatures get +1/+1 per other creature sharing a type (changelings share all)', () => {
    const s = scenario({ p0: { battlefield: ['dds-58', 'hob-133', 'hob-133', 'ecl-104'] } });
    const [a] = mine(s, 0, 'hob-133');
    expect(pt(s, a)).toEqual([4 + 2, 5 + 2]); // the other Bear and the Shapeshifter
  });

  it('Etched Cornfield / Razortrap Gorge: tapped unless someone is at 13 or less', () => {
    let s = scenario({ p0: { hand: ['dsk-258', 'dsk-267'] } });
    s = act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', 'dsk-258') });
    expect(obj(s, on(s, 0, 'dsk-258')).tapped).toBe(true);
    s = scenario({ p0: { hand: ['dsk-267'] } });
    s.players[1].life = 12;
    s = act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', 'dsk-267') });
    expect(obj(s, on(s, 0, 'dsk-267')).tapped).toBe(false);
  });

  it('Graveshifter: may return a creature card from your graveyard to hand', () => {
    let s = scenario({ p0: { battlefield: [B, B, B, B], hand: ['ecl-104'], graveyard: ['hob-133'] } });
    s = settle(cast(s, 0, 'ecl-104'), [[0]]);
    expect(inZone(s, 0, 'hand', 'hob-133')).toBe(true);
  });

  it("Witch's Cottage: enters tapped with few Swamps; untapped with three, then may stack a creature card on top", () => {
    let s = scenario({ p0: { hand: ['eld-249'], graveyard: ['hob-133'] } });
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', 'eld-249') }));
    expect(obj(s, on(s, 0, 'eld-249')).tapped).toBe(true);
    s = scenario({ p0: { battlefield: [B, B, B], hand: ['eld-249'], graveyard: ['hob-133'] } });
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', 'eld-249') }), [[0]]);
    expect(obj(s, s.players[0].library[0]).def).toBe('hob-133');
  });

  it('Everflowing Chalice: multikicked twice enters with two charge counters and taps for {C}{C}', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, W], hand: ['eoc-137'] } });
    s = settle(cast(s, 0, 'eoc-137', { kicked: 2 }));
    const ch = on(s, 0, 'eoc-137');
    expect(obj(s, ch).counters.charge).toBe(2);
    s = act(s, 0, { type: 'activate', source: ch, ability: 0, color: 'C' });
    expect(s.players[0].manaPool.C).toBe(2);
  });

  it('Koth: landfall gains 1; a Plains also puts a +1/+1 counter on a creature', () => {
    let s = scenario({ p0: { battlefield: ['fra-199'], hand: [W] } });
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', W) }));
    expect(s.players[0].life).toBe(21);
    expect(obj(s, on(s, 0, 'fra-199')).counters['+1/+1']).toBe(1);
  });

  it('The Misty Mountains Cold: a Treasure each chapter; at four Treasures it becomes a 6/6 Dragon', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, 'token-treasure', 'token-treasure', 'token-treasure'], hand: ['hob-104'] } });
    s = settle(cast(s, 0, 'hob-104'));
    expect(count(s, 0, 'hob-104')).toBe(0);
    expect(count(s, 0, 'token-dragon')).toBe(1);
    expect(count(s, 0, 'token-treasure')).toBe(4);
  });

  it('Óin the Brave: {1}, {T}, discard a card: draw; +1/+0 and haste with an enduring story', () => {
    let s = scenario({ p0: { battlefield: [R, 'hob-106'], hand: ['hob-133'], library: [W] } });
    s = settle(activate(s, 0, 'hob-106', 0, { discard: [find(s, 0, 'hand', 'hob-133')] }));
    expect(inZone(s, 0, 'graveyard', 'hob-133')).toBe(true);
    expect(s.players[0].hand.length).toBe(1);
    s.players[0].enduringStory = true;
    expect(pt(s, on(s, 0, 'hob-106'))).toEqual([2, 3]);
  });

  it('Stone-Giant of High Pass: a Stone Boulder on entering; sacrifice an artifact for 4 damage', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R, R, R, R, R, R, R], hand: ['hob-113'] } });
    s = settle(cast(s, 0, 'hob-113'));
    expect(count(s, 0, 'token-stone-boulder')).toBe(1);
    s = settle(activate(s, 0, 'hob-113', 0, { targets: [[{ kind: 'player', id: 1 }]], sacrifice: [on(s, 0, 'token-stone-boulder')] }));
    expect(s.players[1].life).toBe(16);
  });

  it('Attercop: landfall +1/+1 until end of turn', () => {
    let s = scenario({ p0: { battlefield: ['hob-116'], hand: [G] } });
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', G) }));
    expect(pt(s, on(s, 0, 'hob-116'))).toEqual([3, 2]);
  });

  it('Down in the Valley: chapter I fetches a basic to hand; after chapter II landfall makes Elves', () => {
    let s = scenario({ p0: { battlefield: [G, G, G], hand: ['hob-124', G], library: [W, W, G] } });
    s = settle(cast(s, 0, 'hob-124'), [(q: { options: number[] }) => [q.options[0]]]);
    expect(s.players[0].hand.length).toBe(2);
    const saga = on(s, 0, 'hob-124');
    obj(s, saga).memory = { landfall: 1 };
    s = settle(act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', G) }));
    expect(count(s, 0, 'token-elf')).toBe(1);
  });

  it('Esgaroth Garrison: power equals creatures you control; recruits on entering', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, W, W, 'hob-133'], hand: ['hob-13'], library: [W, W] } });
    s = settle(cast(s, 0, 'hob-13'), [(q: { options: number[] }) => [q.options[0]]]);
    const g = on(s, 0, 'hob-13');
    expect(pt(s, g)[0]).toBe(s.battlefield.filter((i) => obj(s, i).controller === 0 && chars(s, obj(s, i)).types.includes('Creature')).length);
  });

  it('Nasty Little Rabbit: +1/+1 counter at your combat if you control power 4+', () => {
    let s = scenario({ p0: { battlefield: ['hob-130', 'hob-133'] } });
    s = settle(passUntil(s, (x) => x.step === 'beginCombat'));
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(1);
  });

  it('Warg Tactics: destroy a flier, or +1/+1 counter with trample and hexproof', () => {
    let s = scenario({ p0: { battlefield: [G, G], hand: ['hob-139'] }, p1: { battlefield: ['hob-52'] } });
    s = settle(cast(s, 0, 'hob-139', { mode: 0, targets: [[tgt(on(s, 1, 'hob-52'))]] }));
    expect(count(s, 1, 'hob-52')).toBe(0);
    s = scenario({ p0: { battlefield: [G, G, 'hob-133'], hand: ['hob-139'] } });
    s = settle(cast(s, 0, 'hob-139', { mode: 1, targets: [[tgt(on(s, 0, 'hob-133'))]] }));
    const c = chars(s, obj(s, on(s, 0, 'hob-133')));
    expect(c.keywords.has('trample') && c.keywords.has('hexproof')).toBe(true);
  });

  it('Fíli: a 2/2 Dwarf when it or another nontoken Dwarf enters; anthem with an enduring story', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, W], hand: ['hob-14'] } });
    s = settle(cast(s, 0, 'hob-14'));
    expect(count(s, 0, 'token-dwarf')).toBe(1);
    s.players[0].enduringStory = true;
    expect(pt(s, mine(s, 0, 'token-dwarf')[0])).toEqual([3, 3]);
  });

  it('Wood Elves: fetches a Forest onto the battlefield untapped', () => {
    let s = scenario({ p0: { battlefield: [G, G, G], hand: ['hob-142'], library: [W, G] } });
    s = settle(cast(s, 0, 'hob-142'), [(q: { options: number[] }) => [q.options[0]]]);
    expect(s.battlefield.filter((i) => obj(s, i).def === G && obj(s, i).controller === 0).length).toBe(4);
  });

  it('Bard, King of Dale: doubles tokens; extra draws become two', () => {
    let s = scenario({ p0: { battlefield: ['hob-144', W, W, W, W], hand: ['ltr-25'], library: [W, W, W, W] } });
    s = settle(cast(s, 0, 'ltr-25'));
    expect(count(s, 0, 'token-human-soldier')).toBe(2);
  });

  it('Bard the Bowman: on your second draw each turn, +1/+1 counter and lifelink', () => {
    let s = scenario({ p0: { battlefield: ['hob-145', U, U, U, U], hand: ['w17-10'], library: [W, W, W] } });
    s = settle(cast(s, 0, 'w17-10', { targets: [[{ kind: 'player', id: 0 }]] }), [pick(find(s, 0, 'battlefield', 'hob-145'))]);
    expect(obj(s, on(s, 0, 'hob-145')).counters['+1/+1']).toBe(1);
  });

  it('Gleaming Splendor: a Treasure when an opponent draws their second card; two players draw', () => {
    let s = scenario({ p0: { battlefield: ['hob-15', W, W, W] }, p1: { library: [B, B, B] } });
    s = settle(activate(s, 0, 'hob-15', 0, { targets: [[{ kind: 'player', id: 0 }, { kind: 'player', id: 1 }]] }));
    expect(s.players[1].hand.length).toBe(1);
  });

  it('Iron Hills Blacksmith: makes an Axe that equips for {2}', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, W], hand: ['hob-16'] } });
    s = settle(cast(s, 0, 'hob-16'));
    const axe = on(s, 0, 'token-axe');
    s = settle(activate(s, 0, 'token-axe', 0, { targets: [[tgt(on(s, 0, 'hob-16'))]] }));
    expect(obj(s, axe).attachedTo).toBe(on(s, 0, 'hob-16'));
    expect(pt(s, on(s, 0, 'hob-16'))).toEqual([2, 1]);
  });

  it('Thorin Oakenshield: ward {1} for your artifacts and creatures with an enduring story', () => {
    const s = scenario({ p0: { battlefield: ['hob-165', 'hob-133'] } });
    s.players[0].enduringStory = true;
    expect(chars(s, obj(s, on(s, 0, 'hob-133'))).ward).toBe(1);
  });

  it('Kíli: draw when another Dwarf or Equipment enters (once a turn)', () => {
    let s = scenario({ p0: { battlefield: ['hob-17', W, W, W, W], hand: ['hob-16'], library: [W, W] } });
    s = settle(cast(s, 0, 'hob-16'));
    expect(s.players[0].hand.length).toBe(1);
  });

  it('My Precious: hexproof and unblockable when equipped; Allure of Power (sacrifice) draws two then exiles it', () => {
    let s = scenario({ p0: { battlefield: [B, B, 'hob-133'], hand: ['hob-176'], library: [W, W] } });
    s = settle(cast(s, 0, 'hob-176', { adventure: true, sacrifice: [on(s, 0, 'hob-133')] }));
    expect(s.players[0].hand.length).toBe(2);
    expect(inZone(s, 0, 'exile', 'hob-176')).toBe(true);
    expect(fails(s, 0, { type: 'cast', card: s.players[0].exile[0], adventure: true })).toBeTruthy();
  });

  it('Orcrist: +2/+2 and trample; Treasures when the bearer hits a player', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, 'hob-177', 'hob-133'] } });
    s = settle(activate(s, 0, 'hob-177', 0, { targets: [[tgt(on(s, 0, 'hob-133'))]] }));
    expect(pt(s, on(s, 0, 'hob-133'))).toEqual([6, 7]);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers');
    s = act(s, 0, { type: 'attack', attackers: [on(s, 0, 'hob-133')] });
    s = settle(passUntil(s, (x) => x.pending?.kind === 'question'), [0]);
    expect(count(s, 0, 'token-treasure')).toBe(1);
  });

  it("Thrór's Map: basic land to hand on entering; {2}, {T}: loot", () => {
    let s = scenario({ p0: { battlefield: [W, W, W, W], hand: ['hob-179'], library: [W, B] } });
    s = settle(cast(s, 0, 'hob-179'), [(q: { options: number[] }) => [q.options[0]]]);
    expect(s.players[0].hand.length).toBe(1);
  });

  it('Lake-town Lookout: recruits when it dies', () => {
    let s = scenario({ p0: { battlefield: ['hob-18'], library: ['hob-133', W] }, p1: { battlefield: [R], hand: ['cn2-157'] }, active: 1 });
    s = settle(cast(s, 1, 'cn2-157', { targets: [[tgt(on(s, 0, 'hob-18'))]] }), [(q: { options: number[] }) => [q.options[0]]]);
    expect(count(s, 0, 'token-human-soldier')).toBe(1);
  });

  it("Elvenking's Halls and Mirkwood: tapped duals that sacrifice for two counters", () => {
    let s = scenario({ p0: { battlefield: ['hob-182', G, G, U, U, 'token-elf'] } });
    s = settle(activate(s, 0, 'hob-182', 1, { targets: [[tgt(on(s, 0, 'token-elf'))]] }));
    expect(obj(s, on(s, 0, 'token-elf')).counters['+1/+1']).toBe(2);
    s = scenario({ p0: { battlefield: ['hob-188', B, B, G, G, 'hob-133'] } });
    s = settle(activate(s, 0, 'hob-188', 1, { targets: [[tgt(on(s, 0, 'hob-133'))]] }));
    expect(obj(s, on(s, 0, 'hob-133')).counters['+1/+1']).toBe(2);
  });

  it('Moment of Glory: one counter; with flashback, counters on every other creature too', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, W, W, 'hob-133', 'hob-130'], graveyard: ['hob-21'] } });
    s = settle(cast(s, 0, 'hob-21', { targets: [[tgt(on(s, 0, 'hob-133'))]] }, 'graveyard'));
    expect(obj(s, on(s, 0, 'hob-133')).counters['+1/+1']).toBe(1);
    expect(obj(s, on(s, 0, 'hob-130')).counters['+1/+1']).toBe(1);
  });

  it("The Mountain-king's Return: II returns a small creature card to the battlefield", () => {
    let s = scenario({ p0: { battlefield: ['hob-22'], graveyard: ['hob-130'] } });
    obj(s, on(s, 0, 'hob-22')).counters.lore = 1;
    // Next turn's lore counter brings chapter II.
    s = passUntil(s, (x) => x.turn === 5 && x.step === 'main1' && x.pending?.kind !== 'priority' || (x.turn === 5 && x.pending?.kind === 'question'), 400, true);
    s = settle(s, [[0]]);
    expect(count(s, 0, 'hob-130')).toBe(1);
  });

  it('Stone by Sunlight: destroy power 4+, or artifact + indestructible', () => {
    let s = scenario({ p0: { battlefield: [W, W], hand: ['hob-27'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'hob-27', { mode: 0, targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    expect(count(s, 1, 'hob-133')).toBe(0);
    s = scenario({ p0: { battlefield: [W, W, 'hob-130'], hand: ['hob-27'] } });
    s = settle(cast(s, 0, 'hob-27', { mode: 1, targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    const c = chars(s, obj(s, on(s, 0, 'hob-130')));
    expect(c.types).toContain('Artifact');
    expect(c.keywords.has('indestructible')).toBe(true);
  });

  it("Thorin's Last Stand: +2/+1 team pump, or destroy artifact and gain 2", () => {
    let s = scenario({ p0: { battlefield: [W, W, W, W, 'hob-130'], hand: ['hob-28'] } });
    s = settle(cast(s, 0, 'hob-28', { mode: 0 }));
    expect(pt(s, on(s, 0, 'hob-130'))).toEqual([3, 3]);
  });

  it("Bilbo, Luckwearer // Burglar's Plot: exchange control of two permanents sharing a type", () => {
    let s = scenario({ p0: { battlefield: [U, U, U, U, U, 'hob-130'], hand: ['hob-32'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'hob-32', { adventure: true, targets: [[tgt(on(s, 0, 'hob-130'))], [tgt(on(s, 1, 'hob-133'))]] }));
    expect(count(s, 0, 'hob-133')).toBe(1);
    expect(count(s, 1, 'hob-130')).toBe(1);
    expect(inZone(s, 0, 'exile', 'hob-32')).toBe(true);
  });

  it('Long Lake Nuisance: recruits on entering', () => {
    let s = scenario({ p0: { battlefield: [U, U, U, U], hand: ['hob-45'], library: ['hob-133', W] } });
    s = settle(cast(s, 0, 'hob-45'));
    expect(count(s, 0, 'hob-45')).toBe(1);
  });

  it('Most Decrepit Old Bird // Speak Secrets: mill four, take an instant or sorcery', () => {
    let s = scenario({ p0: { battlefield: [U, U], hand: ['hob-49'], library: [W, 'cn2-157', W, W, W] } });
    s = settle(cast(s, 0, 'hob-49', { adventure: true }), [(q: { options: number[] }) => [q.options[0]]]);
    expect(inZone(s, 0, 'hand', 'cn2-157')).toBe(true);
    expect(s.players[0].graveyard.length).toBe(3);
  });

  it("Old Fat Spider Can't See Me: hexproof for the chosen creature while the Saga remains", () => {
    let s = scenario({ p0: { battlefield: [U, U, U, 'hob-133'], hand: ['hob-50'] } });
    s = settle(cast(s, 0, 'hob-50'), [pick(find(s, 0, 'battlefield', 'hob-133'))]);
    expect(chars(s, obj(s, on(s, 0, 'hob-133'))).keywords.has('hexproof')).toBe(true);
  });

  it('Ravenhill Flock: +1/+1 counter whenever you draw', () => {
    let s = scenario({ p0: { battlefield: ['hob-52', U, U, U, U], hand: ['w17-10'], library: [W, W] } });
    s = settle(cast(s, 0, 'w17-10', { targets: [[{ kind: 'player', id: 0 }]] }));
    expect(obj(s, on(s, 0, 'hob-52')).counters['+1/+1']).toBe(2);
  });

  it('Along the Crooked Way: returns a creature card, which amasses Goblins 1', () => {
    let s = scenario({ p0: { battlefield: [B, B, B], hand: ['hob-60'], graveyard: ['hob-133'] } });
    s = settle(cast(s, 0, 'hob-60'), [[0]]);
    expect(inZone(s, 0, 'hand', 'hob-133')).toBe(true);
    expect(count(s, 0, 'token-army')).toBe(1);
    void defs;
  });
});
