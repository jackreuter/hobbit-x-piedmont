// Fixes from a play-test round: attacking tokens and planeswalkers, mobilize with Ocelot Pride, cards shown on top of a
// library, and number boxes for abilities with X.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { menuFor } from '../src/client/logic';
import { attackedTarget } from '../src/engine/engine';
import { getDef } from '../src/engine/registry';
import { shuffle } from '../src/engine/rng';
import { chars } from '../src/engine/state';
import type { GameState, ObjId, Question } from '../src/engine/types';
import { redact } from '../src/engine/view';
import { activate, defaultAnswer, mine, on, player, pt, settle } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const VOICE = 'tdm-33', OCELOT = 'mh3-394', GUT = 'clb-180', ADELINE = 'mid-1', WALKER = 'war-220', BAUBLE = 'csp-138', ROCKETS = 'ltr-252', TOP = 'chk-268';
const BEAR = 'hob-133', BOLT = 'lea-161', RING = 'lea-269', ISLAND = 'basic-island', SWAMP = 'basic-swamp';

const toAttackers = (s: GameState) => passUntil(s, (x) => x.pending?.kind === 'attackers');
const question = (s: GameState): Question | undefined => (s.pending?.kind === 'question' ? s.pending.question : undefined);
/** Answers "what does it attack?" with these in turn (a planeswalker's id, or 'player'), anything else with `other`. */
const attackWhat = (what: (ObjId | 'player')[], other: (q: Question) => unknown = defaultAnswer) => (q: Question) => {
  if (q.kind !== 'targets' || !q.prompt.startsWith('What does')) return other(q);
  const w = what.shift()!;
  return [q.options.findIndex((t) => (w === 'player' ? t.kind === 'player' : t.kind === 'object' && t.id === w))];
};

describe('creatures that enter attacking', () => {
  const setup = (key: string, p0: string[] = [], walker = true) => {
    const s = scenario({ p0: { battlefield: [key, ...p0] }, p1: { battlefield: walker ? [WALKER] : [] } });
    if (walker) s.objects[on(s, 1, WALKER)].counters.loyalty = 5;
    return toAttackers(s);
  };
  it("mobilize: each Warrior goes at the player or a planeswalker, its controller's choice", () => {
    let s = setup(VOICE);
    const pw = on(s, 1, WALKER), f = attackWhat([pw, 'player']);
    s = settle(act(s, 0, { type: 'attack', attackers: [on(s, 0, VOICE)] }), [f, f]);
    const [a, b] = mine(s, 0, 'token-warrior');
    expect([attackedTarget(s, a), attackedTarget(s, b)]).toEqual([{ kind: 'object', id: pw }, player(1)]);
    expect(attackedTarget(s, on(s, 0, VOICE))).toEqual(player(1));
  });
  it('Gut and Adeline ask too', () => {
    for (const [key, token] of [[GUT, 'token-skeleton-menace'], [ADELINE, 'token-human']]) {
      let s = setup(key, [RING]);
      const pw = on(s, 1, WALKER), ring = on(s, 0, RING);
      const f = attackWhat([pw], (q) => (q.kind === 'objects' && q.options.includes(ring) ? [ring] : defaultAnswer(q)));
      s = settle(act(s, 0, { type: 'attack', attackers: [on(s, 0, key)] }), [f, f, f]);
      expect(attackedTarget(s, mine(s, 0, token)[0])).toEqual({ kind: 'object', id: pw });
    }
  });
  it('nothing to ask without a planeswalker', () => {
    let s = setup(VOICE, [], false);
    s = settle(act(s, 0, { type: 'attack', attackers: [on(s, 0, VOICE)] }), [() => { throw new Error('asked'); }]);
    expect(mine(s, 0, 'token-warrior').map((id) => attackedTarget(s, id))).toEqual([player(1), player(1)]);
  });
});

