// After blocks are declared, before damage: a player who could act there stops, whatever their phase stops.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { DEFAULT_STOPS, shouldAutoPass } from '../src/client/logic';
import type { GameState, ObjId } from '../src/engine/types';
import { act, passUntil, scenario } from './helpers';

const find = (s: GameState, def: string): ObjId => s.battlefield.find((id) => s.objects[id].def === def)!;

/** Player 0 attacks with a bear; player 1 blocks it with a Servo. Returns the state right after the blocks. */
function blocked(p1Battlefield: string[]): GameState {
  let s = scenario({ p0: { battlefield: ['hob-133'] }, p1: { battlefield: ['token-servo', ...p1Battlefield] } });
  s = passUntil(s, (x) => x.pending?.kind === 'attackers');
  s = act(s, 0, { type: 'attack', attackers: [find(s, 'hob-133')] } as never);
  s = passUntil(s, (x) => x.pending?.kind === 'blockers');
  s = act(s, 1, { type: 'block', blocks: [{ blocker: find(s, 'token-servo'), attacker: find(s, 'hob-133') }] } as never);
  return passUntil(s, (x) => x.pending?.kind === 'priority' && x.pending.player === 1);
}

describe('priority after blockers, before damage', () => {
  it('stops for the defender who can sacrifice the blocking Servo to Retrofitter Foundry', () => {
    const s = blocked(['c18-57', 'basic-island']);
    expect(s.step).toBe('declareBlockers');
    expect(s.combat?.blocks.length).toBe(1);
    expect(shouldAutoPass(s, 1, DEFAULT_STOPS, null)).toBe(false);
  });

  it('passes through for a player with nothing to do there', () => {
    const s = blocked(['basic-island']);
    expect(s.step).toBe('declareBlockers');
    expect(shouldAutoPass(s, 1, DEFAULT_STOPS, null)).toBe(true);
  });
});
