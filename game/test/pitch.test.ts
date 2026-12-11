// Free spells: pitch costs, evoke, alternative life costs and Phyrexian mana.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import type { GameState } from '../src/engine/types';
import { cast, defaultAnswer, inZone, on, settle } from './cardkit';
import type { Question } from '../src/engine/types';
import { act, fails, scenario, tgt } from './helpers';

const FOW = 'all-28', FON = 'mh1-52', SOLITUDE = 'pmh2-32s', FURY = 'mh2-126', GRIEF = 'mh2-311', DISMEMBER = 'nph-57', SNUFF = 'mmq-162', DAZE = 'nem-30';
const PROBE = 'nph-35', BRAINSTORM = 'ice-61', BOLT = 'lea-161', SWORDS = 'lea-40', THOUGHTSEIZE = 'lrw-145', RAGAVAN = 'mh2-138', BADLANDS = 'lea-277';
const BEAR = 'hob-133';
/** Pick the first target when asked for targets; default answers otherwise. */
const firstTarget = (q: Question) => (q.kind === 'targets' ? [0] : defaultAnswer(q));

/** Hand priority to `p` with the stack as it is (as if the other player had just passed). */
const priorityTo = (s: GameState, p: 0 | 1): GameState => { s.priority = p; s.pending = { kind: 'priority', player: p }; return s; };
const handCard = (s: GameState, p: 0 | 1, key: string) => s.players[p].hand.find((id) => s.objects[id].def === key)!;

