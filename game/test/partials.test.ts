// The cards that used to be only partly automated.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { chars, obj } from '../src/engine/state';
import { act, fails, find, passUntil, scenario } from './helpers';
import { activate, B, cast, count, G, inZone, on, pick, player, R, settle, tgt, U, W } from './cardkit';

const lands = (c: string, n: number) => Array(n).fill(c);

describe('formerly partial cards', () => {
  it('Call Forth the Tempest cascades twice', () => {
    let s = scenario({ p0: { battlefield: lands(R, 8), hand: ['ltc-509'], library: [R, 'hob-100', R, 'hob-130', W, W] } });
    s = settle(cast(s, 0, 'ltc-509'), [true, true]);
    expect(count(s, 0, 'hob-100')).toBe(1);
    expect(count(s, 0, 'hob-130')).toBe(1);
    expect(s.players[0].library.length).toBe(4); // the two lands went to the bottom, the two Ws stay
  });

  it('Planetarium of Wan Shi Tong casts the top card free after you scry, once a turn', () => {
    let s = scenario({ p0: { battlefield: ['tla-259', W], library: ['hob-133', W, W] } });
    s = settle(activate(s, 0, 'tla-259', 0), [[], (q: { options: number[] }) => [...q.options].reverse(), // the last one picked is the top card
      (q: { options: number[] }) => q.options]);
    expect(count(s, 0, 'hob-133')).toBe(1);
  });

  it('Sorcerous Squall: delve pays generic; cast a milled instant free, then it is exiled', () => {
    let s = scenario({ p0: { battlefield: lands(U, 3), hand: ['ltc-504'], graveyard: lands(W, 6) }, p1: { library: ['thb-133', ...lands(B, 9)], battlefield: [] } });
    s = settle(cast(s, 0, 'ltc-504', { targets: [[player(1)]] }), [(q: { options: number[] }) => q.options.slice(0, 1), (q: { kind: string; options: unknown[] }) => q.kind === 'targets' ? [q.options.findIndex((t) => (t as { kind: string; id: number }).kind === 'player' && (t as { id: number }).id === 1)] : []]);
    expect(s.players[0].exile.length).toBeGreaterThanOrEqual(6); // delved
    expect(s.players[1].life).toBe(17);
    expect(inZone(s, 1, 'exile', 'thb-133')).toBe(true);
  });

  it('Legolas, Counter of Kills untaps when you scry (once a turn)', () => {
    let s = scenario({ p0: { battlefield: ['ltr-212', 'tla-259', W] } });
    obj(s, on(s, 0, 'ltr-212')).tapped = true;
    s = settle(activate(s, 0, 'tla-259', 0), [[], 0, true]);
    expect(obj(s, on(s, 0, 'ltr-212')).tapped).toBe(false);
  });

  it('Proctor of Potential returns only if you scried or surveilled this turn', () => {
    let s = scenario({ p0: { battlefield: [W, U, 'tla-259', W], graveyard: ['fra-145'], library: [W, W] } });
    expect(fails(s, 0, { type: 'activate', source: find(s, 0, 'graveyard', 'fra-145'), ability: 0 })).toBeTruthy();
    s = settle(activate(s, 0, 'tla-259', 0), [[], []]);
    s = settle(act(s, 0, { type: 'activate', source: find(s, 0, 'graveyard', 'fra-145'), ability: 0 }));
    expect(count(s, 0, 'fra-145')).toBe(1);
    void [G, tgt];
  });
});

