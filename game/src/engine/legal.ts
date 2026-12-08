import { crewPower } from './state';
// Enumerating actions a player can take. Used by the UI (what's clickable) and by test bots.
import { apply, graveyardCost, graveyardPermit, libraryTopPermit, mustAttackers, possibleBlockers, RETRACE_DISCARD, retraceOf, retracing, targetCandidates, type Action } from './engine';
import { parseCost, xCount } from './mana';
import { activatedOf, manaColorsOf } from './abilities';
import { getDef } from './registry';
import { canBlock, isAttackablePlaneswalker } from './engine';
import { chars, obj } from './state';
import type { GameState, ObjId, PlayerId, Question, Target } from './types';
import type { SacrificeSpec, TargetSpec } from './def';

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
    case 'divide': {
      // Lethal to each blocker in order, the rest to the last option.
      // Each option first gets the minimum it must (Fury: at least 1 to each target).
      const min = q.minimum ?? 0;
      const out = q.options.map(() => min);
      let left = q.total - min * q.options.length;
      q.options.forEach((_, i) => { const k = i === q.options.length - 1 ? left : Math.min(left, Math.max(0, q.lethal[i] - min)); out[i] += k; left -= k; });
      if (q.mustKillFirst && out[out.length - 1] > 0 && !q.lethal.slice(0, -1).every((l, i) => out[i] >= l)) { out[0] += out[out.length - 1]; out[out.length - 1] = 0; }
      return out;
    }
  }
}

