import { BASICS } from '../src/cards';
import { DECKS, withBasics } from '../src/decks';
import { Session } from '../src/engine/session';
import { obj } from '../src/engine/state';
import { act, find, findAll, scenario } from './helpers';

describe('manual overrides', () => {
  it('moving a creature to the graveyard by hand still triggers dies abilities', () => {
    let s = scenario({ p0: { battlefield: ['fdn-252'] } });
    s = act(s, 1, { type: 'override', override: { op: 'move', obj: find(s, 0, 'battlefield', 'fdn-252'), to: 'graveyard' } });
    expect(s.stack).toHaveLength(1); // Gleaming Barrier's Treasure trigger
    expect(s.pending).toEqual({ kind: 'priority', player: 0 });
    expect(s.log.at(-2)).toMatch(/\[manual\] Player 2 moves Gleaming Barrier/);
  });

  it('life, counters, tap and tokens', () => {
    let s = scenario({ p0: { battlefield: ['iko-8'] } });
    const m = find(s, 0, 'battlefield', 'iko-8');
    s = act(s, 0, { type: 'override', override: { op: 'life', player: 1, delta: -3 } });
    s = act(s, 0, { type: 'override', override: { op: 'counter', obj: m, counter: '+1/+1', delta: 2 } });
    s = act(s, 0, { type: 'override', override: { op: 'tap', obj: m, tapped: true } });
    s = act(s, 1, { type: 'override', override: { op: 'token', player: 1, def: 'token-treasure' } });
    expect(s.players[1].life).toBe(17);
    expect(obj(s, m)).toMatchObject({ tapped: true, counters: { '+1/+1': 2 } });
    expect(findAll(s, 1, 'token-treasure')).toHaveLength(1);
  });

  it('setting life to 0 ends the game', () => {
    let s = scenario();
    s = act(s, 0, { type: 'override', override: { op: 'life', player: 1, delta: -20 } });
    expect(s.pending).toEqual({ kind: 'gameOver', winner: 0 });
  });

  it('removing a spell from the stack puts it in the graveyard', () => {
    let s = scenario({ p0: { battlefield: [BASICS.B, BASICS.B], hand: ['spm-65'] }, p1: { battlefield: ['iko-8'] } });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0], targets: [[{ kind: 'object', id: find(s, 1, 'battlefield', 'iko-8') }]] });
    s = act(s, 1, { type: 'override', override: { op: 'removeFromStack', stackId: s.stack[0].id } });
    expect(s.stack).toHaveLength(0);
    expect(s.players[0].graveyard).toHaveLength(1);
  });
});

describe('session', () => {
  it('replays to the same state and undoes actions', () => {
    const sess = Session.start({ decks: [withBasics(DECKS['d1-tim'].cards), withBasics(DECKS['kmvujchlc'].cards)], seed: 11, first: 0 });
    sess.act(0, { type: 'answer', value: true });
    sess.act(1, { type: 'answer', value: true });
    const before = JSON.stringify(sess.state);
    sess.act(0, { type: 'pass' });
    expect(JSON.stringify(sess.state)).not.toBe(before);
    sess.undo();
    expect(JSON.stringify(sess.state)).toBe(before);
    const copy = new Session(JSON.parse(JSON.stringify(sess.data)));
    expect(JSON.stringify(copy.state)).toBe(before);
    expect(sess.act(1, { type: 'pass' })).toMatch(/not your decision/);
    // undo skips automatic passes back to the last chosen action
    sess.act(0, { type: 'pass' });
    sess.act(1, { type: 'pass' }, true);
    sess.undo();
    expect(JSON.stringify(sess.state)).toBe(before);
  });
});

describe('redacted views', () => {
  it("hides the opponent's hand, libraries and RNG, but keeps your own hand and public zones", async () => {
    const { redact } = await import('../src/engine/view');
    const s = scenario({ p0: { hand: ['iko-8'], battlefield: ['hob-100'] }, p1: { hand: ['spm-65', 'hob-62'] } });
    const v = redact(s, 0);
    expect(v.players[1].hand).toHaveLength(2);
    expect(v.players[1].hand.every((id) => id < 0 && !v.objects[id])).toBe(true);
    expect(v.players[0].library.every((id) => !v.objects[id])).toBe(true);
    expect(v.objects[s.players[0].hand[0]].def).toBe('iko-8');
    expect(v.battlefield).toEqual(s.battlefield);
    expect(v.rng).toBe(0);
    const json = JSON.stringify(v);
    expect(json).not.toContain('spm-65');
    expect(json).not.toContain('hob-62');
  });

  it("shows a pending question's cards only to the player answering", async () => {
    const { redact } = await import('../src/engine/view');
    let s = scenario({ p0: { battlefield: [BASICS.B, BASICS.B], hand: ['hob-85'] }, p1: { hand: ['iko-8', BASICS.W] } });
    s = act(s, 0, { type: 'cast', card: s.players[0].hand[0] });
    for (let i = 0; i < 4 && s.pending?.kind === 'priority'; i++) s = act(s, s.pending.player, { type: 'pass' });
    expect(s.pending).toMatchObject({ kind: 'question', player: 1 });
    expect(JSON.stringify(redact(s, 1))).toContain('iko-8');
    const v0 = redact(s, 0);
    expect(JSON.stringify(v0)).not.toContain('iko-8');
    expect(v0.task).toBeNull();
  });
});