describe('pitch spells', () => {
  it('Force of Will: pay 1 life and exile a blue card to counter a spell', () => {
    let s = scenario({ p0: { battlefield: [BADLANDS], hand: [RAGAVAN] }, p1: { hand: [FOW, BRAINSTORM] } });
    s = cast(s, 0, RAGAVAN);
    const spell = s.stack[0].obj;
    s = priorityTo(s, 1);
    s = act(s, 1, { type: 'cast', card: handCard(s, 1, FOW), alt: 'Force of Will', targets: [[tgt(spell)]] });
    s = settle(s);
    expect(inZone(s, 0, 'graveyard', RAGAVAN)).toBe(true);
    expect(s.players[1].life).toBe(19);
    expect(inZone(s, 1, 'exile', BRAINSTORM)).toBe(true);
    expect(inZone(s, 1, 'graveyard', FOW)).toBe(true);
  });
  it('with several cards that could pay, you pick one in your hand (nothing to reveal, so no window)', () => {
    let s = scenario({ p0: { battlefield: [BADLANDS], hand: [RAGAVAN] }, p1: { hand: [FOW, BRAINSTORM, BOLT, DAZE] } });
    s = priorityTo(cast(s, 0, RAGAVAN), 1);
    s = act(s, 1, { type: 'cast', card: handCard(s, 1, FOW), alt: 'Force of Will', targets: [[tgt(s.stack[0].obj)]] });
    const q = (s.pending as { question: Question }).question;
    expect(q).toMatchObject({ kind: 'objects', options: [handCard(s, 1, BRAINSTORM), handCard(s, 1, DAZE)], min: 1, max: 1 });
    expect(q).not.toHaveProperty('reveal');
    s = settle(act(s, 1, { type: 'answer', value: [handCard(s, 1, DAZE)] }));
    expect([inZone(s, 1, 'exile', DAZE), inZone(s, 1, 'hand', BRAINSTORM), inZone(s, 0, 'graveyard', RAGAVAN)]).toEqual([true, true, true]);
  });
  it('Force of Will needs another blue card to pitch', () => {
    let s = scenario({ p0: { battlefield: [BADLANDS], hand: [RAGAVAN] }, p1: { hand: [FOW, BOLT] } });
    s = cast(s, 0, RAGAVAN);
    s = priorityTo(s, 1);
    expect(fails(s, 1, { type: 'cast', card: handCard(s, 1, FOW), alt: 'Force of Will', targets: [[tgt(s.stack[0].obj)]] })).toMatch(/blue/);
  });
  it("Force of Negation is free only on the opponent's turn, and exiles what it counters", () => {
    let s = scenario({ p0: { hand: [FON, BRAINSTORM, PROBE] } });
    s = cast(s, 0, PROBE, { targets: [[{ kind: 'player', id: 1 }]], phyrexian: 1 });
    expect(fails(s, 0, { type: 'cast', card: handCard(s, 0, FON), alt: "Force of Negation (not your turn)", targets: [[tgt(s.stack[0].obj)]] })).toMatch(/can't use/);
    s = scenario({ p0: { hand: [PROBE] }, p1: { hand: [FON, BRAINSTORM] } });
    s = cast(s, 0, PROBE, { targets: [[{ kind: 'player', id: 1 }]], phyrexian: 1 });
    s = priorityTo(s, 1);
    s = settle(act(s, 1, { type: 'cast', card: handCard(s, 1, FON), alt: "Force of Negation (not your turn)", targets: [[tgt(s.stack[0].obj)]] }));
    expect(inZone(s, 0, 'exile', PROBE)).toBe(true);
  });
});

describe('evoke', () => {
  it('Solitude evoked exiles a creature, its controller gains life, and Solitude is sacrificed', () => {
    let s = scenario({ p0: { hand: [SOLITUDE, SWORDS] }, p1: { battlefield: [BEAR] } });
    s = act(s, 0, { type: 'cast', card: handCard(s, 0, SOLITUDE), alt: 'evoke' });
    s = settle(s, Array(4).fill(firstTarget));
    expect(inZone(s, 1, 'exile', BEAR)).toBe(true);
    expect(s.players[1].life).toBe(24);
    expect(inZone(s, 0, 'graveyard', SOLITUDE)).toBe(true);
    expect(inZone(s, 0, 'exile', SWORDS)).toBe(true);
  });
  it('Fury evoked divides 4 damage, then is sacrificed', () => {
    let s = scenario({ p0: { hand: [FURY, BOLT] }, p1: { battlefield: [BEAR] } });
    s = act(s, 0, { type: 'cast', card: handCard(s, 0, FURY), alt: 'evoke' });
    s = settle(s, Array(4).fill(firstTarget));
    expect(s.objects[on(s, 1, BEAR)].damage).toBe(4);
    expect(inZone(s, 0, 'graveyard', FURY)).toBe(true);
  });
  it('Grief evoked takes a nonland card', () => {
    let s = scenario({ p0: { hand: [GRIEF, THOUGHTSEIZE] }, p1: { hand: [BOLT, 'basic-swamp'] } });
    s = settle(act(s, 0, { type: 'cast', card: handCard(s, 0, GRIEF), alt: 'evoke' }));
    expect(inZone(s, 1, 'graveyard', BOLT)).toBe(true);
    expect(s.players[1].hand).toHaveLength(1);
  });
  it('hard-cast Solitude stays', () => {
    let s = scenario({ p0: { battlefield: Array(5).fill('basic-plains'), hand: [SOLITUDE] } });
    s = settle(cast(s, 0, SOLITUDE));
    expect(on(s, 0, SOLITUDE)).toBeDefined();
  });
});

describe('life and Phyrexian mana', () => {
  it('Dismember for {1} and 4 life', () => {
    let s = scenario({ p0: { battlefield: ['basic-plains'], hand: [DISMEMBER] }, p1: { battlefield: [BEAR] } });
    expect(fails(s, 0, { type: 'cast', card: handCard(s, 0, DISMEMBER), targets: [[tgt(on(s, 1, BEAR))]] })).toBeTruthy();
    s = settle(cast(s, 0, DISMEMBER, { targets: [[tgt(on(s, 1, BEAR))]], phyrexian: 2 }));
    expect(s.players[0].life).toBe(16);
    expect(inZone(s, 1, 'graveyard', BEAR)).toBe(true);
  });
  it('Gitaxian Probe for 2 life draws a card', () => {
    let s = scenario({ p0: { hand: [PROBE] } });
    const lib = s.players[0].library.length;
    s = settle(cast(s, 0, PROBE, { targets: [[{ kind: 'player', id: 1 }]], phyrexian: 1 }));
    expect(s.players[0].life).toBe(18);
    expect(s.players[0].library.length).toBe(lib - 1);
  });
  it('Snuff Out costs 4 life with a Swamp', () => {
    let s = scenario({ p0: { battlefield: ['basic-plains'], hand: [SNUFF] }, p1: { battlefield: [BEAR] } });
    expect(fails(s, 0, { type: 'cast', card: handCard(s, 0, SNUFF), alt: 'Snuff Out (pay 4 life)', targets: [[tgt(on(s, 1, BEAR))]] })).toMatch(/can't use/);
    s = scenario({ p0: { battlefield: ['basic-swamp'], hand: [SNUFF] }, p1: { battlefield: [BEAR] } });
    s = settle(act(s, 0, { type: 'cast', card: handCard(s, 0, SNUFF), alt: 'Snuff Out (pay 4 life)', targets: [[tgt(on(s, 1, BEAR))]] }));
    expect(s.players[0].life).toBe(16);
    expect(inZone(s, 1, 'graveyard', BEAR)).toBe(true);
  });
  it('Daze returns an Island and counters unless they pay {1}', () => {
    let s = scenario({ p0: { battlefield: [BADLANDS], hand: [RAGAVAN] }, p1: { battlefield: ['basic-island'], hand: [DAZE] } });
    s = cast(s, 0, RAGAVAN);
    s = priorityTo(s, 1);
    s = act(s, 1, { type: 'cast', card: handCard(s, 1, DAZE), alt: 'Daze', targets: [[tgt(s.stack[0].obj)]], returned: [on(s, 1, 'basic-island')] });
    expect(s.players[1].hand.some((id) => s.objects[id].def === 'basic-island')).toBe(true);
    s = settle(s, [false]);
    expect(inZone(s, 0, 'graveyard', RAGAVAN)).toBe(true);
  });
});
