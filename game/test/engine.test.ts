import { BASICS } from '../src/cards';
import { newGame } from '../src/engine/engine';
import { chars, obj } from '../src/engine/state';
import { redact } from '../src/engine/view';
import type { GameState } from '../src/engine/types';
import { act, fails, find, findAll, passBoth, passUntil, player, scenario, tgt } from './helpers';

const W = BASICS.W, U = BASICS.U, B = BASICS.B, R = BASICS.R;
const atAttackers = (s: GameState) => s.pending?.kind === 'attackers';

describe('turn structure', () => {
  it('starts with mulligans, skips the first draw, and allows one land per turn', () => {
    let s = newGame({ decks: [Array(40).fill(W), Array(40).fill(B)], seed: 7, first: 0 });
    expect(s.pending).toMatchObject({ kind: 'question', player: 0 });
    s = act(s, 0, { type: 'answer', value: true });
    s = act(s, 1, { type: 'answer', value: true });
    expect(s.step).toBe('upkeep');
    s = passUntil(s, (x) => x.step === 'main1');
    expect(s.players[0].hand).toHaveLength(7);
    s = act(s, 0, { type: 'playLand', card: s.players[0].hand[0] });
    expect(fails(s, 0, { type: 'playLand', card: s.players[0].hand[0] })).toMatch(/already played/);
    s = passUntil(s, (x) => x.turn === 2 && x.step === 'main1');
    expect(s.active).toBe(1);
    expect(s.players[1].hand).toHaveLength(8);
  });

  it('London mulligan: draw 7, then put one on the bottom', () => {
    let s = newGame({ decks: [Array(40).fill(W), Array(40).fill(B)], seed: 3, first: 0 });
    const first = [...s.players[0].hand];
    s = act(s, 0, { type: 'answer', value: false });
    // The replacement hand is visible while the other player is still deciding.
    expect(s.pending).toMatchObject({ kind: 'question', player: 1, question: { kind: 'yesno' } });
    expect(s.players[0].hand).not.toEqual(first);
    expect(s.players[0].hand).toHaveLength(7);
    expect(s.players[0].mulligans).toBe(1);
    const replacement = [...s.players[0].hand];
    s = act(s, 1, { type: 'answer', value: true });
    expect(s.players[1].kept).toBe(true);
    expect(s.players[0].hand).toEqual(replacement); // replaying the task doesn't redeal again
    s = act(s, 0, { type: 'answer', value: true });
    expect(s.pending).toMatchObject({ kind: 'question', player: 0, question: { kind: 'objects', min: 1 } });
    // While deciding, the player sees the new hand (the options are its cards).
    expect((s.pending as { question: { options: number[] } }).question.options).toEqual(s.players[0].hand);
    s = act(s, 0, { type: 'answer', value: [s.players[0].hand[0]] });
    expect(s.players[0].hand).toHaveLength(6);
    expect(s.players[0].library).toHaveLength(34);
  });

  it('mulligans redraw immediately while decisions continue in turn order', () => {
    let s = newGame({ decks: [Array(40).fill(W), Array(40).fill(B)], seed: 3, first: 0 });
    s = act(s, 0, { type: 'answer', value: false });
    expect([s.players[0].mulligans, s.players[1].mulligans]).toEqual([1, 0]);
    s = act(s, 1, { type: 'answer', value: false });
    expect([s.players[0].mulligans, s.players[1].mulligans]).toEqual([1, 1]);
    expect(s.pending).toMatchObject({ kind: 'question', player: 0, question: { kind: 'yesno', mulligan: 1 } });
    s = act(s, 0, { type: 'answer', value: true });
    s = act(s, 0, { type: 'answer', value: [s.players[0].hand[0]] });
    expect(s.pending).toMatchObject({ kind: 'question', player: 1, question: { kind: 'yesno', mulligan: 1 } });
    s = act(s, 1, { type: 'answer', value: false }); // P1 goes to five; P0 has kept and isn't asked again
    expect(s.pending).toMatchObject({ kind: 'question', player: 1, question: { kind: 'yesno', mulligan: 2 } });
    s = act(s, 1, { type: 'answer', value: true });
    s = act(s, 1, { type: 'answer', value: s.players[1].hand.slice(0, 2) });
    expect([s.players[0].hand.length, s.players[1].hand.length]).toEqual([6, 5]);
    expect(s.pending?.kind).toBe('priority');
  });

  it.each([0, 1] as const)('shows player %i their redraw before the opponent decides, without revealing it', (first) => {
    const other = first === 0 ? 1 : 0;
    let s = newGame({ decks: [Array(40).fill(W), Array(40).fill(B)], seed: 3, first });
    const oldHand = [...s.players[first].hand];
    const opponentHand = [...s.players[other].hand];
    s = act(s, first, { type: 'answer', value: false });
    expect(s.pending).toMatchObject({ kind: 'question', player: other });
    expect(s.players[first].hand).not.toEqual(oldHand);
    expect(s.players[other].hand).toEqual(opponentHand);
    const mine = redact(s, first), theirs = redact(s, other);
    for (const id of s.players[first].hand) {
      expect(mine.objects[id].def).toBe(s.objects[id].def);
      expect(theirs.objects[id]?.def).not.toBe(s.objects[id].def);
    }
    const replacement = [...s.players[first].hand];
    s = act(s, other, { type: 'answer', value: false });
    expect(s.players[first].hand).toEqual(replacement);
    expect(s.players[other].hand).not.toEqual(opponentHand);
    expect(s.pending).toMatchObject({ kind: 'question', player: first });
  });

  it('a spectator sees no hand and no library; a spectator of bots sees both hands but no library', () => {
    const s = newGame({ decks: [Array(40).fill(W), Array(40).fill(B)], seed: 5, first: 0 });
    const hidden = (v: ReturnType<typeof redact>, ids: number[]) => ids.every((id) => !v.objects[id]);
    const watcher = redact(s, null);
    expect(hidden(watcher, [...s.players[0].hand, ...s.players[1].hand])).toBe(true);
    expect(watcher.players.map((p) => p.hand.length)).toEqual(s.players.map((p) => p.hand.length));
    // Whoever is deciding (keep or mulligan) shows as deciding, not as their question.
    expect(watcher.pending).toMatchObject({ kind: 'question', question: { kind: 'yesno', prompt: 'Opponent is deciding' } });
    const bots = redact(s, null, [0, 1]);
    for (const id of [...s.players[0].hand, ...s.players[1].hand]) expect(bots.objects[id].def).toBe(s.objects[id].def);
    for (const v of [watcher, bots]) expect(hidden(v, [...s.players[0].library, ...s.players[1].library])).toBe(true);
  });

  it('decks out: drawing from an empty library loses', () => {
    let s = scenario({ p1: { library: [] } });
    s = passUntil(s, (x) => x.over);
    expect(s.over).toBe(true);
    expect(s.winner).toBe(0);
  });
});

