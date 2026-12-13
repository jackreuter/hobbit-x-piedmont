// Fast combat math: what an attack and a set of blocks come to, from power, toughness and the combat keywords alone.
// It's an estimate (no triggers or tricks), but thousands of times cheaper than playing the combat out, so it can
// search for the best blocks and the best attacks; the engine then only plays out the few best.
import { canBlock } from '../engine/engine';
import { chars, obj, withCharsCache } from '../engine/state';
import type { GameObject, GameState, ObjId, PlayerId } from '../engine/types';
import { lifeWorth, permanentWorth, STATUS_WORTH, threatPenalty } from './position';

interface Fighter {
  id: ObjId; power: number; toughness: number; worth: number;
  first: boolean; regular: boolean; deathtouch: boolean; trample: boolean; lifelink: boolean; indestructible: boolean; menace: boolean; vigilance: boolean;
  controller: PlayerId; /** Untapped and allowed to block. */ blocks: boolean; /** Could attack next turn. */ attacks: boolean;
}
export interface Block { blocker: ObjId; attacker: ObjId }
/** attacker -> the planeswalker it attacks, or 'face'. Creatures not in it stay home. */
export type Attack = Map<ObjId, ObjId | 'face'>;

const DEAD = 1000;
/** Outcomes worked out for one combat before settling for the best so far (each takes a few microseconds). */
const MAX_WORK = 12000;

/** Everything about one combat that doesn't depend on who attacks or blocks. */
export class Combat {
  readonly fighters = new Map<ObjId, Fighter>();
  private readonly able = new Map<string, boolean>();
  readonly defender: PlayerId;
  private readonly walkers = new Map<ObjId, { loyalty: number; worth: number }>();
  /** The defender's creatures that can block in this combat. */
  readonly blockers: ObjId[];
  private readonly statusAtStake: number;
  private work = 0;

  constructor(private readonly s: GameState, readonly attacker: PlayerId) {
    this.defender = (1 - attacker) as PlayerId;
    withCharsCache(s, () => {
      for (const id of s.battlefield) {
        const o = s.objects[id], c = chars(s, o);
        if (c.types.includes('Creature')) this.fighters.set(id, this.fighter(o));
        if (o.controller === this.defender && c.types.includes('Planeswalker')) this.walkers.set(id, { loyalty: o.counters.loyalty ?? 0, worth: permanentWorth(s, o) });
      }
    });
    this.blockers = [...this.fighters.values()].filter((f) => f.controller === this.defender && f.blocks).map((f) => f.id);
    this.statusAtStake = (s.monarch === this.defender ? 2 * STATUS_WORTH : 0) + (s.initiative === this.defender ? 2 * STATUS_WORTH : 0);
  }

  private fighter(o: GameObject): Fighter {
    const c = chars(this.s, o), k = c.keywords as Set<string>, double = k.has('double strike');
    return {
      id: o.id, power: Math.max(0, c.preventDamageDealt ? 0 : c.power), toughness: c.toughness - o.damage, worth: permanentWorth(this.s, o),
      first: double || k.has('first strike'), regular: double || !k.has('first strike'), deathtouch: k.has('deathtouch'), trample: k.has('trample'),
      lifelink: k.has('lifelink'), indestructible: k.has('indestructible'), menace: k.has('menace'), vigilance: k.has('vigilance'),
      controller: o.controller, blocks: !o.tapped && !c.cantBlock, attacks: c.power > 0 && !c.cantAttack && !k.has('defender'),
    };
  }

  can(blocker: ObjId, attacker: ObjId): boolean {
    const k = `${blocker}>${attacker}`;
    let v = this.able.get(k);
    if (v === undefined) this.able.set(k, v = withCharsCache(this.s, () => canBlock(this.s, obj(this.s, blocker), obj(this.s, attacker))));
    return v;
  }

