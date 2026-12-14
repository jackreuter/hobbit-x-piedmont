// Combat puzzles for the expert bot, each with a clear right answer.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chooseAction, getPolicy, mulberry } from '../src/bot';
import type { Action } from '../src/engine/engine';
import type { GameState, ObjId, PlayerId } from '../src/engine/types';
import { act, passUntil, scenario } from './helpers';

const [C11, C22, C33, C44, FLYER, BIG_FLYER, OKO] = ['token-elf', 'token-bear', 'token-centaur', 'token-bear4', 'token-spirit', 'token-dragon', 'eld-197'];
const LIB = Array(12).fill('basic-island');

interface Board { mine: string[]; theirs: string[]; life?: [number, number]; tapped?: number[]; loyalty?: number; setup?: (s: GameState) => void }
/** Player 0 (the bot unless said otherwise) has `mine`; indexes in `tapped` are of `theirs`. */
function board(b: Board, active: PlayerId): GameState {
  const s = scenario({ p0: { battlefield: b.mine, library: LIB }, p1: { battlefield: b.theirs, library: LIB }, active });
  if (b.life) [s.players[0].life, s.players[1].life] = b.life;
  const theirs = s.battlefield.filter((id) => s.objects[id].controller === 1);
  for (const i of b.tapped ?? []) s.objects[theirs[i]].tapped = true;
  for (const id of theirs) if (s.objects[id].def === OKO) s.objects[id].counters.loyalty = b.loyalty ?? 4;
  b.setup?.(s);
  return s;
}
const names = (s: GameState, ids: ObjId[]) => ids.map((id) => s.objects[id].def).sort();
async function decide(s: GameState, seat: PlayerId): Promise<Action> {
  const c = await chooseAction(s, seat, getPolicy('expert'), mulberry(7));
  expect(c.fallback).toBeUndefined();
  return c.action;
}
/** What the bot attacks with, and which attackers go for a planeswalker. */
async function attack(b: Board): Promise<{ all: string[]; walker: string[] }> {
  const s = passUntil(board(b, 0), (x) => x.pending?.kind === 'attackers', 20, false);
  const a = await decide(s, 0);
  if (a.type !== 'attack') throw new Error(a.type);
  return { all: names(s, a.attackers), walker: names(s, Object.keys(a.at ?? {}).map(Number)) };
}
/** The other player attacks with `with` (indexes of `theirs`); the bot's blocks as "blocker>attacker". */
async function block(b: Board, attackers: number[]): Promise<string[]> {
  let s = passUntil(board(b, 1), (x) => x.pending?.kind === 'attackers', 20, false);
  const theirs = s.battlefield.filter((id) => s.objects[id].controller === 1);
  s = act(s, 1, { type: 'attack', attackers: attackers.map((i) => theirs[i]) });
  s = passUntil(s, (x) => x.pending?.kind === 'blockers', 20);
  const a = await decide(s, 0);
  if (a.type !== 'block') throw new Error(a.type);
  return a.blocks.map((x) => `${s.objects[x.blocker].def}>${s.objects[x.attacker].def}`).sort();
}

describe('attacking', () => {
  it('attacks when nothing can block', async () => expect((await attack({ mine: [C22, C33], theirs: [] })).all).toEqual([C22, C33]));
  it('stays home when blocks would only lose creatures', async () => {
    expect((await attack({ mine: [C22], theirs: [C33] })).all).toEqual([]);
    expect((await attack({ mine: [C22, C22, C22], theirs: [C33, C33, C33] })).all).toEqual([]);
    expect((await attack({ mine: [C22, C22, C22, C22, C22], theirs: [C33, C33, C33, C33, C33] })).all).toEqual([]);
  });
  it('sends in what gets through and keeps back what does not', async () => expect((await attack({ mine: [FLYER, C22], theirs: [C33] })).all).toEqual([FLYER]));
  it('attacks with everything for the win, through blockers', async () => {
    expect((await attack({ mine: [C22, C22, C22], theirs: [C33], life: [20, 4] })).all).toHaveLength(3);
    expect((await attack({ mine: [C22, C22, C22, C22, C22], theirs: [C44, C44, C44], life: [20, 4] })).all).toHaveLength(5);
  });
  it("doesn't leave itself open to a lethal attack back", async () => {
    expect((await attack({ mine: [C33], theirs: [C33, C33], tapped: [0, 1], life: [4, 20] })).all).toEqual([]);
  });
  it('races when it wins the race', async () => {
    expect((await attack({ mine: [BIG_FLYER], theirs: [C22], life: [20, 12] })).all).toEqual([BIG_FLYER]);
  });
});