describe('casting and the stack', () => {
  it('auto-pays mana, resolves a creature, then its enters trigger', () => {
    let s = scenario({ p0: { battlefield: [W, W, W, W], hand: ['iko-8'] } });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0] });
    expect(s.stack).toHaveLength(1);
    expect(s.battlefield.filter((id) => obj(s, id).tapped)).toHaveLength(4);
    s = passBoth(s); // creature resolves, trigger goes on the stack
    expect(s.stack).toHaveLength(1);
    s = passBoth(s);
    expect(findAll(s, 0, 'token-human-soldier')).toHaveLength(1);
  });

  it("can't cast a sorcery-speed spell on the opponent's turn, but flash works", () => {
    let s = scenario({ active: 1, p0: { battlefield: [W, W, W], hand: ['hob-1', 'iko-8'] } });
    s = act(s, 1, { type: 'pass' });
    expect(s.pending).toMatchObject({ kind: 'priority', player: 0 });
    expect(fails(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'iko-8') })).toMatch(/sorcery speed/);
    s = act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'hob-1') });
    s = passBoth(s);
    s = passBoth(s);
    const treasure = findAll(s, 0, 'token-treasure');
    expect(treasure).toHaveLength(1);
    expect(obj(s, treasure[0]).tapped).toBe(true);
  });

  it('Magnificent End costs {3} less against a tapped creature', () => {
    let s = scenario({ p0: { battlefield: [W, W], hand: ['hob-20'] }, p1: { battlefield: ['iko-8'] } });
    const marshal = find(s, 1, 'battlefield', 'iko-8');
    const end = find(s, 0, 'hand', 'hob-20');
    expect(fails(s, 0, { type: 'cast', card: end, targets: [[tgt(marshal)]] })).toMatch(/pay/);
    s.objects[marshal].tapped = true;
    s = act(s, 0, { type: 'cast', card: end, targets: [[tgt(marshal)]] });
    s = passBoth(s);
    expect(s.players[1].graveyard).toHaveLength(1);
  });

  it('hexproof stops opponents from targeting', () => {
    const s = scenario({ p0: { battlefield: [B, B, B], hand: ['hob-62'] }, p1: { battlefield: ['hob-126'] } });
    const bear = find(s, 1, 'battlefield', 'hob-126');
    expect(fails(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'hob-62'), targets: [[tgt(bear)]] })).toMatch(/illegal target/);
  });

  it('a spell whose only target is gone fizzles', () => {
    let s = scenario({ p0: { battlefield: [B, B, B, B, B], hand: ['hob-62', 'spm-65'] }, p1: { battlefield: ['iko-8'] } });
    const m = find(s, 1, 'battlefield', 'iko-8');
    s = act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'hob-62'), targets: [[tgt(m)]] });
    s = act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'spm-65'), targets: [[tgt(m)]] });
    s = passBoth(s); // Sting resolves, Marshal dies
    s = passBoth(s); // Slice fizzles
    expect(s.log.some((l) => l.includes('fizzles'))).toBe(true);
    expect(s.players[0].graveyard).toHaveLength(2);
  });
});

