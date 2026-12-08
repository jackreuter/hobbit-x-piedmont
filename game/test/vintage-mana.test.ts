// Vintage cube mana: colors narrowed by state (Chrome Mox, Squandered Resources), basic land types' mana
// (Urborg, Multiversal Passage), combinations (Orcish Lumberjack, Wizard's Rockets), extra mana on tap
// (Badgermole Cub, Nissa) and tapping an artifact for mana (Urza).
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { activatedOf } from '../src/engine/abilities';
import { apply } from '../src/engine/engine';
import { activate, on, settle } from './cardkit';
import { act, scenario } from './helpers';

const [MOX, BOLT, SQUANDERED, BADLANDS, URBORG, PASSAGE, LUMBERJACK, ROCKETS, CUB, BIRDS, NISSA, URZA, SOL_RING] =
  ['mrd-152', 'lea-161', 'vis-137', 'lea-277', 'plst-uma-254', 'spm-180', 'ice-210', 'ltr-252', 'tla-326', 'lea-186', 'war-169', 'mh1-75', 'lea-269'];
const [ISLAND, FOREST] = ['basic-island', 'basic-forest'];

describe('vintage mana', () => {
  it('Chrome Mox makes only the imprinted card\'s colors, and nothing with no imprint', () => {
    const s = scenario({ p0: { battlefield: [MOX] } });
    const mox = on(s, 0, MOX);
    expect(apply(s, 0, { type: 'activate', source: mox, ability: 0, color: 'R' }).error).toBeDefined();
    s.objects[mox].memory = { imprint: BOLT };
    expect(apply(s, 0, { type: 'activate', source: mox, ability: 0, color: 'U' }).error).toBeDefined();
    const r = apply(s, 0, { type: 'activate', source: mox, ability: 0, color: 'R' });
    expect(r.error).toBeUndefined();
    expect(r.state!.players[0].manaPool.R).toBe(1);
  });

  it('Squandered Resources makes only a color the sacrificed land could make', () => {
    const s = scenario({ p0: { battlefield: [SQUANDERED, BADLANDS] } });
    const sq = on(s, 0, SQUANDERED), land = on(s, 0, BADLANDS);
    expect(apply(s, 0, { type: 'activate', source: sq, ability: 0, color: 'G', sacrifice: [land] }).error).toBeDefined();
    const r = apply(s, 0, { type: 'activate', source: sq, ability: 0, color: 'B', sacrifice: [land] });
    expect(r.error).toBeUndefined();
    expect(r.state!.players[0].manaPool.B).toBe(1);
  });

  it('Urborg makes every land a Swamp that taps for {B}', () => {
    let s = scenario({ p0: { battlefield: [URBORG, ISLAND] } });
    const island = on(s, 0, ISLAND);
    const i = activatedOf(s, s.objects[island]).findIndex(({ ab }) => ab.text.startsWith('{T}: Add {B}'));
    expect(i).toBeGreaterThan(-1);
    s = activate(s, 0, ISLAND, i);
    expect(s.players[0].manaPool.B).toBe(1);
    expect(activatedOf(s, s.objects[on(s, 0, URBORG)]).filter(({ ab }) => ab.mana)).toHaveLength(1); // Urborg itself: one {B} ability
  });

  it('Multiversal Passage taps for its chosen basic land type\'s color', () => {
    let s = scenario({ p0: { battlefield: [PASSAGE] } });
    s.objects[on(s, 0, PASSAGE)].extraSubtypes = ['Swamp'];
    const abs = activatedOf(s, s.objects[on(s, 0, PASSAGE)]).filter(({ ab }) => ab.mana);
    expect(abs).toHaveLength(1);
    s = activate(s, 0, PASSAGE, 0);
    expect(s.players[0].manaPool.B).toBe(1);
  });

  it('Orcish Lumberjack makes any combination of {R} and {G}', () => {
    const s = scenario({ p0: { battlefield: [LUMBERJACK, FOREST] } });
    const i = activatedOf(s, s.objects[on(s, 0, LUMBERJACK)]).findIndex(({ ab }) => ab.text.endsWith('({R}{G}{G})'));
    const r = apply(s, 0, { type: 'activate', source: on(s, 0, LUMBERJACK), ability: i, sacrifice: [on(s, 0, FOREST)] });
    expect(r.error).toBeUndefined();
    expect([r.state!.players[0].manaPool.R, r.state!.players[0].manaPool.G]).toEqual([1, 2]);
  });

  it("Wizard's Rockets with X = 2 makes two mana in any combination", () => {
    const s = scenario({ p0: { battlefield: [ROCKETS] } });
    s.players[0].manaPool.C = 2;
    const r = apply(s, 0, { type: 'activate', source: on(s, 0, ROCKETS), ability: 1, color: 'U', color2: 'R' });
    expect(r.error).toBeUndefined();
    expect([r.state!.players[0].manaPool.U, r.state!.players[0].manaPool.R]).toEqual([1, 1]);
  });

  it('Badgermole Cub: tapping a creature for mana adds an extra {G}', () => {
    let s = scenario({ p0: { battlefield: [CUB, BIRDS] } });
    s = activate(s, 0, BIRDS, 0, { color: 'U' });
    expect([s.players[0].manaPool.U, s.players[0].manaPool.G]).toEqual([1, 1]);
  });

  it('Nissa: tapping a Forest for mana adds an extra {G}', () => {
    let s = scenario({ p0: { battlefield: [NISSA, FOREST] } });
    s = activate(s, 0, FOREST, 0);
    expect(s.players[0].manaPool.G).toBe(2);
  });

  it('Urza: tap an untapped artifact you control for {U}; {5}: play the top card free this turn', () => {
    let s = scenario({ p0: { battlefield: [URZA, SOL_RING], library: [BOLT, BOLT] } });
    const ring = on(s, 0, SOL_RING);
    s = act(s, 0, { type: 'activate', source: on(s, 0, URZA), ability: 0, crew: [ring] });
    expect(s.players[0].manaPool.U).toBe(1);
    expect(s.objects[ring].tapped).toBe(true);
    s.players[0].manaPool.C = 4;
    s = settle(act(s, 0, { type: 'activate', source: on(s, 0, URZA), ability: 1 }));
    const exiled = s.players[0].exile[0];
    expect(s.mayPlay.some((m) => m.id === exiled && m.free)).toBe(true);
  });
});
