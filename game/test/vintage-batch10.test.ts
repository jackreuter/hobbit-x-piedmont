// Vintage cube cards, batch 10: the last manual cards.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { apply } from '../src/engine/engine';
import { tap } from '../src/engine/effects';
import { chars } from '../src/engine/state';
import type { Question } from '../src/engine/types';
import { activate, cast, defaultAnswer, inZone, on, settle, tgt } from './cardkit';
import { scenario } from './helpers';

const [BEAR, ORB, SKYDIVER, SOL_RING, JITTE, NOG] = ['hob-133', '30a-528', 'otc-118', 'lea-269', 'bok-163', 'trk-249'];
const ISLAND = 'basic-island';
/** Answer a targets question with the option that is object `id`. */
const pick = (id: number) => (q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'object' && t.id === id)] : defaultAnswer(q));

describe('vintage batch 10', () => {
  it('Chaos Orb (house errata) destroys target permanent, then itself', () => {
    let s = scenario({ p0: { battlefield: [ORB, ISLAND] }, p1: { battlefield: [BEAR] } });
    const bear = on(s, 1, BEAR);
    s = settle(activate(s, 0, ORB, 0, { targets: [[tgt(bear)]] }));
    expect(inZone(s, 1, 'graveyard', BEAR)).toBe(true);
    expect(inZone(s, 0, 'graveyard', ORB)).toBe(true);
  });

  it('Thieving Skydiver kicked with X = 2 steals an artifact with mana value 2 or less and attaches Equipment', () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND, ISLAND], hand: [SKYDIVER] }, p1: { battlefield: [JITTE] } });
    const jitte = on(s, 1, JITTE);
    s = settle(cast(s, 0, SKYDIVER, { kicked: 2 }), [pick(jitte)]);
    expect(s.objects[jitte].controller).toBe(0);
    expect(s.objects[jitte].attachedTo).toBe(on(s, 0, SKYDIVER));
  });

  it("Thieving Skydiver can't take an artifact whose mana value is above X", () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND, ISLAND], hand: [SKYDIVER] }, p1: { battlefield: [JITTE, SOL_RING] } });
    const jitte = on(s, 1, JITTE), ring = on(s, 1, SOL_RING);
    const seen: number[][] = [];
    s = settle(cast(s, 0, SKYDIVER, { kicked: 1 }), [(q: Question) => {
      if (q.kind === 'targets') seen.push(q.options.flatMap((t) => (t.kind === 'object' ? [t.id] : [])));
      return pick(ring)(q);
    }]);
    expect(seen[0]).toContain(ring);
    expect(seen[0]).not.toContain(jitte);
    expect(s.objects[ring].controller).toBe(0);
    expect(s.objects[jitte].controller).toBe(1);
  });

  it("Thieving Skydiver unkicked doesn't trigger", () => {
    let s = scenario({ p0: { battlefield: [ISLAND, ISLAND], hand: [SKYDIVER] }, p1: { battlefield: [SOL_RING] } });
    s = settle(cast(s, 0, SKYDIVER));
    expect(on(s, 0, SKYDIVER)).toBeDefined();
    expect(s.objects[on(s, 1, SOL_RING)].controller).toBe(1);
  });

  it('Nog becomes a 3/4 Ferengi Scout for {1}, and surveils 2 when he becomes tapped', () => {
    let s = scenario({ p0: { battlefield: [NOG, ISLAND], library: [BEAR, BEAR, BEAR] } });
    const nog = on(s, 0, NOG);
    s = settle(activate(s, 0, NOG, 0));
    const ch = chars(s, s.objects[nog]);
    expect([ch.power, ch.toughness]).toEqual([3, 4]);
    expect(ch.subtypes).toEqual(['Ferengi', 'Scout']);
    tap(s, nog);
    let surveilled = false;
    s = settle(s, [(q: Question) => { if (q.kind === 'objects' && /surveil/i.test(q.prompt)) surveilled = true; return defaultAnswer(q); }]);
    expect(surveilled).toBe(true);
  });

  it("Nog's {3} does nothing while he's still a Rogue", () => {
    let s = scenario({ p0: { battlefield: [NOG, ISLAND, ISLAND, ISLAND] } });
    const nog = on(s, 0, NOG);
    s = settle(activate(s, 0, NOG, 1));
    expect(chars(s, s.objects[nog]).subtypes).toEqual(['Ferengi', 'Rogue']);
    expect(chars(s, s.objects[nog]).power).toBe(2);
  });

  it('Nog as an Officer plays lands from the graveyard and an extra land each turn', () => {
    let s = scenario({ p0: { battlefield: [NOG, ISLAND, ISLAND, ISLAND, ISLAND], hand: [ISLAND], graveyard: [ISLAND] } });
    const nog = on(s, 0, NOG);
    s = settle(activate(s, 0, NOG, 0));
    s = settle(activate(s, 0, NOG, 1));
    expect(chars(s, s.objects[nog]).subtypes).toEqual(['Ferengi', 'Officer']);
    expect(chars(s, s.objects[nog]).power).toBe(3);
    let r = apply(s, 0, { type: 'playLand', card: s.players[0].graveyard[0] });
    expect(r.error).toBeUndefined();
    s = settle(r.state!);
    r = apply(s, 0, { type: 'playLand', card: s.players[0].hand[0] });
    expect(r.error).toBeUndefined();
    expect(r.state!.battlefield.filter((id) => r.state!.objects[id].def === ISLAND)).toHaveLength(6);
  });
});
