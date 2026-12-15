// Cards that tell bots when (not) to use them: Lion's Eye Diamond, Psychic Frog, Time Vault; and what tutors reveal.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { getPolicy, mulberry } from '../src/bot';
import { botMayUse } from '../src/bot/candidates';
import { chooseAction } from '../src/bot/driver';
import { apply } from '../src/engine/engine';
import type { GameState } from '../src/engine/types';
import { scenario } from './helpers';

const LED = 'mir-307', FROG = 'mh3-199', BREACH = 'thb-161', MYSTICAL = 'mir-80', BOLT = 'lea-161';
const mine = (s: GameState, key: string) => s.battlefield.find((id) => s.objects[id].def === key && s.objects[id].controller === 0)!;

describe("Lion's Eye Diamond", () => {
  const led = (s: GameState) => ({ type: 'activate' as const, source: mine(s, LED), ability: 0, color: 'B' as const });
  it('not with cards in hand', () => {
    const s = scenario({ p0: { battlefield: [LED], hand: ['basic-swamp'] } });
    expect(botMayUse(s, led(s))).toBe(false);
  });
  it('with an empty hand, or with Underworld Breach', () => {
    const s = scenario({ p0: { battlefield: [LED] } });
    expect(botMayUse(s, led(s))).toBe(true);
    const b = scenario({ p0: { battlefield: [LED, BREACH], hand: ['basic-swamp'] } });
    expect(botMayUse(b, led(b))).toBe(true);
  });
});

describe('Psychic Frog', () => {
  const ab = (s: GameState, i: number) => ({ type: 'activate' as const, source: mine(s, FROG), ability: i });
  it('neither grows nor flies in a main phase', () => {
    const s = scenario({ p0: { battlefield: [FROG], hand: ['basic-swamp'], graveyard: ['basic-swamp', 'basic-swamp', 'basic-swamp'] } });
    expect(botMayUse(s, ab(s, 0))).toBe(false);
    expect(botMayUse(s, ab(s, 1))).toBe(false);
  });
  it('flies when attacking, before blocks', () => {
    const s = scenario({ p0: { battlefield: [FROG], graveyard: ['basic-swamp', 'basic-swamp', 'basic-swamp'] } });
    const f = mine(s, FROG);
    const t = { ...s, step: 'declareAttackers' as const, combat: { attackers: [f], blocks: [], blocked: [], firstStrikeDone: false, dealtFirstStrike: [] } };
    expect(botMayUse(t, ab(t, 1))).toBe(true);
    expect(botMayUse({ ...t, step: 'declareBlockers' }, ab(t, 0))).toBe(true);
  });
});

describe('Time Vault', () => {
  it('bots never skip a turn to untap it', async () => {
    const s = scenario();
    const q: GameState = { ...s, pending: { kind: 'question', player: 0, question: { kind: 'yesno', prompt: 'Skip your next turn to untap Time Vault?', preferNo: true, botNo: true } } } as GameState;
    expect(botMayUse(q, { type: 'answer', value: true })).toBe(false);
    for (const p of ['expert', 'deep'] as const) expect((await chooseAction(q, 0, getPolicy(p), mulberry(1))).action).toEqual({ type: 'answer', value: false });
  });
});

describe('tutors that reveal', () => {
  it('Mystical Tutor names the card it found', () => {
    let s = scenario({ p0: { battlefield: ['basic-island'], hand: [MYSTICAL], library: [BOLT, 'basic-island', 'basic-island'] } });
    s = apply(s, 0, { type: 'cast', card: s.players[0].hand[0] }).state;
    for (let i = 0; i < 4 && s.pending?.kind === 'priority'; i++) s = apply(s, s.pending.player, { type: 'pass' }).state;
    const q = s.pending?.kind === 'question' ? s.pending.question : null;
    expect(q?.kind).toBe('objects');
    s = apply(s, 0, { type: 'answer', value: [(q as { options: number[] }).options.find((id) => s.objects[id].def === BOLT)] }).state;
    expect(s.log.some((l) => /reveals Lightning Bolt/.test(l))).toBe(true);
  });
});