describe('the monarch and the initiative', () => {
  for (const what of ['monarch', 'initiative'] as const) {
    it(`loses a small creature to take the ${what}`, async () => {
      const a = await attack({ mine: [C22, C22], theirs: [C33], setup: (s) => { s[what] = 1; } });
      expect(a.all).toEqual([C22, C22]);
    });
    it(`doesn't throw creatures away when every one can be blocked (${what})`, async () => {
      expect((await attack({ mine: [C22, C22], theirs: [C33, C33, C33], setup: (s) => { s[what] = 1; } })).all).toEqual([]);
    });
    it(`chump blocks to keep the ${what}`, async () => {
      expect(await block({ mine: [C11, C44], theirs: [FLYER, C33], setup: (s) => { s[what] = 0; } }, [1])).not.toEqual([]);
      expect(await block({ mine: [C11], theirs: [C33], setup: (s) => { s[what] = 0; } }, [0])).toEqual([`${C11}>${C33}`]);
    });
  }
});

describe('planeswalkers', () => {
  it('loses a small creature to kill one', async () => {
    const a = await attack({ mine: [C22, C22], theirs: [C33, OKO], loyalty: 2 });
    expect(a.walker).toEqual([C22, C22]);
  });
  it('sends just enough at it and the rest at the player', async () => {
    const a = await attack({ mine: [C22, C33, C44], theirs: [OKO], loyalty: 3 });
    expect(a.all).toEqual([C22, C33, C44].sort());
    expect(a.walker).toEqual([C33]);
  });
  it('ignores it when the player can be killed instead', async () => {
    const a = await attack({ mine: [C33, C33], theirs: [OKO], loyalty: 3, life: [20, 6] });
    expect(a.walker).toEqual([]);
    expect(a.all).toHaveLength(2);
  });
});

describe('blocking', () => {
  it('chump blocks rather than die', async () => {
    expect(await block({ mine: [C11], theirs: [C44], life: [4, 20] }, [0])).toEqual([`${C11}>${C44}`]);
    expect(await block({ mine: [C11, C11, C11], theirs: [C44, C44, C44], life: [4, 20] }, [0, 1, 2])).toHaveLength(3);
  });
  it('chumps with no more than it takes, and the least valuable', async () => {
    expect(await block({ mine: [C11, C22], theirs: [C44], life: [4, 20] }, [0])).toEqual([`${C11}>${C44}`]);
  });
  it("doesn't chump at a healthy life total", async () => expect(await block({ mine: [C11], theirs: [C44] }, [0])).toEqual([]));
  it('makes the free blocks', async () => {
    expect(await block({ mine: [C33, C33, C33], theirs: [C22, C22, C22] }, [0, 1, 2])).toHaveLength(3);
  });
  it('double blocks to kill something big', async () => {
    expect(await block({ mine: [C33, C33], theirs: [C44] }, [0])).toEqual([`${C33}>${C44}`, `${C33}>${C44}`]);
  });
  it('mixes good blocks and chumps to survive', async () => {
    const b = await block({ mine: [C11, C44, C11], theirs: [C44, C33, BIG_FLYER, C44], life: [8, 20] }, [0, 1, 2, 3]);
    expect(b).toHaveLength(3); // 17 coming, the 6 in the air can't be stopped: every one on the ground must be
  });
});
