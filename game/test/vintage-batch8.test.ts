// Vintage cube cards, batch 8.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { apply, canBlock } from '../src/engine/engine';
import { dealDamage, discard } from '../src/engine/effects';
import { moveObject, snapshot } from '../src/engine/state';
import { activate, cast, count, defaultAnswer, inZone, on, settle, tgt } from './cardkit';
import type { Question } from '../src/engine/types';

const firstObject = (q: Question) => (q.kind === 'objects' && q.options.length ? [q.options[0]] : defaultAnswer(q));
import { passUntil, scenario } from './helpers';

const BEAR = 'hob-133';
const [ISLAND, SWAMP, MOUNTAIN, FOREST] = ['basic-island', 'basic-swamp', 'basic-mountain', 'basic-forest'];

describe('vintage batch 8', () => {
  it('Life // Death: Death returns a creature and costs life', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, SWAMP], hand: ['apc-130'], graveyard: [BEAR] } });
    s = settle(cast(s, 0, 'apc-130', { alt: 'Death', targets: [[tgt(s.players[0].graveyard[0])]] }));
    expect(count(s, 0, BEAR)).toBe(1);
    expect(s.players[0].life).toBe(16);
  });
  it('Life // Death: Life animates your lands', () => {
    let s = scenario({ p0: { battlefield: [FOREST, FOREST], hand: ['apc-130'] } });
    s = settle(cast(s, 0, 'apc-130'));
    const land = on(s, 0, FOREST);
    expect(canBlock(s, s.objects[land], s.objects[land])).toBeDefined();
    expect(s.effects.some((e) => e.kind === 'basept' && e.objs.includes(land))).toBe(true);
  });
  it('infect gives poison counters, and ten poison loses the game', () => {
    let s = scenario({ p0: { battlefield: ['mbs-99'] } });
    const b = s.objects[on(s, 0, 'mbs-99')];
    dealDamage(s, snapshot(s, b), { kind: 'player', id: 1 }, 11);
    expect(s.players[1].poison).toBe(11);
    expect(s.players[1].life).toBe(20);
    const r = apply(s, 0, { type: 'pass' } as never);
    expect(r.state?.over).toBe(true);
  });
  it('Dauthi Voidwalker exiles cards going to an opponent\'s graveyard', () => {
    const s = scenario({ p0: { battlefield: ['mh2-397'] }, p1: { hand: [BEAR] } });
    discard(s, s.players[1].hand[0]);
    expect(inZone(s, 1, 'exile', BEAR)).toBe(true);
    expect(s.objects[s.players[1].exile[0]].counters.void).toBe(1);
  });
  it('Carnivorous Cultivator enters prepared and can cast Enroot once', () => {
    let s = scenario({ p0: { battlefield: [FOREST, FOREST, FOREST, FOREST], hand: ['fra-100'], library: [ISLAND, BEAR] } });
    s = settle(cast(s, 0, 'fra-100'));
    s = settle(activate(s, 0, 'fra-100', 0), [firstObject]);
    expect(inZone(s, 0, 'graveyard', ISLAND)).toBe(true);
    expect(apply(s, 0, { type: 'activate', source: on(s, 0, 'fra-100'), ability: 0 }).error).toBeTruthy();
  });
  it('Embereth Shieldbreaker\'s adventure destroys an artifact', () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN], hand: ['eld-122'] }, p1: { battlefield: ['lea-269'] } });
    s = settle(cast(s, 0, 'eld-122', { adventure: true, targets: [[tgt(on(s, 1, 'lea-269'))]] }));
    expect(count(s, 1, 'lea-269')).toBe(0);
    expect(inZone(s, 0, 'exile', 'eld-122')).toBe(true);
  });
  it('Abhorrent Oculus exiles six cards to cast', () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND], hand: ['pdsk-42p'], graveyard: [BEAR, BEAR, BEAR, BEAR, BEAR, BEAR] } });
    s = settle(cast(s, 0, 'pdsk-42p', { sacrifice: [...s.players[0].graveyard] }));
    expect(s.players[0].exile).toHaveLength(6);
    expect(on(s, 0, 'pdsk-42p')).toBeDefined();
    void moveObject; void passUntil;
  });
});