describe('rewind', () => {
  it('each log line records its action, and rewinding to it restores the state just before', () => {
    const sess = Session.start({ decks: [withBasics(DECKS['d1-tim'].cards), withBasics(DECKS['kmvujchlc'].cards)], seed: 21, first: 0 });
    sess.act(0, { type: 'answer', value: true });
    sess.act(1, { type: 'answer', value: true });
    for (let i = 0; i < 120 && !sess.state.over; i++) {
      const d = sess.state.pending!;
      if (d.kind === 'priority' && sess.state.step === 'main1' && sess.state.active === d.player && sess.state.players[d.player].landsPlayed === 0) {
        const land = sess.state.players[d.player].hand.find((id) => sess.state.objects[id].def.startsWith('basic-'));
        if (land !== undefined && !sess.act(d.player, { type: 'playLand', card: land })) continue;
      }
      if (sess.state.pending!.kind === 'priority') sess.act(sess.state.pending!.player as 0 | 1, { type: 'pass' }, true);
      else if (d.kind === 'attackers') sess.act(d.player, { type: 'attack', attackers: [] });
      else if (d.kind === 'blockers') sess.act(d.player, { type: 'block', blocks: [] });
      else break;
    }
    const s = sess.state;
    expect(s.logAt).toHaveLength(s.log.length);
    expect(s.log.length).toBeGreaterThan(3);
    // a line that is the first one written by its action
    let line = Math.floor(s.log.length / 2);
    while (line > 1 && s.logAt[line - 1] === s.logAt[line]) line--;
    const target = s.logAt[line];
    const expected = JSON.stringify(new Session({ opts: sess.data.opts, actions: sess.data.actions.slice(0, target) }).state);
    expect(sess.rewindTo(target)).toBeUndefined();
    expect(JSON.stringify(sess.state)).toBe(expected);
    // Going back to a line removes that line and everything after it, and nothing before it.
    expect(sess.state.log).toEqual(s.log.slice(0, line));
    expect(sess.data.actions).toHaveLength(target);
    expect(sess.rewindTo(9999)).toMatch(/no such point/);
  });
});

describe('manual mana', () => {
  it('without auto-pay you tap lands first, then cast from the pool', () => {
    let s = scenario({ p0: { battlefield: [BASICS.W, BASICS.W, BASICS.W, BASICS.W], hand: ['iko-8'] } });
    s.autoPay = false;
    const card = s.players[0].hand[0];
    expect(() => act(s, 0, { type: 'cast', card })).toThrow(/pay/);
    for (const id of s.battlefield.filter((i) => s.objects[i].def === BASICS.W)) s = act(s, 0, { type: 'activate', source: id, ability: 0 });
    expect(s.players[0].manaPool.W).toBe(4);
    s = act(s, 0, { type: 'cast', card });
    expect(s.players[0].manaPool.W).toBe(0);
  });
});

describe('instant undo', () => {
  it('a mana tap can be undone without asking; a cast cannot', () => {
    const sess = Session.start({ decks: [withBasics(DECKS['d1-tim'].cards), withBasics(DECKS['kmvujchlc'].cards)], seed: 5, first: 0, autoPay: false });
    sess.act(0, { type: 'answer', value: true });
    sess.act(1, { type: 'answer', value: true });
    while (sess.state.step !== 'main1') sess.act((sess.state.pending as { player: 0 | 1 }).player, { type: 'pass' }, true);
    const land = sess.state.players[0].hand.find((id) => sess.state.objects[id].def.startsWith('basic-'))!;
    sess.act(0, { type: 'playLand', card: land });
    expect(sess.freeUndoTarget(0)).toBeNull(); // playing a land shows it to the opponent
    const onBf = sess.state.battlefield.find((id) => sess.state.objects[id].def.startsWith('basic-'))!;
    const before = JSON.stringify(sess.state);
    sess.act(0, { type: 'activate', source: onBf, ability: 0 });
    expect(Object.values(sess.state.players[0].manaPool).reduce((a, b) => a + b, 0)).toBe(1);
    expect(sess.freeUndoTarget(1)).toBeNull(); // not the other player's to undo
    const n = sess.freeUndoTarget(0)!;
    sess.rewindTo(n);
    expect(JSON.stringify(sess.state)).toBe(before);
  });
});

describe('untap a land you just tapped', () => {
  it('untaps one land from a run of mana taps and keeps the others', () => {
    const sess = Session.start({ decks: [Array(40).fill(BASICS.R), Array(40).fill(BASICS.B)], seed: 9, first: 0, autoPay: false });
    sess.act(0, { type: 'answer', value: true });
    sess.act(1, { type: 'answer', value: true });
    while (sess.state.step !== 'main1') sess.act((sess.state.pending as { player: 0 | 1 }).player, { type: 'pass' }, true);
    sess.act(0, { type: 'playLand', card: sess.state.players[0].hand[0] });
    // second land via manual fix so there are two to tap
    sess.act(0, { type: 'override', override: { op: 'move', obj: sess.state.players[0].hand[0], to: 'battlefield' } });
    const [a, b] = sess.state.battlefield;
    sess.act(0, { type: 'activate', source: a, ability: 0 });
    sess.act(0, { type: 'activate', source: b, ability: 0 });
    expect(sess.state.players[0].manaPool.R).toBe(2);
    expect(sess.freeUntap(1, a)).toMatch(/can't/); // not your land
    expect(sess.freeUntap(0, a)).toBeUndefined();
    expect(sess.state.objects[a].tapped).toBe(false);
    expect(sess.state.objects[b].tapped).toBe(true);
    expect(sess.state.players[0].manaPool.R).toBe(1);
  });
});
