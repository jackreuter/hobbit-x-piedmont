// Planeswalkers: loyalty abilities, damage to loyalty, attacking planeswalkers and the automated vintage walkers.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { manualCard } from '../src/cards/vintage';
import { getDef } from '../src/engine/registry';
import { chars, obj } from '../src/engine/state';
import type { GameState, PlayerId } from '../src/engine/types';
import { activate, cast, count, inZone, on, pt, settle } from './cardkit';
import { act, fails, passUntil, player, scenario, tgt } from './helpers';

const EMPEROR = 'pneo-42p', WRENN = 'mh1-217', OKO = 'eld-197', KARN = 'dom-1', TEFERI5 = 'mb2-90', TEFERI3 = 'war-221', NARSET = 'war-61';
const JACE = 'plst-war-54', ELSPETH = 'tdm-11', AJANI = 'fra-242', THEORIST = 'fra-443', DACK = 'cns-42', GRIST = 'mh2-202', MINSC = 'clb-285', TEZZERET = 'eoe-2';
const KAITO = 'war-169'; // Nissa, Who Shakes the World
const BRAINSTORM = 'ice-61', DEMONIC_TUTOR = 'lea-104';
const BEAR = 'hob-133', BEORN = 'hob-118', SOL_RING = 'lea-269';

/** A scenario where the listed walkers already sit on the battlefield with their printed loyalty. */
function withWalkers(opts: Parameters<typeof scenario>[0]): GameState {
  const s = scenario(opts);
  for (const id of s.battlefield) {
    const d = getDef(s.objects[id].def);
    if (d.types.includes('Planeswalker')) s.objects[id].counters.loyalty = (d as { loyalty?: number }).loyalty ?? Number(d.entersWithCounters?.loyalty ?? 0);
  }
  return s;
}
const loyaltyOf = (s: GameState, p: PlayerId, key: string) => s.objects[on(s, p, key)].counters.loyalty ?? 0;
const toAttackers = (s: GameState) => passUntil(s, (x) => x.pending?.kind === 'attackers');

describe('loyalty abilities', () => {
  it('cost loyalty, are once per turn and need enough loyalty', () => {
    let s = withWalkers({ p0: { battlefield: [WRENN] }, p1: { battlefield: [BEAR] } });
    expect(loyaltyOf(s, 0, WRENN)).toBe(3);
    s = settle(activate(s, 0, WRENN, 1, { targets: [[tgt(on(s, 1, BEAR))]] }));
    expect(loyaltyOf(s, 0, WRENN)).toBe(2);
    expect(s.objects[on(s, 1, BEAR)].damage).toBe(1);
    expect(fails(s, 0, { type: 'activate', source: on(s, 0, WRENN), ability: 0 })).toMatch(/one loyalty ability/i);
    s = withWalkers({ p0: { battlefield: [WRENN] } });
    expect(fails(s, 0, { type: 'activate', source: on(s, 0, WRENN), ability: 2 })).toMatch(/loyalty/i);
  });
  it('are sorcery speed', () => {
    let s = withWalkers({ p0: { battlefield: [WRENN] }, p1: { battlefield: [BEAR] } });
    s = settle(activate(s, 0, WRENN, 1, { targets: [[player(1)]] }));
    // On the opponent's turn it can't be activated.
    s = withWalkers({ p0: { battlefield: [WRENN] }, active: 1 });
    expect(fails(s, 0, { type: 'activate', source: on(s, 0, WRENN), ability: 1, targets: [[player(1)]] })).toBeTruthy();
  });
  it('a planeswalker with no loyalty goes to the graveyard, and damage to it removes loyalty', () => {
    let s = withWalkers({ p0: { battlefield: [WRENN] }, p1: { battlefield: [WRENN] } });
    s = settle(activate(s, 0, WRENN, 1, { targets: [[tgt(on(s, 1, WRENN))]] }));
    expect(loyaltyOf(s, 1, WRENN)).toBe(2);
    expect(s.objects[on(s, 1, WRENN)].damage ?? 0).toBe(0);
    s.objects[on(s, 1, WRENN)].counters.loyalty = 1;
    s.turnFlags = {}; // a new turn's worth of loyalty activations
    s = settle(activate(s, 0, WRENN, 1, { targets: [[tgt(on(s, 1, WRENN))]] }));
    expect(inZone(s, 1, 'graveyard', WRENN)).toBe(true);
  });
  it('a manual planeswalker still gets its loyalty abilities, which only pay loyalty', () => {
    const d = manualCard(KAITO); // how a planeswalker the engine doesn't automate is defined
    expect(d.manual).toBe(true);
    expect((d.activated ?? []).some((a) => a.cost?.loyalty !== undefined)).toBe(true);
  });
});

