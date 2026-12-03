import { redact } from '../src/engine/view';
import { protectFrom } from '../src/engine/protection';
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { apply } from '../src/engine/engine';
import { chars, obj, moveObject, snapshot, emit } from '../src/engine/state';
import { dealDamage, discard, grant, makeTokens } from '../src/engine/effects';
import { getDef } from '../src/engine/registry';
import { scenario, find, act } from './helpers';
import { buildCandidates, buildNeed, finishBuild, key, menuFor, skippableStep, targetGuidance } from '../src/client/logic';
import type { Target } from '../src/engine/types';
import { B, G, cast, on, pt, R, settle, tgt, U, W } from './cardkit';

describe('2026-11-25 card audit: correct-rule reproductions', () => {
  it('cns-151: an unkicked Skitter gets no counters', () => {
    const s = settle(cast(scenario({ p0: { battlefield: [R], hand: ['cns-151'] } }), 0, 'cns-151'));
    expect(obj(s, on(s, 0, 'cns-151')).counters['+1/+1'] ?? 0).toBe(0);
  });

  it('hob-49: threshold adds +1/+1 with seven cards in the graveyard', () => {
    const s = scenario({ p0: { battlefield: ['hob-49'], graveyard: Array(7).fill(W) } });
    const d = getDef('hob-49');
    expect(pt(s, on(s, 0, 'hob-49'))).toEqual([d.power! + 1, d.toughness! + 1]);
  });

  it('ecl-104: a changeling is a Dwarf', () => {
    const s = scenario({ p0: { battlefield: ['ecl-104'] } });
    expect(chars(s, obj(s, on(s, 0, 'ecl-104'))).subtypes).toContain('Dwarf');
  });

  it('hob-129: characteristic-defining land count works in the graveyard', () => {
    const s = scenario({ p0: { battlefield: [W, W, W], graveyard: ['hob-129'] } });
    expect(pt(s, find(s, 0, 'graveyard', 'hob-129'))).toEqual([3, 3]);
  });

  it('nec-4: three Pilots can crew Shorikai (each can crew as power 3)', () => {
    const s = scenario({ p0: { battlefield: ['nec-4', 'token-pilot', 'token-pilot', 'token-pilot'] } });
    const pilots = s.battlefield.filter(id => obj(s, id).def === 'token-pilot');
    const r = apply(s, 0, { type: 'activate', source: on(s, 0, 'nec-4'), ability: 1, crew: pilots });
    expect(r.error).toBeUndefined();
  });

  it('ltr-128: Foray can be cast with no opposing creatures', () => {
    const s = scenario({ p0: { battlefield: [R, R, R, R], hand: ['ltr-128'] } });
    const r = apply(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'ltr-128') });
    expect(r.error).toBeUndefined();
  });

  it('ltc-500: kicked Dismissal targets only a player', () => {
    const s = scenario({ p0: { battlefield: [W, W, W, W], hand: ['ltc-500'] } });
    const r = apply(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'ltc-500'), kicked: 1, targets: [[], [{ kind: 'player', id: 1 }]] });
    expect(r.error).toBeUndefined();
  });

  it('ltc-500: the cast menu skips the kicked spell\'s empty creature step (and the unkicked player step)', () => {
    const s = scenario({ p0: { battlefield: [W, W, W, W], hand: ['ltc-500'] }, p1: { battlefield: ['iko-8'] } });
    const card = find(s, 0, 'hand', 'ltc-500');
    const items = menuFor(s, 0, card).filter((m) => m.group === 'cast' && m.build);
    const walk = (label: RegExp, pick: Target) => {
      let b = items.find((m) => label.test(m.label))!.build!;
      const skip = () => { while (buildNeed(b) === 'targets' && skippableStep(s, 0, b)) b = { ...b, step: b.step + 1 }; };
      skip();
      expect(buildCandidates(s, 0, b).map(key)).toContain(key(pick));
      b = { ...b, targets: b.targets.map((l, i) => (i === b.step ? [pick] : l)), step: b.step + 1 };
      skip();
      expect(buildNeed(b)).toBe('ready');
      return apply(s, 0, finishBuild(b));
    };
    expect(walk(/kicker/, { kind: 'player', id: 1 }).error).toBeUndefined();
    expect(walk(/^Cast$/, { kind: 'object', id: find(s, 1, 'battlefield', 'iko-8') }).error).toBeUndefined();
  });

  it('target dialogs say what to target, how many, and where to click', () => {
    const s = scenario({ p0: { battlefield: [W, W, W, W], hand: ['ltc-500'] }, p1: { battlefield: ['iko-8'] } });
    const items = menuFor(s, 0, find(s, 0, 'hand', 'ltc-500')).filter((m) => m.group === 'cast' && m.build);
    let kicked = items.find((m) => /kicker/.test(m.label))!.build!;
    while (skippableStep(s, 0, kicked)) kicked = { ...kicked, step: kicked.step + 1 };
    expect(targetGuidance(s, 0, kicked)).toEqual({ title: 'Kicked — target player: each creature they control phases out', count: undefined, step: undefined, where: "Click a player's name." });
    const plain = items.find((m) => m.label === 'Cast')!.build!;
    expect(targetGuidance(s, 0, plain)).toMatchObject({ title: 'Target creature', where: 'Click a highlighted permanent.' });
    expect(targetGuidance(s, 0, { ...plain, specs: [{ ...plain.specs[0], min: 0 }] }).count).toBe('optional');
    expect(targetGuidance(s, 0, { ...plain, specs: [{ ...plain.specs[0], min: 0, max: 3 }] }).count).toBe('up to 3');
  });

  it('rtr-41: detained creatures cannot activate abilities', () => {
    let s = scenario({ p0: { battlefield: [U, U], hand: ['rtr-41'] }, p1: { battlefield: ['nec-4'] } });
    // Shorikai is normally not a creature; animate it to supply a legal detain target.
    const vehicle = on(s, 1, 'nec-4');
    s.effects.push({ id: s.nextId++, kind: 'types', objs: [vehicle], addTypes: ['Creature'], until: 'eot', timestamp: s.timestamp++ });
    s = settle(cast(s, 0, 'rtr-41', { targets: [[tgt(vehicle)]] }));
    s.players[1].manaPool.C = 1;
    s.priority = 1; s.pending = { kind: 'priority', player: 1 };
    const r = apply(s, 1, { type: 'activate', source: vehicle, ability: 0 });
    expect(r.error).toBeTruthy();
  });

  it('hob-144 / hob-89: Bard doubles the Army created by amass', () => {
    let s = scenario({ p0: { battlefield: ['hob-144', 'hob-89', R], hand: ['cn2-157'] }, p1: { battlefield: ['hob-133'] } });
    // One Army receives the counters; the other dies as a 0/0. Count both zones.
    s = settle(cast(s, 0, 'cn2-157', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    const armyEntries = s.turnLog.filter(e => e.kind === 'zoneChange' && e.to === 'battlefield' && e.obj.def === 'token-army');
    expect(armyEntries).toHaveLength(2);
  });

  it('thb-103: Lampad can sacrifice itself to its own ability', () => {
    const s = scenario({ p0: { battlefield: ['thb-103', W] } });
    const id = on(s, 0, 'thb-103');
    const r = apply(s, 0, { type: 'activate', source: id, ability: 0, sacrifice: [id] });
    expect(r.error).toBeUndefined();
  });

  it('soc-344: Containment Construct tracks the discarded card, not the latest graveyard card', () => {
    let s = scenario({ p0: { battlefield: ['soc-344', 'hob-133'], hand: [W] } });
    discard(s, find(s, 0, 'hand', W));
    moveObject(s, on(s, 0, 'hob-133'), 'graveyard');
    s = settle(act(s, 0, { type: 'pass' }), [true]);
    expect(s.players[0].exile.map(id => obj(s, id).def)).toEqual([W]);
  });

  it('ltc-506: preventing life loss does not prevent damage or lifelink', () => {
    const s = scenario({ p0: { battlefield: ['hob-133'] } });
    const source = on(s, 0, 'hob-133');
    grant(s, [source], ['lifelink']);
    s.turnFlags['noLifeLoss:1'] = true; // Courageous Resolve's fateful-hour effect
    dealDamage(s, snapshot(s, obj(s, source)), { kind: 'player', id: 1 }, 2);
    expect(s.players[1].life).toBe(20);
    expect(s.players[0].life).toBe(22);
  });
});

