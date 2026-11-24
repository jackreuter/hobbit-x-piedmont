// Building blocks that card effects are written with.
import type { Ctx, TargetSpec } from './def';
import { getDef } from './registry';
import {
  chars, createToken, emit, exists, hasKw, isCreature, log, moveObject, nameOf, obj, opponent, snapshot,
} from './state';
import type { GameState, Keyword, ManaType, ObjId, PlayerId, Snapshot, Target } from './types';

export function draw(s: GameState, p: PlayerId, n = 1): void {
  for (let i = 0; i < n; i++) {
    const pl = s.players[p];
    if (pl.library.length === 0) {
      pl.drewFromEmpty = true;
      continue;
    }
    const id = moveObject(s, pl.library[0], 'hand')!;
    emit(s, { kind: 'draw', player: p, card: id });
  }
}

export function gainLife(s: GameState, p: PlayerId, n: number): void {
  if (n <= 0) return;
  s.players[p].life += n;
  emit(s, { kind: 'lifeGain', player: p, amount: n });
}

export function loseLife(s: GameState, p: PlayerId, n: number): void {
  if (n <= 0) return;
  s.players[p].life -= n;
  emit(s, { kind: 'lifeLoss', player: p, amount: n });
}

export function dealDamage(s: GameState, source: Snapshot, target: Target, amount: number, combat = false): void {
  if (amount <= 0) return;
  if (target.kind === 'player') {
    s.players[target.id].life -= amount;
    log(s, `${getDef(source.def).name} deals ${amount} to ${s.players[target.id].name}`);
    emit(s, { kind: 'lifeLoss', player: target.id, amount });
  } else {
    if (!exists(s, target.id, 'battlefield')) return;
    const o = obj(s, target.id);
    o.damage += amount;
    if (source.keywords.includes('deathtouch')) o.deathtouchDamage = true;
    log(s, `${getDef(source.def).name} deals ${amount} to ${nameOf(s, o.id)}`);
  }
  if (source.keywords.includes('lifelink')) gainLife(s, source.controller, amount);
  emit(s, { kind: 'damage', source, target, amount, combat });
}

export function destroy(s: GameState, id: ObjId): void {
  if (!exists(s, id, 'battlefield')) return;
  if (hasKw(s, obj(s, id), 'indestructible')) return;
  log(s, `${nameOf(s, id)} is destroyed`);
  moveObject(s, id, 'graveyard');
}

export function sacrifice(s: GameState, id: ObjId): void {
  if (!exists(s, id, 'battlefield')) return;
  log(s, `${nameOf(s, id)} is sacrificed`);
  moveObject(s, id, 'graveyard');
}

export function exile(s: GameState, id: ObjId): void {
  if (!exists(s, id)) return;
  moveObject(s, id, 'exile');
}

export function discard(s: GameState, id: ObjId): void {
  const o = obj(s, id);
  const snap = snapshot(s, o);
  log(s, `${s.players[o.owner].name} discards ${nameOf(s, id)}`);
  moveObject(s, id, 'graveyard');
  emit(s, { kind: 'discard', player: o.owner, card: snap });
}

export function addCounters(s: GameState, id: ObjId, counter: string, n: number): void {
  if (n <= 0 || !exists(s, id, 'battlefield')) return;
  const o = obj(s, id);
  o.counters[counter] = (o.counters[counter] ?? 0) + n;
  emit(s, { kind: 'counters', obj: id, counter, amount: n });
}

export function addMana(s: GameState, p: PlayerId, type: ManaType, n = 1): void {
  s.players[p].manaPool[type] += n;
}

export function makeTokens(s: GameState, def: string, p: PlayerId, n = 1, opts: { tapped?: boolean } = {}): ObjId[] {
  const ids: ObjId[] = [];
  for (let i = 0; i < n; i++) ids.push(createToken(s, def, p, opts).id);
  if (n > 0) log(s, `${s.players[p].name} creates ${n} ${getDef(def).name}`);
  return ids;
}

export function pump(s: GameState, ids: ObjId[], power: number, toughness: number): void {
  s.effects.push({ id: s.nextId++, kind: 'pt', objs: ids, power, toughness, until: 'eot', timestamp: s.timestamp++ });
}

export function grant(s: GameState, ids: ObjId[], keywords: Keyword[]): void {
  s.effects.push({ id: s.nextId++, kind: 'keywords', objs: ids, keywords, until: 'eot', timestamp: s.timestamp++ });
}