describe('attacking planeswalkers', () => {
  it('combat damage goes to the attacked planeswalker, not the player', () => {
    let s = withWalkers({ p0: { battlefield: [BEAR] }, p1: { battlefield: [JACE] } });
    s = toAttackers(s);
    s = act(s, 0, { type: 'attack', attackers: [on(s, 0, BEAR)], at: { [on(s, 0, BEAR)]: on(s, 1, JACE) } });
    s = passUntil(s, (x) => x.step === 'main2', 200);
    expect(s.players[1].life).toBe(20);
    expect(inZone(s, 1, 'graveyard', JACE)).toBe(true); // 4 damage, 4 loyalty
  });
  it('plain trample does not carry over from a planeswalker to its controller', () => {
    let s = withWalkers({ p0: { battlefield: [BEORN] }, p1: { battlefield: [WRENN] } });
    s = toAttackers(s);
    s = act(s, 0, { type: 'attack', attackers: [on(s, 0, BEORN)], at: { [on(s, 0, BEORN)]: on(s, 1, WRENN) } });
    s = passUntil(s, (x) => x.step === 'main2', 200);
    expect(inZone(s, 1, 'graveyard', WRENN)).toBe(true);
    expect(s.players[1].life).toBe(20); // only "trample over planeswalkers" would
  });
  it('cannot attack your own planeswalker', () => {
    let s = withWalkers({ p0: { battlefield: [BEAR, WRENN] } });
    s = toAttackers(s);
    expect(fails(s, 0, { type: 'attack', attackers: [on(s, 0, BEAR)], at: { [on(s, 0, BEAR)]: on(s, 0, WRENN) } })).toBeTruthy();
  });
});

