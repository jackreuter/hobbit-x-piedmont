// More vintage cube creatures.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { canBlock } from '../src/engine/engine';
import { activate, cast, count, on, pt, settle, tgt } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const BEAR = 'hob-133';
const [PLAINS, SWAMP, MOUNTAIN] = ['basic-plains', 'basic-swamp', 'basic-mountain'];

describe('vintage creatures, part 2', () => {
  it("Questing Beast can't be blocked by small creatures", () => {
    const s = scenario({ p0: { battlefield: ['eld-171'] }, p1: { battlefield: ['lea-232', BEAR] } });
    const beast = s.objects[on(s, 0, 'eld-171')];
    const bear = s.objects[on(s, 1, BEAR)];
    expect(canBlock(s, bear, beast)).toBe(pt(s, bear.id)[0] > 2);
  });
  it('Adeline brings a Human into each attack', () => {
    let s = scenario({ p0: { battlefield: ['mid-1'] } });
    s = act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: [on(s, 0, 'mid-1')] });
    s = settle(s);
    const human = on(s, 0, 'token-human');
    expect(s.combat?.attackers).toContain(human);
    expect(pt(s, on(s, 0, 'mid-1'))[0]).toBe(2);
  });
  it('Bloodtithe Harvester makes Blood and shrinks a creature', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, MOUNTAIN], hand: ['vow-232'] }, p1: { battlefield: [BEAR] } });
    s = settle(cast(s, 0, 'vow-232'));
    expect(count(s, 0, 'token-blood')).toBe(1);
    s.objects[on(s, 0, 'vow-232')].controlSince = 0;
    const bear = on(s, 1, BEAR);
    const [p, t] = pt(s, bear);
    s = settle(activate(s, 0, 'vow-232', 0, { targets: [[tgt(bear)]] }));
    if (t > 2) expect(pt(s, bear)).toEqual([p - 2, t - 2]);
    else expect(count(s, 1, BEAR)).toBe(0);
  });
  it('Sedgemoor Witch makes a Pest for each instant or sorcery', () => {
    let s = scenario({ p0: { battlefield: ['stx-306', SWAMP], hand: ['lea-98'] } });
    s = settle(cast(s, 0, 'lea-98'));
    expect(count(s, 0, 'token-pest')).toBe(1);
  });
  it("Dragon's Rage Channeler surveils on noncreature spells", () => {
    let s = scenario({ p0: { battlefield: ['mh2-121', SWAMP], hand: ['lea-98'] } });
    s = settle(cast(s, 0, 'lea-98'), [(q: { kind: string; options: unknown[] }) => q.options.slice(0, 1)]);
    expect(s.players[0].graveyard.length).toBe(2);
  });
});
void PLAINS;

describe('vintage levelers', () => {
  it('Figure of Destiny grows stage by stage', () => {
    let s = scenario({ p0: { battlefield: ['eve-139', ...Array(10).fill('basic-mountain')] } });
    const fig = on(s, 0, 'eve-139');
    s = settle(activate(s, 0, 'eve-139', 1));
    expect(pt(s, fig)).toEqual([1, 1]); // not a Spirit yet
    s = settle(activate(s, 0, 'eve-139', 0));
    expect(pt(s, fig)).toEqual([2, 2]);
    s = settle(activate(s, 0, 'eve-139', 1));
    expect(pt(s, fig)).toEqual([4, 4]);
  });
  it('Hexdrinker becomes 4/4 at level 3', () => {
    let s = scenario({ p0: { battlefield: ['mh1-168', PLAINS, PLAINS, PLAINS] } });
    for (let i = 0; i < 3; i++) s = settle(activate(s, 0, 'mh1-168', 0));
    expect(pt(s, on(s, 0, 'mh1-168'))).toEqual([4, 4]);
  });
});
