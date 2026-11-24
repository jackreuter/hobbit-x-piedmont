// Enumerating actions a player can take. Used by the UI (what's clickable) and by test bots.
import { apply, possibleBlockers, targetCandidates, type Action } from './engine';
import { getDef } from './registry';
import { canBlock } from './engine';
import { obj } from './state';
import type { GameState, ObjId, PlayerId, Question, Target } from './types';
import type { TargetSpec } from './def';

type Rnd = () => number;
const pick = <T>(arr: T[], r: Rnd): T => arr[Math.floor(r() * arr.length)];
function sample<T>(arr: T[], min: number, max: number, r: Rnd): T[] {
  const n = min + Math.floor(r() * (Math.min(max, arr.length) - min + 1));
  const copy = [...arr];
  const out: T[] = [];
  while (out.length < n && copy.length) out.push(copy.splice(Math.floor(r() * copy.length), 1)[0]);
  return out;
}

export function randomAnswer(q: Question, r: Rnd): unknown {
  switch (q.kind) {
    case 'yesno': return r() < 0.8;
    case 'option': return Math.floor(r() * q.options.length);
    case 'objects': return sample(q.options, q.min, q.max, r);
    case 'targets': return sample(q.options.map((_, i) => i), q.min, q.max, r);
  }
}

function randomTargets(s: GameState, specs: TargetSpec[], p: PlayerId, source: ObjId, r: Rnd): Target[][] | null {
  const out: Target[][] = [];
  for (const spec of specs) {
    const c = targetCandidates(s, spec, p, source);
    const min = spec.min ?? 1;
    if (c.length < min) return null;
    out.push(sample(c, min, spec.max ?? 1, r));
  }
  return out;
}

/** A random candidate action for whoever must act now (may still be illegal, e.g. can't pay). */
export function randomCandidates(s: GameState, r: Rnd): { player: PlayerId; actions: Action[] } | null {
  const d = s.pending;
  if (!d || d.kind === 'gameOver') return null;
  const p = d.player;
  switch (d.kind) {
    case 'question':
      return { player: p, actions: [{ type: 'answer', value: randomAnswer(d.question, r) }] };
    case 'attackers':
      return { player: p, actions: [{ type: 'attack', attackers: sample(d.options, 0, d.options.length, r) }] };
    case 'blockers': {
      const blocks: { blocker: ObjId; attacker: ObjId }[] = [];
      const attackers = s.combat?.attackers ?? [];
      for (const b of possibleBlockers(s)) {
        if (r() < 0.5 || !attackers.length) continue;
        const legal = attackers.filter((a) => canBlock(s, obj(s, b), obj(s, a)));
        if (legal.length) blocks.push({ blocker: b, attacker: pick(legal, r) });
      }
      return { player: p, actions: [{ type: 'block', blocks }, { type: 'block', blocks: [] }] };
    }
    case 'priority': {
      const actions: Action[] = [];
      for (const id of s.players[p].hand) {
        const def = getDef(obj(s, id).def);
        if (def.types.includes('Land')) actions.push({ type: 'playLand', card: id });
        else {
          const t = randomTargets(s, def.spell?.targets ?? [], p, id, r);
          if (t) actions.push({ type: 'cast', card: id, targets: t });
        }
      }
      for (const id of s.battlefield) {
        const o = obj(s, id);
        if (o.controller !== p) continue;
        getDef(o.def).activated?.forEach((ab, i) => {
          const t = randomTargets(s, ab.targets ?? [], p, id, r);
          if (!t) return;
          let sacrifice: ObjId[] | undefined;
          if (ab.cost.sacrifice) {
            const opts = s.battlefield.filter((x) => x !== id && obj(s, x).controller === p && ab.cost.sacrifice!.filter(s, obj(s, x), id));
            if (opts.length < ab.cost.sacrifice.count) return;
            sacrifice = sample(opts, ab.cost.sacrifice.count, ab.cost.sacrifice.count, r);
          }
          actions.push({ type: 'activate', source: id, ability: i, targets: t, color: pick(['W', 'U', 'B', 'R', 'G'] as const, r), sacrifice });
        });
      }
      return { player: p, actions };
    }
  }
}

/** Play one random legal move. Returns the new state. */
export function randomStep(s: GameState, r: Rnd, passBias = 0.35): GameState {
  const c = randomCandidates(s, r);
  if (!c) return s;
  const tries = [...c.actions].sort(() => r() - 0.5);
  if (s.pending?.kind === 'priority' && (r() < passBias || !tries.length)) {
    return apply(s, c.player, { type: 'pass' }).state;
  }
  for (const a of tries) {
    const res = apply(s, c.player, a);
    if (!res.error) return res.state;
  }
  if (s.pending?.kind === 'priority') return apply(s, c.player, { type: 'pass' }).state;
  throw new Error(`bot found no legal action for ${s.pending?.kind}`);
}