describe('audit: resolution timing and shared entry rules', () => {
  it('Gandalf still shuffles and draws after leaving the battlefield', () => {
    let s = scenario({ p0: { battlefield: ['hob-41', ...Array(6).fill(U)], library: [W, W, W, W] } });
    const id = on(s, 0, 'hob-41');
    s = act(s, 0, { type: 'activate', source: id, ability: 0 });
    moveObject(s, id, 'exile');
    s = settle(s);
    expect(s.players[0].hand).toHaveLength(3);
  });

  it('a kicked Eagles spell accepts zero targets', () => {
    const s = scenario({ p0: { battlefield: Array(6).fill(W), hand: ['hob-12'] } });
    const r = apply(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'hob-12'), kicked: 1, targets: [[]] });
    expect(r.error).toBeUndefined();
  });

  it('Dawnstrike Vanguard rechecks tapped creatures when resolving', () => {
    let s = scenario({ p0: { battlefield: ['eoe-10', 'token-elf', 'token-elf'] } });
    const elves = s.battlefield.filter(id => obj(s, id).def === 'token-elf');
    for (const id of elves) obj(s, id).tapped = true;
    emit(s, { kind: 'step', step: 'end', active: 0 });
    for (const id of elves) obj(s, id).tapped = false;
    s = settle(s);
    for (const id of elves) expect(obj(s, id).counters['+1/+1'] ?? 0).toBe(0);
  });

  it('entry counters exist before entry triggers inspect a kicked Skitter', () => {
    let s = scenario({ p0: { battlefield: Array(5).fill(R), hand: ['cns-151'] } });
    s = settle(cast(s, 0, 'cns-151', { kicked: 2 }));
    expect(obj(s, on(s, 0, 'cns-151')).counters['+1/+1']).toBe(2);
  });

  it('damage returns zero when prevented, and cannot-be-prevented overrides prevention', () => {
    const s = scenario({ p0: { battlefield: ['hob-130'] }, p1: { battlefield: ['hob-130'] } });
    const a = on(s, 0, 'hob-130'), b = on(s, 1, 'hob-130');
    protectFrom(s, b, [0]);
    expect(dealDamage(s, snapshot(s, obj(s, a)), tgt(b), 1)).toBe(0);
    s.turnFlags.noPrevention = true;
    expect(dealDamage(s, snapshot(s, obj(s, a)), tgt(b), 1)).toBe(1);
  });

  it.each(['tdm-9', 'tdm-85'])('%s mobilizes every doubled token', (key) => {
    let s = scenario({ p0: { battlefield: ['hob-144', key] } });
    const id = on(s, 0, key);
    s.combat = { attackers: [id], blocks: [], blocked: [], firstStrikeDone: false, dealtFirstStrike: [] };
    emit(s, { kind: 'attacks', attacker: id, controller: 0 });
    s = settle(s);
    const warriors = s.battlefield.filter(x => obj(s, x).def === 'token-warrior');
    expect(warriors).toHaveLength(2);
    for (const x of warriors) expect(s.combat?.attackers).toContain(x);
    expect(s.delayed.some(d => d.special.name === 'sacrifice' && JSON.stringify(d.special.data).includes(JSON.stringify(warriors)))).toBe(true);
  });
});

