// Random bots play many full games. Catches crashes and broken invariants, not wrong rules.
import { BASICS } from '../src/cards';
import { newGame } from '../src/engine/engine';
import { randomStep } from '../src/engine/legal';
import type { GameState } from '../src/engine/types';

const TIM = ['iko-8', 'hob-100', 'eoe-156', 'hob-20', '2xm-237', 'fdn-252', 'hob-1', 'woe-249', 'hob-173', 'c21-245', 'msc-774', 'rtr-99', 'hob-11', 'spm-65'];
const ERIC = ['hob-62', 'hob-126', 'tdm-85', 'hob-85', 'fdn-181', 'spm-137', 'spm-62', 'iko-77', 'spm-65'];

function deck(cards: string[], lands: string[], n = 24): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(cards[i % cards.length]);
  for (let i = 0; i < 16; i++) out.push(lands[i % lands.length]);
  return out;
}

function mulberry(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function checkInvariants(s: GameState): void {
  const seen = new Set<number>();
  const zones: [string, number[]][] = [['battlefield', s.battlefield]];
  for (const p of s.players) for (const z of ['library', 'hand', 'graveyard', 'exile'] as const) zones.push([z, p[z]]);
  for (const [z, ids] of zones) {
    for (const id of ids) {
      const o = s.objects[id];
      if (!o) throw new Error(`dangling id ${id} in ${z}`);
      if (o.zone !== z) throw new Error(`object ${id} in ${z} list but zone=${o.zone}`);
      if (seen.has(id)) throw new Error(`object ${id} in two zones`);
      seen.add(id);
    }
  }
  for (const it of s.stack) if (it.kind === 'spell' && s.objects[it.obj]?.zone !== 'stack') throw new Error('spell on stack missing its card');
  for (const o of Object.values(s.objects)) if (o.zone !== 'stack' && !seen.has(o.id)) throw new Error(`object ${o.id} not in any zone`);
}

describe('fuzz', () => {
  it('random bots finish 30 games without crashing or breaking invariants', () => {
    let finished = 0;
    for (let g = 0; g < 30; g++) {
      const r = mulberry(1000 + g);
      let s = newGame({
        decks: [deck(TIM, [BASICS.W, BASICS.R]), deck(ERIC, [BASICS.B, BASICS.B, BASICS.U, BASICS.G])],
        seed: g + 1,
      });
      for (let i = 0; i < 6000 && !s.over; i++) {
        try {
          s = randomStep(s, r, 0.3);
          checkInvariants(s);
        } catch (e) {
          throw new Error(`game ${g} step ${i}: ${(e as Error).message}\n${s.log.slice(-12).join('\n')}`);
        }
      }
      if (s.over) finished++;
    }
    expect(finished).toBeGreaterThan(25);
  });
});