describe('vintage walkers', () => {
  it('The Wandering Emperor can activate at instant speed the turn she arrives', () => {
    let s = withWalkers({ p0: { hand: [EMPEROR], battlefield: ['basic-plains', 'basic-plains', 'basic-plains', 'basic-plains'] }, active: 1 });
    // Flash it in on the opponent's turn, then make a Samurai.
    s.priority = 0; s.pending = { kind: 'priority', player: 0 };
    s = settle(cast(s, 0, EMPEROR));
    s.priority = 0; s.pending = { kind: 'priority', player: 0 };
    s = settle(activate(s, 0, EMPEROR, 1));
    expect(count(s, 0, 'token-samurai')).toBe(1);
    expect(loyaltyOf(s, 0, EMPEROR)).toBe(2);
  });
  it('Oko turns a permanent into a vanilla 3/3 Elk', () => {
    let s = withWalkers({ p0: { battlefield: [OKO] }, p1: { battlefield: [BEORN] } });
    s = settle(activate(s, 0, OKO, 1, { targets: [[tgt(on(s, 1, BEORN))]] }));
    const c = chars(s, obj(s, on(s, 1, BEORN)));
    expect([c.power, c.toughness]).toEqual([3, 3]);
    expect(c.subtypes).toEqual(['Elk']);
    expect(c.keywords.has('trample')).toBe(false);
    expect(loyaltyOf(s, 0, OKO)).toBe(5);
  });
  it('Oko makes a Food and swaps control', () => {
    let s = withWalkers({ p0: { battlefield: [OKO, SOL_RING] }, p1: { battlefield: [BEAR] } });
    s = settle(activate(s, 0, OKO, 0));
    expect(count(s, 0, 'token-food')).toBe(1);
    s = withWalkers({ p0: { battlefield: [OKO, SOL_RING] }, p1: { battlefield: [BEAR] } });
    s.objects[on(s, 0, OKO)].counters.loyalty = 6;
    const ring = s.battlefield.find((id) => s.objects[id].def === SOL_RING)!;
    s.objects[on(s, 1, BEAR)].memory = { elk: s.timestamp++ }; // a 3/3 now, so it qualifies
    s = settle(activate(s, 0, OKO, 2, { targets: [[tgt(ring)], [tgt(on(s, 1, BEAR))]] }));
    expect(count(s, 1, SOL_RING)).toBe(1);
    expect(count(s, 0, BEAR)).toBe(1);
  });
  it("Teferi, Time Raveler holds opponents to sorcery speed and gives sorceries flash", () => {
    let s = withWalkers({ p0: { battlefield: [TEFERI3, 'basic-swamp', 'basic-swamp'], hand: [DEMONIC_TUTOR] }, p1: { battlefield: ['basic-island'], hand: [BRAINSTORM] } });
    // With Teferi's +1 on the stack the opponent gets priority, but can't respond with an instant.
    s = activate(s, 0, TEFERI3, 0);
    s = act(s, 0, { type: 'pass' });
    expect(s.pending).toMatchObject({ kind: 'priority', player: 1 });
    expect(fails(s, 1, { type: 'cast', card: s.players[1].hand[0] })).toBeTruthy();
    s = settle(s);
    expect(s.effects.some((e) => e.kind === 'sorceryFlash')).toBe(true);
    // Until Teferi's controller's next turn, their sorceries have flash: cast Demonic Tutor with a spell on the stack.
    s = passUntil(s, (x) => x.active === 1 && x.pending?.kind === 'priority' && x.pending.player === 0, 400, true);
    s = settle(cast(s, 0, DEMONIC_TUTOR));
    expect(inZone(s, 0, 'graveyard', DEMONIC_TUTOR)).toBe(true);
  });
  it('Teferi, Time Raveler −3 bounces and draws', () => {
    let s = withWalkers({ p0: { battlefield: [TEFERI3] }, p1: { battlefield: [BEAR] } });
    const hand = s.players[0].hand.length;
    s = settle(activate(s, 0, TEFERI3, 1, { targets: [[tgt(on(s, 1, BEAR))]] }));
    expect(inZone(s, 1, 'hand', BEAR)).toBe(true);
    expect(s.players[0].hand.length).toBe(hand + 1);
  });
  it('Narset stops opponents drawing more than one card a turn', () => {
    let s = withWalkers({ p0: { battlefield: [NARSET, TEFERI3] }, p1: { battlefield: [BEAR] } });
    s = settle(activate(s, 0, NARSET, 0));
    expect(loyaltyOf(s, 0, NARSET)).toBe(3);
    // Dack makes the opponent draw two: Narset lets only the first through (they drew none this turn).
    s = withWalkers({ p0: { battlefield: [NARSET, DACK] }, p1: { library: [BEAR, BEAR, BEAR] } });
    s = settle(activate(s, 0, DACK, 0, { targets: [[player(1)]] }));
    expect(s.players[1].library).toHaveLength(2);
  });
  it('Jace wins when drawing from an empty library', () => {
    let s = withWalkers({ p0: { battlefield: [JACE], library: [] } });
    s = settle(activate(s, 0, JACE, 0, { targets: [[player(1)]] }));
    expect(s.winner).toBe(0);
  });
  it('Elspeth doubles tokens and her 0 grants flying', () => {
    let s = withWalkers({ p0: { battlefield: [ELSPETH] } });
    s = settle(activate(s, 0, ELSPETH, 0));
    expect(count(s, 0, 'token-soldier')).toBe(2);
    s = withWalkers({ p0: { battlefield: [ELSPETH, BEAR] } });
    s = settle(activate(s, 0, ELSPETH, 1));
    expect(pt(s, on(s, 0, BEAR))).toEqual([5, 6]);
    expect(chars(s, obj(s, on(s, 0, BEAR))).keywords.has('flying')).toBe(true);
  });
  it('Ajani makes a Cadet whenever you activate a loyalty ability', () => {
    let s = withWalkers({ p0: { battlefield: [AJANI, BEAR] } });
    s = settle(activate(s, 0, AJANI, 0));
    expect(count(s, 0, 'token-cadet')).toBe(1);
    expect(pt(s, on(s, 0, BEAR))).toEqual([5, 5]);
  });
  it('Karn reveals two: the opponent picks one for your hand, the other is exiled with silver', () => {
    let s = withWalkers({ p0: { battlefield: [KARN], library: [BEAR, BEORN, BEAR] } });
    s = settle(activate(s, 0, KARN, 0));
    expect(s.players[0].hand).toHaveLength(1);
    expect(s.players[0].exile).toHaveLength(1);
    expect(s.objects[s.players[0].exile[0]].counters.silver).toBe(1);
    s = withWalkers({ p0: { battlefield: [KARN] } });
    s = settle(activate(s, 0, KARN, 2));
    expect(count(s, 0, 'token-karn-construct')).toBe(1);
  });
  it('Teferi, Hero of Dominaria tucks a permanent third from the top', () => {
    let s = withWalkers({ p0: { battlefield: [TEFERI5] }, p1: { battlefield: [BEORN], library: [BEAR, BEAR, BEAR] } });
    s = settle(activate(s, 0, TEFERI5, 1, { targets: [[tgt(on(s, 1, BEORN))]] }));
    expect(s.objects[s.players[1].library[2]].def).toBe(BEORN);
  });
  it('Teferi, Hero of Dominaria +1 draws and untaps two lands at end of turn', () => {
    let s = withWalkers({ p0: { battlefield: [TEFERI5, 'basic-plains', 'basic-island'] } });
    for (const id of s.battlefield) if (s.objects[id].def.startsWith('basic')) s.objects[id].tapped = true;
    s = settle(activate(s, 0, TEFERI5, 0));
    s = passUntil(s, (x) => x.pending?.kind === 'question', 400, true);
    expect(s.step).toBe('end');
    s = settle(s, [(q: { options: number[] }) => q.options]);
    expect(s.battlefield.filter((id) => s.objects[id].def.startsWith('basic') && s.objects[id].tapped)).toHaveLength(0);
  });
  it('The Theorist draws on each opponent’s draw step', () => {
    let s = withWalkers({ p0: { battlefield: [THEORIST] } });
    const hand = s.players[0].hand.length;
    s = settle(passUntil(s, (x) => x.active === 1 && x.step === 'main1', 400, true));
    expect(s.players[0].hand.length).toBe(hand + 1);
  });
  it('Dack Fayden steals an artifact', () => {
    let s = withWalkers({ p0: { battlefield: [DACK] }, p1: { battlefield: [SOL_RING] } });
    s = settle(activate(s, 0, DACK, 1, { targets: [[tgt(s.battlefield.find((id) => s.objects[id].def === SOL_RING)!)]] }));
    expect(count(s, 0, SOL_RING)).toBe(1);
  });
  it('Grist is a 1/1 Insect creature outside the battlefield and makes Insects', () => {
    let s = withWalkers({ p0: { hand: [GRIST], battlefield: [GRIST], library: [BEAR, BEAR] } });
    const c = chars(s, obj(s, s.players[0].hand[0]));
    expect(c.types).toContain('Creature');
    expect([c.power, c.toughness]).toEqual([1, 1]);
    s = settle(activate(s, 0, GRIST, 0));
    expect(count(s, 0, 'token-insect')).toBe(1);
    expect(s.players[0].graveyard).toHaveLength(1);
  });
  it('Minsc & Boo makes Boo and flings a Hamster', () => {
    let s = withWalkers({ p0: { hand: [MINSC], battlefield: ['basic-forest', 'basic-forest', 'basic-mountain', 'basic-mountain'] } });
    s = settle(cast(s, 0, MINSC));
    expect(count(s, 0, 'token-boo')).toBe(1);
    s = settle(activate(s, 0, MINSC, 0, { targets: [[tgt(on(s, 0, 'token-boo'))]] }));
    expect(pt(s, on(s, 0, 'token-boo'))).toEqual([4, 4]);
    s.turnFlags = {};
    const hand = s.players[0].hand.length;
    // Sacrifice the 4/4 Boo: 4 damage to the opponent, and Boo is a Hamster, so draw 4.
    s = settle(activate(s, 0, MINSC, 1), [[on(s, 0, 'token-boo')], (q: { kind: string; options: { kind: string; id: number }[] }) => [q.options.findIndex((t) => t.kind === 'player' && t.id === 1)]]);
    expect(s.players[1].life).toBe(16);
    expect(s.players[0].hand.length).toBe(hand + 4);
  });
  it('Tezzeret gains loyalty when an artifact enters', () => {
    let s = withWalkers({ p0: { battlefield: [TEZZERET, 'basic-island'], hand: [SOL_RING] } });
    s = settle(cast(s, 0, SOL_RING));
    expect(loyaltyOf(s, 0, TEZZERET)).toBe(5);
  });
});
