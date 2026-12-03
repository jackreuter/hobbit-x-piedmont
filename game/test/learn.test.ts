// The learned model's inputs only use what a player can see, and a trained model survives a save/load.
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { determinize } from '../src/bot/sim';
import { encode } from '../src/bot/learn/features';
import { ValueModel } from '../src/bot/learn/model';
import { redact } from '../src/engine/view';
import { scenario } from './helpers';

const position = () => scenario({
  p0: { battlefield: ['iko-50', 'basic-island'], hand: ['tdm-46', 'basic-island'] },
  p1: { battlefield: ['iko-8', 'basic-plains'], hand: ['ltc-500', 'iko-8'] },
});

describe('learned model features', () => {
  it('ignores hidden cards: the opponent\'s hand and both libraries', () => {
    const a = position();
    const b = structuredClone(a);
    // Swap what's in the opponent's hand and shuffle a library: invisible to seat 0.
    const [x, y] = b.players[1].hand;
    b.objects[x].def = 'tdm-46'; b.objects[y].def = 'iko-50';
    b.players[0].library.reverse();
    expect(encode(b, 0)).toEqual(encode(a, 0));
    // It does see its own hand.
    const c = structuredClone(a);
    c.objects[c.players[0].hand[0]].def = 'iko-8';
    expect(encode(c, 0)).not.toEqual(encode(a, 0));
  });

  it('reads the bot\'s view and its simulations (placeholder cards) the same as the real game', () => {
    const s = position();
    expect(encode(determinize(redact(s, 0)), 0)).toEqual(encode(s, 0));
  });

  it('a model saves and loads to the same scores', () => {
    const m = new ValueModel(8, 4).init(3);
    const s = position();
    const back = ValueModel.fromFile(JSON.parse(JSON.stringify(m.toFile())));
    expect(back.score(s, 0)).toBeCloseTo(m.score(s, 0), 5);
    expect(m.score(s, 0)).not.toBeCloseTo(m.score(s, 1), 5);
  });
});