  /** How this combat turns out for the defender, in points (see position.ts). `counter`: count what they could hit back with. */
  outcome(attack: Attack, blocks: ReadonlyMap<ObjId, ObjId>, counter = false): number {
    this.work++;
    const on = new Map<ObjId, Fighter[]>();
    for (const [b, a] of blocks) { const list = on.get(a); if (list) list.push(this.fighters.get(b)!); else on.set(a, [this.fighters.get(b)!]); }
    const life = this.s.players[this.defender].life;
    const dead = new Set<ObjId>(), hits = new Map<ObjId, number>();
    let face = 0, v = 0, gained = 0, theirGain = 0;
    const hit = (at: ObjId | 'face', n: number) => { if (at === 'face') face += n; else hits.set(at, (hits.get(at) ?? 0) + n); };
    for (const [id, at] of attack) {
      const a = this.fighters.get(id)!;
      const bs = on.get(id);
      if (!bs || (a.menace && bs.length < 2)) {
        const n = a.power * (a.first && a.regular ? 2 : 1);
        hit(at, n);
        if (a.lifelink) theirGain += n;
        continue;
      }
      const left = new Map(bs.map((b) => [b, b.toughness]));
      let mine = a.toughness, alive = true;
      for (const step of ['first', 'regular'] as const) {
        let damage = alive && a[step] ? a.power : 0;
        const standing = bs.filter((b) => !dead.has(b.id));
        const back = standing.filter((b) => b[step]);
        if (damage) {
          if (a.lifelink) theirGain += damage;
          // Kill the most valuable blockers it can.
          for (const b of [...standing].sort((x, y) => y.worth - x.worth)) {
            const need = a.deathtouch ? 1 : Math.max(1, left.get(b)!);
            if (b.indestructible && !a.trample) continue;
            if (need > damage) { if (!a.deathtouch) continue; }
            else { damage -= need; left.set(b, left.get(b)! - need); if (!b.indestructible) dead.add(b.id); }
          }
          if (a.trample && damage > 0 && standing.every((b) => dead.has(b.id) || b.indestructible)) hit(at, damage);
        }
        for (const b of back) {
          mine -= b.power;
          if (b.lifelink) gained += b.power;
          if (!a.indestructible && (mine <= 0 || (b.deathtouch && b.power > 0))) alive = false;
        }
        if (!alive) dead.add(id);
      }
    }
    for (const id of dead) v += this.fighters.get(id)!.worth * (attack.has(id) ? 1 : -1);
    const after = life - face + gained;
    // Dying is the worst there is; being nearer to surviving is still better, so a search can find its way there.
    if (after <= 0 || life - face <= 0) return -DEAD + after + 0.01 * v;
    v += lifeWorth(after) - lifeWorth(life);
    const theirLife = this.s.players[this.attacker].life;
    if (theirGain) v -= lifeWorth(theirLife + theirGain) - lifeWorth(theirLife);
    for (const [w, n] of hits) { const pw = this.walkers.get(w); if (pw) v -= n >= pw.loyalty ? pw.worth : 0.9 * n; }
    if (face > 0) v -= this.statusAtStake;
    if (counter) v += this.hitBack(attack, dead);
    return v;
  }

  /** What the defender's survivors threaten next turn, with the attackers tapped (points for the defender). */
  private hitBack(attack: Attack, dead: ReadonlySet<ObjId>): number {
    const s = this.s, mine: ObjId[] = [], theirs: Fighter[] = [];
    for (const [id, f] of this.fighters) {
      if (dead.has(id)) continue;
      if (f.controller === this.attacker) { if (f.blocks && (!attack.has(id) || f.vigilance)) mine.push(id); }
      else if (f.attacks) theirs.push(f);
    }
    let damage = 0;
    const free = new Set(mine);
    for (const f of theirs.sort((x, y) => y.power - x.power)) {
      const b = [...free].find((x) => this.can(x, f.id));
      if (b === undefined) damage += f.power * (f.first && f.regular ? 2 : 1); else { free.delete(b); if (f.trample) damage += Math.max(0, f.power - this.fighters.get(b)!.toughness); }
    }
    return threatPenalty(damage, s.players[this.attacker].life);
  }

