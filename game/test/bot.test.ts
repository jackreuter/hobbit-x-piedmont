// Bots: the driver always produces a legal move, policies finish games, and a bot seat pays its own mana.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { arena } from '../src/bot/arena';
import { chooseAction, getPolicy, mulberry, POLICIES } from '../src/bot';
import { DECKS, withBasics } from '../src/decks';
import { apply, newGame } from '../src/engine/engine';
import type { GameState } from '../src/engine/types';

const decks = (): [string[], string[]] => [withBasics(DECKS['d1-tim'].cards), withBasics(DECKS['kmvujchlc'].cards)];

describe('bots', () => {
  it('every policy finishes games against the random bot without falling back', async () => {
    for (const id of Object.keys(POLICIES)) {
      const r = await arena(id, 'random', 2, 5);
      expect(r.unfinished, id).toBe(0);
      expect(r.fallbacks, id).toBe(0);
    }
  }, 120_000);

  it('the basic bot beats the random bot', async () => {
    const r = await arena('basic', 'random', 4, 9);
    expect(r.wins[0]).toBeGreaterThan(r.wins[1]);
  }, 120_000);

  it('a policy that answers nonsense still gets a legal move', async () => {
    const s = newGame({ decks: decks(), seed: 3 });
    const bad = { id: 'bad', label: 'Bad', decide: () => ({ type: 'playLand', card: 99999 } as const) };
    const c = await chooseAction(s, s.pending!.kind === 'gameOver' ? 0 : s.pending!.player, bad, mulberry(1));
    expect(c.fallback).toMatch(/illegal/);
    expect(apply(s, (s.pending as { player: 0 | 1 }).player, c.action).error).toBeUndefined();
  });

  it('with auto-pay off, only the bot seat pays mana automatically', async () => {
    // Play the basic bot against itself with auto-pay on for seat 1 only, until seat 1 casts a spell.
    let s: GameState = newGame({ decks: decks(), seed: 11, autoPay: false, autoPayFor: [1] });
    const policy = getPolicy('basic');
    let cast1 = false;
    for (let i = 0; i < 3000 && !s.over && !cast1; i++) {
      const p = s.pending as { player: 0 | 1 };
      const c = await chooseAction(s, p.player, policy, mulberry(i));
      if (c.action.type === 'cast') {
        expect(p.player).toBe(1); // seat 0 can't cast anything without tapping lands first
        cast1 = true;
      }
      s = apply(s, p.player, c.action).state;
    }
    expect(cast1).toBe(true);
  }, 60_000);
});

describe('bot catalog', () => {
  it('offers only bots the server knows, with the same names, the default among them', async () => {
    const { POLICIES, BOT_CHOICES, DEFAULT_POLICY } = await import('../src/bot');
    for (const b of BOT_CHOICES) expect(POLICIES[b.id]?.label, b.id).toBe(b.label);
    expect(BOT_CHOICES.map((b) => b.id)).toContain(DEFAULT_POLICY);
  });
});
