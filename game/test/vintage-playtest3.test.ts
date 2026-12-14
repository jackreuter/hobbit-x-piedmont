// Vintage cube play-test round: Batroc's multikicker, Scarlett's face-down card, Chrome Mox's imprint,
// Worldspine Wurm from anywhere, and choosing what an escape exiles.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { buildCandidates, buildNeed, finishBuild, menuFor } from '../src/client/logic';
import { apply } from '../src/engine/engine';
import { discard } from '../src/engine/effects';
import { mill } from '../src/cards/lib';
import { getDef } from '../src/engine/registry';
import { redact } from '../src/engine/view';
import type { Question } from '../src/engine/types';
import { cast, count, defaultAnswer, inZone, on, player, pt, settle } from './cardkit';
import { act, fails, passBoth, passUntil, scenario } from './helpers';

const [BATROC, SCARLETT, MOX, WURM, BREACH, MYCOSPAWN, EMRAKUL] = ['msc-49', 'clu-4', 'mrd-152', 'rtr-140', 'thb-161', 'mh3-170', 'roe-4'];
const [BEAR, BOLT, COUNTERSPELL] = ['hob-133', 'lea-161', 'lea-54'];
const [ISLAND, MOUNTAIN, FOREST, SOL_RING] = ['basic-island', 'basic-mountain', 'basic-forest', 'lea-269'];

describe('vintage play-test round 3', () => {
  it('Batroc is multikicked as he is cast: counters, and damage to up to that many targets', () => {
    let s = scenario({ p0: { battlefield: Array(7).fill(MOUNTAIN), hand: [BATROC] }, p1: { battlefield: [BEAR] } });
    const item = menuFor(s, 0, s.players[0].hand[0]).find((m) => m.amounts?.fields.some((f) => f.key === 'kicked'));
    expect(item).toBeDefined();
    const base = getDef(BATROC).power!;
    s = act(s, 0, finishBuild(item!.amounts!.make({ kicked: 2 }).build!));
    let asked: Question | undefined;
    s = settle(s, [(q: Question) => { asked = q; return q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'player' && t.id === 1)] : defaultAnswer(q); }]);
    expect(asked).toMatchObject({ kind: 'targets', max: 2 });
    expect(pt(s, on(s, 0, BATROC))[0]).toBe(base + 2);
    expect(s.players[1].life).toBe(20 - base - 2);
  });
  it('Batroc unkicked asks for nothing', () => {
    const s = settle(cast(scenario({ p0: { battlefield: Array(7).fill(MOUNTAIN), hand: [BATROC] } }), 0, BATROC), [() => { throw new Error('asked'); }]);
    expect(count(s, 0, BATROC)).toBe(1);
  });
  it('Sowing Mycospawn exiles a land only when kicked', () => {
    const start = () => scenario({ p0: { battlefield: [...Array(7).fill(FOREST), SOL_RING], hand: [MYCOSPAWN] }, p1: { battlefield: [ISLAND] } });
    const island = (q: Question) => (q.kind === 'targets' ? [q.options.length - 1] : defaultAnswer(q));
    expect(count(settle(cast(start(), 0, MYCOSPAWN), Array(4).fill(island)), 1, ISLAND)).toBe(1);
    expect(count(settle(cast(start(), 0, MYCOSPAWN, { kicked: 1 }), Array(4).fill(island)), 1, ISLAND)).toBe(0);
  });
  it("only Scarlett's controller sees the card she exiles, and can play it", () => {
    let s = scenario({ p0: { battlefield: [SCARLETT, MOUNTAIN], library: [BOLT, BEAR, BEAR] }, active: 1 });
    s = settle(passUntil(s, (x) => x.active === 0 && x.step === 'upkeep', 200, true));
    const id = s.players[0].exile[0];
    expect(s.objects[id].def).toBe(BOLT);
    expect(redact(s, 0).objects[id].def).toBe(BOLT);
    expect(redact(s, 1).objects[id].def).toBe('token-manifest');
    expect(JSON.stringify(redact(s, 1))).not.toContain(getDef(BOLT).name);
    s = settle(act(s, 0, { type: 'cast', card: id, targets: [[player(1)]] }));
    expect(s.players[1].life).toBe(17);
  });
  it('Chrome Mox remembers which card it exiled', () => {
    const s = settle(cast(scenario({ p0: { hand: [MOX, BOLT] } }), 0, MOX), [(q: Question) => (q.kind === 'objects' ? q.options : defaultAnswer(q))]);
    expect(s.objects[on(s, 0, MOX)].memory).toMatchObject({ imprint: BOLT, under: s.players[0].exile[0] });
  });
  it('Worldspine Wurm shuffles itself in when discarded, milled or countered', () => {
    const home = (s: ReturnType<typeof scenario>) => [inZone(s, 0, 'graveyard', WURM), inZone(s, 0, 'library', WURM), count(s, 0, 'token-wurm-trample')];
    const a = scenario({ p0: { hand: [WURM] } });
    discard(a, a.players[0].hand[0]);
    expect(home(settle(passBoth(a)))).toEqual([false, true, 0]);
    const b = scenario({ p0: { library: [WURM, BEAR, BEAR] } });
    mill(b, 0, 1);
    expect(home(settle(passBoth(b)))).toEqual([false, true, 0]);
    let c = scenario({ p0: { battlefield: Array(11).fill(FOREST), hand: [WURM] }, p1: { battlefield: [ISLAND, ISLAND], hand: [COUNTERSPELL] } });
    c = act(cast(c, 0, WURM), 0, { type: 'pass' });
    c = settle(cast(c, 1, COUNTERSPELL, { targets: [[{ kind: 'object', id: c.stack[0].kind === 'spell' ? c.stack[0].obj : 0 }]] }));
    expect(home(c)).toEqual([false, true, 0]);
  });
  it('Emrakul discarded shuffles the graveyard in', () => {
    const s = scenario({ p0: { hand: [EMRAKUL], graveyard: [BEAR] } });
    discard(s, s.players[0].hand[0]);
    expect(settle(passBoth(s)).players[0].graveyard).toHaveLength(0);
  });
  it('escape exiles the cards you choose', () => {
    const s = scenario({ p0: { battlefield: [BREACH, MOUNTAIN], graveyard: [BOLT, BEAR, ISLAND, ISLAND, FOREST, MOUNTAIN] } });
    const [bolt, bear, ...rest] = s.players[0].graveyard;
    const b = menuFor(s, 0, bolt).find((m) => m.build?.escape)!.build!;
    expect([b.escape, buildNeed(b)]).toEqual([3, 'escape']);
    expect(buildCandidates(s, 0, b).map((t) => t.id)).toEqual([bear, ...rest]);
    const picks = rest.slice(1);
    const a = finishBuild({ ...b, escapeExile: picks, targets: [[player(1)]] });
    const t = settle(act(s, 0, a));
    expect(t.players[0].exile).toHaveLength(3);
    expect(t.players[0].graveyard.slice(0, 2)).toEqual([bear, rest[0]]);
    expect(t.players[1].life).toBe(17);
    expect(fails(s, 0, { ...a, escapeExile: [bolt, bear, rest[0]] } as typeof a)).toMatch(/choose 3/);
    expect(fails(s, 0, { ...a, escapeExile: [bear, bear, rest[0]] } as typeof a)).toMatch(/choose 3/);
    expect(apply(s, 0, { ...a, escapeExile: undefined } as typeof a).error).toBeUndefined();
  });
});