function randomTargets(s: GameState, specs: TargetSpec[], p: PlayerId, source: ObjId, r: Rnd, casting = false): Target[][] | null {
  const out: Target[][] = [];
  for (const spec of specs) {
    const c = targetCandidates(s, spec, p, source, out, casting);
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
    {
      // A random attack, then fallbacks for when it can't be made (Dáin's tax unpaid, a goaded creature left home).
      const goaded = mustAttackers(s, d.options);
      const attackers = sample(d.options, 0, d.options.length, r);
      // Some attackers go after a random planeswalker the opponent controls.
      const walkers = s.battlefield.filter((id) => isAttackablePlaneswalker(s, id));
      const at = walkers.length ? Object.fromEntries(attackers.filter(() => r() < 0.4).map((id) => [id, pick(walkers, r)])) : {};
      return { player: p, actions: [
        { type: 'attack', attackers, ...(Object.keys(at).length ? { at } : {}) },
        { type: 'attack', attackers },
        { type: 'attack', attackers: goaded },
        { type: 'attack', attackers: [] },
      ] };
    }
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
      for (const id of s.battlefield) { const o = obj(s, id); if (o.controller === p && o.faceDown && getDef(o.def).types.includes('Creature')) actions.push({ type: 'turnFaceUp', card: id }); }
      const sacFor = (spec: SacrificeSpec | undefined, source: ObjId): ObjId[] | undefined | null => {
        if (!spec) return undefined;
        const pool = spec.zone === 'hand' ? s.players[p].hand : spec.zone === 'graveyard' ? s.players[p].graveyard : s.battlefield;
        const opts = pool.filter((x) => (!spec.another || x !== source) && (spec.zone === undefined || x !== source) && obj(s, x).controller === p && spec.filter(s, obj(s, x), source));
        return opts.length < spec.count ? null : sample(opts, spec.count, spec.count, r);
      };
      const playable = [
        ...s.players[p].hand,
        ...s.mayPlay.filter((m) => m.player === p && m.untilTurn >= s.turn).map((m) => m.id),
        ...s.players[p].graveyard.filter((id) => s.objects[id] && (graveyardCost(s, s.objects[id]) !== undefined || graveyardPermit(s, p, s.objects[id]) !== undefined || retraceOf(s, p, s.objects[id]))),
        ...s.players[p].library.slice(0, 1).filter((id) => s.objects[id] && libraryTopPermit(s, p, s.objects[id]) !== undefined),
      ];
      for (const id of playable) {
        if (!s.objects[id]) continue;
        const o = obj(s, id);
        const def = getDef(o.def);
        // A modal double-faced card's back face (Witch Enchanter's land, The Sensational She-Hulk).
        if (def.modalBack && o.zone === 'hand') {
          const bd = getDef(def.modalBack);
          if (bd.types.includes('Land')) actions.push({ type: 'playLand', card: id, back: true });
          else { const t = randomTargets(s, bd.spell?.targets ?? [], p, id, r, true); if (t) actions.push({ type: 'cast', card: id, back: true, targets: t }); }
        }
        if (def.types.includes('Land')) {
          if (o.zone !== 'graveyard' || graveyardPermit(s, p, o) !== undefined || graveyardCost(s, o) !== undefined) actions.push({ type: 'playLand', card: id });
          continue;
        }
        // Try the card's different ways of being cast: its Adventure, kicked, an X, an alternative cost.
        const adventure = !!def.adventure && o.zone === 'hand' && r() < 0.5;
        const sp = adventure ? def.adventure!.spell : def.spell;
        const mode = sp?.modes ? Math.floor(r() * sp.modes.length) : undefined;
        const kicked = !adventure && def.kicker && o.zone !== 'graveyard' && r() < 0.5 ? 1 + Math.floor(r() * (def.kicker.multi ? 3 : 1)) : undefined;
        const specs = (!adventure ? def.spell?.targetsFor?.({ kicked }) : undefined) ?? (mode !== undefined ? sp!.modes![mode] : sp)?.targets ?? [];
        const t = randomTargets(s, specs, p, id, r, true);
        const altDef = !adventure && o.zone === 'hand' && def.altCosts?.length && r() < 0.5 ? def.altCosts[Math.floor(r() * def.altCosts.length)] : undefined;
        const sacrifice = sacFor(retracing(s, p, o) ? RETRACE_DISCARD : altDef?.sacrifice ?? (altDef?.skipAdditional ? undefined : (adventure ? def.adventure!.additionalCost : def.additionalCost)?.sacrifice), id);
        const returned = sacFor(altDef?.returnPermanent, id);
        if (!t || sacrifice === null || returned === null) continue;
        const x = xCount(adventure ? def.adventure!.cost : def.cost) ? Math.floor(r() * 4) : undefined;
        const phyrexianSymbols = parseCost(adventure ? def.adventure!.cost : altDef ? altDef.cost : def.cost).phyrexian?.length ?? 0;
        const phyrexian = phyrexianSymbols && r() < 0.5 ? 1 + Math.floor(r() * phyrexianSymbols) : undefined;
        // Bestow targets a creature only when cast for its bestow cost (extra random draws only then, so other cards' games don't change).
        const targets = altDef?.bestow ? randomTargets(s, def.spell?.targetsFor?.({ alt: altDef.name }) ?? [], p, id, r, true) : t;
        if (!targets) continue;
        actions.push({ type: 'cast', card: id, targets, mode, alt: altDef?.name, sacrifice, returned, kicked, x, adventure: adventure || undefined, phyrexian });
      }
      const sources = [...s.battlefield.filter((id) => obj(s, id).controller === p), ...s.players[p].hand, ...s.players[p].graveyard, ...(s.players[p].companion ?? [])];
      for (const id of sources) {
        const o = obj(s, id);
        activatedOf(s, o).forEach(({ ab }, i) => {
          if ((ab.zone ?? 'battlefield') !== o.zone) return;
          const t = randomTargets(s, ab.targets ?? [], p, id, r);
          const sacrifice = sacFor(ab.cost.sacrifice, id);
          if (!t || sacrifice === null) return;
          const hand = s.players[p].hand.filter((x) => x !== id);
          if (ab.cost.discard && hand.length < ab.cost.discard) return;
          const discard = ab.cost.discard ? sample(hand, ab.cost.discard, ab.cost.discard, r) : undefined;
          const exileOptions = ab.cost.exile ? s.players[p].graveyard.filter(x => ab.cost.exile!.filter(s, obj(s, x), id)) : [];
          if (ab.cost.exile && exileOptions.length < ab.cost.exile.count) return;
          const exile = ab.cost.exile ? sample(exileOptions, ab.cost.exile.count, ab.cost.exile.count, r) : undefined;
          let crew: ObjId[] | undefined;
          if (ab.cost.tapPower) {
            crew = [];
            let sum = 0;
            for (const x of s.battlefield) {
              const xo = obj(s, x);
              if (sum >= ab.cost.tapPower) break;
              if (x !== id && xo.controller === p && !xo.tapped && chars(s, xo).types.includes('Creature')) { crew.push(x); sum += crewPower(s, xo); }
            }
            if (sum < ab.cost.tapPower) return;
          } else if (ab.cost.tapOther) {
            const spec = ab.cost.tapOther;
            const opts = s.battlefield.filter((x) => x !== id && obj(s, x).controller === p && !obj(s, x).tapped && spec.filter(s, obj(s, x), id));
            if (opts.length < spec.count) return;
            crew = sample(opts, spec.count, spec.count, r);
          }
          const colors = ab.mana ? manaColorsOf(s, ab, o, sacrifice ?? []) : [];
          if (ab.mana && !ab.mana.fixed && !colors.length) return;
          const color = colors.length ? pick(colors, r) : pick(['W', 'U', 'B', 'R', 'G'] as const, r);
          const comboColors = ab.mana?.combo ? Array.from({ length: ab.mana.combo - 1 }, () => pick(colors.length ? colors : ['W', 'U', 'B', 'R', 'G'] as const, r)) : undefined;
          actions.push({ type: 'activate', source: id, ability: i, targets: t, color, ...(comboColors ? { colors: comboColors } : {}), sacrifice, discard, exile, crew });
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
  // Attack candidates are in order (the random attack first, then fallbacks); everything else is shuffled.
  const tries = s.pending?.kind === 'attackers' ? c.actions : [...c.actions].sort(() => r() - 0.5);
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