describe('effects and triggers', () => {
  it("Scorpion's Sting kills a 3/2, and -3/-3 wears off at end of turn", () => {
    let s = scenario({ p0: { battlefield: [B, B, B, B], hand: ['spm-65', 'spm-65'] }, p1: { battlefield: ['iko-8', 'rtr-99'] } });
    const [s1, s2] = s.players[0].hand;
    s = act(s, 0, { type: 'cast', card: s1, targets: [[tgt(find(s, 1, 'battlefield', 'iko-8'))]] });
    s = passBoth(s);
    expect(s.players[1].graveyard).toHaveLength(1);
    const crew = find(s, 1, 'battlefield', 'rtr-99');
    s = act(s, 0, { type: 'cast', card: s2, targets: [[tgt(crew)]] });
    s = passBoth(s);
    expect(chars(s, obj(s, crew)).toughness).toBe(1);
    s = passUntil(s, (x) => x.turn === 4);
    expect(chars(s, obj(s, crew)).toughness).toBe(4);
  });

  it('Cathodion adds {C}{C}{C} when it dies', () => {
    let s = scenario({ p0: { battlefield: [B, B, B, '2xm-237'], hand: ['hob-62'] } });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[tgt(find(s, 0, 'battlefield', '2xm-237'))]] });
    s = passBoth(s);
    s = passBoth(s);
    expect(s.players[0].manaPool.C).toBe(3);
  });

  it('Selfless Police Captain moves its counters when it leaves (look-back trigger with a target)', () => {
    let s = scenario({ p0: { battlefield: [B, B, B, 'msc-774', 'iko-8', 'hob-100'], hand: ['hob-62'] } });
    const cap = find(s, 0, 'battlefield', 'msc-774');
    s.objects[cap].counters['+1/+1'] = 1;
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[tgt(cap)]] });
    s = passBoth(s);
    expect(s.pending).toMatchObject({ kind: 'question', player: 0, question: { kind: 'targets' } });
    const q = (s.pending as { question: { options: { id: number }[] } }).question;
    const marshal = find(s, 0, 'battlefield', 'iko-8');
    s = act(s, 0, { type: 'answer', value: [q.options.findIndex((o) => o.id === marshal)] });
    s = passBoth(s);
    expect(obj(s, marshal).counters['+1/+1']).toBe(1);
  });

  it('Stony-Voiced Goblins makes the opponent choose a discard', () => {
    let s = scenario({ p0: { battlefield: [B, B], hand: ['hob-85'] }, p1: { hand: ['iko-8', W] } });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0] });
    s = passBoth(s);
    s = passBoth(s);
    expect(s.pending).toMatchObject({ kind: 'question', player: 1 });
    s = act(s, 1, { type: 'answer', value: [find(s, 1, 'hand', W)] });
    expect(s.players[1].hand.map((id) => obj(s, id).def)).toEqual(['iko-8']);
  });

  it('Pilfer: you see their hand and pick a nonland card', () => {
    let s = scenario({ p0: { battlefield: [B, B], hand: ['fdn-181'] }, p1: { hand: [W, 'iko-8'] } });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[player(1)]] });
    s = passBoth(s);
    // Only one nonland card, but it's still your choice: no silent picks.
    const q = s.pending as { kind: string; player: number; question: { kind: string; options: number[] } };
    expect(q.kind).toBe('question');
    expect(q.player).toBe(0);
    expect(q.question.options.map((id) => obj(s, id).def)).toEqual(['iko-8']);
    s = act(s, 0, { type: 'answer', value: q.question.options });
    expect(s.players[1].hand.map((id) => obj(s, id).def)).toEqual([W]);
  });

  it('Bushmeat Poacher: sacrifice as a cost, gain its toughness, draw', () => {
    let s = scenario({ p0: { battlefield: [W, 'iko-77', 'iko-8'] } });
    s = act(s, 0, { type: 'activate', source: find(s, 0, 'battlefield', 'iko-77'), ability: 0, sacrifice: [find(s, 0, 'battlefield', 'iko-8')] });
    s = passBoth(s);
    expect(s.players[0].life).toBe(23); // Marshal is 3/3
    expect(s.players[0].hand).toHaveLength(1);
  });

  it("Giant's Boulder scries 2 when it enters", () => {
    let s = scenario({ p0: { battlefield: [W], hand: ['hob-173'], library: ['iko-8', 'hob-100', W] } });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0] });
    s = passBoth(s);
    s = passBoth(s);
    expect(s.pending).toMatchObject({ kind: 'question', question: { kind: 'objects', max: 2 } });
    s = act(s, 0, { type: 'answer', value: [s.players[0].library[0]] });
    expect(s.players[0].library.map((id) => obj(s, id).def)).toEqual(['hob-100', W, 'iko-8']);
  });

  it('Lobber Crew pings, then untaps when you cast a multicolored spell', () => {
    let s = scenario({ p0: { battlefield: ['rtr-99', U, U, B, B], hand: ['spm-137'] } });
    const crew = find(s, 0, 'battlefield', 'rtr-99');
    s = act(s, 0, { type: 'activate', source: crew, ability: 0 });
    s = passBoth(s);
    expect(s.players[1].life).toBe(19);
    expect(obj(s, crew).tapped).toBe(true);
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0] });
    s = passBoth(s); // untap trigger resolves (above Morbius)
    expect(obj(s, crew).tapped).toBe(false);
  });

  it('amass makes one Army and grows it', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R], hand: ['hob-100', 'hob-100'] } });
    for (let i = 0; i < 2; i++) {
      s = act(s, 0, { type: 'cast', card: s.players[0].hand[0] });
      s = passBoth(s);
      s = passBoth(s);
    }
    const armies = findAll(s, 0, 'token-army');
    expect(armies).toHaveLength(1);
    expect(chars(s, obj(s, armies[0]))).toMatchObject({ power: 2, toughness: 2 });
    expect(chars(s, obj(s, armies[0])).subtypes).toContain('Goblin');
  });
});

