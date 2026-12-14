// Random bots play many full games. Catches crashes and broken invariants, not wrong rules.
import '../src/cards';
import { DECKS, unbuilt, withBasics } from '../src/decks';
import { newGame } from '../src/engine/engine';
import { randomStep } from '../src/engine/legal';
import { allDefs, getDef } from '../src/engine/registry';
import { VINTAGE_KEYS } from '../src/cards/vintage';
import type { GameState } from '../src/engine/types';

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
  const zones: [string, number[]][] = [['battlefield', s.battlefield], ['phased', s.phased ?? []]];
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
  it('random bots finish 30 games with the real decks without crashing or breaking invariants', () => {
    let finished = 0;
    for (let g = 0; g < 30; g++) {
      const r = mulberry(1000 + g);
      let s = newGame({
        decks: [withBasics(DECKS['d1-tim'].cards), withBasics(DECKS['kmvujchlc'].cards)],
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

describe('fuzz: every ready deck', () => {
  const ready = Object.keys(DECKS).filter((k) => unbuilt(DECKS[k].cards).length === 0);
  for (const a of ready) {
    it(`${DECKS[a].pilot}: ${DECKS[a].name} plays games against every other ready deck`, () => {
      let finished = 0, games = 0;
      for (const b of ready) {
        if (b === a) continue;
        for (let g = 0; g < 2; g++) {
          games++;
          const seed = (a + b).split('').reduce((n, ch) => n * 31 + ch.charCodeAt(0), 7) % 100000 + g;
          const r = mulberry(seed);
          let s = newGame({ decks: [withBasics(DECKS[a].cards), withBasics(DECKS[b].cards)], seed });
          for (let i = 0; i < 6000 && !s.over; i++) {
            try {
              s = randomStep(s, r, 0.3);
              checkInvariants(s);
            } catch (e) {
              throw new Error(`${DECKS[a].name} vs ${DECKS[b].name} game ${g} step ${i}: ${(e as Error).message}\n${s.log.slice(-15).join('\n')}`);
            }
          }
          if (s.over) finished++;
        }
      }
      expect(finished).toBeGreaterThan(games * 0.7);
    });
  }
});

describe('fuzz: random decks from the whole cube', () => {
  it('bots play games with random two-color cube decks without crashing', () => {
    const r0 = mulberry(4242);
    const pool = allDefs().filter((d) => !d.token && !d.frontFace && !d.key.startsWith('basic-') && !d.types.includes('Land'));
    const colorsOf = (d: { cost?: string }) => [...new Set(((d.cost ?? '').match(/[WUBRG]/g) ?? []))];
    let finished = 0;
    const GAMES = 24;
    for (let g = 0; g < GAMES; g++) {
      const deck = (): string[] => {
        const cs = ['W', 'U', 'B', 'R', 'G'].sort(() => r0() - 0.5).slice(0, 2);
        const ok = pool.filter((d) => colorsOf(d).every((c) => cs.includes(c)));
        const cards = ok.sort(() => r0() - 0.5).slice(0, 23).map((d) => d.key);
        return withBasics(cards);
      };
      const decks: [string[], string[]] = [deck(), deck()];
      const r = mulberry(9000 + g);
      let s = newGame({ decks, seed: 9000 + g });
      for (let i = 0; i < 6000 && !s.over; i++) {
        try {
          s = randomStep(s, r, 0.3);
          checkInvariants(s);
        } catch (e) {
          throw new Error(`cube game ${g} step ${i}: ${(e as Error).message}\n${s.log.slice(-15).join('\n')}`);
        }
      }
      if (s.over) finished++;
    }
    expect(finished).toBeGreaterThan(GAMES * 0.6);
  });
});

describe('fuzz: planeswalkers', () => {
  it('bots play games with planeswalker-heavy decks without crashing', () => {
    const r0 = mulberry(777);
    const walkers = allDefs().filter((d) => d.types.includes('Planeswalker') && !d.token).map((d) => d.key);
    const creatures = allDefs().filter((d) => !d.token && !d.frontFace && !d.manual && d.types.includes('Creature') && !d.key.startsWith('basic-')).map((d) => d.key);
    let finished = 0;
    const GAMES = 12;
    for (let g = 0; g < GAMES; g++) {
      const deck = (): string[] => {
        const ws = [...walkers].sort(() => r0() - 0.5).slice(0, 12);
        const cs = [...creatures].sort(() => r0() - 0.5).slice(0, 11);
        return withBasics([...ws, ...cs]);
      };
      const decks: [string[], string[]] = [deck(), deck()];
      const r = mulberry(7000 + g);
      let s = newGame({ decks, seed: 7000 + g });
      for (let i = 0; i < 6000 && !s.over; i++) {
        try {
          s = randomStep(s, r, 0.3);
          checkInvariants(s);
        } catch (e) {
          throw new Error(`walker game ${g} step ${i}: ${(e as Error).message}\n${s.log.slice(-15).join('\n')}`);
        }
      }
      if (s.over) finished++;
    }
    expect(finished).toBeGreaterThan(GAMES * 0.5);
  });
});

describe('fuzz: vintage cube', () => {
  it('bots play games with random vintage cube decks without crashing', () => {
    const r0 = mulberry(1993);
    const ready = [...new Set(VINTAGE_KEYS)].filter((k) => !getDef(k).manual);
    const spells = ready.filter((k) => !getDef(k).types.includes('Land'));
    const lands = ready.filter((k) => getDef(k).types.includes('Land'));
    let finished = 0;
    const GAMES = 10;
    for (let g = 0; g < GAMES; g++) {
      const deck = (): string[] => {
        const ss = [...spells].sort(() => r0() - 0.5).slice(0, 26);
        const ls = [...lands].sort(() => r0() - 0.5).slice(0, 6);
        return withBasics([...ss, ...ls]);
      };
      const decks: [string[], string[]] = [deck(), deck()];
      const r = mulberry(5000 + g);
      let s = newGame({ decks, seed: 5000 + g });
      for (let i = 0; i < 6000 && !s.over; i++) {
        try {
          s = randomStep(s, r, 0.3);
          checkInvariants(s);
        } catch (e) {
          throw new Error(`vintage game ${g} step ${i}: ${(e as Error).message}\n${s.log.slice(-15).join('\n')}`);
        }
      }
      if (s.over) finished++;
    }
    expect(finished).toBeGreaterThan(GAMES * 0.5);
  });
});
