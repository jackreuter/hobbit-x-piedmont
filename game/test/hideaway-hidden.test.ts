// Hideaway (Shelldock Isle): the card is exiled face down. Its owner can see it; the opponent's view hides it.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { redact } from '../src/engine/view';
import { apply } from '../src/engine/engine';
import { act, scenario } from './helpers';
import { settle, U } from './cardkit';

const SHELLDOCK = 'lrw-272';
const BOLT = 'lea-161', TIME_WALK = 'lea-83', TRIUMPH = 'lci-91', BEAR = 'hob-133';

describe('hideaway', () => {
  it('exiles the card face down: hidden from the opponent, known to its owner', () => {
    let s = scenario({ p0: { hand: [SHELLDOCK], library: [BOLT, BOLT, BOLT, BOLT, BOLT] } });
    const land = s.players[0].hand[0];
    s = settle(act(s, 0, { type: 'playLand', card: land }));
    const isle = s.battlefield.find((id) => s.objects[id].def === SHELLDOCK)!;
    const hidden = Number(s.objects[isle].memory?.hidden);
    expect(s.objects[hidden].zone).toBe('exile');
    expect(s.objects[hidden].def).toBe(BOLT);
    expect(redact(s, 0).objects[hidden].def).toBe(BOLT);
    const theirs = redact(s, 1);
    expect(theirs.objects[hidden].def).not.toBe(BOLT);
    expect(theirs.objects[hidden].memory?.hiddenExile).toBe(1);
  });
  it("casts the card as the ability resolves, at any time: a sorcery on the opponent's turn", () => {
    let s = scenario({ p0: { hand: [SHELLDOCK], battlefield: [U], library: [TIME_WALK, BOLT, BOLT, BOLT, BOLT] } });
    s = settle(act(s, 0, { type: 'playLand', card: s.players[0].hand[0] }));
    const isle = s.battlefield.find((id) => s.objects[id].def === SHELLDOCK)!;
    s.objects[isle].tapped = false;
    s.autoPay = true;
    // The opponent's end step, with priority for Shelldock's controller.
    s = { ...s, active: 1, step: 'end', priority: 0, pending: { kind: 'priority', player: 0 } };
    const r = apply(s, 0, { type: 'activate', source: isle, ability: 1 });
    if (r.error) throw new Error(r.error);
    s = settle(r.state);
    expect(s.players[0].graveyard.map((id) => s.objects[id].def)).toContain(TIME_WALK);
    expect(s.extraTurns).toContain(0);
  });
  it('a spell with a discard cost cast this way discards from hand (Bitter Triumph)', () => {
    let s = scenario({ p0: { hand: [SHELLDOCK, 'basic-swamp'], battlefield: [U], library: [TRIUMPH, BOLT, BOLT, BOLT, BOLT] }, p1: { battlefield: [BEAR] } });
    s = settle(act(s, 0, { type: 'playLand', card: s.players[0].hand[0] }));
    const isle = s.battlefield.find((id) => s.objects[id].def === SHELLDOCK)!;
    s.objects[isle].tapped = false;
    s.autoPay = true;
    const r = apply(s, 0, { type: 'activate', source: isle, ability: 1 });
    if (r.error) throw new Error(r.error);
    s = settle(r.state);
    expect(s.players[0].hand).toHaveLength(0); // the Swamp was discarded
    expect(s.battlefield.some((id) => s.objects[id].def === BEAR)).toBe(false);
    expect(s.battlefield.some((id) => s.objects[id].def === U)).toBe(true);
  });
  it('turns a land face up once the land is activated, so it can be played from under it', () => {
    let s = scenario({ p0: { hand: [SHELLDOCK], battlefield: [U], library: [U, U, U, U, U] } });
    s = settle(act(s, 0, { type: 'playLand', card: s.players[0].hand[0] }));
    const isle = s.battlefield.find((id) => s.objects[id].def === SHELLDOCK)!;
    const hidden = Number(s.objects[isle].memory?.hidden);
    s.objects[isle].tapped = false;
    s.autoPay = true;
    const r = apply(s, 0, { type: 'activate', source: isle, ability: 1 });
    if (r.error) throw new Error(r.error);
    s = settle(r.state);
    expect(s.mayPlay.some((m) => m.id === hidden)).toBe(true);
    expect(redact(s, 1).objects[hidden].def).toBe(U);
  });
});

