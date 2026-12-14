// Vintage cube cards with self-contained text.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chars } from '../src/engine/state';
import { getDef } from '../src/engine/registry';
import { draw } from '../src/engine/effects';
import type { GameState } from '../src/engine/types';
import { activate, cast, count, inZone, on, player, pt, settle, tgt } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const BEAR = 'hob-133';
const [PLAINS, ISLAND, SWAMP] = ['basic-plains', 'basic-island', 'basic-swamp'];

describe('vintage misc cards', () => {
  it('Dark Ritual adds three black', () => {
    let s = scenario({ p0: { battlefield: [SWAMP], hand: ['lea-98'] } });
    s = settle(cast(s, 0, 'lea-98'));
    expect(s.players[0].manaPool.B).toBe(3);
  });
  it('Bone Shards can discard a card instead of sacrificing a creature', () => {
    let s = scenario({ p0: { battlefield: [SWAMP], hand: ['mh2-395', PLAINS] }, p1: { battlefield: [BEAR] } });
    const plains = s.players[0].hand.find((id) => s.objects[id].def === PLAINS)!;
    s = settle(cast(s, 0, 'mh2-395', { alt: 'discard a card', sacrifice: [plains], targets: [[tgt(on(s, 1, BEAR))]] }));
    expect(count(s, 1, BEAR)).toBe(0);
    expect(inZone(s, 0, 'graveyard', PLAINS)).toBe(true);
  });
  it('exalted pumps a lone attacker', () => {
    let s = scenario({ p0: { battlefield: ['con-87', BEAR] } });
    const bear = on(s, 0, BEAR);
    const [p] = pt(s, bear);
    s = act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: [bear] });
    s = settle(s);
    expect(pt(s, bear)[0]).toBe(p + 1);
  });
  it("Mishra's Bauble draws at the next upkeep", () => {
    let s = scenario({ p0: { battlefield: ['csp-138'] } });
    s = settle(activate(s, 0, 'csp-138', 0, { targets: [[player(1)]] }));
    expect(s.players[0].hand).toHaveLength(0);
    for (let i = 0; i < 20 && !(s.active === 1 && s.step === 'main1'); i++) s = settle(passUntil(s, (x) => x.active === 1 && x.step === 'main1', 200, true));
    expect(s.players[0].hand).toHaveLength(1);
  });
  it('Celestial Colonnade becomes a 4/4 flier', () => {
    let s = scenario({ p0: { battlefield: ['wwk-133', PLAINS, PLAINS, PLAINS, ISLAND, ISLAND] } });
    s = settle(activate(s, 0, 'wwk-133', 1));
    const id = on(s, 0, 'wwk-133');
    expect(pt(s, id)).toEqual([4, 4]);
    expect(chars(s, s.objects[id]).keywords.has('flying')).toBe(true);
  });
  it('Fractured Identity exiles a permanent and gives you a copy', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS, ISLAND, ISLAND], hand: ['c17-37'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'c17-37', { targets: [[tgt(on(s, 1, BEAR))]] }));
    expect(count(s, 1, BEAR)).toBe(0);
    expect(count(s, 0, BEAR)).toBe(1);
  });
  it('Balance evens out lands, hands and creatures', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS], hand: ['lea-3'] }, p1: { battlefield: [PLAINS, PLAINS, PLAINS, PLAINS, BEAR, BEAR], hand: [PLAINS, PLAINS] } });
    s = settle(cast(s, 0, 'lea-3'));
    expect(s.battlefield.filter((id) => s.objects[id].controller === 1)).toHaveLength(2);
    expect(s.players[1].hand).toHaveLength(0);
  });
  it("Thassa's Oracle wins with enough devotion", () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND], hand: ['thb-73'], library: [PLAINS] } });
    s = settle(cast(s, 0, 'thb-73'));
    expect(s.over).toBe(true);
    expect(s.winner).toBe(0);
  });
  it('Snapcaster Mage gives a spell flashback for its mana cost', () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND, SWAMP], hand: ['isd-78'], graveyard: ['lea-98'] } });
    const ritual = s.players[0].graveyard[0];
    s = settle(cast(s, 0, 'isd-78'), [(q: { kind: string; options: unknown[] }) => (q.kind === 'targets' ? [0] : [])]);
    s = settle(act(s, 0, { type: 'cast', card: s.players[0].graveyard.find((id) => s.objects[id].def === 'lea-98') ?? ritual }));
    expect(s.players[0].manaPool.B).toBe(3);
    expect(s.players[0].exile.some((id) => s.objects[id].def === 'lea-98')).toBe(true);
  });
  it("Mana Vault doesn't untap and hurts while tapped", () => {
    let s = scenario({ p0: { battlefield: ['lea-259'] } });
    s = activate(s, 0, 'lea-259', 0);
    expect(s.players[0].manaPool.C).toBe(3);
    for (let i = 0; i < 40 && !(s.active === 0 && s.turn > 3 && s.step === 'main1'); i++) s = settle(passUntil(s, (x) => x.active === 0 && x.turn > 3 && x.step === 'main1', 200, true));
    expect(s.objects[on(s, 0, 'lea-259')].tapped).toBe(true);
    expect(s.players[0].life).toBe(19);
  });
  it('Orcish Bowmasters punishes extra draws', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, SWAMP], hand: ['ltr-103'] }, p1: { library: Array(10).fill(PLAINS) } });
    s = settle(cast(s, 0, 'ltr-103'));
    draw(s, 1, 2);
    s = settle(s);
    expect(s.objects[on(s, 0, 'token-army')].counters['+1/+1']).toBe(3);
  });
  it('Sunfall exiles every creature and incubates that many', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS, PLAINS, PLAINS], hand: ['mom-40'] }, p1: { battlefield: [BEAR, BEAR] } });
    s = settle(cast(s, 0, 'mom-40'));
    expect(count(s, 1, BEAR)).toBe(0);
    expect(s.objects[on(s, 0, 'token-incubator')].counters['+1/+1']).toBe(2); // transforms for {2} (vintage-mdfc.test.ts)
  });
  it('Emrakul gives an extra turn when cast (and a {15} cost can be auto-paid from 20 lands)', () => {
    let s = scenario({ p0: { battlefield: Array(20).fill(PLAINS), hand: ['roe-4'] } });
    s = settle(cast(s, 0, 'roe-4'));
    expect(s.extraTurns).toEqual([0]);
    expect(count(s, 0, 'roe-4')).toBe(1);
  });
  it('Atraxa takes one card of each type', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, PLAINS, PLAINS, PLAINS, ISLAND, SWAMP, 'basic-forest'], hand: ['one-196'], library: [BEAR, PLAINS, BEAR, 'lea-98'] } });
    const first = (q: { kind: string; options: unknown[] }) => (q.kind === 'objects' ? q.options.slice(0, 1) : []);
    s = settle(cast(s, 0, 'one-196'), [first, first, first]);
    expect(s.players[0].hand.map((id) => s.objects[id].def).sort()).toEqual([BEAR, PLAINS, 'lea-98'].sort());
  });
  it('The One Ring draws more each time', () => {
    let s = scenario({ p0: { battlefield: ['ltr-246'] } });
    s = settle(activate(s, 0, 'ltr-246', 0));
    expect(s.players[0].hand).toHaveLength(1);
  });
  it('Worldspine Wurm leaves three Wurms and shuffles itself away', () => {
    let s = scenario({ p0: { battlefield: ['rtr-140'] } });
    s = settle(act(s, 0, { type: 'override', override: { op: 'move', obj: on(s, 0, 'rtr-140'), to: 'graveyard' } }));
    expect(count(s, 0, 'token-wurm-trample')).toBe(3);
    expect(s.players[0].library.some((id) => s.objects[id].def === 'rtr-140')).toBe(true);
  });
});
void (null as unknown as GameState);

describe('vintage modal spells', () => {
  it("Kolaghan's Command offers each pair of modes", () => {
    expect(getDef('dtk-224').spell?.modes).toHaveLength(6);
    expect(getDef('c15-26').spell?.modes).toHaveLength(10);
  });
  it('Fiery Confluence can deal 6 to the opponent', () => {
    let s = scenario({ p0: { battlefield: ['basic-mountain', 'basic-mountain', 'basic-mountain', 'basic-mountain'], hand: ['c15-26'] } });
    const mode = getDef('c15-26').spell!.modes!.findIndex((m) => m.text === '2 damage to each opponent + 2 damage to each opponent + 2 damage to each opponent');
    s = settle(cast(s, 0, 'c15-26', { mode }));
    expect(s.players[1].life).toBe(14);
  });
});
