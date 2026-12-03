// The scoped chars() cache: reused only inside a block that can't change the state, thrown away after.
import { afterEach, describe, expect, it } from 'vitest';
import '../src/cards';
import { chars, charsCacheOptions, withCharsCache, withCharsCacheUntilChanged } from '../src/engine/state';
import { scenario } from './helpers';

const creature = () => {
  const s = scenario({ p0: { battlefield: ['iko-8'] } });
  const o = s.objects[s.battlefield[0]];
  expect(chars(s, o).types).toContain('Creature');
  return { s, o };
};

describe('scoped chars cache', () => {
  const verify = charsCacheOptions.verify;
  afterEach(() => { charsCacheOptions.verify = verify; });

  it('reuses characteristics inside a scope and recomputes after it', () => {
    const { s, o } = creature();
    charsCacheOptions.verify = false;
    const [a, b] = withCharsCache(s, () => [chars(s, o), chars(s, o)]);
    expect(b).toBe(a);
    expect(chars(s, o)).not.toBe(a);
  });

  it('verify mode catches a state change inside a read-only scope', () => {
    const { s, o } = creature();
    charsCacheOptions.verify = true;
    expect(() => withCharsCache(s, () => { o.counters['+1/+1'] = 1; })).toThrow(/state changed/);
  });

  it('verify mode catches a stale hit when a change is not reported', () => {
    const { s, o } = creature();
    charsCacheOptions.verify = true;
    expect(() => withCharsCacheUntilChanged(s, () => { chars(s, o); o.counters['+1/+1'] = 1; chars(s, o); })).toThrow(/stale/);
  });

  it('a reported change throws the cache away', () => {
    const { s, o } = creature();
    charsCacheOptions.verify = true;
    const p = chars(s, o).power;
    const after = withCharsCacheUntilChanged(s, (changed) => { chars(s, o); o.counters['+1/+1'] = 1; changed(); return chars(s, o).power; });
    expect(after).toBe(p + 1);
  });

  it('does not cache a different state object', () => {
    const { s, o } = creature();
    const t = structuredClone(s);
    charsCacheOptions.verify = false;
    withCharsCache(s, () => {
      chars(t, t.objects[o.id]);
      t.objects[o.id].counters['+1/+1'] = 1;
      expect(chars(t, t.objects[o.id]).power).toBe(chars(s, o).power + 1);
    });
  });
});