it('an as-enters choice preserves object-zone invariants while suspended', () => {
  let s = scenario({ p0: { battlefield: Array(4).fill(B), hand: ['hob-70'] } });
  s = cast(s, 0, 'hob-70');
  s = act(s, 0, { type: 'pass' });
  s = act(s, 1, { type: 'pass' });
  expect(s.pending?.kind).toBe('question');
  const entering = Object.values(s.objects).find(o => o.def === 'hob-70')!;
  expect(s.battlefield).toContain(entering.id);
  s = settle(s, [0]);
  expect(obj(s, on(s, 0, 'hob-70')).memory?.parity).toBe(0);
});

it('manifest preserves identity, hides it from the opponent, and turns face up without reentering', () => {
  let s = scenario({ p0: { battlefield: [U, U, U, G], hand: ['dsk-77'], library: ['hob-130', W] } });
  s = settle(cast(s, 0, 'dsk-77', { mode: 1 }), [(q: { options: number[] }) => [q.options[0]]]);
  const id = on(s, 0, 'hob-130');
  expect(obj(s, id).token).toBe(false);
  expect(chars(s, obj(s, id))).toMatchObject({ name: 'Face-down creature', power: 2, toughness: 2, manaValue: 0, subtypes: [], colors: [] });
  expect(redact(s, 1).objects[id].def).toBe('token-manifest');
  expect(redact(s, 0).objects[id].def).toBe('hob-130');
  const entries = s.turnLog.filter(e => e.kind === 'zoneChange' && e.to === 'battlefield').length;
  s = act(s, 0, { type: 'turnFaceUp', card: id });
  expect(obj(s, id).faceDown).toBe(false);
  expect(pt(s, id)).toEqual([1, 2]);
  expect(s.turnLog.filter(e => e.kind === 'zoneChange' && e.to === 'battlefield')).toHaveLength(entries);
});

