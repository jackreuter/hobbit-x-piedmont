// Vintage cube cards, batch 9: Bolas's Citadel, Redirect Lightning, Shifting Woodland, Tishana's Tidebinder, Booster Tutor.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { apply, manaCostOf } from '../src/engine/engine';
import { redact } from '../src/engine/view';
import { chars } from '../src/engine/state';
import type { Question } from '../src/engine/types';
import { BOOSTER_SIZE } from '../src/cards/vintage/batch9';
import { activate, cast, defaultAnswer, inZone, on, player, settle, tgt } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const [BEAR, BOLT, MOTHER, CITADEL, REDIRECT, WOODLAND, TIDEBINDER, TUTOR, ORB] = ['hob-133', 'lea-161', 'ulg-14', 'war-79', 'tla-151', 'mh3-228', 'plci-81p', 'unh-51', '30a-528'];
const [MOUNTAIN, FOREST, ISLAND, SWAMP] = ['basic-mountain', 'basic-forest', 'basic-island', 'basic-swamp'];

describe('vintage batch 9', () => {
  it("Bolas's Citadel casts the top card of your library for life", () => {
    let s = scenario({ p0: { battlefield: [CITADEL], library: [BOLT, BEAR] } });
    const top = s.players[0].library[0];
    expect(manaCostOf(s, 0, { type: 'cast', card: top, targets: [[player(1)]] })?.generic ?? 0).toBe(0);
    s = settle(cast(s, 0, BOLT, { targets: [[player(1)]] }, 'library'));
    expect(s.players[1].life).toBe(17);
    expect(s.players[0].life).toBe(19); // paid 1 life (Bolt's mana value)
    expect(inZone(s, 0, 'graveyard', BOLT)).toBe(true);
  });
  it("Bolas's Citadel lets you play a land from the top, and shows the top card only to you", () => {
    let s = scenario({ p0: { battlefield: [CITADEL], library: [FOREST, BEAR] } });
    const top = s.players[0].library[0];
    expect(redact(s, 0).objects[top]).toBeDefined();
    expect(redact(s, 1).objects[top]).toBeUndefined();
    const r = apply(s, 0, { type: 'playLand', card: top });
    expect(r.error).toBeUndefined();
    s = settle(r.state!);
    expect(on(s, 0, FOREST)).toBeDefined();
    expect(s.players[0].life).toBe(20);
  });
  it("Bolas's Citadel can't cast cards below the top", () => {
    const s = scenario({ p0: { battlefield: [CITADEL], library: [FOREST, BOLT] } });
    expect(() => cast(s, 0, BOLT, { targets: [[player(1)]] }, 'library')).toThrow();
  });
  it('Redirect Lightning changes the target of a spell', () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN, MOUNTAIN, MOUNTAIN, MOUNTAIN], hand: [BOLT, REDIRECT] } });
    s = cast(s, 0, BOLT, { targets: [[player(1)]] });
    const boltCard = s.stack[0].obj;
    s = settle(cast(s, 0, REDIRECT, { targets: [[tgt(boltCard)]] }), [(q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'player' && t.id === 0)] : defaultAnswer(q))]);
    expect(s.players[1].life).toBe(20);
    expect(s.players[0].life).toBe(17);
  });
  it('Redirect Lightning can be cast for {R} and 5 life', () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN, MOUNTAIN], hand: [BOLT, REDIRECT] } });
    s = cast(s, 0, BOLT, { targets: [[player(1)]] });
    s = settle(cast(s, 0, REDIRECT, { alt: 'pay 5 life', targets: [[tgt(s.stack[0].obj)]] }), [(q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'player' && t.id === 0)] : defaultAnswer(q))]);
    expect(s.players[0].life).toBe(12);
  });
  it('Shifting Woodland becomes a copy of a permanent card in your graveyard until end of turn', () => {
    let s = scenario({ p0: { battlefield: [WOODLAND, FOREST, FOREST, FOREST, FOREST], graveyard: [BEAR, BOLT, 'apc-130', SWAMP] } });
    const w = on(s, 0, WOODLAND);
    s = settle(activate(s, 0, WOODLAND, 1, { targets: [[tgt(s.players[0].graveyard[0])]] }));
    expect(s.objects[w].def).toBe(BEAR);
    expect(chars(s, s.objects[w]).types).toContain('Creature');
    s = passUntil(s, (x) => x.active === 1);
    expect(s.objects[w].def).toBe(WOODLAND);
  });
  it('Shifting Woodland needs delirium', () => {
    const s = scenario({ p0: { battlefield: [WOODLAND, FOREST, FOREST, FOREST, FOREST], graveyard: [BEAR, SWAMP] } });
    expect(() => activate(s, 0, WOODLAND, 1, { targets: [[tgt(s.players[0].graveyard[0])]] })).toThrow();
  });
  it("Tishana's Tidebinder counters an ability, and its creature loses all abilities", () => {
    let s = scenario({ p0: { battlefield: [MOTHER, BEAR] }, p1: { battlefield: [ISLAND, ISLAND, ISLAND], hand: [TIDEBINDER] } });
    s = activate(s, 0, MOTHER, 0, { targets: [[tgt(on(s, 0, BEAR))]] });
    s = passUntil(s, (x) => x.pending?.kind === 'priority' && x.pending.player === 1, 3);
    const standIn = s.stack[0].abilityObj!;
    expect(s.objects[standIn].zone).toBe('stack');
    s = settle(cast(s, 1, TIDEBINDER), [(q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === standIn)] : defaultAnswer(q))]);
    expect(s.stack).toHaveLength(0);
    expect(chars(s, s.objects[on(s, 0, MOTHER)]).noAbilities).toBe(true);
    expect(s.effects.some((e) => e.kind === 'protection')).toBe(false);
    expect(s.objects[standIn]).toBeUndefined(); // the stand-in left with its ability
  });
  it('Redirect Lightning changes the target of an ability (Chaos Orb destroys your own permanent instead)', () => {
    let s = scenario({ p0: { battlefield: [ORB, MOUNTAIN, FOREST] }, p1: { battlefield: [BEAR, MOUNTAIN, MOUNTAIN, MOUNTAIN], hand: [REDIRECT] } });
    const bear = on(s, 1, BEAR), forest = on(s, 0, FOREST);
    s = activate(s, 0, ORB, 0, { targets: [[tgt(bear)]] });
    const standIn = s.stack[0].abilityObj!;
    s = act(s, 0, { type: 'pass' });
    s = settle(cast(s, 1, REDIRECT, { targets: [[tgt(standIn)]] }), [(q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === forest)] : defaultAnswer(q))]);
    expect(on(s, 1, BEAR)).toBe(bear);
    expect(s.battlefield.includes(forest)).toBe(false);
  });
  it("a counterspell can't target an ability", () => {
    let s = scenario({ p0: { battlefield: [MOTHER, BEAR] }, p1: { battlefield: [ISLAND, ISLAND], hand: ['lea-54'] } }); // Counterspell
    s = activate(s, 0, MOTHER, 0, { targets: [[tgt(on(s, 0, BEAR))]] });
    s = act(s, 0, { type: 'pass' });
    expect(apply(s, 1, { type: 'cast', card: s.players[1].hand[0], targets: [[tgt(s.stack[0].abilityObj!)]] }).error).toMatch(/target/);
  });
  it('Booster Tutor puts one card from a random 15-card pack into your hand', () => {
    let s = scenario({ p0: { battlefield: [SWAMP], hand: [TUTOR] } });
    const objects = Object.keys(s.objects).length;
    s = cast(s, 0, TUTOR);
    let shown = 0;
    s = settle(s, [(q: Question) => { if (q.kind === 'objects') shown = q.options.length; return defaultAnswer(q); }]);
    expect(shown).toBe(BOOSTER_SIZE);
    expect(s.players[0].hand).toHaveLength(1);
    expect(s.players[0].exile).toHaveLength(0);
    expect(Object.keys(s.objects).length).toBe(objects + 1); // only the chosen card stays
  });
});
