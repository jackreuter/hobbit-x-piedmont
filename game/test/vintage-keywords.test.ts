// Storm, escape, dash, cascade and ninjutsu.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import type { GameState, Question } from '../src/engine/types';
import { activate, cast, count, defaultAnswer, inZone, on, player, settle } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const BEAR = 'hob-133';
const [PLAINS, ISLAND, SWAMP, MOUNTAIN, FOREST] = ['basic-plains', 'basic-island', 'basic-swamp', 'basic-mountain', 'basic-forest'];
const toEnd = (s: GameState) => {
  for (let i = 0; i < 30 && s.step !== 'end'; i++) s = settle(passUntil(s, (x) => x.step === 'end', 200, true));
  return s;
};

describe('vintage keywords', () => {
  it('storm copies Brain Freeze for each spell cast before it', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, ISLAND], hand: ['lea-98', 'scg-29'] } });
    s = settle(cast(s, 0, 'lea-98'));
    const opp = (q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'player' && t.id === 1)] : defaultAnswer(q));
    s = settle(cast(s, 0, 'scg-29', { targets: [[player(1)]] }), [opp, opp]);
    expect(s.players[1].graveyard).toHaveLength(6);
  });
  it('Uro is sacrificed unless it escaped, and escapes by exiling five other cards', () => {
    let s = scenario({ p0: { battlefield: [FOREST, FOREST, ISLAND, ISLAND], hand: ['plst-thb-229'], graveyard: Array(5).fill(PLAINS) } });
    s = settle(cast(s, 0, 'plst-thb-229'));
    expect(inZone(s, 0, 'graveyard', 'plst-thb-229')).toBe(true);
    expect(s.players[0].life).toBe(23);
    s = passUntil(s, (x) => x.active === 0 && x.turn > 3 && x.step === 'main1', 400, true);
    s = settle(s);
    s = settle(cast(s, 0, 'plst-thb-229', {}, 'graveyard'));
    expect(count(s, 0, 'plst-thb-229')).toBe(1);
    expect(s.players[0].exile).toHaveLength(5);
  });
  it('dash gives Ragavan haste, and it returns to hand at the end step', () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN, MOUNTAIN], hand: ['mh2-138'] } });
    s = settle(cast(s, 0, 'mh2-138', { alt: 'dash' }));
    s = act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: [on(s, 0, 'mh2-138')] });
    s = toEnd(s);
    expect(s.players[1].life).toBe(18);
    expect(count(s, 0, 'token-treasure')).toBe(1);
    expect(s.players[1].exile).toHaveLength(1);
    s = settle(s);
    s = passUntil(s, (x) => x.active === 1, 50, true);
    expect(inZone(s, 0, 'hand', 'mh2-138')).toBe(true);
  });
  it('cascade casts the first cheaper nonland card for free', () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN, FOREST, FOREST, FOREST, FOREST], hand: ['m3c-122'], library: [PLAINS, BEAR, PLAINS] } });
    s = settle(cast(s, 0, 'm3c-122'));
    expect(count(s, 0, BEAR)).toBe(1);
    expect(count(s, 0, 'm3c-122')).toBe(1);
    expect(s.players[0].library).toHaveLength(2);
  });
  it('ninjutsu swaps an unblocked attacker for Fallen Shinobi', () => {
    let s = scenario({ p0: { battlefield: [BEAR, ISLAND, SWAMP, PLAINS, PLAINS], hand: ['mh1-199'] } });
    const bear = on(s, 0, BEAR);
    s = act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: [bear] });
    s = passUntil(s, (x) => x.step === 'declareBlockers' && x.pending?.kind === 'priority', 50, true);
    s = settle(activate(s, 0, 'mh1-199', 0, {}, 'hand'));
    expect(inZone(s, 0, 'hand', BEAR)).toBe(true);
    const shinobi = on(s, 0, 'mh1-199');
    expect(s.combat?.attackers).toContain(shinobi);
    s = toEnd(s);
    expect(s.players[1].exile).toHaveLength(2);
  });
});
