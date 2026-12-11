// The bot's answers to mid-effect questions: discards, scry/surveil, searches, damage splits.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chooseAction, getPolicy, mulberry } from '../src/bot';
import { desire, divideOptions, mulliganBottom, mulliganKeep, objectsAnswer } from '../src/bot/answers';
import { evaluate } from '../src/bot/evaluate';
import type { Question } from '../src/engine/types';
import { find, passUntil, scenario } from './helpers';

const lands = (key: string, n: number) => Array(n).fill(key);

describe('bot answers to questions', () => {
  it('values a land above an expensive spell when short of lands, and below it when flooded', () => {
    const short = scenario({ p0: { battlefield: lands('basic-mountain', 1) } });
    const flooded = scenario({ p0: { battlefield: lands('basic-mountain', 8) } });
    expect(desire(short, 0, 'basic-mountain')).toBeGreaterThan(desire(short, 0, 'hob-92'));
    expect(desire(flooded, 0, 'basic-mountain')).toBeLessThan(desire(flooded, 0, 'hob-92'));
  });

  it('surveils an extra land into the graveyard and keeps the spell', () => {
    const s = scenario({ p0: { battlefield: lands('basic-island', 8), library: ['basic-island', 'iko-50'] } });
    const land = find(s, 0, 'library', 'basic-island'), spell = find(s, 0, 'library', 'iko-50');
    const q: Question = { kind: 'objects', prompt: 'Surveil 2: choose cards to put into your graveyard', options: [spell, land], min: 0, max: 2, reveal: [spell, land] };
    expect(objectsAnswer(s, 0, q)).toEqual([land]);
  });

  it('keeps a land on top when it is short of them', () => {
    const s = scenario({ p0: { battlefield: lands('basic-island', 2), library: ['basic-island', 'iko-50'] } });
    const land = find(s, 0, 'library', 'basic-island'), spell = find(s, 0, 'library', 'iko-50');
    expect(objectsAnswer(s, 0, { kind: 'objects', prompt: 'Scry 2: choose cards to put on the bottom', options: [land, spell], min: 0, max: 2 })).toEqual([]);
    expect(objectsAnswer(s, 0, { kind: 'objects', prompt: 'Order the cards to keep on top (top card first)', options: [spell, land], min: 2, max: 2 })).toEqual([land, spell]);
  });

  it('searches for the basic land of the color its hand needs', () => {
    const s = scenario({ p0: { battlefield: lands('basic-plains', 2), hand: ['jmp-229'], library: ['basic-plains', 'basic-swamp'] } });
    const plains = find(s, 0, 'library', 'basic-plains'), swamp = find(s, 0, 'library', 'basic-swamp');
    expect(objectsAnswer(s, 0, { kind: 'objects', prompt: 'Search for a basic land card', options: [plains, swamp], min: 0, max: 1, library: 0 })).toEqual([swamp]);
  });

  it('splits combat damage to kill the most valuable blocker', () => {
    const s = scenario({ p1: { battlefield: ['hob-142', 'hob-88'] } }); // Wood Elves 1/1, Bombur 5/3
    const elves = find(s, 1, 'battlefield', 'hob-142'), bombur = find(s, 1, 'battlefield', 'hob-88');
    const q = { kind: 'divide' as const, prompt: 'Divide 3 damage', source: elves, options: [{ kind: 'object' as const, id: elves }, { kind: 'object' as const, id: bombur }], lethal: [1, 3], total: 3 };
    expect(divideOptions(s, 0, q, evaluate)).toContainEqual([0, 3]);
  });

  const opening = (hand: string[]) => { const s = scenario({ p0: { hand } }); return { s, hand: [...s.players[0].hand] }; };
  const defs = (s: ReturnType<typeof scenario>, ids: number[]) => ids.map((id) => s.objects[id].def).sort();
  const keeps = (hand: string[], mulligans = 0) => { const o = opening(hand); return mulliganKeep(o.s, o.hand, mulligans); };

  it('keeps three lands with cheap spells in their colors', () => {
    expect(keeps(['basic-mountain', 'basic-mountain', 'basic-forest', 'hob-88', 'hob-142', 'hob-92', 'hob-92'])).toBe(true);
  });

  it('sends back one land, six lands, two lands with nothing cheap, and lands that cast none of the spells', () => {
    expect(keeps(['basic-mountain', 'hob-88', 'hob-88', 'hob-142', 'hob-142', 'iko-50', 'iko-50'])).toBe(false);
    expect(keeps([...lands('basic-mountain', 6), 'hob-88'])).toBe(false);
    expect(keeps(['basic-mountain', 'basic-mountain', 'hob-92', 'hob-92', 'hob-92', 'hob-92', 'hob-92'])).toBe(false);
    expect(keeps(['basic-plains', 'basic-plains', 'basic-plains', 'jmp-229', 'jmp-229', 'iko-50', 'hob-88'])).toBe(false);
  });

  it('keeps anything after two mulligans', () => {
    expect(keeps([...lands('basic-mountain', 7)], 2)).toBe(true);
  });

  it('bottoms an extra land from a land-heavy hand, and an off-color expensive spell otherwise', () => {
    let { s, hand } = opening([...lands('basic-mountain', 5), 'hob-88', 'hob-88']);
    expect(defs(s, mulliganBottom(s, hand, 1))).toEqual(['basic-mountain']);
    ({ s, hand } = opening(['basic-mountain', 'basic-mountain', 'basic-mountain', 'hob-88', 'hob-88', 'hob-88', 'iko-50']));
    expect(defs(s, mulliganBottom(s, hand, 1))).toEqual(['iko-50']);
  });

  it('discards extra lands down to seven, not spells', async () => {
    let s = scenario({ p0: { battlefield: [...lands('basic-mountain', 4), ...lands('basic-island', 4)], hand: [...lands('basic-mountain', 6), 'hob-92', 'iko-50', 'hob-88'] } });
    s.players[0].landsPlayed = 1;
    s = passUntil(s, (x) => x.pending?.kind === 'question');
    expect(s.pending).toMatchObject({ kind: 'question', player: 0, question: { min: 2 } });
    const c = await chooseAction(s, 0, getPolicy('deep'), mulberry(1));
    const picked = (c.action as { value: number[] }).value;
    expect(picked.map((id) => s.objects[id].def)).toEqual(['basic-mountain', 'basic-mountain']);
  });
});
