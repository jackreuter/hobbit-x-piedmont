import { describe, expect, it } from 'vitest';
import { apply, canBlock, castWithoutPaying, copySpell, targetLegal } from '../src/engine/engine';
import { attach, dealDamage, T } from '../src/engine/effects';
import { protectFrom } from '../src/engine/protection';
import { getDef, register } from '../src/engine/registry';
import { chars, moveObject, obj, snapshot } from '../src/engine/state';
import { redact } from '../src/engine/view';
import type { Ctx } from '../src/engine/def';
import type { GameState, PlayerId, Question } from '../src/engine/types';
import { act, fails, scenario } from './helpers';
import { cast, defaultAnswer, inZone, on, pick, settle, tgt } from './cardkit';

// Test fixtures inherit printed characteristics from the data-backed definitions. Only behavior
// is synthetic, so targeted/multiple splice can be tested without adding non-cube cards to production.
const spliceKey = 'test-targeted-splice';
const secondKey = 'test-second-splice';
for (const key of [spliceKey, secondKey]) register({
  ...getDef('ltc-508'), key,
  spell: { targets: [T.creature()], resolve: (c) => {
    const target = c.targets[0]?.[0];
    if (target) dealDamage(c.s, snapshot(c.s, c.s.objects[c.sourceId]), target, 1);
    c.s.log.push(`text:${key}`);
  } },
});

function mana(s: GameState, p: PlayerId = 0) {
  s.players[p].manaPool = { W: 20, U: 20, B: 20, R: 20, G: 20, C: 20 };
}
function ctx(s: GameState, id: number, answers: unknown[] = []): Ctx {
  return { s, controller: 0, source: obj(s, id), sourceId: id, targets: [], ask: <T,>(_p: PlayerId, q: Question) => (answers.length ? answers.shift() : defaultAnswer(q)) as T };
}
function answer(s: GameState, value: unknown) {
  if (s.pending?.kind !== 'question') throw new Error('expected question');
  return act(s, s.pending.player, { type: 'answer', value });
}
function spliceSetup(keys = [spliceKey]) {
  const s = scenario({ p0: { hand: ['ltc-506', ...keys], battlefield: ['hob-133'] }, p1: { battlefield: ['hob-130'] } });
  mana(s);
  return s;
}

function castWithSplice(s: GameState, victim: number) {
  s = cast(s, 0, 'ltc-506', { targets: [[]] });
  expect(s.pending?.kind).toBe('question');
  s = answer(s, true);
  const q = s.pending?.kind === 'question' ? s.pending.question : undefined;
  if (!q) throw new Error('expected targets');
  return answer(s, pick(victim)(q));
}