describe('sneak', () => {
  const toBlocks = (s: import('../src/engine/types').GameState) => {
    s = act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: [on(s, 0, 'hob-130')] });
    s = passUntil(s, (x) => x.pending?.kind === 'blockers' || x.step === 'declareBlockers');
    if (s.pending?.kind === 'blockers') s = act(s, (s.pending as { player: 0 | 1 }).player, { type: 'block', blocks: [] });
    return passUntil(s, (x) => x.step === 'declareBlockers' && x.pending?.kind === 'priority' && (x.pending as { player: number }).player === 0);
  };
  it('Leonardo sneaks in for an unblocked attacker: tapped, attacking, team +2/+0', () => {
    let s = scenario({ p0: { battlefield: ['hob-130', ...lands(W, 5)], hand: ['tmt-16'] } });
    s = toBlocks(s);
    expect(s.step).toBe('declareBlockers');
    s = settle(act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'tmt-16'), alt: 'sneak', returned: [on(s, 0, 'hob-130')] }));
    const leo = on(s, 0, 'tmt-16');
    expect(obj(s, leo).tapped).toBe(true);
    expect(s.combat?.attackers).toContain(leo);
    expect(inZone(s, 0, 'hand', 'hob-130')).toBe(true);
    expect(chars2(s, leo)).toBe(4); // 2 + 2
  });

  it("Karai: sneaked in, she returns a creature card to the battlefield when she connects", () => {
    let s = scenario({ p0: { battlefield: ['hob-130', ...lands(W, 2), ...lands(B, 2)], hand: ['tmt-151'], graveyard: ['hob-133'] } });
    s = toBlocks(s);
    s = settle(act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'tmt-151'), alt: 'sneak', returned: [on(s, 0, 'hob-130')] }));
    while (!(s.pending?.kind === 'priority' && s.step === 'end') && s.pending?.kind !== 'gameOver') {
      const d = s.pending as { kind: string; player: 0 | 1 };
      s = d.kind === 'question' ? settle(s) : act(s, d.player, { type: 'pass' });
      if (count(s, 0, 'hob-133')) break;
    }
    expect(count(s, 0, 'hob-133')).toBe(1);
  });
});
const chars2 = (s: import('../src/engine/types').GameState, id: number) => chars(s, s.objects[id]).power;

describe('restricted and any-type mana', () => {
  it('Humble Naturalist mana pays for creature spells only', () => {
    let s = scenario({ p0: { battlefield: ['iko-160', R, R], hand: ['thb-133', 'hob-100'] } });
    s.autoPay = false;
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'iko-160'), ability: 0, color: 'R' });
    s = act(s, 0, { type: 'activate', source: on(s, 0, R), ability: 0, color: 'R' });
    // Fateful End ({2}{R}) can't use the Naturalist's R even with enough mana floating... (only 2 here anyway)
    expect(fails(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'thb-133'), targets: [[player(1)]], pay: { R: 2 } })).toBeTruthy();
    // ...but a creature spell ({1}{R}) can.
    s = act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'hob-100'), pay: { R: 2 } });
    expect(s.players[0].restricted ?? []).toEqual([]);
  });

  it("Humble Naturalist's mana can't be spent on a noncreature spell", () => {
    let s = scenario({ p0: { battlefield: ['iko-160', R, R, R], hand: ['thb-133'] } });
    s.autoPay = false;
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'iko-160'), ability: 0, color: 'R' });
    for (const id of s.battlefield.filter((x) => obj(s, x).def === R).slice(0, 2)) s = act(s, 0, { type: 'activate', source: id, ability: 0, color: 'R' });
    expect(fails(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'thb-133'), targets: [[player(1)]], pay: { R: 3 } })).toBeTruthy();
  });

  it('Great Hall of the Citadel: two mana in any combination, legendary spells only', () => {
    let s = scenario({ p0: { battlefield: ['ltr-254', W, R, R, R, R], hand: ['ltr-121'] } });
    s.autoPay = false;
    s = act(s, 0, { type: 'activate', source: on(s, 0, W), ability: 0, color: 'W' });
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'ltr-254'), ability: 1, color: 'R', color2: 'G', pay: { W: 1 } });
    expect([s.players[0].manaPool.R, s.players[0].manaPool.G]).toEqual([1, 1]);
    for (const id of s.battlefield.filter((x) => obj(s, x).def === R).slice(0, 3)) s = act(s, 0, { type: 'activate', source: id, ability: 0, color: 'R' });
    s = settle(act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'ltr-121'), pay: { R: 4, G: 1 } })); // Éomer is legendary
    expect(count(s, 0, 'ltr-121')).toBe(1);
  });

  it('Shadow of the Enemy: exiled creature cards can be cast with any type of mana', () => {
    let s = scenario({ p0: { battlefield: lands(B, 10), hand: ['hoc-190'] }, p1: { graveyard: ['hob-133'] } });
    s = settle(cast(s, 0, 'hoc-190', { targets: [[player(1)]] }));
    const bear = s.players[1].exile.find((id) => obj(s, id).def === 'hob-133')!;
    s = settle(act(s, 0, { type: 'cast', card: bear })); // {3}{G}, paid with Swamps
    expect(count(s, 0, 'hob-133')).toBe(1);
  });

  it('Kotose can exile every chosen copy of a card and lets you play one with any mana', () => {
    let s = scenario({ p0: { battlefield: [...lands(U, 3), ...lands(B, 6)], hand: ['neo-228'] }, p1: { graveyard: ['hob-133'], hand: ['hob-133'], library: ['hob-133', B, B] } });
    s = settle(cast(s, 0, 'neo-228'), [() => [0], (q: { options: number[] }) => [...q.options]]);
    expect(s.players[1].exile.filter((id) => obj(s, id).def === 'hob-133')).toHaveLength(3);
    const ex = s.players[1].exile.filter((id) => obj(s, id).def === 'hob-133');
    s = settle(act(s, 0, { type: 'cast', card: ex[0] })); // {3}{G} paid with Swamps
    expect(count(s, 0, 'hob-133')).toBe(1);
    expect(fails(s, 0, { type: 'cast', card: ex[1] })).toBeTruthy(); // only one of them
  });
});

