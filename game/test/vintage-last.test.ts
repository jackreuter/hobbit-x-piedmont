// The last partial cards: prepare (spell copies), Aang's airbend and waterbend, Arena of Glory's haste, Wizard's Rockets.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { apply } from '../src/engine/engine';
import { activatedOf } from '../src/engine/abilities';
import { chars } from '../src/engine/state';
import type { Question } from '../src/engine/types';
import { activate, cast, defaultAnswer, inZone, on, player, settle, tgt } from './cardkit';
import { act, find, scenario } from './helpers';

const [CULTIVATOR, EMERITUS, BEAR, BOLT, COUNTERSPELL] = ['fra-100', 'sos-339', 'hob-133', 'lea-161', 'lea-54'];
const [FOREST, ISLAND, MOUNTAIN] = ['basic-forest', 'basic-island', 'basic-mountain'];
const first = (q: Question) => (q.kind === 'objects' && q.options.length ? [q.options[0]] : defaultAnswer(q));

describe('prepare', () => {
  it('a prepared creature casts a real copy of its spell (it can be countered), then is unprepared', () => {
    let s = scenario({ p0: { battlefield: [CULTIVATOR, FOREST], library: [MOUNTAIN, BEAR] }, p1: { battlefield: [ISLAND, ISLAND], hand: [COUNTERSPELL] } });
    const cult = on(s, 0, CULTIVATOR);
    s.objects[cult].memory = { prepared: 1 };
    s = activate(s, 0, CULTIVATOR, 0);
    expect(s.stack).toHaveLength(1);
    expect(s.stack[0].kind).toBe('spell');
    expect(s.objects[cult].memory?.prepared).toBe(0);
    s = act(s, 0, { type: 'pass' });
    s = settle(cast(s, 1, COUNTERSPELL, { targets: [[tgt(s.stack[0].obj)]] }));
    expect(s.players[0].graveyard.some((id) => s.objects[id].def === MOUNTAIN)).toBe(false); // countered: no land fetched
    expect(Object.values(s.objects).some((o) => o.def === 'fra-100-prepared')).toBe(false); // the copy ceased to exist
  });

  it("Emeritus of Abundance's prepared Regrowth returns a card", () => {
    let s = scenario({ p0: { battlefield: [EMERITUS, FOREST, FOREST], graveyard: [BOLT] } });
    s.objects[on(s, 0, EMERITUS)].memory = { prepared: 1 };
    s = settle(activate(s, 0, EMERITUS, 0, { targets: [[tgt(s.players[0].graveyard[0])]] }));
    expect(inZone(s, 0, 'hand', BOLT)).toBe(true);
  });
});

describe('Aang, Swift Savior', () => {
  const AANG = 'tla-204';
  const PLAINS = 'basic-plains';
  it('airbends a creature: its owner may cast it for {2}', () => {
    let s = scenario({ p0: { battlefield: [PLAINS, ISLAND, ISLAND], hand: [AANG] }, p1: { battlefield: [BEAR, FOREST, FOREST] } });
    const bear = on(s, 1, BEAR);
    s = settle(cast(s, 0, AANG), [(q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === bear)] : defaultAnswer(q))]);
    const exiled = find(s, 1, 'exile', BEAR);
    expect(s.mayPlay.find((m) => m.id === exiled)?.costInstead).toBe('{2}');
  });

  it('airbends a spell on the stack (flash, in response)', () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN], hand: [BOLT] }, p1: { battlefield: [PLAINS, ISLAND, ISLAND], hand: [AANG] } });
    s = cast(s, 0, BOLT, { targets: [[player(1)]] });
    const bolt = s.stack[0].obj;
    s = act(s, 0, { type: 'pass' });
    s = settle(cast(s, 1, AANG), [(q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === bolt)] : defaultAnswer(q))]);
    expect(s.players[1].life).toBe(20);
    expect(inZone(s, 0, 'exile', BOLT)).toBe(true);
  });

  it('waterbend: artifacts and creatures you control tap to help pay {8}', () => {
    let s = scenario({ p0: { battlefield: [AANG, BEAR, BEAR, BEAR, ISLAND, ISLAND, ISLAND, ISLAND, ISLAND] } });
    const aang = on(s, 0, AANG);
    for (const id of s.battlefield.filter((x) => s.objects[x].def === BEAR)) {
      const i = activatedOf(s, s.objects[id]).findIndex(({ ab }) => ab.mana?.restrict === 'waterbend');
      s = act(s, 0, { type: 'activate', source: id, ability: i });
    }
    expect(s.players[0].manaPool.C).toBe(3);
    s = settle(act(s, 0, { type: 'activate', source: aang, ability: activatedOf(s, s.objects[aang]).findIndex(({ ab }) => ab.waterbend) }));
    expect(s.objects[aang].def).toBe('tla-204b');
  });
});

describe('Arena of Glory', () => {
  it('a creature spell paid with its exert mana gains haste; mana from elsewhere does nothing', () => {
    const ARENA = 'mh3-215', DRC = 'mh2-121';
    let s = scenario({ p0: { battlefield: [ARENA, MOUNTAIN], hand: [DRC] } });
    s = activate(s, 0, MOUNTAIN, 0);
    s = activate(s, 0, ARENA, 1); // {R}, {T}, exert: {R}{R}
    expect(s.players[0].manaPool.R).toBe(2);
    s = settle(cast(s, 0, DRC));
    expect(chars(s, s.objects[on(s, 0, DRC)]).keywords.has('haste')).toBe(true);
    let t = scenario({ p0: { battlefield: [MOUNTAIN], hand: [DRC] } });
    t = settle(cast(t, 0, DRC));
    expect(chars(t, t.objects[on(t, 0, DRC)]).keywords.has('haste')).toBe(false);
  });
});

describe("Wizard's Rockets", () => {
  it('X = 4: four mana in any combination of colors', () => {
    const ROCKETS = 'ltr-252';
    const s = scenario({ p0: { battlefield: [ROCKETS] } });
    s.players[0].manaPool.C = 4;
    const r = apply(s, 0, { type: 'activate', source: on(s, 0, ROCKETS), ability: 3, color: 'W', colors: ['U', 'U', 'G'] });
    expect(r.error).toBeUndefined();
    const pool = r.state!.players[0].manaPool;
    expect([pool.W, pool.U, pool.G, pool.C]).toEqual([1, 2, 1, 0]);
    expect(apply(s, 0, { type: 'activate', source: on(s, 0, ROCKETS), ability: 3, color: 'W', colors: ['U'] }).error).toMatch(/choose 4/);
  });
});
