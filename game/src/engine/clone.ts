// A deep copy of plain data (objects, arrays, primitives), which is all a game state is. Several times faster than
// structuredClone, and copying the state is a large part of what the engine does (bots look ahead by playing moves out).
export function clone<T>(v: T): T {
  if (typeof v !== 'object' || v === null) {
    if (typeof v === 'function') throw new Error('a game state holds plain data only, not functions');
    return v;
  }
  if (Array.isArray(v)) {
    const n = v.length, out = new Array(n);
    for (let i = 0; i < n; i++) { const x = v[i]; out[i] = typeof x === 'object' && x !== null ? clone(x) : x; }
    return out as T;
  }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return structuredClone(v); // a Set, a Map...
  const out: Record<string, unknown> = {};
  for (const k in v) { const x = v[k]; out[k] = typeof x === 'object' && x !== null ? clone(x) : x; }
  return out as T;
}