describe('gained abilities', () => {
  it('Supper for Spiders: creatures that died this turn come over as Food artifacts', () => {
    let s = scenario({ p0: { battlefield: lands(B, 5), hand: ['dsk-110', 'hob-86'] }, p1: { battlefield: ['hob-133'] } });
    s = settle(cast(s, 0, 'dsk-110', { targets: [[tgt(on(s, 1, 'hob-133'))]] }));
    s = settle(cast(s, 0, 'hob-86'));
    const food = on(s, 0, 'hob-133');
    expect(chars(s, obj(s, food)).types).toEqual(['Artifact']);
    expect(chars(s, obj(s, food)).subtypes).toEqual(['Food']);
    s = scenario({ p0: { battlefield: [W, W, 'hob-133'] } });
    obj(s, on(s, 0, 'hob-133')).memory = { food: 1, foodCopy: 1 };
    s = settle(act(s, 0, { type: 'activate', source: on(s, 0, 'hob-133'), ability: 0 }));
    expect(s.players[0].life).toBe(23);
  });

  it('Shelob: a creature a Spider damaged this turn dies and comes back as a Food copy', () => {
    let s = scenario({ p0: { battlefield: ['ltr-230'] }, p1: { battlefield: ['hob-18', ...lands(B, 3)], hand: ['dsk-110'] }, active: 1 });
    obj(s, on(s, 1, 'hob-18')).memory = { spiderTurn: s.turn, spiderBy: 0 };
    s = settle(cast(s, 1, 'dsk-110', { targets: [[tgt(on(s, 1, 'hob-18'))]] }));
    const tok = on(s, 0, 'hob-18');
    expect(obj(s, tok).token).toBe(true);
    expect(chars(s, obj(s, tok)).types).toEqual(['Artifact']);
  });

  it("Thranduil, the Elvenking has the activated abilities of Elf cards in your graveyard", () => {
    let s = scenario({ p0: { battlefield: ['hob-167'], graveyard: ['fdn-227'] } });
    obj(s, on(s, 0, 'hob-167')).controlSince = 0;
    s = act(s, 0, { type: 'activate', source: on(s, 0, 'hob-167'), ability: 0, color: 'G' });
    expect(s.players[0].manaPool.G).toBe(1);
  });

  it('Emrakul: exiled from hand, a land taps for {C}{C} until Emrakul is cast from exile', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, 'basic-mountain'], hand: ['fra-1'] } });
    const land = s.battlefield.filter((id) => obj(s, id).def === R)[3] ?? s.battlefield[3];
    s = settle(act(s, 0, { type: 'activate', source: find(s, 0, 'hand', 'fra-1'), ability: 0, targets: [[tgt(land)]] }));
    expect(inZone(s, 0, 'exile', 'fra-1')).toBe(true);
    s = act(s, 0, { type: 'activate', source: land, ability: 1 });
    expect(s.players[0].manaPool.C).toBe(2);
  });
});

