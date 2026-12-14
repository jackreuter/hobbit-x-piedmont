// Modal double-faced cards (play or cast the back face) and spell copies offered as a spell resolves.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { menuFor } from '../src/client/logic';
import { apply } from '../src/engine/engine';
import { chars } from '../src/engine/state';
import type { Question } from '../src/engine/types';
import { activate, cast, defaultAnswer, inZone, on, player, settle, tgt } from './cardkit';
import { act, passUntil, scenario } from './helpers';

const [WITCH, STUPOR, JENNIFER, BOLT, ORB, BEAR, CHAIN, SMOG] = ['mh3-239', 'mh3-241', 'msh-18', 'lea-161', '30a-528', 'hob-133', 'leg-137', 'ons-132'];
const [PLAINS, FOREST, MOUNTAIN, SWAMP] = ['basic-plains', 'basic-forest', 'basic-mountain', 'basic-swamp'];
const yes = (q: Question) => (q.kind === 'yesno' ? true : defaultAnswer(q));
const no = (q: Question) => (q.kind === 'yesno' ? false : defaultAnswer(q));

describe('modal double-faced cards', () => {
  it('Witch Enchanter can be played as Witch-Blessed Meadow (pay 3 life or it enters tapped)', () => {
    let s = scenario({ p0: { hand: [WITCH] } });
    const card = s.players[0].hand[0];
    expect(menuFor(s, 0, card).some((m) => m.label === 'Play Witch-Blessed Meadow')).toBe(true);
    s = settle(act(s, 0, { type: 'playLand', card, back: true }), [yes]);
    const land = s.battlefield.find((id) => s.objects[id].def === 'mh3-239b')!;
    expect(land).toBeDefined();
    expect(s.objects[land].tapped).toBe(false);
    expect(s.players[0].life).toBe(17);
    s = activate(s, 0, 'mh3-239b', 0);
    expect(s.players[0].manaPool.W).toBe(1);
  });

  it('Sink into Stupor played as Soporific Springs without paying life enters tapped', () => {
    let s = scenario({ p0: { hand: [STUPOR] } });
    s = settle(act(s, 0, { type: 'playLand', card: s.players[0].hand[0], back: true }), [no]);
    const land = s.battlefield.find((id) => s.objects[id].def === 'mh3-241b')!;
    expect(s.objects[land].tapped).toBe(true);
    expect(s.players[0].life).toBe(20);
  });

  it('a back face reverts to the front when it leaves the battlefield', () => {
    let s = scenario({ p0: { hand: [WITCH], battlefield: [ORB, MOUNTAIN] } });
    s = settle(act(s, 0, { type: 'playLand', card: s.players[0].hand[0], back: true }), [no]);
    s = settle(activate(s, 0, ORB, 0, { targets: [[tgt(s.battlefield.find((id) => s.objects[id].def === 'mh3-239b')!)]] }));
    expect(inZone(s, 0, 'graveyard', WITCH)).toBe(true);
  });

  it('Jennifer Walters can be cast as The Sensational She-Hulk (mana value 6, reach and trample)', () => {
    let s = scenario({ p0: { battlefield: [FOREST, PLAINS, PLAINS, PLAINS, PLAINS, PLAINS], hand: [JENNIFER] } });
    expect(apply(s, 0, { type: 'cast', card: s.players[0].hand[0], back: true }).error).toBeUndefined();
    s = settle(cast(s, 0, JENNIFER, { back: true }));
    const hulk = s.battlefield.find((id) => s.objects[id].def === 'msh-18b')!;
    const ch = chars(s, s.objects[hulk]);
    expect([ch.power, ch.toughness, ch.manaValue, ch.keywords.has('reach'), ch.keywords.has('trample')]).toEqual([6, 6, 6, true, true]);
  });

  it('Jennifer Walters transforms for {3}{G}{W}{W}', () => {
    let s = scenario({ p0: { battlefield: [JENNIFER, FOREST, PLAINS, PLAINS, PLAINS, PLAINS, PLAINS] } });
    const jen = on(s, 0, JENNIFER);
    s = settle(activate(s, 0, JENNIFER, 0));
    expect(s.objects[jen].def).toBe('msh-18b');
  });

  it('The Sensational She-Hulk: when a creature you control is dealt damage, deal that much to any target, once each turn', () => {
    let s = scenario({ p0: { battlefield: [JENNIFER, BEAR, MOUNTAIN, MOUNTAIN], hand: [BOLT, BOLT] } });
    s.objects[on(s, 0, JENNIFER)].def = 'msh-18b';
    const bear = on(s, 0, BEAR);
    const answer = (q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'player' && t.id === 1)] : yes(q));
    s = settle(cast(s, 0, BOLT, { targets: [[tgt(bear)]] }), [answer, answer, answer]);
    expect(s.players[1].life).toBe(17);
    s = settle(cast(s, 0, BOLT, { targets: [[tgt(bear)]] }), [answer, answer, answer]);
    expect(s.players[1].life).toBe(17); // only once each turn
  });
});