export function creaturesOf(s: GameState, p: PlayerId): ObjId[] {
  return s.battlefield.filter((id) => s.objects[id].controller === p && isCreature(s, s.objects[id]));
}

/** Look at the top n; choose any to put on the bottom. (Order of the rest is kept.) */
export function scry(ctx: Ctx, n: number): void {
  const { s, controller: p } = ctx;
  const top = s.players[p].library.slice(0, n);
  if (!top.length) return;
  const bottom = ctx.ask<ObjId[]>(p, {
    kind: 'objects', prompt: `Scry ${n}: choose cards to put on the bottom`, options: top, min: 0, max: top.length, reveal: top,
  });
  for (const id of bottom) {
    const lib = s.players[p].library;
    lib.splice(lib.indexOf(id), 1);
    lib.push(id);
  }
}

/** Look at the top n; choose any to put into your graveyard. */
export function surveil(ctx: Ctx, n: number): void {
  const { s, controller: p } = ctx;
  const top = s.players[p].library.slice(0, n);
  if (!top.length) return;
  const toGy = ctx.ask<ObjId[]>(p, {
    kind: 'objects', prompt: `Surveil ${n}: choose cards to put into your graveyard`, options: top, min: 0, max: top.length, reveal: top,
  });
  for (const id of toGy) moveObject(s, id, 'graveyard');
}

/** Amass [type] N. */
export function amass(ctx: Ctx, subtype: string, n: number): void {
  const { s, controller: p } = ctx;
  let army = s.battlefield.find((id) => s.objects[id].controller === p && chars(s, s.objects[id]).subtypes.includes('Army'));
  if (army === undefined) army = createToken(s, 'token-army', p).id;
  const o = obj(s, army);
  if (!chars(s, o).subtypes.includes(subtype)) o.extraSubtypes = [...(o.extraSubtypes ?? []), subtype];
  addCounters(s, army, '+1/+1', n);
}

/** Choose cards from a player's hand to discard (that player chooses). */
export function chooseAndDiscard(ctx: Ctx, p: PlayerId, n: number): void {
  const hand = ctx.s.players[p].hand;
  if (!hand.length) return;
  const k = Math.min(n, hand.length);
  const ids = ctx.ask<ObjId[]>(p, { kind: 'objects', prompt: `Discard ${k}`, options: [...hand], min: k, max: k });
  for (const id of ids) discard(ctx.s, id);
}

// ---------- targeting helpers ----------

const onBf = (s: GameState, t: Target) => t.kind === 'object' && exists(s, t.id, 'battlefield');

export const T = {
  creature: (prompt = 'Target creature'): TargetSpec => ({
    prompt, filter: (s, t) => onBf(s, t) && isCreature(s, obj(s, (t as { id: ObjId }).id)),
  }),
  creatureOpponentControls: (prompt = 'Target creature an opponent controls'): TargetSpec => ({
    prompt, filter: (s, t, c) => onBf(s, t) && isCreature(s, obj(s, (t as { id: ObjId }).id)) && obj(s, (t as { id: ObjId }).id).controller !== c,
  }),
  creatureYouControl: (prompt = 'Target creature you control'): TargetSpec => ({
    prompt, filter: (s, t, c) => onBf(s, t) && isCreature(s, obj(s, (t as { id: ObjId }).id)) && obj(s, (t as { id: ObjId }).id).controller === c,
  }),
  permanent: (prompt = 'Target permanent'): TargetSpec => ({ prompt, filter: (s, t) => onBf(s, t) }),
  artifactOpponentControls: (prompt = 'Target artifact an opponent controls'): TargetSpec => ({
    prompt, filter: (s, t, c) => onBf(s, t) && chars(s, obj(s, (t as { id: ObjId }).id)).types.includes('Artifact') && obj(s, (t as { id: ObjId }).id).controller !== c,
  }),
  opponent: (prompt = 'Target opponent'): TargetSpec => ({ prompt, filter: (_s, t, c) => t.kind === 'player' && t.id === opponent(c) }),
  player: (prompt = 'Target player'): TargetSpec => ({ prompt, filter: (_s, t) => t.kind === 'player' }),
};

export const firstObj = (ctx: Ctx, i = 0): ObjId | undefined => {
  const t = ctx.targets[i]?.[0];
  return t && t.kind === 'object' ? t.id : undefined;
};
export const firstPlayer = (ctx: Ctx, i = 0): PlayerId | undefined => {
  const t = ctx.targets[i]?.[0];
  return t && t.kind === 'player' ? t.id : undefined;
};