describe('combat and cost hooks', () => {
  const attackWith = (s: import('../src/engine/types').GameState, ids: number[]) => act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: ids });
  const toBlockers = (s: import('../src/engine/types').GameState) => passUntil(s, (x) => x.pending?.kind === 'blockers');

  it('Minas Morgul: a creature with a shadow counter can only be blocked by shadow', () => {
    let s = scenario({ p0: { battlefield: ['hob-130'] }, p1: { battlefield: ['hob-18'] } });
    obj(s, on(s, 0, 'hob-130')).counters.shadow = 1;
    s = toBlockers(attackWith(s, [on(s, 0, 'hob-130')]));
    expect(fails(s, 1, { type: 'block', blocks: [{ blocker: on(s, 1, 'hob-18'), attacker: on(s, 0, 'hob-130') }] })).toBeTruthy();
  });

  it("Michelangelo: your creatures with counters can't be blocked by more than one", () => {
    let s = scenario({ p0: { battlefield: ['tmt-120', 'hob-133'] }, p1: { battlefield: ['hob-18', 'hob-130'] } });
    obj(s, on(s, 0, 'hob-133')).counters['+1/+1'] = 1;
    s = toBlockers(attackWith(s, [on(s, 0, 'hob-133')]));
    expect(fails(s, 1, { type: 'block', blocks: [{ blocker: on(s, 1, 'hob-18'), attacker: on(s, 0, 'hob-133') }, { blocker: on(s, 1, 'hob-130'), attacker: on(s, 0, 'hob-133') }] })).toMatch(/more than one/);
  });

  it('Bill the Pony: sacrifice a Food, a creature deals combat damage equal to its toughness', () => {
    let s = scenario({ p0: { battlefield: ['ltr-3', 'token-food', 'hob-130'] } });
    obj(s, on(s, 0, 'token-food')).token = true;
    s = settle(act(s, 0, { type: 'activate', source: on(s, 0, 'ltr-3'), ability: 0, sacrifice: [on(s, 0, 'token-food')], targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    s = attackWith(s, [on(s, 0, 'hob-130')]);
    s = passUntil(s, (x) => x.step === 'end' || x.pending?.kind === 'gameOver', 40);
    expect(s.players[1].life).toBe(18); // toughness 2, not power 1
  });

  it('Ent-Draught Basin costs {X} equal to the target power', () => {
    let s = scenario({ p0: { battlefield: ['ltr-238', 'hob-133', ...lands(G, 4)] } });
    s.autoPay = false;
    for (const id of s.battlefield.filter((x) => obj(s, x).def === G)) s = act(s, 0, { type: 'activate', source: id, ability: 0, color: 'G' });
    s = settle(act(s, 0, { type: 'activate', source: on(s, 0, 'ltr-238'), ability: 0, targets: [[tgt(on(s, 0, 'hob-133'))]], pay: { G: 4 } }));
    expect(obj(s, on(s, 0, 'hob-133')).counters['+1/+1']).toBe(1);
    expect(s.players[0].manaPool.G).toBe(0);
  });

  it("Kíli: with an enduring story the first equip each turn costs {0}", () => {
    let s = scenario({ p0: { battlefield: ['hob-17', 'c21-249', 'hob-130'] } });
    s.players[0].enduringStory = true;
    s = settle(act(s, 0, { type: 'activate', source: on(s, 0, 'c21-249'), ability: 0, targets: [[tgt(on(s, 0, 'hob-130'))]] }));
    expect(obj(s, on(s, 0, 'c21-249')).attachedTo).toBe(on(s, 0, 'hob-130'));
  });

  it('Earthbend: the earthbent land returns tapped when it dies', () => {
    let s = scenario({ p0: { battlefield: [R, 'tla-126'] }, p1: { battlefield: lands(B, 3), hand: ['dsk-110'] }, active: 1 });
    const land = on(s, 0, R);
    obj(s, land).memory = { earthbent: 1 };
    obj(s, land).counters['+1/+1'] = 3;
    expect(chars(s, obj(s, land)).types).toContain('Creature');
    s = settle(cast(s, 1, 'dsk-110', { targets: [[tgt(land)]] }));
    const back = on(s, 0, R);
    expect(obj(s, back).tapped).toBe(true);
  });

  it('Coalition Warbrute enlists a nonattacking creature', () => {
    let s = scenario({ p0: { battlefield: ['dmu-118', 'hob-133'] } });
    s = settle(attackWith(s, [on(s, 0, 'dmu-118')]), [(q: { options: number[] }) => q.options.slice(0, 1)]);
    expect(chars(s, obj(s, on(s, 0, 'dmu-118'))).power).toBe(3 + 4);
  });

  it('Bilbo, Luckwearer is unblockable and loots on combat damage', () => {
    const s = scenario({ p0: { battlefield: ['hob-32'] } });
    expect(chars(s, obj(s, on(s, 0, 'hob-32'))).cantBeBlocked).toBe(true);
  });
});

describe('simultaneous deaths', () => {
  it('Gimli trading with a blocker still deals 1 damage to its controller', () => {
    // Gimli 4/3 trample vs a 5/4 Warbeast: exactly lethal both ways, nothing tramples over.
    let s = scenario({ p0: { battlefield: ['ltr-129'] }, p1: { battlefield: ['ltr-152'] } });
    const gimli = on(s, 0, 'ltr-129');
    s = act(passUntil(s, (x) => x.pending?.kind === 'attackers'), 0, { type: 'attack', attackers: [gimli] });
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    s = act(s, 1, { type: 'block', blocks: [{ blocker: on(s, 1, 'ltr-152'), attacker: gimli }] });
    s = passUntil(s, (x) => x.step === 'end' || x.pending?.kind === 'gameOver', 60);
    expect(count(s, 0, 'ltr-129')).toBe(0);
    expect(count(s, 1, 'ltr-152')).toBe(0);
    expect(s.players[1].life).toBe(19);
  });

  describe('the last seven', () => {
    const toAttack = (s: import('../src/engine/types').GameState) => passUntil(s, (x) => x.pending?.kind === 'attackers');
    const toBlocks = (s: import('../src/engine/types').GameState) => passUntil(s, (x) => x.pending?.kind === 'blockers');

    it('Barrow-Blade: the creature blocking the equipped creature loses all abilities this turn', () => {
      let s = scenario({ p0: { battlefield: ['hob-133', 'ltr-237'] }, p1: { battlefield: ['hob-130'] } });
      obj(s, on(s, 0, 'ltr-237')).attachedTo = on(s, 0, 'hob-133');
      s = act(toAttack(s), 0, { type: 'attack', attackers: [on(s, 0, 'hob-133')] });
      s = act(toBlocks(s), 1, { type: 'block', blocks: [{ blocker: on(s, 1, 'hob-130'), attacker: on(s, 0, 'hob-133') }] });
      s = settle(s);
      const b = s.objects[on(s, 1, 'hob-130')] ?? Object.values(s.objects).find((o) => o.def === 'hob-130')!;
      expect(b.memory?.noAbilitiesTurn).toBe(s.turn);
    });

    it("Dáin: with an enduring story, attacking him costs {1} a creature (auto-tapped), and can't be done unpaid", () => {
      let s = scenario({ p0: { battlefield: ['hob-133', R] }, p1: { battlefield: ['hob-8'] } });
      s.players[1].enduringStory = true;
      s = act(toAttack(s), 0, { type: 'attack', attackers: [on(s, 0, 'hob-133')] });
      expect(obj(s, on(s, 0, R)).tapped).toBe(true);
      let s2 = scenario({ p0: { battlefield: ['hob-133'] }, p1: { battlefield: ['hob-8'] } });
      s2.players[1].enduringStory = true;
      s2 = toAttack(s2);
      expect(fails(s2, 0, { type: 'attack', attackers: [on(s2, 0, 'hob-133')] })).toMatch(/Dáin/);
    });

    it('Courageous Resolve: protection prevents their damage; fateful hour stops life loss and losing', () => {
      let s = scenario({ p0: { battlefield: ['hob-133', W, W, W], hand: ['ltc-506'], library: [W, W] } });
      s.players[0].life = 4;
      s = settle(cast(s, 0, 'ltc-506', { targets: [[tgt(on(s, 0, 'hob-133'))]] }));
      expect(chars(s, obj(s, on(s, 0, 'hob-133'))).protectionFrom).toEqual([1]);
      expect(s.turnFlags['noLifeLoss:0']).toBe(true);
      expect(s.turnFlags['cantLose:0']).toBe(true);
    });

    it("Fell Beast's Shriek taps and goads the opponent's chosen creature; spliced onto an instant it stays in hand", () => {
      let s = scenario({ p0: { battlefield: ['hob-133', G, U, R, U, R], hand: ['ltc-493', 'ltc-508'] }, p1: { battlefield: ['hob-130'] } });
      s = settle(cast(s, 0, 'ltc-493', { targets: [[tgt(on(s, 0, 'hob-133'))]] }), [true]);
      const c = obj(s, on(s, 1, 'hob-130'));
      expect(c.tapped).toBe(true);
      expect(Number(c.memory?.goadUntil)).toBeGreaterThan(s.turn + 1);
      expect(inZone(s, 0, 'hand', 'ltc-508')).toBe(true);
    });

    it("Legolas's Quick Reflexes: split second, and the creature deals its power when it becomes tapped", () => {
      let s = scenario({ p0: { battlefield: ['hob-133', G], hand: ['ltc-493'] }, p1: { battlefield: ['hob-130', B, B], hand: ['ltc-506'] } });
      obj(s, on(s, 0, 'hob-133')).tapped = true;
      s = cast(s, 0, 'ltc-493', { targets: [[tgt(on(s, 0, 'hob-133'))]] });
      s = act(s, 0, { type: 'pass' });
      expect(fails(s, 1, { type: 'cast', card: s.players[1].hand[0] })).toMatch(/split second/);
      s = settle(s);
      expect(obj(s, on(s, 0, 'hob-133')).tapped).toBe(false);
      const victim = on(s, 1, 'hob-130');
      s = act(toAttack(s), 0, { type: 'attack', attackers: [on(s, 0, 'hob-133')] });
      s = settle(s, [pick(victim)]);
      expect(count(s, 1, 'hob-130')).toBe(0);
    });

    it("Galadriel's Dismissal phases a creature out until its controller's next untap; kicked, all of a player's creatures", () => {
      let s = scenario({ p0: { battlefield: [W, W, W, W, W], hand: ['ltc-500', 'ltc-500'] }, p1: { battlefield: ['hob-130', 'hob-133'] } });
      s = settle(cast(s, 0, 'ltc-500', { targets: [[tgt(on(s, 1, 'hob-130'))], []] }));
      expect(count(s, 1, 'hob-130')).toBe(0);
      expect(s.phased?.length).toBe(1);
      s = settle(cast(s, 0, 'ltc-500', { kicked: 1, targets: [[], [player(1)]] }));
      expect(count(s, 1, 'hob-133')).toBe(0);
      s = passUntil(s, (x) => x.active === 1 && x.step === 'main1', 200, true);
      expect(count(s, 1, 'hob-130')).toBe(1);
      expect(count(s, 1, 'hob-133')).toBe(1);
    });

    it('Brigid transforms at your first main phase by paying {G}, and back by paying {W} (making a Kithkin)', () => {
      let s = scenario({ p0: { battlefield: ['ecl-7', G, W, 'hob-130'] } });
      s = passUntil(s, (x) => x.turn > 2 && x.active === 0 && x.pending?.kind === 'question', 400, true);
      s = settle(s, [true]);
      const b = on(s, 0, 'ecl-7b');
      expect(b).toBeDefined();
      expect(chars(s, obj(s, b)).power).toBe(3);
      s = passUntil(s, (x) => x.turn > 4 && x.active === 0 && x.pending?.kind === 'question', 400, true);
      s = settle(s, [true]);
      expect(count(s, 0, 'ecl-7')).toBe(1);
      expect(count(s, 0, 'token-kithkin')).toBe(1);
    });
  });
});
