// Vintage cube cards, batch 2.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { activate, cast, count, defaultAnswer, inZone, on, pt, settle, tgt, player } from './cardkit';
import type { Question } from '../src/engine/types';

const firstObject = (q: Question) => q.kind === 'objects' && q.options.length ? [q.options[0]] : defaultAnswer(q);
import { scenario } from './helpers';

const BEAR = 'hob-133';
const [ISLAND, SWAMP, FOREST] = ['basic-island', 'basic-swamp', 'basic-forest'];

describe('vintage batch 2', () => {
  it('Deep-Cavern Bat holds a card until it leaves', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, SWAMP], hand: ['lci-102'] }, p1: { hand: [BEAR, 'basic-plains'] } });
    s = settle(cast(s, 0, 'lci-102'), Array(4).fill(firstObject));
    expect(inZone(s, 1, 'exile', BEAR)).toBe(true);
    expect(s.players[1].hand).toHaveLength(1);
  });
  it('Flash puts a creature in and sacrifices it when unpaid', () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND], hand: ['mir-66', BEAR] } });
    s = settle(cast(s, 0, 'mir-66'), Array(4).fill(firstObject));
    expect(inZone(s, 0, 'graveyard', BEAR)).toBe(true);
  });
  it('Malevolent Rumble keeps a permanent and makes a Spawn', () => {
    let s = scenario({ p0: { battlefield: [FOREST, FOREST], hand: ['mh3-161'], library: [BEAR, 'lea-161', 'lea-161', 'lea-161', 'lea-161'] } });
    s = settle(cast(s, 0, 'mh3-161'));
    expect(count(s, 0, 'token-eldrazi-spawn')).toBe(1);
    expect(s.players[0].graveyard.length).toBeGreaterThanOrEqual(3);
  });
  it('Grindstone mills two', () => {
    let s = scenario({ p0: { battlefield: ['tmp-290', 'basic-island', 'basic-island', 'basic-island'] }, p1: { library: [BEAR, ISLAND, ISLAND] } });
    s.objects[on(s, 0, 'tmp-290')].controlSince = 0;
    s = settle(activate(s, 0, 'tmp-290', 0, { targets: [[player(1)]] }));
    expect(s.players[1].graveyard).toHaveLength(2);
  });
  it('Coalition Relic stores charge for the next main phase', () => {
    let s = scenario({ p0: { battlefield: ['fut-161'] } });
    s = settle(activate(s, 0, 'fut-161', 1));
    expect(s.objects[on(s, 0, 'fut-161')].counters.charge).toBe(1);
  });
  it('Time Spiral refills both hands and exiles itself', () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND, ISLAND, ISLAND, ISLAND], hand: ['usg-103'] } });
    s = settle(cast(s, 0, 'usg-103'));
    expect(s.players[0].hand).toHaveLength(7);
    expect(s.players[1].hand).toHaveLength(7);
    expect(inZone(s, 0, 'exile', 'usg-103')).toBe(true);
  });
  it('Pest Infestation makes two Pests per X', () => {
    let s = scenario({ p0: { battlefield: [FOREST, FOREST, FOREST, FOREST], hand: ['c21-65'] } });
    s = settle(cast(s, 0, 'c21-65', { x: 1, targets: [[]] } as never));
    expect(count(s, 0, 'token-pest-2')).toBe(2);
  });
  it('Alpha Deathclaw destroys a permanent on entry', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, SWAMP, SWAMP, FOREST, FOREST, FOREST] , hand: ['pip-619'] }, p1: { battlefield: [BEAR] } });
    const bear = on(s, 1, BEAR);
    s = settle(cast(s, 0, 'pip-619'), [(q: { kind: string; options: unknown[] }) => q.kind === 'targets' ? [q.options.findIndex((t) => (t as { id?: number }).id === bear)] : 0]);
    expect(count(s, 1, BEAR)).toBe(0);
    void pt; void tgt;
  });
});