it('a manifested land is a nontoken creature that cannot turn face up for a mana cost', () => {
  const s = scenario();
  const id = moveObject(s, s.players[0].library[0], 'battlefield', { faceDown: true })!;
  expect(pt(s, id)).toEqual([2, 2]);
  expect(apply(s, 0, { type: 'turnFaceUp', card: id }).error).toBeTruthy();
  const gy = moveObject(s, id, 'graveyard')!;
  expect(obj(s, gy).def).toBe(W);
  expect(obj(s, gy).faceDown).toBe(false);
});

describe('audit: granted triggers and independent ability instances', () => {
  it('Assassin Gauntlet grants its loot trigger to the opposing wielder', () => {
    const s = scenario({ p0: { battlefield: ['acr-12'] }, p1: { battlefield: ['hob-133'] } });
    const host = on(s, 1, 'hob-133');
    obj(s, on(s, 0, 'acr-12')).attachedTo = host;
    dealDamage(s, snapshot(s, obj(s, host)), { kind: 'player', id: 0 }, 1, true);
    const trigger = s.triggerQueue.find(t => t.def === 'acr-12');
    expect(trigger).toMatchObject({ controller: 1, sourceId: host, granted: true });
  });

  it('Morgul-Knife Wound uses the creature as its source after the Aura leaves', () => {
    let s = scenario({ p0: { battlefield: ['ltr-98'] }, p1: { battlefield: ['hob-133'] } });
    const host = on(s, 1, 'hob-133'), aura = on(s, 0, 'ltr-98');
    obj(s, aura).attachedTo = host;
    emit(s, { kind: 'step', step: 'upkeep', active: 1 });
    expect(s.triggerQueue.find(t => t.def === 'ltr-98')).toMatchObject({ controller: 1, sourceId: host });
    moveObject(s, aura, 'graveyard');
    s = settle(act(s, 0, { type: 'pass' }), [false]);
    expect(s.objects[host]).toBeUndefined();
    expect(s.players[1].exile.map(id => obj(s, id).def)).toContain('hob-133');
  });

  it('Rammas grants distinct exalted triggers that persist without Rammas', () => {
    let s = scenario({ p0: { battlefield: ['ltc-505', 'token-wall', 'token-wall', 'hob-133'] } });
    emit(s, { kind: 'step', step: 'beginCombat', active: 0 });
    s = settle(act(s, 0, { type: 'pass' }));
    moveObject(s, on(s, 0, 'ltc-505'), 'exile');
    const attacker = on(s, 0, 'hob-133');
    emit(s, { kind: 'attackersDeclared', controller: 0, attackers: [attacker], totalPower: 1 });
    expect(s.triggerQueue.filter(t => t.def === 'ltc-505' && t.granted)).toHaveLength(2);
  });

  it('two Shelobs each grant a separate ward ability to another Spider', () => {
    const s = scenario({ p0: { battlefield: ['ltr-230', 'ltr-230', 'ecl-104'] } });
    const host = on(s, 0, 'ecl-104');
    emit(s, { kind: 'targeted', stackId: 999, controller: 1, targets: [host] });
    const wards = s.triggerQueue.filter(t => t.special?.name === 'ward');
    expect(wards).toHaveLength(2);
    expect(wards.map(t => t.special?.data.amount)).toEqual([2, 2]);
  });
});

