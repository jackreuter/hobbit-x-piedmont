// A player's view has no objects for the opponent's hand: code the client runs on it must not trip over them.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { activatedOf } from '../src/engine/abilities';
import { redact } from '../src/engine/view';
import { shouldAutoPass, DEFAULT_STOPS, playableCards } from '../src/client/logic';
import { scenario } from './helpers';

describe('views with a hidden hand', () => {
  it("an opponent's artifact's abilities can be listed without seeing their hand (improvise check)", () => {
    const s = scenario({ p1: { battlefield: ['lea-269'], hand: ['lea-232', 'hob-133'] } });
    const view = redact(s, 0);
    const sol = view.battlefield.find((id) => view.objects[id].def === 'lea-269')!;
    expect(() => activatedOf(view, view.objects[sol])).not.toThrow();
  });
  it('auto-pass and playable cards work on a redacted view', () => {
    const s = scenario({ p0: { hand: ['hob-133'] }, p1: { battlefield: ['lea-269'], hand: ['lea-232'] } });
    const view = redact(s, 0);
    expect(() => shouldAutoPass(view, 0, DEFAULT_STOPS, null)).not.toThrow();
    expect(() => playableCards(view, 0)).not.toThrow();
  });
});
