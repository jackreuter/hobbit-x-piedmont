// Vintage cube cards, batch 5.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { apply } from '../src/engine/engine';
import { draw } from '../src/engine/effects';
import { chars, moveObject } from '../src/engine/state';
import { activate, cast, count, defaultAnswer, inZone, on, pt, settle, tgt } from './cardkit';
import { scenario } from './helpers';
import type { Question } from '../src/engine/types';

const BEAR = 'hob-133';
const BOLT = 'lea-161';
const [PLAINS, ISLAND, SWAMP, MOUNTAIN, FOREST] = ['basic-plains', 'basic-island', 'basic-swamp', 'basic-mountain', 'basic-forest'];
const firstObject = (q: Question) => q.kind === 'objects' && q.options.length ? [q.options[0]] : defaultAnswer(q);

describe('vintage batch 5', () => {
  it('Hullbreacher turns extra draws into Treasures', () => {
    const s = scenario({ p0: { battlefield: ['cmr-74'] }, p1: { library: [BEAR, BEAR] } });
    draw(s, 1, 1);
    expect(s.players[1].hand).toHaveLength(0);
    expect(count(s, 0, 'token-treasure')).toBe(1);
  });
  it('Underworld Breach lets nonland cards escape', () => {
    let s = scenario({ p0: { battlefield: ['thb-161', MOUNTAIN], graveyard: [BOLT, ISLAND, ISLAND, ISLAND] } });
    const bolt = s.players[0].graveyard[0];
    s = settle(apply(s, 0, { type: 'cast', card: bolt, targets: [[{ kind: 'player', id: 1 }]] }).state);
    expect(s.players[1].life).toBe(17);
    expect(s.players[0].exile).toHaveLength(3);
    expect(inZone(s, 0, 'graveyard', BOLT)).toBe(true);
  });
  it("Council's Judgment exiles the most-voted permanent", () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS], hand: ['cns-16'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'cns-16'), Array(3).fill(firstObject));
    expect(inZone(s, 1, 'exile', BEAR)).toBe(true);
  });
  it('Barrowgoyf counts card types in all graveyards', () => {
    const s = scenario({ p0: { battlefield: ['m3c-102'], graveyard: [BEAR, BOLT] }, p1: { graveyard: [ISLAND] } });
    expect(pt(s, on(s, 0, 'm3c-102'))).toEqual([3, 4]);
  });
  it('Torsten keeps creatures and lands from the top seven', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS, PLAINS, PLAINS, FOREST, FOREST], hand: ['dmc-47'], library: [BEAR, BOLT, ISLAND, BOLT, BOLT, BOLT, BOLT, BOLT] } });
    s = settle(cast(s, 0, 'dmc-47'), [(q: Question) => q.kind === 'objects' ? q.options : defaultAnswer(q)]);
    expect(inZone(s, 0, 'hand', BEAR) && inZone(s, 0, 'hand', ISLAND)).toBe(true);
    expect(s.players[0].library[0]).toBe(s.players[0].library.find((id) => s.objects[id].def === BOLT));
  });
  it('Omnath gains 4 life on the first land each turn', () => {
    const s = scenario({ p0: { battlefield: ['znr-232'], hand: [FOREST] } });
    const r = apply(s, 0, { type: 'playLand', card: s.players[0].hand[0] });
    const t = settle(r.state);
    expect(t.players[0].life).toBe(24);
  });
  it('Parallax Wave exiles a creature until it leaves', () => {
    let s = scenario({ p0: { battlefield: ['nem-17'] }, p1: { battlefield: [BEAR] } });
    s.objects[on(s, 0, 'nem-17')].counters.fade = 5; // (scenario places permanents without entry effects)
    s = settle(activate(s, 0, 'nem-17', 0, { targets: [[tgt(on(s, 1, BEAR))]] }));
    expect(inZone(s, 1, 'exile', BEAR)).toBe(true);
    moveObject(s, on(s, 0, 'nem-17'), 'graveyard');
    s = settle(s);
    expect(count(s, 1, BEAR)).toBe(1);
  });
  it('Vaultborn Tyrant comes back as an artifact token copy', () => {
    let s = scenario({ p0: { battlefield: ['big-20'] } });
    moveObject(s, on(s, 0, 'big-20'), 'graveyard');
    s = settle(s);
    const tok = on(s, 0, 'big-20');
    expect(s.objects[tok].token).toBe(true);
    expect(chars(s, s.objects[tok]).types).toContain('Artifact');
  });
  it('Retrofitter Foundry makes a Servo', () => {
    let s = scenario({ p0: { battlefield: ['c18-57', ISLAND, ISLAND] } });
    s = settle(activate(s, 0, 'c18-57', 1));
    expect(count(s, 0, 'token-servo')).toBe(1);
    void SWAMP;
  });
});