describe('audit: timing, batching, and lasting effects', () => {
  it('Bilbo casts the chosen graveyard artifact during its attack trigger', () => {
    let s = scenario({ p0: { battlefield: ['hob-33', W], graveyard: ['2xm-247'] } });
    emit(s, { kind: 'attacks', attacker: on(s, 0, 'hob-33'), controller: 0 });
    s = settle(act(s, 0, { type: 'pass' }), [(q: { options: number[] }) => [q.options[0]]]);
    expect(s.battlefield.map(id => obj(s, id).def)).toContain('2xm-247');
    expect(s.mayPlay).toHaveLength(0);
    expect(s.players[0].graveyard).toHaveLength(0);
  });

  it('Great Fierce Bee scries once when two other creatures die together', () => {
    let s = scenario({ p0: { battlefield: ['hob-73', 'hob-133', 'hob-133'], library: [W, W] } });
    for (const id of s.battlefield) if (obj(s, id).def === 'hob-133') obj(s, id).damage = 99;
    s = settle(act(s, 0, { type: 'pass' }));
    expect(s.turnLog.filter(e => e.kind === 'scry')).toHaveLength(1);
  });

  it('Beorn stays a Bear creature after losing its granted power/toughness ability', () => {
    const s = scenario({ p0: { battlefield: ['hob-120', W, W] } });
    const card = obj(s, on(s, 0, 'hob-120'));
    card.memory = { bear: 1, bearTimestamp: s.timestamp++ };
    expect(chars(s, card).power).toBe(2);
    card.memory.noAbilitiesTurn = s.turn;
    card.memory.noAbilitiesTimestamp = s.timestamp++;
    expect(chars(s, card).types).toContain('Creature');
    expect(chars(s, card).subtypes).toContain('Bear');
    expect(chars(s, card).power).toBe(0);
  });

  it('Ezio chapter II keeps watching after the Saga leaves', () => {
    const s = scenario({ p0: { battlefield: ['acr-31', 'ecl-104'] } });
    const source = obj(s, on(s, 0, 'acr-31'));
    getDef('acr-31').saga![1].resolve({ s, controller: 0, source, sourceId: source.id, targets: [], ask: () => { throw new Error('Unexpected question'); } });
    moveObject(s, source.id, 'exile');
    emit(s, { kind: 'attacks', attacker: on(s, 0, 'ecl-104'), controller: 0 });
    expect(s.triggerQueue.filter(t => t.def === 'acr-31' && t.ability === 0)).toHaveLength(1);
  });

  it('Gone Fishing returns both permanents together, so Pangolin sees the artifact', () => {
    let s = scenario({ p0: { battlefield: ['2xm-277', 'eoe-150', ...Array(5).fill(U)], hand: ['hob-44'] } });
    s = settle(cast(s, 0, 'hob-44', { adventure: true, targets: [[tgt(on(s, 0, '2xm-277')), tgt(on(s, 0, 'eoe-150'))]] }), [true]);
    expect(obj(s, on(s, 0, 'eoe-150')).counters['+1/+1']).toBe(1);
  });

  it('a duration return can ask an entry choice during state-based actions', () => {
    const s = scenario({ p0: { battlefield: ['hob-7'], hand: ['hob-70'] } });
    const source = obj(s, on(s, 0, 'hob-7'));
    // Use the same held-object link as the until-leaves helper.
    const returning = moveObject(s, find(s, 0, 'hand', 'hob-70'), 'exile')!;
    source.memory = { held: `${returning}:0` };
    s.effects.push({ id: s.nextId++, kind: 'types', objs: [source.id], addTypes: ['Creature'], until: 'eot', timestamp: s.timestamp++ });
    const r = apply(s, 0, { type: 'pass' });
    expect(r.error).toBeUndefined();
    expect(r.state.pending?.kind).toBe('question');
    expect(r.state.battlefield.some(id => r.state.objects[id].def === 'hob-70')).toBe(true);
    const answered = apply(r.state, 0, { type: 'answer', value: 0 });
    expect(answered.error).toBeUndefined();
    expect(answered.state.objects[source.id]).toBeUndefined();
  });
});