  /** The best ways to block this attack, best first (up to `keep`), by improving one or two blockers at a time. */
  blocksFor(attack: Attack, keep: number, pairs = true, counter = false): { blocks: Block[]; value: number }[] {
    const seen = new Map<string, { blocks: Map<ObjId, ObjId>; value: number }>();
    const value = (m: Map<ObjId, ObjId>) => {
      const k = this.blockers.map((b) => m.get(b) ?? 0).join();
      let x = seen.get(k);
      if (!x) seen.set(k, x = { blocks: m, value: this.outcome(attack, m, counter) });
      return x.value;
    };
    const attackers = [...attack.keys()];
    const free = this.blockers.filter((b) => attackers.some((a) => this.can(b, a)));
    let best = new Map<ObjId, ObjId>(), bestV = value(best);
    for (let round = 0; round < 12 && this.work < MAX_WORK; round++) {
      let next = best, nextV = bestV;
      const attempt = (m: Map<ObjId, ObjId>) => { const v = value(m); if (v > nextV + 1e-6) { next = m; nextV = v; } };
      for (const b of free) {
        if (best.has(b)) { const m = new Map(best); m.delete(b); attempt(m); }
        for (const a of attackers) if (best.get(b) !== a && this.can(b, a)) attempt(new Map(best).set(b, a));
      }
      if (pairs && free.length <= 12) for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) for (const a of attackers) {
        if ((best.get(free[i]) === a && best.get(free[j]) === a) || !this.can(free[i], a) || !this.can(free[j], a)) continue;
        attempt(new Map(best).set(free[i], a).set(free[j], a));
      }
      if (next === best) break;
      best = next; bestV = nextV;
    }
    // A creature with menace blocked by one creature isn't a legal block.
    const legal = (m: Map<ObjId, ObjId>) => [...m.values()].every((a) => !this.fighters.get(a)!.menace || [...m.values()].filter((x) => x === a).length >= 2);
    return [...seen.values()].filter((x) => legal(x.blocks)).sort((x, y) => y.value - x.value).slice(0, keep)
      .map((x) => ({ blocks: [...x.blocks].map(([blocker, attacker]) => ({ blocker, attacker })), value: x.value }));
  }

  /** The best attacks with these creatures against the best blocks, best first. */
  attacks(options: ObjId[], starts: Attack[], keep: number, limit = 250): { attack: Attack; value: number }[] {
    const places: (ObjId | 'face')[] = ['face', ...this.walkers.keys()];
    const seen = new Map<string, { attack: Attack; value: number }>();
    const value = (a: Attack): number => {
      const k = options.map((id) => a.get(id) ?? 0).join();
      let x = seen.get(k);
      if (!x) seen.set(k, x = { attack: a, value: -(this.blocksFor(a, 1, this.blockers.length * a.size <= 20, true)[0]?.value ?? 0) });
      return x.value;
    };
    value(new Map());
    const all = places.map((p): Attack => new Map(options.map((id) => [id, p])));
    for (const start of [new Map() as Attack, ...starts, ...all]) {
      let best = start, bestV = value(best);
      while (seen.size < limit && this.work < MAX_WORK) {
        let next = best, nextV = bestV;
        for (const id of options) for (const p of [undefined, ...places]) {
          if (best.get(id) === p || seen.size >= limit || this.work >= MAX_WORK) continue;
          const m = new Map(best);
          if (p === undefined) m.delete(id); else m.set(id, p);
          const v = value(m);
          if (v > nextV + 1e-6) { next = m; nextV = v; }
        }
        if (next === best) break;
        best = next; bestV = nextV;
      }
    }
    return [...seen.values()].sort((x, y) => y.value - x.value).slice(0, keep);
  }
}

/** The attack being made right now, for the side that must block it. */
export function currentAttack(s: GameState): Attack {
  return new Map((s.combat?.attackers ?? []).filter((id) => s.objects[id] && chars(s, s.objects[id]).types.includes('Creature')).map((id) => [id, s.combat?.at?.[id] ?? 'face']));
}
