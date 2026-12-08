// Vintage cube partial cards made fully automated: ward—pay life, cost discounts, channel, Adventures, and more.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { becomeMonarch, discard, makeTokens } from '../src/engine/effects';
import { apply } from '../src/engine/engine';
import type { Question } from '../src/engine/types';
import { activate, cast, defaultAnswer, inZone, on, player, settle, tgt } from './cardkit';
import { act, find, passUntil, scenario } from './helpers';

const [WITCH, VIRTUE, TOUCH, OTAWARA, GADGETEER, ZIRDA, FOMO, JAILER, LEOVOLD, BLIGHTSTEEL, VAULT, COMET] =
  ['stx-306', 'woe-38', 'neo-40', 'neo-271', 'mkm-57', 'iko-233', 'dsk-136', 'cn2-18', 'cn2-77', 'mbs-99', 'me4-234', 'mb2-79'];
const [BEAR, BOLT, ORB, SOL_RING] = ['hob-133', 'lea-161', '30a-528', 'lea-269'];
const [MOUNTAIN, PLAINS, ISLAND, FOREST] = ['basic-mountain', 'basic-plains', 'basic-island', 'basic-forest'];
const yes = (q: Question) => (q.kind === 'yesno' ? true : defaultAnswer(q));
const no = (q: Question) => (q.kind === 'yesno' ? false : defaultAnswer(q));

