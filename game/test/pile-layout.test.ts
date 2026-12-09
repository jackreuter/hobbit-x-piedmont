// Hand-arranged columns (draft picks, the builder's main deck).
import { describe, expect, it } from 'vitest';
import '../src/cards';
import { arrange, withColumnCount } from '../src/pile-layout';
import { BASICS } from '../src/cards';

const ISLAND = BASICS.U as string;
const sorted = (l: { cols: string[][]; side: string[] }) => [...l.cols.flat(), ...l.side].sort();

describe('pile layout', () => {
  it('keeps every card exactly once, dropping ones that are gone and placing new ones', () => {
    const l = arrange({ cols: [['lea-161', 'gone'], [], [], []], side: ['lea-83'] }, ['lea-161', 'lea-83', ISLAND, ISLAND]);
    expect(sorted(l)).toEqual(['lea-161', 'lea-83', ISLAND, ISLAND].sort());
    expect(l.side).toEqual(['lea-83']);
    expect(l.cols[0]).toEqual(['lea-161']);
  });
  it('puts a new card with the cards like it the player has gathered', () => {
    const l = arrange({ cols: [[], [], [ISLAND], []], side: [] }, [ISLAND, ISLAND]);
    expect(l.cols[2]).toEqual([ISLAND, ISLAND]);
  });
  it('never goes below four columns; removing one folds its cards into the one before', () => {
    const l = arrange(null, [ISLAND], { columns: 2 });
    expect(l.cols.length).toBe(4);
    const five = withColumnCount({ cols: [['a'], ['b'], ['c'], ['d'], ['e']], side: [] }, 4);
    expect(five.cols).toEqual([['a'], ['b'], ['c'], ['d', 'e']]);
    expect(withColumnCount(five, 3).cols.length).toBe(4);
  });
  it('ignores a sideboard where none is allowed (a deck main): those cards go back into columns', () => {
    const l = arrange({ cols: [[], [], [], []], side: [ISLAND] }, [ISLAND], { sideAllowed: false });
    expect(l.side).toEqual([]);
    expect(l.cols.flat()).toEqual([ISLAND]);
  });
});