describe('protection from players', () => {
  it('removes opposing Auras and detaches opposing Equipment, retaining friendly attachments', () => {
    let s = scenario({ p0: { battlefield: ['hob-133', 'ltr-130', 'hoc-208'], hand: ['ltc-506'] }, p1: { battlefield: ['ltr-130', 'hoc-208'] } });
    mana(s);
    const host = on(s, 0, 'hob-133');
    for (const id of s.battlefield.filter((id) => id !== host)) attach(s, id, host);
    s = settle(cast(s, 0, 'ltc-506', { targets: [[tgt(host)]] }));
    expect(inZone(s, 1, 'graveyard', 'hoc-208')).toBe(true);
    expect(obj(s, on(s, 1, 'ltr-130')).attachedTo).toBeNull();
    expect(obj(s, on(s, 0, 'ltr-130')).attachedTo).toBe(host);
    expect(obj(s, on(s, 0, 'hoc-208')).attachedTo).toBe(host);
  });

  it('rejects non-targeted attachments without detaching equipment from its old host', () => {
    const s = scenario({ p0: { battlefield: ['hob-133'] }, p1: { battlefield: ['hob-130', 'ltr-130'] } });
    const host = on(s, 0, 'hob-133'), old = on(s, 1, 'hob-130'), equipment = on(s, 1, 'ltr-130');
    attach(s, equipment, old);
    protectFrom(s, host, [1]);
    attach(s, equipment, host);
    expect(obj(s, equipment).attachedTo).toBe(old);
  });

  it('checks targeting, blocking and damage against the protected player even after control changes', () => {
    const s = scenario({ p0: { battlefield: ['hob-133'] }, p1: { battlefield: ['hob-130'] } });
    const host = on(s, 0, 'hob-133'), source = on(s, 1, 'hob-130');
    protectFrom(s, host, [1]);
    obj(s, host).controller = 1;
    expect(targetLegal(s, T.creature(), tgt(host), 1, source)).toBe(false);
    expect(targetLegal(s, T.creature(), tgt(host), 0, source)).toBe(true);
    expect(canBlock(s, obj(s, source), obj(s, host))).toBe(false);
    dealDamage(s, snapshot(s, obj(s, source)), tgt(host), 1);
    expect(obj(s, host).damage).toBe(0);
    obj(s, source).controller = 0;
    expect(canBlock(s, obj(s, source), obj(s, host))).toBe(true);
    dealDamage(s, snapshot(s, obj(s, source)), tgt(host), 1);
    expect(obj(s, host).damage).toBe(1);
  });

  it('expires at cleanup and is removed by later ability loss, but can be granted afterwards', () => {
    let s = scenario({ p0: { battlefield: ['hob-133'] } });
    const host = on(s, 0, 'hob-133');
    protectFrom(s, host, [1]);
    obj(s, host).memory = { noAbilitiesTurn: s.turn, noAbilitiesTimestamp: s.timestamp++ };
    expect(chars(s, obj(s, host)).protectionFrom).toEqual([]);
    protectFrom(s, host, [1]);
    expect(chars(s, obj(s, host)).protectionFrom).toEqual([1]);
    s.step = 'end';
    s = act(s, 0, { type: 'pass' });
    s = act(s, 1, { type: 'pass' });
    expect(chars(s, obj(s, host)).protectionFrom).toEqual([]);
  });

  it('rechecks an Aura already on the stack after its target gains protection', () => {
    let s = scenario({ p0: { battlefield: ['hob-133'] }, p1: { hand: ['hoc-208'] }, active: 1 });
    mana(s, 1);
    const host = on(s, 0, 'hob-133');
    s = cast(s, 1, 'hoc-208', { targets: [[tgt(host)]] });
    protectFrom(s, host, [1]);
    s = settle(s);
    expect(inZone(s, 1, 'graveyard', 'hoc-208')).toBe(true);
  });
});

