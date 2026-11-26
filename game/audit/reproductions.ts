import { describe, expect, it } from 'vitest';
import '../src/cards';
import { apply } from '../src/engine/engine';
import { chars, obj, moveObject, snapshot } from '../src/engine/state';
import { dealDamage, discard, grant } from '../src/engine/effects';
import { getDef } from '../src/engine/registry';
import { scenario, find, act } from '../test/helpers';
import { cast, on, pt, R, settle, tgt, U, W } from '../test/cardkit';

// These assert the desired behavior, not the existing bugs. Run explicitly with:
// npx vitest run --config audit/vitest.config.ts
// Move each test into the ordinary suite when fixing its corresponding defect.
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