describe('Ocelot Pride', () => {
  it('makes a 1/1 white Cat', () => {
    let s = scenario({ p0: { battlefield: [OCELOT] } });
    s = passUntil(act(toAttackers(s), 0, { type: 'attack', attackers: [on(s, 0, OCELOT)] }), (x) => x.step === 'end' && !x.stack.length && !x.triggerQueue.length);
    const [cat] = mine(s, 0, 'token-cat-w');
    expect([pt(s, cat), [...chars(s, s.objects[cat]).colors]]).toEqual([[1, 1], ['W']]);
  });
  it("with the city's blessing and Voice of Victory: copied before the sacrifice, two Warriors stay", () => {
    let s = scenario({ p0: { battlefield: [OCELOT, VOICE, ...Array(8).fill(SWAMP)] } });
    s = settle(act(toAttackers(s), 0, { type: 'attack', attackers: [on(s, 0, OCELOT), on(s, 0, VOICE)] }));
    expect(s.players[0].citysBlessing).toBe(true);
    s = passUntil(s, (x) => x.step === 'end' || (x.pending?.kind === 'question' && x.step !== 'combatDamage'));
    // Two triggers (one sacrifice for both Warriors): put the sacrifice on the stack first, so Ocelot Pride's resolves first.
    const q = question(s)!;
    expect(q.kind === 'option' && q.options).toHaveLength(2);
    const sac = (q as Extract<Question, { kind: 'option' }>).options.findIndex((o) => /sacrifice/i.test(o));
    s = settle(act(s, 0, { type: 'answer', value: sac }));
    expect(mine(s, 0, 'token-warrior')).toHaveLength(2);
    expect(mine(s, 0, 'token-cat-w')).toHaveLength(2);
  });
});

describe('cards shown on top of a library', () => {
  const top = (s: GameState, you: 0 | 1, p: 0 | 1) => { const r = redact(s, you); return r.objects[r.players[p].library[0]]?.def; };
  it("Mishra's Bauble: the target's top card is face up for you only, until it moves or is shuffled", () => {
    let s = scenario({ p0: { battlefield: [BAUBLE] }, p1: { library: [BOLT, BEAR, ISLAND] } });
    expect(top(s, 0, 1)).toBeUndefined();
    s = settle(activate(s, 0, BAUBLE, 0, { targets: [[player(1)]] }));
    expect([top(s, 0, 1), top(s, 1, 1), top(s, 0, 0)]).toEqual([BOLT, undefined, undefined]);
    const shuffled = structuredClone(s);
    shuffle(shuffled, shuffled.players[1].library);
    expect(top(shuffled, 0, 1)).toBeUndefined();
    s = passUntil(s, (x) => x.active === 1 && x.step === 'main1'); // they draw it
    expect(top(s, 0, 1)).toBeUndefined();
  });
  it("Sensei's Divining Top: you keep seeing your top card", () => {
    let s = scenario({ p0: { battlefield: [TOP, ISLAND], library: [BOLT, BEAR, ISLAND, SWAMP] } });
    s = settle(activate(s, 0, TOP, 0), [(q: Question) => (q.kind === 'objects' ? [q.options[2], q.options[0], q.options[1]] : defaultAnswer(q))]);
    expect([top(s, 0, 0), top(s, 1, 0)]).toEqual([BEAR, undefined]);
  });
});

describe('abilities with X', () => {
  it("Wizard's Rockets is one line with a number box", () => {
    const s = scenario({ p0: { battlefield: [ROCKETS, ISLAND, ISLAND, ISLAND, ISLAND] } });
    const items = menuFor(s, 0, on(s, 0, ROCKETS)).filter((m) => m.group === 'ability');
    expect(items).toHaveLength(1);
    const { fields, make } = items[0].amounts!;
    expect(fields).toEqual([{ key: 'x', label: 'X', min: 1, max: 15, start: 4 }]);
    expect(make({ x: 4 }).build).toMatchObject({ action: { type: 'activate', ability: 3 }, combo: 4 });
  });
});

it('Thopter Foundry makes blue Thopters', () => {
  expect(getDef('token-thopter-u').colors).toEqual(['U']);
  let s = scenario({ p0: { battlefield: ['arb-133', RING, ISLAND] } });
  s = settle(activate(s, 0, 'arb-133', 0, { sacrifice: [on(s, 0, RING)] }));
  expect(mine(s, 0, 'token-thopter-u')).toHaveLength(1);
});
