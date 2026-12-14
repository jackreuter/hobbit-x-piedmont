// Where the two cubes meet: the bots' guesses, bot payments and the spectator view with vintage cards in play.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { defaultPolicyFor, mulberry, POLICIES } from '../src/bot';
import { cube, sampleWorld } from '../src/bot/worlds';
import { cubeOfCards, CUBES, onlyVintage } from '../src/cubes';
import { apply } from '../src/engine/engine';
import { redact } from '../src/engine/view';
import { scenario } from './helpers';

const PETAL = 'tmp-294', LED = 'mir-307', RITUAL = 'lea-98', LOTUS = 'lea-232', CITADEL = 'war-79', THOUGHTSEIZE = 'lrw-145';
const guessed = (s: ReturnType<typeof scenario>) => {
  const w = sampleWorld(redact(s, 0), mulberry(1));
  return [...w.players[1].hand, ...w.players[1].library].map((id) => w.objects[id].def).filter((k) => !k.startsWith('basic-'));
};

describe('hidden cards are guessed from the cube being played', () => {
  it('a Hobbit game never holds vintage-only cards', () => {
    expect(cube('hobbit').some((d) => onlyVintage(d.key))).toBe(false);
    const g = guessed(scenario({ p0: { battlefield: ['woe-249'] }, p1: { hand: ['iko-136'] } }));
    expect(g.length).toBeGreaterThan(0);
    expect(g.some(onlyVintage)).toBe(false);
  });
  it('a vintage game holds only vintage cube cards', () => {
    const g = guessed(scenario({ p0: { battlefield: [LOTUS] }, p1: { hand: [RITUAL] } }));
    expect(g.length).toBeGreaterThan(0);
    expect(g.every((k) => CUBES.vintage.keys.includes(k))).toBe(true);
  });
  it('each cube starts on its own bot', () => {
    expect(cubeOfCards([LOTUS])).toBe('vintage');
    expect(cubeOfCards(['woe-249', 'basic-swamp'])).toBe('hobbit');
    for (const c of ['vintage', 'hobbit'] as const) expect(POLICIES[defaultPolicyFor(c)]).toBeDefined();
  });
});

describe('bots pay with mana that is sacrificed', () => {
  const cast = (rock: string) => {
    const s = { ...scenario({ p0: { battlefield: [rock], hand: [RITUAL, LOTUS] } }), autoPay: false, autoPayFor: [0 as const] };
    return apply(s, 0, { type: 'cast', card: s.players[0].hand[0] });
  };
  it('Lotus Petal yes', () => expect(cast(PETAL).error).toBeUndefined());
  it("Lion's Eye Diamond no: it would discard the hand, the spell included", () => expect(cast(LED).error).toBeDefined());
});

describe('watching a vintage game', () => {
  it('shows no library top (Citadel) and no hand card a player has seen', () => {
    let s = scenario({ p0: { battlefield: [CITADEL, 'basic-swamp'], hand: [THOUGHTSEIZE] }, p1: { hand: [LOTUS, RITUAL] } });
    s = apply(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[{ kind: 'player', id: 1 }]] }).state;
    for (let i = 0; i < 4 && s.pending?.kind === 'priority'; i++) s = apply(s, s.pending.player, { type: 'pass' }).state;
    expect(s.pending?.kind).toBe('question');
    const q = (s.pending as { question: { options: number[] } }).question;
    s = apply(s, 0, { type: 'answer', value: [q.options[0]] }).state;
    const left = s.players[1].hand[0], top = s.players[0].library[0];
    expect(redact(s, 0).objects[left]).toBeDefined();
    expect(redact(s, 0).objects[top]).toBeDefined();
    const w = redact(s, null);
    expect(w.objects[left]).toBeUndefined();
    expect(w.objects[top]).toBeUndefined();
  });
});