describe('vintage batch 11', () => {
  it('Sedgemoor Witch: ward—pay 3 life, or the spell is countered', () => {
    const start = scenario({ p0: { battlefield: [WITCH] }, p1: { battlefield: [MOUNTAIN], hand: [BOLT] } });
    const witch = on(start, 0, WITCH);
    let s = act(start, 0, { type: 'pass' });
    s = settle(cast(s, 1, BOLT, { targets: [[tgt(witch)]] }), [yes, yes, yes]);
    expect(s.players[1].life).toBe(17);
    expect(inZone(s, 0, 'graveyard', WITCH)).toBe(true);
    s = act(start, 0, { type: 'pass' });
    s = settle(cast(s, 1, BOLT, { targets: [[tgt(witch)]] }), [no, no, no]);
    expect(s.players[1].life).toBe(20);
    expect(s.battlefield.includes(witch)).toBe(true);
  });

  it('Virtue of Loyalty: its Adventure makes a 2/2 vigilant Knight, then the card waits in exile', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS], hand: [VIRTUE] } });
    s = settle(cast(s, 0, VIRTUE, { adventure: true }));
    expect(s.battlefield.some((id) => s.objects[id].def === 'token-knight-vigilance')).toBe(true);
    expect(inZone(s, 0, 'exile', VIRTUE)).toBe(true);
  });

  it('Touch the Spirit Realm: channel exiles an artifact or creature until the next end step', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS], hand: [TOUCH] }, p1: { battlefield: [BEAR] } });
    s = settle(activate(s, 0, TOUCH, 0, { targets: [[tgt(on(s, 1, BEAR))]] }, 'hand'));
    expect(inZone(s, 1, 'exile', BEAR)).toBe(true);
    s = passUntil(s, (x) => x.step === 'end' && !x.stack.length && !x.triggerQueue.length && x.battlefield.some((id) => x.objects[id].def === BEAR), 60, true);
    expect(on(s, 1, BEAR)).toBeDefined();
  });

  it('Otawara: channel costs {1} less for each legendary creature you control', () => {
    const without = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND], hand: [OTAWARA] }, p1: { battlefield: [BEAR] } });
    const card = (s: typeof without) => find(s, 0, 'hand', OTAWARA);
    const channelIndex = 1; // 0 is "{T}: Add {U}." (battlefield)
    expect(apply(without, 0, { type: 'activate', source: card(without), ability: channelIndex, targets: [[tgt(on(without, 1, BEAR))]] }).error).toBeDefined();
    const withZirda = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND, ZIRDA], hand: [OTAWARA] }, p1: { battlefield: [BEAR] } });
    expect(apply(withZirda, 0, { type: 'activate', source: card(withZirda), ability: channelIndex, targets: [[tgt(on(withZirda, 1, BEAR))]] }).error).toBeUndefined();
  });

  it("Forensic Gadgeteer and Zirda discount activated abilities, never below one mana", () => {
    for (const [helper, lands] of [[GADGETEER, 1], [ZIRDA, 1]] as const) {
      const s = scenario({ p0: { battlefield: [helper, ...Array(lands).fill(ISLAND)], library: [BEAR, BEAR] } });
      const [clue] = makeTokens(s, 'token-clue', 0, 1);
      const r = apply(s, 0, { type: 'activate', source: clue, ability: 0 });
      expect(r.error).toBeUndefined(); // {2} became {1}
    }
    const both = scenario({ p0: { battlefield: [GADGETEER, ZIRDA] }, p1: {} });
    const [clue] = makeTokens(both, 'token-clue', 0, 1);
    expect(apply(both, 0, { type: 'activate', source: clue, ability: 0 }).error).toBeDefined(); // still {1}
  });

  it('Fear of Missing Out with delirium: untap a creature, and an additional combat phase', () => {
    let s = scenario({ p0: { battlefield: [FOMO], graveyard: [BEAR, BOLT, FOREST, SOL_RING] } });
    const fomo = on(s, 0, FOMO);
    s = passUntil(s, (x) => x.pending?.kind === 'attackers', 20);
    s = settle(act(s, 0, { type: 'attack', attackers: [fomo] }));
    expect(s.objects[fomo].tapped).toBe(false);
    expect(s.extraCombats).toBe(1);
  });

  it('Palace Jailer: the creature returns when an opponent becomes the monarch, even after Jailer has left', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS, PLAINS, ORB, MOUNTAIN], hand: [JAILER] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, JAILER));
    expect(inZone(s, 1, 'exile', BEAR)).toBe(true);
    s = settle(activate(s, 0, ORB, 0, { targets: [[tgt(on(s, 0, JAILER))]] }));
    becomeMonarch(s, 1);
    expect(on(s, 1, BEAR)).toBeDefined();
  });

  it('Leovold: being targeted yourself by an opponent draws a card', () => {
    let s = scenario({ p0: { battlefield: [LEOVOLD], library: [BEAR, BEAR] }, p1: { battlefield: [MOUNTAIN], hand: [BOLT] } });
    s = act(s, 0, { type: 'pass' });
    s = settle(cast(s, 1, BOLT, { targets: [[player(0)]] }), [yes]);
    expect(s.players[0].hand).toHaveLength(1);
  });

  it('Blightsteel Colossus is shuffled into the library instead of going to a graveyard (a replacement)', () => {
    const s = scenario({ p0: { hand: [BLIGHTSTEEL], library: [BEAR, BEAR, BEAR] } });
    discard(s, s.players[0].hand[0]);
    expect(inZone(s, 0, 'graveyard', BLIGHTSTEEL)).toBe(false);
    expect(inZone(s, 0, 'library', BLIGHTSTEEL)).toBe(true);
    expect(s.players[0].library).toHaveLength(4);
  });

  it('Time Vault: skip your turn to untap it', () => {
    let s = scenario({ p0: { library: [BEAR, BEAR, BEAR] }, p1: { battlefield: [VAULT], library: [BEAR, BEAR, BEAR] } });
    const vault = on(s, 1, VAULT);
    s.objects[vault].tapped = true;
    const turn = s.turn;
    s = passUntil(s, (x) => x.pending?.kind === 'question', 60, true);
    s = settle(s, [yes]);
    s = passUntil(s, (x) => x.step === 'main1', 30, true);
    expect(s.active).toBe(0); // player 1's turn was skipped
    expect(s.turn).toBe(turn + 2);
    expect(s.objects[vault].tapped).toBe(false);
  });

  it("Comet's extra loyalty activations: two more this turn", () => {
    let s = scenario({ p0: { battlefield: [COMET], library: Array(10).fill(BEAR) } });
    const comet = on(s, 0, COMET);
    s.objects[comet].counters.loyalty = 5;
    s = settle(activate(s, 0, COMET, 0), [(q: Question) => defaultAnswer(q)]);
    expect(apply(s, 0, { type: 'activate', source: comet, ability: 0 }).error).toBeDefined(); // normally once
    s.turnFlags[`extraLoyalty:${comet}`] = 2; // what a 6 sets (the roll itself is random)
    const paid = activate(s, 0, COMET, 0); // allowed again; one extra used as it's paid (before its die roll)
    expect(paid.turnFlags[`extraLoyalty:${comet}`]).toBe(1);
    s.turnFlags[`extraLoyalty:${comet}`] = 0;
    expect(apply(s, 0, { type: 'activate', source: comet, ability: 0 }).error).toBeDefined();
  });
});
