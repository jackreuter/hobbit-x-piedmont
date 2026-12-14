// Vintage cube cards, batch 3.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { activate, cast, count, defaultAnswer, inZone, on, settle, tgt } from './cardkit';
import { scenario } from './helpers';
import type { Question } from '../src/engine/types';

const BEAR = 'hob-133';
const [PLAINS, ISLAND, SWAMP, MOUNTAIN, FOREST] = ['basic-plains', 'basic-island', 'basic-swamp', 'basic-mountain', 'basic-forest'];
const firstObject = (q: Question) => q.kind === 'objects' && q.options.length ? [q.options[0]] : defaultAnswer(q);

describe('vintage batch 3', () => {
  it('Candelabra of Tawnos untaps X lands for {X}', () => {
    let s = scenario({ p0: { battlefield: ['atq-43', ISLAND, ISLAND, ISLAND] } });
    const [a, b, c] = s.battlefield.filter((id) => s.objects[id].def === ISLAND);
    s.objects[c].tapped = true;
    s = settle(activate(s, 0, 'atq-43', 0, { targets: [[tgt(c)]] }));
    expect(s.objects[c].tapped).toBe(false);
    expect([a, b].filter((id) => s.objects[id].tapped)).toHaveLength(1); // {1} paid
  });
  it('Vicious Rivalry pays X life and destroys small creatures', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, SWAMP, FOREST, FOREST], hand: ['sos-359'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'sos-359'), [4]);
    expect(s.players[0].life).toBe(16);
    expect(count(s, 1, BEAR)).toBe(0);
  });
  it('Staff of the Storyteller makes a Spirit and gets a story counter', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS], hand: ['onc-10'] } });
    s = settle(cast(s, 0, 'onc-10'));
    expect(count(s, 0, 'token-spirit')).toBe(1);
    expect(s.objects[on(s, 0, 'onc-10')].counters.story).toBe(1);
  });
  it('Elite Spellbinder exiles a card its owner can still play', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS], hand: ['stx-17'] }, p1: { hand: [BEAR] } });
    s = settle(cast(s, 0, 'stx-17'), Array(4).fill(firstObject));
    expect(inZone(s, 1, 'exile', BEAR)).toBe(true);
    expect(s.mayPlay.some((m) => m.player === 1)).toBe(true);
  });
  it('Memory Jar swaps hands until the end step', () => {
    let s = scenario({ p0: { battlefield: ['ulg-129'], hand: [BEAR] }, p1: { hand: [BEAR, BEAR] } });
    s = settle(activate(s, 0, 'ulg-129', 0));
    expect(s.players[0].hand).toHaveLength(7);
    expect(s.players[1].hand).toHaveLength(7);
    expect(s.delayed.length).toBeGreaterThan(0);
  });
  it('Leyline Binding costs less with basic land types and exiles until it leaves', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, ISLAND, SWAMP, MOUNTAIN, FOREST], hand: ['dmu-24'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'dmu-24'));
    expect(count(s, 1, BEAR)).toBe(0);
    expect(on(s, 0, 'dmu-24')).toBeDefined();
  });
  it('Demonic Consultation finds the named card', () => {
    let s = scenario({ p0: { battlefield: [SWAMP], hand: ['ice-121'], library: [ISLAND, ISLAND, ISLAND, ISLAND, ISLAND, ISLAND, ISLAND, BEAR, ISLAND] } });
    s = settle(cast(s, 0, 'ice-121'), [(q: Question) => q.kind === 'option' ? q.options.findIndex((o) => !/Island|not in/.test(String(o))) : defaultAnswer(q)]);
    expect(inZone(s, 0, 'hand', BEAR)).toBe(true);
    expect(s.players[0].library).toHaveLength(1);
  });
  it('Orcish Lumberjack sacrifices a Forest for three mana', () => {
    let s = scenario({ p0: { battlefield: ['ice-210', FOREST] } });
    s.objects[on(s, 0, 'ice-210')].controlSince = 0;
    s = settle(activate(s, 0, 'ice-210', 0, { sacrifice: [on(s, 0, FOREST)], color: 'R' }));
    expect(count(s, 0, FOREST)).toBe(0);
    expect(s.players[0].manaPool.R ?? 0).toBe(3);
  });
});