describe('combat', () => {
  it('summoning sick creatures cannot attack, haste ones can', () => {
    let s = scenario({ p0: { battlefield: [R, R, R, R, R], hand: ['hob-100', '2xm-237'] } });
    s = act(s, 0, { type: 'cast', card: find(s, 0, 'hand', 'hob-100') });
    s = passBoth(s);
    s = passBoth(s);
    s = act(s, 0, { type: 'cast', card: find(s, 0, 'hand', '2xm-237') });
    s = passBoth(s);
    s = passUntil(s, atAttackers);
    expect((s.pending as { options: number[] }).options).toEqual([find(s, 0, 'battlefield', 'hob-100')]);
  });

  it('unblocked damage hits the player; lifelink gains life', () => {
    let s = scenario({ p0: { battlefield: ['spm-137'] } });
    s = passUntil(s, atAttackers);
    s = act(s, 0, { type: 'attack', attackers: [find(s, 0, 'battlefield', 'spm-137')] });
    s = passUntil(s, (x) => x.step === 'main2');
    expect(s.players[1].life).toBe(17);
    expect(s.players[0].life).toBe(23);
    expect(obj(s, find(s, 0, 'battlefield', 'spm-137')).tapped).toBe(false); // vigilance
  });

  it('deathtouch blocker kills the attacker', () => {
    let s = scenario({ p0: { battlefield: ['iko-8'] }, p1: { battlefield: ['tdm-85'] } });
    s = passUntil(s, atAttackers);
    const m = find(s, 0, 'battlefield', 'iko-8');
    s = act(s, 0, { type: 'attack', attackers: [m] });
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    s = act(s, 1, { type: 'block', blocks: [{ blocker: find(s, 1, 'battlefield', 'tdm-85'), attacker: m }] });
    s = passUntil(s, (x) => x.step === 'main2');
    expect(s.players[0].graveyard).toHaveLength(1);
    expect(s.players[1].graveyard).toHaveLength(1); // 3 damage on a 1/3
  });

  it('flyers can only be blocked by flying or reach', () => {
    let s = scenario({ p0: { battlefield: ['hob-11'] }, p1: { battlefield: ['iko-8', 'hob-1'] } });
    s = passUntil(s, atAttackers);
    const eagle = find(s, 0, 'battlefield', 'hob-11');
    s = act(s, 0, { type: 'attack', attackers: [eagle] });
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    expect(fails(s, 1, { type: 'block', blocks: [{ blocker: find(s, 1, 'battlefield', 'iko-8'), attacker: eagle }] })).toMatch(/can't block/);
    act(s, 1, { type: 'block', blocks: [{ blocker: find(s, 1, 'battlefield', 'hob-1'), attacker: eagle }] });
  });

  it('Eagle gets +1/+1 per other creature when it attacks', () => {
    let s = scenario({ p0: { battlefield: ['hob-11', 'iko-8', 'rtr-99'] } });
    s = passUntil(s, atAttackers);
    const eagle = find(s, 0, 'battlefield', 'hob-11');
    s = act(s, 0, { type: 'attack', attackers: [eagle] });
    s = passBoth(s); // trigger resolves
    expect(chars(s, obj(s, eagle))).toMatchObject({ power: 4, toughness: 7 }) // 2/5 +2/+2;
  });

  it('Rig for War: first strike kills the blocker before it strikes back', () => {
    let s = scenario({ p0: { battlefield: ['hob-100', R, R], hand: ['eoe-156'] }, p1: { battlefield: ['iko-8'] } });
    s = passUntil(s, atAttackers);
    const gob = find(s, 0, 'battlefield', 'hob-100');
    s = act(s, 0, { type: 'attack', attackers: [gob] });
    s = passUntil(s, (x) => x.pending?.kind === 'blockers');
    s = act(s, 1, { type: 'block', blocks: [{ blocker: find(s, 1, 'battlefield', 'iko-8'), attacker: gob }] });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[tgt(gob)]] });
    s = passBoth(s);
    s = passUntil(s, (x) => x.step === 'main2');
    expect(s.players[1].graveyard).toHaveLength(1);
    expect(s.battlefield).toContain(gob);
  });

  it('a player at 0 life loses', () => {
    let s = scenario({ p0: { battlefield: ['hob-100'] } });
    s.players[1].life = 1;
    s = passUntil(s, atAttackers);
    s = act(s, 0, { type: 'attack', attackers: [find(s, 0, 'battlefield', 'hob-100')] });
    s = passUntil(s, (x) => x.over);
    expect(s.pending).toEqual({ kind: 'gameOver', winner: 0 });
  });
});
