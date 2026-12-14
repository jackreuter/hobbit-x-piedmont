// Vintage cube cards, batch 4: protection from colors, restrictions and clones.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { apply } from '../src/engine/engine';
import { activate, cast, count, defaultAnswer, inZone, on, settle, tgt } from './cardkit';
import { act, scenario } from './helpers';
import type { Question } from '../src/engine/types';
import { chars, moveObject } from '../src/engine/state';
import { getDef } from '../src/engine/registry';

const BEAR = 'hob-133';
const BOLT = 'lea-161';
const [PLAINS, ISLAND, MOUNTAIN] = ['basic-plains', 'basic-island', 'basic-mountain'];

describe('vintage batch 4', () => {
  it('Mother of Runes stops a red spell from targeting', () => {
    let s = scenario({ p0: { battlefield: ['ulg-14', BEAR] }, p1: { battlefield: [MOUNTAIN], hand: [BOLT] } });
    s.objects[on(s, 0, 'ulg-14')].controlSince = 0;
    const bear = on(s, 0, BEAR);
    s = settle(activate(s, 0, 'ulg-14', 0, { targets: [[tgt(bear)]] }), [3]); // red
    expect(chars(s, s.objects[bear]).protectionFromColors).toEqual(['R']);
    s.priority = 1;
    const r = apply(s, 1, { type: 'cast', card: s.players[1].hand[0], targets: [[tgt(bear)]] });
    expect(r.error).toBeTruthy();
  });
  it('Archon of Emeria allows one spell each turn', () => {
    let s = scenario({ p0: { battlefield: ['znr-4', MOUNTAIN, MOUNTAIN], hand: [BOLT, BOLT] } });
    s = settle(cast(s, 0, BOLT, { targets: [[{ kind: 'player', id: 1 }]] }));
    const r = apply(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[{ kind: 'player', id: 1 }]] });
    expect(r.error).toMatch(/more than one spell/);
  });
  it('Spider-Woman makes opposing creatures enter tapped', () => {
    const s = scenario({ p0: { battlefield: ['om1-145'] }, p1: { hand: [BEAR] } });
    const n = moveObject(s, s.players[1].hand[0], 'battlefield')!;
    expect(s.objects[n].tapped).toBe(true);
  });
  it("Clarion Conqueror shuts off artifacts' abilities", () => {
    const s = scenario({ p0: { battlefield: ['tdm-5', 'ulg-129'] } });
    const r = apply(s, 0, { type: 'activate', source: on(s, 0, 'ulg-129'), ability: 0 });
    expect(r.error).toBeTruthy();
  });
  it('Containment Priest exiles creatures that enter without being cast', () => {
    const s = scenario({ p0: { battlefield: ['c14-5'], graveyard: [BEAR] } });
    moveObject(s, s.players[0].graveyard[0], 'battlefield');
    expect(inZone(s, 0, 'exile', BEAR)).toBe(true);
  });
  it('True-Name Nemesis has protection from the chosen player', () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND], hand: ['tsr-321'] }, p1: { battlefield: [MOUNTAIN], hand: [BOLT] } });
    s = settle(cast(s, 0, 'tsr-321'), [1]);
    const tnn = on(s, 0, 'tsr-321');
    expect(chars(s, s.objects[tnn]).protectionFrom).toContain(1);
  });
  it('Phyrexian Metamorph copies a creature and is an artifact; it is itself again after leaving', () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND, ISLAND], hand: ['2xm-61'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, '2xm-61'), Array(4).fill((q: Question) => q.kind === 'objects' && q.options.length ? [q.options[0]] : defaultAnswer(q)));
    const copy = s.battlefield.find((id) => s.objects[id].controller === 0 && s.objects[id].def === BEAR)!;
    expect(copy).toBeDefined();
    expect(chars(s, s.objects[copy]).types).toContain('Artifact');
    const n = moveObject(s, copy, 'hand')!;
    expect(getDef(s.objects[n].def).name).toBe('Phyrexian Metamorph');
    void count; void act; void PLAINS;
  });
});
