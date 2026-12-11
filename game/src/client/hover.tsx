// The card under the pointer, kept outside the page's own state: pointing at a card redraws only what shows it
// (the large preview), not a page with hundreds of cards on it.
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';

export interface Hover<T = string> {
  get(): T | null;
  set(x: T | null): void;
  subscribe(f: (x: T | null) => void): () => void;
}

export function useHover<T = string>(): Hover<T> {
  return useMemo(() => {
    let now: T | null = null;
    const subs = new Set<(x: T | null) => void>();
    return {
      get: () => now,
      set: (x) => { if (x !== now) { now = x; subs.forEach((f) => f(x)); } },
      subscribe: (f) => { subs.add(f); return () => { subs.delete(f); }; },
    };
  }, []);
}

/** Draws `children` for what's hovered now. */
export function Hovered<T = string>({ hover, children }: { hover: Hover<T>; children: (x: T | null) => ComponentChildren }) {
  const [x, setX] = useState<T | null>(hover.get);
  useEffect(() => { setX(hover.get); return hover.subscribe((v) => setX(() => v)); }, [hover]);
  return <>{children(x)}</>;
}
