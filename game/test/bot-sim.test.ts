// Lookahead from a redacted view: hidden cards become placeholders, simulations run to the next decision.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chooseAction, getPolicy, mulberry } from '../src/bot';
import { evaluate } from '../src/bot/evaluate';
import { determinize, simulate, UNKNOWN } from '../src/bot/sim';
import { DECKS, withBasics } from '../src/decks';
import { apply, newGame } from '../src/engine/engine';
import { getDef } from '../src/engine/registry';
import type { GameState } from '../src/engine/types';
import { redact } from '../src/engine/view';
import { find, passBoth, scenario } from './helpers';

/** Play basic vs basic until seat 0 is in its first main phase with a land in hand. */
async function toMain(): Promise<GameState> {
  let s = newGame({ decks: [withBasics(DECKS['d1-tim'].cards), withBasics(DECKS['kmvujchlc'].cards)], seed: 3, first: 0 });
  for (let i = 0; i < 300; i++) {
    const p = (s.pending as { player: 0 | 1 }).player;
    if (p === 0 && s.pending?.kind === 'priority' && s.active === 0 && s.step === 'main1' && !s.stack.length
      && s.players[0].hand.some((id) => getDef(s.objects[id].def).types.includes('Land'))) return s;
    s = apply(s, p, (await chooseAction(s, p, getPolicy('basic'), mulberry(i))).action).state;
  }
  throw new Error('never reached a main phase with a land in hand');
}

describe('bot lookahead', () => {
  it('fills every hidden card with a placeholder object', async () => {
    const s = await toMain();
    const d = determinize(redact(s, 0));
    for (const p of d.players) for (const id of [...p.hand, ...p.library]) expect(d.objects[id], `id ${id}`).toBeTruthy();
    expect(d.players[1].hand.every((id) => d.objects[id].def === UNKNOWN)).toBe(true);
    expect(d.players[0].hand.some((id) => d.objects[id].def !== UNKNOWN)).toBe(true); // our own hand stays known
    expect(d.players.map((p) => p.library.length)).toEqual(s.players.map((p) => p.library.length));
  });

  it('simulates a land play and a pass, and values the land on the battlefield', async () => {
    const s = await toMain();
    const d = determinize(redact(s, 0));
    const land = d.players[0].hand.find((id) => getDef(d.objects[id].def).types.includes('Land'))!;
    const played = simulate(d, 0, { type: 'playLand', card: land }, mulberry(1));
    const passed = simulate(d, 0, { type: 'pass' }, mulberry(1));
    expect(played).not.toBeNull();
    expect(passed).not.toBeNull();
    expect(evaluate(played!.state, 0)).toBeGreaterThan(evaluate(passed!.state, 0));
    expect(simulate(d, 0, { type: 'playLand', card: 99999 }, mulberry(1))).toBeNull();
  });

  it('the smart bot plays its land', async () => {
    const s = await toMain();
    const c = await chooseAction(s, 0, getPolicy('smart'), mulberry(5));
    expect(c.fallback).toBeUndefined();
    expect(c.action.type === 'playLand' || c.action.type === 'cast').toBe(true);
  });

  it('a harmful Aura on my own creature scores as a loss, so the bot aims it at theirs', async () => {
    const s = scenario({ p0: { battlefield: ['basic-island', 'basic-island', 'basic-island', 'iko-50'], hand: ['tdm-46'] }, p1: { battlefield: ['iko-50'] } });
    const mine = find(s, 0, 'battlefield', 'iko-50'), theirs = find(s, 1, 'battlefield', 'iko-50');
    const onMine = passBoth(apply(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'tdm-46'), targets: [[{ kind: 'object', id: mine }]] }).state);
    expect(evaluate(onMine, 0)).toBeLessThan(evaluate(s, 0) - 1);
    const c = await chooseAction(s, 0, getPolicy('smart'), mulberry(1));
    if (c.action.type === 'cast') expect(c.action.targets).toEqual([[{ kind: 'object', id: theirs }]]);
  });
});