describe('audit: resolution payment and stored faces', () => {
  it('Oreplate Pangolin can use a Treasure while its trigger resolves', () => {
    let s = scenario({ p0: { battlefield: ['eoe-150'] } });
    s.autoPay = false;
    makeTokens(s, 'token-treasure', 0);
    s = settle(act(s, 0, { type: 'pass' }), [true, 1]);
    expect(obj(s, on(s, 0, 'eoe-150')).counters['+1/+1']).toBe(1);
    expect(s.battlefield.some(id => obj(s, id).def === 'token-treasure')).toBe(false);
    expect(s.players[0].treasureSpent).toBe(1);
  });

  it('Brigid’s stored back face is green and retains the front mana value', () => {
    const s = scenario({ p0: { battlefield: ['ecl-7'] } });
    const o = obj(s, on(s, 0, 'ecl-7'));
    const manaValue = chars(s, o).manaValue;
    o.def = 'ecl-7b';
    expect(chars(s, o).colors).toEqual(['G']);
    expect(chars(s, o).manaValue).toBe(manaValue);
    const id = moveObject(s, o.id, 'hand')!;
    expect(obj(s, id).def).toBe('ecl-7');
  });
});

describe('audit: simultaneous-death observers', () => {
  it('Battle of Bywater gives the Bee one trigger for the whole destruction event', () => {
    let s = scenario({ p0: { battlefield: ['hob-73', ...Array(3).fill(W)], hand: ['ltr-2'] }, p1: { battlefield: ['hob-133', 'hob-133'] } });
    s = settle(cast(s, 0, 'ltr-2'));
    expect(s.turnLog.filter(e => e.kind === 'scry')).toHaveLength(1);
  });

  it('Bifur still doubles Gimli’s trigger when both die with the opposing creature', () => {
    let s = scenario({ p0: { battlefield: ['hob-147', 'ltr-129'] }, p1: { battlefield: ['hob-133'] } });
    s.players[0].enduringStory = true;
    for (const id of s.battlefield) obj(s, id).damage = 99;
    s = settle(act(s, 0, { type: 'pass' }));
    expect(s.players[1].life).toBe(18);
  });
});


it('Beorn’s granted power setter follows timestamps with other base-power effects', () => {
  const s = scenario({ p0: { battlefield: ['hob-120', W, W] } });
  const o = obj(s, on(s, 0, 'hob-120'));
  s.effects.push({ id: s.nextId++, kind: 'basept', objs: [o.id], power: 9, toughness: 9, until: 'eot', timestamp: s.timestamp++ });
  o.memory = { bear: 1, bearTimestamp: s.timestamp++ };
  expect(chars(s, o).power).toBe(2);
  s.effects.push({ id: s.nextId++, kind: 'basept', objs: [o.id], power: 8, toughness: 8, until: 'eot', timestamp: s.timestamp++ });
  expect(chars(s, o).power).toBe(8);
});