describe('copies offered as a spell resolves', () => {
  it('Chain Lightning: the damaged player may pay {R}{R} to copy it back', () => {
    let s = scenario({ p0: { battlefield: [MOUNTAIN], hand: [CHAIN] }, p1: { battlefield: [MOUNTAIN, MOUNTAIN] } });
    s = settle(cast(s, 0, CHAIN, { targets: [[player(1)]] }), [yes, yes, (q: Question) => (q.kind === 'targets' ? [q.options.findIndex((t) => t.kind === 'player' && t.id === 0)] : defaultAnswer(q)), no]);
    expect(s.players[1].life).toBe(17);
    expect(s.players[0].life).toBe(17);
  });

  it('Chain of Smog: the discarding player may copy it', () => {
    let s = scenario({ p0: { battlefield: [SWAMP, SWAMP], hand: [SMOG, BEAR, BEAR] }, p1: { hand: [BOLT, BOLT] } });
    let copies = 0;
    s = settle(cast(s, 0, SMOG, { targets: [[player(1)]] }), Array(12).fill((q: Question) => {
      if (q.kind === 'option' && /Copy Chain of Smog/.test(q.prompt)) return copies++ === 0 ? 1 : 0;
      if (q.kind === 'yesno') return /new targets/.test(q.prompt);
      if (q.kind === 'targets') return [q.options.findIndex((t) => t.kind === 'player' && t.id === 0)];
      return defaultAnswer(q);
    }));
    expect(s.players[1].hand).toHaveLength(0);
    expect(s.players[0].hand).toHaveLength(0); // the copy made player 0 discard two
  });
});

describe('the Chain of Smog combo', () => {
  it('Witherbloom Apprentice + Chain of Smog on yourself: magecraft triggers for the cast and every copy', () => {
    let s = scenario({ p0: { battlefield: ['plst-stx-247', SWAMP, SWAMP], hand: [SMOG] } });
    let copies = 0;
    s = settle(cast(s, 0, SMOG, { targets: [[player(0)]] }), Array(40).fill((q: Question) => {
      if (q.kind === 'option' && /Copy Chain of Smog/.test(q.prompt)) return copies++ < 3 ? 1 : 0;
      if (q.kind === 'yesno') return false; // keep targeting yourself
      return defaultAnswer(q);
    }), 200);
    expect(copies).toBe(4); // asked after the spell and each of the three copies
    expect(s.players[1].life).toBe(16); // the cast and three copies
    expect(s.players[0].life).toBe(24);
  });
});

describe('incubate and saddle', () => {
  it('Sunfall incubates: an Incubator token with counters that transforms for {2} into a Phyrexian artifact creature', () => {
    let s = scenario({ p0: { battlefield: [...Array(5).fill(PLAINS), MOUNTAIN, MOUNTAIN], hand: ['mom-40'] }, p1: { battlefield: [BEAR, BEAR] } });
    s = settle(cast(s, 0, 'mom-40'));
    const inc = s.battlefield.find((id) => s.objects[id].def === 'token-incubator')!;
    expect(inc).toBeDefined();
    expect(chars(s, s.objects[inc]).types).toEqual(['Artifact']);
    expect(s.objects[inc].counters['+1/+1']).toBe(2);
    s = settle(activate(s, 0, 'token-incubator', 0));
    const ch = chars(s, s.objects[inc]);
    expect(s.objects[inc].def).toBe('token-incubator-phyrexian');
    expect([ch.power, ch.toughness, ch.types.includes('Creature')]).toEqual([2, 2, true]);
  });

  it('Caustic Bronco saddled: each opponent loses the life instead', () => {
    let s = scenario({ p0: { battlefield: ['otj-82', BEAR], library: ['lea-269', BEAR] } }); // Sol Ring on top: mana value 1
    const bronco = on(s, 0, 'otj-82');
    s = settle(act(s, 0, { type: 'activate', source: bronco, ability: 0, crew: [on(s, 0, BEAR)] }));
    s = passUntil(s, (x) => x.pending?.kind === 'attackers', 20);
    s = settle(act(s, 0, { type: 'attack', attackers: [bronco] }));
    expect(s.players[0].life).toBe(20);
    expect(s.players[1].life).toBe(19);
  });
});

describe('day and night', () => {
  it('Outland Liberator makes it day; a turn with no spells makes it night (it transforms); two spells make it day again', () => {
    let s = scenario({ p0: { battlefield: [FOREST, FOREST], hand: ['dbl-190'], library: Array(10).fill(BEAR) }, p1: { battlefield: [MOUNTAIN, MOUNTAIN], hand: [BOLT, BOLT], library: Array(10).fill(BEAR) } });
    s = settle(cast(s, 0, 'dbl-190'));
    expect(s.dayNight).toBe('day');
    const lib = on(s, 0, 'dbl-190');
    s = passUntil(s, (x) => x.active === 1 && x.step === 'main1', 60, true); // player 0 cast a spell: still day
    expect(s.dayNight).toBe('day');
    s = settle(cast(s, 1, BOLT, { targets: [[player(0)]] }));
    s = settle(cast(s, 1, BOLT, { targets: [[player(0)]] }));
    s = passUntil(s, (x) => x.active === 0 && x.step === 'main1', 60, true); // two spells: still day
    expect(s.dayNight).toBe('day');
    s = passUntil(s, (x) => x.active === 1 && x.step === 'main1', 60, true); // player 0 cast nothing
    expect(s.dayNight).toBe('night');
    expect(s.objects[lib].def).toBe('dbl-190b');
  });
});
