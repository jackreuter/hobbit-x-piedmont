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
import { act, find, passBoth, scenario } from './helpers';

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

  it('a creature that can\'t attack or block is worth only its body, so the bot equips the other one', async () => {
    // Two Facet Readers (1/2); theirs has put Pacifism on one of mine. Well-Worn Spatula: equip {1}.
    const s = scenario({ p0: { battlefield: ['basic-plains', 'basic-plains', 'iko-50', 'iko-50', 'hob-180'] }, p1: { battlefield: ['msc-575'] } });
    const [stuck, free] = Object.values(s.objects).filter((o) => o.zone === 'battlefield' && o.def === 'iko-50').map((o) => o.id);
    s.objects[find(s, 1, 'battlefield', 'msc-575')].attachedTo = stuck;
    const spatula = find(s, 0, 'battlefield', 'hob-180');
    const equipTo = (id: number) => passBoth(apply(s, 0, { type: 'activate', source: spatula, ability: 0, targets: [[{ kind: 'object', id }]] }).state);
    expect(evaluate(equipTo(stuck), 0)).toBeCloseTo(evaluate(s, 0), 5);
    expect(evaluate(equipTo(free), 0)).toBeGreaterThan(evaluate(s, 0));
    for (const bot of ['smart', 'deep']) {
      const c = await chooseAction(s, 0, getPolicy(bot), mulberry(2));
      if (c.action.type === 'activate' && c.action.source === spatula) expect(c.action.targets, bot).toEqual([[{ kind: 'object', id: free }]]);
    }
  });

  it('with seven lands out, an eighth is still worth more played than held', () => {
    const s = scenario({ p0: { battlefield: Array(7).fill('basic-plains'), hand: ['basic-plains'] } });
    const played = act(s, 0, { type: 'playLand', card: find(s, 0, 'hand', 'basic-plains') });
    expect(evaluate(played, 0)).toBeGreaterThan(evaluate(s, 0));
  });

  it('when every line loses, deep still plays its land instead of passing', async () => {
    // At 1 life against a board of Facet Readers with nothing to block: every rollout is a loss.
    const s = scenario({ p0: { battlefield: ['basic-plains', 'basic-plains'], hand: ['basic-plains'] }, p1: { battlefield: ['iko-50', 'iko-50', 'iko-50'] } });
    s.players[0].life = 1;
    const c = await chooseAction(s, 0, getPolicy('deep'), mulberry(1));
    expect(c.action.type).toBe('playLand');
  });

  it("doesn't pay for a useless ability in the opponent's upkeep just because it delays their draw", async () => {
    // Along the Crooked Way: {1}{B}: Goblins and Orcs you control gain menace. No Goblins or Orcs here.
    let s = scenario({ active: 1, p0: { battlefield: ['hob-60', 'basic-swamp', 'basic-swamp', 'basic-swamp', 'basic-swamp', 'iko-50'] }, p1: { battlefield: ['iko-50'] } });
    s = { ...s, step: 'upkeep', pending: { kind: 'priority', player: 0 }, priority: 0 };
    for (const bot of ['smart', 'deep']) {
      const c = await chooseAction(s, 0, getPolicy(bot), mulberry(3));
      expect(c.action.type, bot).toBe('pass');
    }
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

describe('combat and mana blind spots', () => {
  it("the basic bot's blocks count double strike twice, so it chumps a lethal double striker", async () => {
    const { chooseBlocks } = await import('../src/bot/policies/basic');
    const s = scenario({ p0: { battlefield: ['hob-16'] }, p1: { battlefield: ['hob-45'] } });
    const attacker = find(s, 0, 'battlefield', 'hob-16'), blocker = find(s, 1, 'battlefield', 'hob-45');
    s.players[1].life = 2;
    Object.assign(s, { step: 'declareBlockers', pending: { kind: 'blockers', player: 1, options: [blocker] }, combat: { attackers: [attacker], blocks: [], blocked: [], firstStrikeDone: false, dealtFirstStrike: [] } });
    expect(chooseBlocks(s, 1, () => true)).toEqual({ type: 'block', blocks: [{ blocker, attacker }] });
  });

  it('bots and their simulations pay with Treasures when lands fall short; people pay by hand', () => {
    const base = scenario({ p0: { battlefield: ['basic-island', 'token-treasure'], hand: ['iko-50'] } });
    base.autoPay = false;
    const card = base.players[0].hand[0];
    const treasures = (s: GameState) => Object.values(s.objects).filter((o) => o.zone === 'battlefield' && o.def === 'token-treasure').length;
    expect(apply(base, 0, { type: 'cast', card }).error).toBeTruthy(); // a person: no automatic sacrifice
    const bot = apply({ ...base, autoPayFor: [0] }, 0, { type: 'cast', card });
    expect(bot.error).toBeUndefined();
    expect(treasures(bot.state)).toBe(0);
    const sim = apply(determinize(base), 0, { type: 'cast', card });
    expect(sim.error).toBeUndefined();
    const two = scenario({ p0: { battlefield: ['basic-island', 'basic-island', 'token-treasure'], hand: ['iko-50'] } });
    const kept = apply({ ...two, autoPayFor: [0] }, 0, { type: 'cast', card: two.players[0].hand[0] });
    expect(treasures(kept.state)).toBe(1); // lands first
  });
});