describe('splice during casting', () => {
  it('chooses targets before cast events or priority, pays additional mana, and keeps the card in hand', () => {
    let s = spliceSetup();
    const victim = on(s, 1, 'hob-130');
    s = cast(s, 0, 'ltc-506', { targets: [[]] });
    expect(s.stack).toHaveLength(0);
    expect(s.turnLog.filter((e) => e.kind === 'cast')).toHaveLength(0);
    expect(JSON.stringify(redact(s, 1))).not.toContain('Splice');
    s = answer(s, true);
    s = answer(s, pick(victim)((s.pending as { question: Question }).question));
    expect(s.pending?.kind).toBe('priority');
    expect(s.stack).toHaveLength(1);
    expect(s.stack[0].splices).toEqual([{ def: spliceKey }]);
    expect(s.stack[0].targets).toEqual([[], [tgt(victim)]]);
    expect(s.turnLog.filter((e) => e.kind === 'cast')).toHaveLength(1);
    expect(s.players[0].manaPool.U).toBe(19);
    expect(s.players[0].manaPool.R).toBe(19);
    s = settle(s);
    expect(obj(s, victim).damage).toBe(1);
    expect(inZone(s, 0, 'hand', spliceKey)).toBe(true);
    expect(s.log).toContain(`text:${spliceKey}`);
  });

  it('retains spliced text after the card leaves hand and on spell copies', () => {
    let s = spliceSetup();
    const victim = on(s, 1, 'hob-130');
    s = castWithSplice(s, victim);
    const spell = s.stack[0];
    moveObject(s, s.players[0].hand.find((id) => obj(s, id).def === spliceKey)!, 'graveyard');
    const copy = copySpell(ctx(s, spell.obj, [false]), spell.id, 0)!;
    expect(s.stack.find((x) => x.id === copy)?.splices).toEqual(spell.splices);
    s = settle(s);
    expect(s.log.filter((line) => line === `text:${spliceKey}`)).toHaveLength(2);
  });

  it('can retarget copied splice text independently of the original', () => {
    let s = spliceSetup();
    const victim = on(s, 1, 'hob-130'), other = on(s, 0, 'hob-133');
    s = castWithSplice(s, victim);
    const spell = s.stack[0];
    // The optional main target stays empty; only the splice target can be changed.
    copySpell(ctx(s, spell.obj, [true, [0]]), spell.id, 0);
    expect(s.stack[1].targets).toEqual([[], [tgt(other)]]);
    expect(spell.targets).toEqual([[], [tgt(victim)]]);
  });

  it('fizzles the whole spell when its only target is from splice and becomes illegal', () => {
    let s = spliceSetup();
    const victim = on(s, 1, 'hob-130');
    s = castWithSplice(s, victim);
    protectFrom(s, victim, [0]);
    const hand = s.players[0].hand.length;
    s = settle(s);
    expect(s.players[0].hand).toHaveLength(hand); // main spell must not draw
    expect(s.log).not.toContain(`text:${spliceKey}`);
  });

  it('resolves legal added targets even when the main spell target becomes illegal', () => {
    let s = spliceSetup();
    const victim = on(s, 1, 'hob-130'), own = on(s, 0, 'hob-133');
    s = cast(s, 0, 'ltc-506', { targets: [[tgt(own)]], splices: [{ card: s.players[0].hand[1], targets: [[tgt(victim)]] }] });
    moveObject(s, own, 'graveyard');
    const hand = s.players[0].hand.length;
    s = settle(s);
    expect(s.players[0].hand).toHaveLength(hand + 1);
    expect(obj(s, victim).damage).toBe(1);
  });

  it('supports multiple spliced cards in the chosen order and rejects duplicate use', () => {
    let s = spliceSetup([spliceKey, secondKey]);
    const victim = on(s, 1, 'hob-130'), cards = s.players[0].hand.slice(1);
    expect(fails(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[]], splices: [0, 1].map(() => ({ card: cards[0], targets: [[tgt(victim)]] })) })).toMatch(/illegal splice/);
    s = cast(s, 0, 'ltc-506', { targets: [[]] });
    s = settle(s, [true, pick(victim), true, pick(victim), [...cards].reverse()]);
    expect(s.log.filter((line) => line.startsWith('text:'))).toEqual([`text:${secondKey}`, `text:${spliceKey}`]);
  });

  it('emits one targeting event per object even when multiple splices target it', () => {
    let s = spliceSetup([spliceKey, secondKey]);
    const victim = on(s, 1, 'hob-130');
    s = cast(s, 0, 'ltc-506', { targets: [[]], splices: s.players[0].hand.slice(1).map((card) => ({ card, targets: [[tgt(victim)]] })) });
    const events = s.turnLog.filter((e) => e.kind === 'targeted');
    expect(events).toHaveLength(1);
    expect(events[0].kind === 'targeted' && events[0].targets).toEqual([victim]);
  });

  it('resumes the casting decision identically after a JSON save/load', () => {
    let s = spliceSetup();
    s = cast(s, 0, 'ltc-506', { targets: [[]] });
    s = answer(s, true);
    expect(settle(JSON.parse(JSON.stringify(s)))).toEqual(settle(s));
  });

  it('does not offer splice when its required targets cannot be chosen', () => {
    let s = scenario({ p0: { hand: ['ltc-506', spliceKey] } });
    mana(s);
    s = cast(s, 0, 'ltc-506', { targets: [[]] });
    expect(s.pending?.kind).toBe('priority');
    expect(s.stack[0].splices).toEqual([]);
  });

  it('rejects an unaffordable explicit splice atomically', () => {
    const s = spliceSetup();
    s.players[0].manaPool = { W: 3, U: 0, B: 0, R: 0, G: 0, C: 0 };
    const result = apply(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[]], splices: [{ card: s.players[0].hand[1], targets: [[tgt(on(s, 1, 'hob-130'))]] }] });
    expect(result.error).toMatch(/mana/);
    expect(result.state).toBe(s);
  });

  it('supports splice on free casts and uses the main spell as the damage source', () => {
    const s = spliceSetup();
    const victim = on(s, 1, 'hob-130'), card = s.players[0].hand[0];
    const c = ctx(s, card, [[], true, [1]]);
    expect(castWithoutPaying(c, card)).toBe(true);
    expect(s.stack[0].splices).toEqual([{ def: spliceKey }]);
    const resolved = settle(s);
    const damage = resolved.turnLog.find((e) => e.kind === 'damage' && e.target.id === victim);
    expect(damage?.kind === 'damage' && damage.source.def).toBe('ltc-506');
  });
});
