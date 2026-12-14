// A fast deep copy for game states. The engine copies the whole game several times per action (apply
// is immutable, and tasks run on a draft), and lookahead bots apply hundreds of thousands of actions,
// so the copy dominates their time. structuredClone is general but slow on many small objects; game
// states are plain data (objects, arrays, primitives), which a direct recursive copy handles about 5x
// faster. Anything else (a Map, a Set, a class instance) falls back to structuredClone, and so does a
// structure too deep to be a game state (a cycle, say).
//
// One difference from structuredClone: two references to the same object become two separate copies.
// Game states are saved and restored as JSON, which does the same, so the engine can't depend on it.

const MAX_DEPTH = 64;

class TooDeep extends Error {}

function copy(x: unknown, depth: number): unknown {
  if (x === null || typeof x !== 'object') {
    if (typeof x === 'function') throw new Error('a game state holds plain data only, not functions');
    return x;
  }
  if (depth > MAX_DEPTH) throw new TooDeep();
  if (Array.isArray(x)) {
    const n = x.length, out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = copy(x[i], depth + 1);
    return out;
  }
  const proto = Object.getPrototypeOf(x);
  if (proto !== Object.prototype && proto !== null) return structuredClone(x);
  const out: Record<string, unknown> = {};
  for (const k in x as Record<string, unknown>) out[k] = copy((x as Record<string, unknown>)[k], depth + 1);
  return out;
}

export function clone<T>(x: T): T {
  try {
    return copy(x, 0) as T;
  } catch (e) {
    if (e instanceof TooDeep) return structuredClone(x);
    throw e;
  }
}
