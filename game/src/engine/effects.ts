import { simultaneousZoneChanges } from './state';
// Building blocks that card effects are written with.
import { canAttach, colorsOfSource, kindOfSource, protectedFrom } from './protection';
import type { Ctx, TargetSpec } from './def';
import { getDef, registerSpecial } from './registry';
import { shuffle } from './rng';
import {
  chars, createObject, createToken, emit, exists, hasKw, isCreature, log, lostAbilities, moveObject, nameOf, obj, opponent, snapshot,
} from './state';
import type { Duration, GameObject, GameState, Keyword, ManaType, ObjId, PlayerId, Snapshot, Special, StackItem, Target } from './types';

export function draw(s: GameState, p: PlayerId, n = 1): void {
  // Quantum Riddler: "As long as you have one or fewer cards in hand, if you would draw one or more cards, you draw that many cards plus one instead."
  if (n > 0 && s.players[p].hand.length <= 1) n += s.battlefield.filter((id) => { const x = s.objects[id]; return x.controller === p && getDef(x.def).drawsPlusOne && !lostAbilities(s, x); }).length;
  for (let i = 0; i < n; i++) {
    // Bard, King of Dale: every draw except the first in your draw step becomes two.
    const firstInDrawStep = s.step === 'draw' && s.active === p && !s.turnFlags[`drawStep:${p}`];
    if (s.step === 'draw' && s.active === p) s.turnFlags[`drawStep:${p}`] = true;
    const doublers = firstInDrawStep ? 0 : s.battlefield.filter(id => s.objects[id].controller === p && getDef(s.objects[id].def).drawsTwo && !chars(s, s.objects[id]).noAbilities).length;
    for (let k = 0; k < 2 ** doublers; k++) {
      const pl = s.players[p];
      // Narset, Parter of Veils: an opponent's permanent can limit you to one card each turn.
      if (drawsThisTurn(s, p) >= 1 && s.battlefield.some((id) => { const x = s.objects[id]; return x.controller !== p && getDef(x.def).limitsOpponentDraws && !lostAbilities(s, x); })) {
        log(s, `${pl.name} can't draw more than one card this turn`);
        continue;
      }
      // Hullbreacher: "If an opponent would draw a card except the first one they draw in each of their draw steps, instead you create a Treasure."
      if (!(firstInDrawStep && k === 0)) {
        const thief = s.battlefield.find((id) => { const x = s.objects[id]; return x.controller !== p && getDef(x.def).stealsOpponentDraws && !lostAbilities(s, x); });
        if (thief !== undefined) { makeTokens(s, 'token-treasure', s.objects[thief].controller); continue; }
      }
      if (pl.library.length === 0) {
        // Jace, Wielder of Mysteries: drawing from an empty library wins the game instead.
        if (s.battlefield.some((id) => { const x = s.objects[id]; return x.controller === p && getDef(x.def).winsDrawingFromEmpty && !lostAbilities(s, x); })) {
          s.turnFlags[`wins:${p}`] = true;
          continue;
        }
        pl.drewFromEmpty = true;
        continue;
      }
      const id = moveObject(s, pl.library[0], 'hand')!;
      s.turnFlags[`draws:${p}`] = (Number(s.turnFlags[`draws:${p}`]) || 0) + 1;
      emit(s, { kind: 'draw', player: p, card: id });
    }
  }
}

/** How many cards p has drawn this turn. */
export const drawsThisTurn = (s: GameState, p: PlayerId): number => Number(s.turnFlags[`draws:${p}`]) || 0;

export function gainLife(s: GameState, p: PlayerId, n: number): void {
  if (n <= 0 || s.players[p].noLifeGain) return;
  s.players[p].life += n;
  emit(s, { kind: 'lifeGain', player: p, amount: n });
}

export function loseLife(s: GameState, p: PlayerId, n: number): void {
  if (n <= 0) return;
  if (s.turnFlags[`noLifeLoss:${p}`]) return; // Courageous Resolve's fateful hour
  s.players[p].life -= n;
  emit(s, { kind: 'lifeLoss', player: p, amount: n });
}

export function dealDamage(s: GameState, source: Snapshot, target: Target, amount: number, combat = false): number {
  if (amount <= 0) return 0;
  const live = s.objects[source.id];
  const noPrevention = !!s.turnFlags.noPrevention || s.battlefield.some((id) => {
    const x = s.objects[id], f = getDef(x.def).damageCantBePrevented;
    return !!f && !lostAbilities(s, x) && f(s, x, source, combat);
  });
  if (!noPrevention && live && live.zone === 'battlefield' && chars(s, live).preventDamageDealt) return 0; // prevented
  if (!noPrevention && s.turnFlags[`preventFrom:${source.controller}`] && (live ? chars(s, live).types : source.types).includes('Creature')) return 0; // Thwart the Enemy
  // Isengard Unleashed: triple damage to an opponent or their permanents.
  if (s.turnFlags[`triple:${source.controller}`]) {
    const victim = target.kind === 'player' ? target.id : s.objects[target.id]?.controller;
    if (victim !== undefined && victim !== source.controller) amount *= 3;
  }
  // Protection prevents the damage event and any consequences of dealing damage.
  if (!noPrevention && target.kind === 'object' && s.objects[target.id] && protectedFrom(s, s.objects[target.id], live?.zone === 'battlefield' ? live.controller : source.controller, colorsOfSource(s, source), kindOfSource(s, source))) return 0;
  // Shelob: remember creatures a Spider damaged this turn (and whose Spider it was).
  if (target.kind === 'object' && s.objects[target.id] && (live ? chars(s, live).subtypes : source.subtypes ?? []).includes('Spider')) {
    const t = s.objects[target.id];
    t.memory = { ...(t.memory ?? {}), spiderTurn: s.turn, spiderBy: source.controller };
  }
  if (!noPrevention && target.kind === 'player' && s.players[target.id].protectedFromEverything) return 0; // The One Ring
  const infect = source.keywords.includes('infect');
  if (target.kind === 'player' && infect) {
    // Infect: damage to a player gives poison counters instead of causing life loss.
    s.players[target.id].poison = (s.players[target.id].poison ?? 0) + amount;
    log(s, `${getDef(source.def).name} gives ${s.players[target.id].name} ${amount} poison counter${amount === 1 ? '' : 's'}`);
  } else if (target.kind === 'player') {
    if (!s.turnFlags[`noLifeLoss:${target.id}`]) s.players[target.id].life -= amount;
    log(s, `${source.faceDown ? 'Face-down creature' : getDef(source.def).name} deals ${amount} to ${s.players[target.id].name}`);
    if (!s.turnFlags[`noLifeLoss:${target.id}`]) emit(s, { kind: 'lifeLoss', player: target.id, amount });
  } else {
    if (!exists(s, target.id, 'battlefield')) return 0;
    const o = obj(s, target.id);
    const types = chars(s, o).types;
    // Damage to a planeswalker removes that many loyalty counters (CR 120.3c); a creature marks damage (120.3e).
    if (types.includes('Planeswalker')) {
      const loyalty = o.counters.loyalty ?? 0;
      if (loyalty > 0) o.counters.loyalty = Math.max(0, loyalty - amount);
    }
    if (infect && types.includes('Creature')) o.counters['-1/-1'] = (o.counters['-1/-1'] ?? 0) + amount; // infect: -1/-1 counters instead of damage
    else if (types.includes('Creature') || !types.includes('Planeswalker')) {
      o.damage += amount;
      if (source.keywords.includes('deathtouch')) o.deathtouchDamage = true;
    }
    log(s, `${source.faceDown ? 'Face-down creature' : getDef(source.def).name} deals ${amount} to ${nameOf(s, o.id)}`);
  }
  if (source.keywords.includes('lifelink')) gainLife(s, source.controller, amount);
  emit(s, { kind: 'damage', source, target, amount, combat });
  // Combat damage to the monarch makes the attacking creature's controller the monarch (CR 724.2).
  if (combat && target.kind === 'player' && s.monarch === target.id && source.controller !== target.id) becomeMonarch(s, source.controller);
  // Combat damage to the player with the initiative: the attacking creature's controller takes it (CR 725.2).
  if (combat && target.kind === 'player' && s.initiative === target.id && source.controller !== target.id) takeInitiative(s, source.controller);
  // Forth Eorlingas!: combat damage to a player this turn makes its caster the monarch.
  if (combat && target.kind === 'player' && target.id !== source.controller && s.turnFlags[`monarchOnCombatDamage:${source.controller}`]) becomeMonarch(s, source.controller);
  return amount;
}

/** Transform a permanent: it becomes its other face (the same object). False if it has no other face. */
export function transform(s: GameState, id: ObjId): boolean {
  const o = s.objects[id];
  // A token copy of a card can't transform; a double-faced token (Incubator) can.
  if (!o || o.zone !== 'battlefield' || (o.token && !getDef(o.def).token)) return false;
  const d = getDef(o.def);
  const to = d.back ?? d.frontFace;
  if (!to) return false;
  const from = o.def;
  o.def = to;
  log(s, `${d.name} transforms into ${getDef(to).name}`);
  emit(s, { kind: 'transform', obj: id, from, to });
  return true;
}

/** The Undercity's stand-in source: dungeon room abilities come from a dungeon card, not a permanent. */
export function dungeonSource(p: PlayerId): Snapshot {
  return { id: -1, def: 'dungeon-undercity', owner: p, controller: p, zone: 'exile', counters: {}, power: 0, toughness: 0, types: [], subtypes: [], keywords: [] } as unknown as Snapshot;
}

/** Venture into the Undercity: a trigger that moves p to the next room and resolves that room (cards/vintage/initiative.ts). */
export function ventureUndercity(s: GameState, p: PlayerId): void {
  s.triggerQueue.push({ def: 'dungeon-undercity', ability: -1, controller: p, sourceId: -1, source: dungeonSource(p), event: { kind: 'initiative', player: p }, special: { name: 'ventureUndercity', data: {} } });
}

/** "You take the initiative": you get it (if you didn't have it) and venture into the Undercity (CR 725.2). */
export function takeInitiative(s: GameState, p: PlayerId): void {
  if (s.initiative !== p) {
    const from = s.initiative;
    s.initiative = p;
    log(s, `${s.players[p].name} takes the initiative${from !== undefined ? ` from ${s.players[from].name}` : ''}`);
    emit(s, { kind: 'initiative', player: p });
  }
  ventureUndercity(s, p);
}

export const completedDungeon = (s: GameState, p: PlayerId) => (s.dungeonsCompleted?.[p] ?? 0) > 0;

/** "You become the monarch." */
export function becomeMonarch(s: GameState, p: PlayerId): void {
  if (s.monarch === p) return;
  const from = s.monarch;
  s.monarch = p;
  log(s, `${s.players[p].name} becomes the monarch${from !== undefined ? ` (${s.players[from].name} no longer is)` : ''}`);
  emit(s, { kind: 'monarch', player: p });
}

export function destroy(s: GameState, id: ObjId): void {
  if (!exists(s, id, 'battlefield')) return;
  if (hasKw(s, obj(s, id), 'indestructible')) return;
  log(s, `${nameOf(s, id)} is destroyed`);
  moveObject(s, id, 'graveyard');
}

/**
 * Who controls the spell or ability resolving right now (set by the engine around resolution), for "spells and
 * abilities your opponents control can't cause you to ..." (Tamiyo). Costs are paid outside it (asCost).
 */
let causedBy: PlayerId | null = null;
export function whileResolving<T>(p: PlayerId, fn: () => T): T {
  const before = causedBy; causedBy = p;
  try { return fn(); } finally { causedBy = before; }
}
/** A cost being paid (e.g. ward's "sacrifice permanents"): not something an effect causes. */
export function asCost<T>(fn: () => T): T {
  const before = causedBy; causedBy = null;
  try { return fn(); } finally { causedBy = before; }
}
/** Tamiyo, Collector of Tales: can the resolving spell or ability make p discard or sacrifice? */
export function shieldedFromOpponent(s: GameState, p: PlayerId): boolean {
  return causedBy !== null && causedBy !== p && s.battlefield.some((id) => { const x = s.objects[id]; return x.controller === p && !!getDef(x.def).shieldsDiscardSacrifice && !lostAbilities(s, x); });
}

export function sacrifice(s: GameState, id: ObjId): void {
  if (!exists(s, id, 'battlefield')) return;
  if (shieldedFromOpponent(s, obj(s, id).controller)) { log(s, `${s.players[obj(s, id).controller].name} can't be made to sacrifice ${nameOf(s, id)}`); return; }
  log(s, `${nameOf(s, id)} is sacrificed`);
  sacrificeQuiet(s, id);
}

/** Sacrifice without a log line (costs); tells triggers it was a sacrifice. */
export function sacrificeQuiet(s: GameState, id: ObjId): ObjId | null {
  const o = obj(s, id);
  if (shieldedFromOpponent(s, o.controller)) { log(s, `${s.players[o.controller].name} can't be made to sacrifice ${nameOf(s, id)}`); return null; }
  const snap = snapshot(s, o);
  const n = moveObject(s, id, 'graveyard');
  emit(s, { kind: 'sacrifice', obj: snap, controller: o.controller, newId: n });
  return n;
}

export function exile(s: GameState, id: ObjId): void {
  if (!exists(s, id)) return;
  moveObject(s, id, 'exile');
}

export function discard(s: GameState, id: ObjId): void {
  const o = obj(s, id);
  if (shieldedFromOpponent(s, o.owner)) { log(s, `${s.players[o.owner].name} can't be made to discard ${nameOf(s, id)}`); return; }
  const snap = snapshot(s, o);
  log(s, `${s.players[o.owner].name} discards ${nameOf(s, id)}`);
  const n = moveObject(s, id, 'graveyard');
  if (n !== null) s.turnFlags[`discarded:${n}`] = true; // for mayhem
  emit(s, { kind: 'discard', player: o.owner, card: snap, newId: n });
}

export function addCounters(s: GameState, id: ObjId, counter: string, n: number): void {
  if (n <= 0 || !exists(s, id, 'battlefield')) return;
  const o = obj(s, id);
  // "That many plus one" replacements (Kami of Whispered Hopes, Mauhúr).
  for (const pid of s.battlefield) {
    const src = s.objects[pid];
    const f = getDef(src.def).counterBonus;
    if (f && !chars(s, src).noAbilities) n += f(s, src, o, counter);
  }
  const before = o.counters[counter] ?? 0;
  o.counters[counter] = before + n;
  o.memory = { ...(o.memory ?? {}), [`counterAt:${counter}`]: s.timestamp++ };
  emit(s, { kind: 'counters', obj: id, counter, amount: n, before });
}

export function addMana(s: GameState, p: PlayerId, type: ManaType, n = 1): void {
  s.players[p].manaPool[type] += n;
}

export function makeTokens(s: GameState, def: string, p: PlayerId, n = 1, opts: { tapped?: boolean; memory?: GameObject['memory']; extraSubtypes?: string[] } = {}): ObjId[] {
  const ids: ObjId[] = [];
  // Token doublers (Bard, King of Dale).
  for (const id of s.battlefield) {
    const o = s.objects[id];
    const m = getDef(o.def).tokenMultiplier;
    if (m && o.controller === p && !chars(s, o).noAbilities) n *= m;
  }
  simultaneousZoneChanges(s, [], () => { for (let i = 0; i < n; i++) ids.push(createToken(s, def, p, opts).id); });
  if (n > 0) log(s, `${s.players[p].name} creates ${n} ${getDef(def).name}`);
  return ids;
}

export function pump(s: GameState, ids: ObjId[], power: number, toughness: number): void {
  s.effects.push({ id: s.nextId++, kind: 'pt', objs: ids, power, toughness, until: 'eot', timestamp: s.timestamp++ });
}

export function grant(s: GameState, ids: ObjId[], keywords: Keyword[], until: Duration = 'eot'): void {
  s.effects.push({ id: s.nextId++, kind: 'keywords', objs: ids, keywords, until, timestamp: s.timestamp++ });
}

export function creaturesOf(s: GameState, p: PlayerId): ObjId[] {
  return s.battlefield.filter((id) => s.objects[id].controller === p && isCreature(s, s.objects[id]));
}

/** Choose an explicit card order, as picked. For the bottom of a library: put there one at a time, so the last is the very bottom. */
export function orderCards(ctx: Ctx, ids: ObjId[], prompt: string): ObjId[] {
  return ids.length < 2 || new Set(ids.map(id => ctx.s.objects[id].def)).size === 1 ? ids : ctx.ask<ObjId[]>(ctx.controller, { kind: 'objects', prompt, options: ids, min: ids.length, max: ids.length, reveal: ids });
}

/**
 * Choose the order of cards going on top of a library, as they'd be put there by hand: one at a time, so the last
 * one picked is the top card. Returns them top card first (library order). `look`: ask even when the order can't
 * matter, since the question is also how the player sees the cards.
 */
export function orderForTop(ctx: Ctx, ids: ObjId[], prompt = 'Put these on top of your library (last = top)', look = false): ObjId[] {
  if (ids.length < 2 || (!look && new Set(ids.map((id) => ctx.s.objects[id].def)).size === 1)) return ids;
  return [...ctx.ask<ObjId[]>(ctx.controller, { kind: 'objects', prompt, options: ids, min: ids.length, max: ids.length, reveal: ids })].reverse();
}

/** Scry: both retained and bottomed cards can be ordered. */
export function scry(ctx: Ctx, n: number): void {
  if (n <= 0) return;
  const { s, controller: p } = ctx;
  const lib = s.players[p].library;
  const top = lib.slice(0, n);
  const bottom = top.length ? ctx.ask<ObjId[]>(p, { kind: 'objects', prompt: `Scry ${n}: choose cards to put on the bottom`, options: top, min: 0, max: top.length, reveal: top }) : [];
  const keep = orderForTop(ctx, top.filter(id => !bottom.includes(id)), 'Order the cards to keep on top (last = top)');
  const orderedBottom = orderCards(ctx, bottom, 'Order the cards on the bottom (last = very bottom)');
  lib.splice(0, top.length);
  lib.unshift(...keep);
  lib.push(...orderedBottom);
  scried(s, p, false);
}

/** Note that p scried or surveilled (for "whenever you scry" and "if you've scried this turn"). */
function scried(s: GameState, p: PlayerId, surveil: boolean): void {
  s.turnFlags[`scried:${p}`] = true;
  emit(s, { kind: 'scry', player: p, surveil });
}

/** Look at the top n; choose any to put into your graveyard. */
export function surveil(ctx: Ctx, n: number): void {
  if (n <= 0) return;
  const { s, controller: p } = ctx;
  const top = s.players[p].library.slice(0, n);
  const toGy = top.length ? ctx.ask<ObjId[]>(p, { kind: 'objects', prompt: `Surveil ${n}: choose cards to put into your graveyard`, options: top, min: 0, max: top.length, reveal: top }) : [];
  const keep = orderForTop(ctx, top.filter(id => !toGy.includes(id)), 'Order the cards to keep on top (last = top)');
  for (const id of toGy) moveObject(s, id, 'graveyard');
  s.players[p].library.splice(0, keep.length, ...keep);
  scried(s, p, true);
}

/** Amass [type] N. */
export function amass(ctx: Ctx, subtype: string, n: number): ObjId {
  const { s, controller: p } = ctx;
  let armies = s.battlefield.filter(id => s.objects[id].controller === p && chars(s, s.objects[id]).subtypes.includes('Army'));
  if (!armies.length) { makeTokens(s, 'token-army', p, 1, { extraSubtypes: [subtype] }); armies = s.battlefield.filter(id => s.objects[id].controller === p && chars(s, s.objects[id]).subtypes.includes('Army')); }
  const army = armies.length === 1 ? armies[0] : ctx.ask<ObjId[]>(p, { kind: 'objects', prompt: 'Choose an Army to amass', options: armies, min: 1, max: 1 })[0];
  const o = obj(s, army);
  if (!chars(s, o).subtypes.includes(subtype)) o.extraSubtypes = [...(o.extraSubtypes ?? []), subtype];
  addCounters(s, army, '+1/+1', n);
  return army;
}

/** Choose cards from a player's hand to discard (that player chooses). */
export function chooseAndDiscard(ctx: Ctx, p: PlayerId, n: number): void {
  if (shieldedFromOpponent(ctx.s, p)) { log(ctx.s, `${ctx.s.players[p].name} can't be made to discard`); return; }
  const hand = ctx.s.players[p].hand;
  if (!hand.length) return;
  const k = Math.min(n, hand.length);
  const ids = ctx.ask<ObjId[]>(p, { kind: 'objects', prompt: `Discard ${k}`, options: [...hand], min: k, max: k });
  for (const id of ids) discard(ctx.s, id);
}

// ---------- targeting helpers ----------

const onBf = (s: GameState, t: Target) => t.kind === 'object' && exists(s, t.id, 'battlefield');

export const T = {
  /** Any permanent matching a predicate. */
  where: (prompt: string, pred: (s: GameState, o: GameObject, controller: PlayerId, sourceId: ObjId) => boolean, opts: { min?: number; max?: number } = {}): TargetSpec => ({
    prompt, ...opts, filter: (s, t, c, src) => onBf(s, t) && pred(s, obj(s, (t as { id: ObjId }).id), c, src),
  }),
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

// ---------- session 2 helpers ----------

export function untap(s: GameState, id: ObjId): void {
  if (!exists(s, id, 'battlefield')) return;
  const o = obj(s, id);
  // Stun counters: "If a permanent with a stun counter would become untapped, remove one from it instead."
  if (o.tapped && (o.counters.stun ?? 0) > 0) { o.counters.stun -= 1; log(s, `${nameOf(s, id)} stays tapped (a stun counter is removed)`); return; }
  o.tapped = false;
}

export function tap(s: GameState, id: ObjId): void {
  if (exists(s, id, 'battlefield') && !obj(s, id).tapped) { obj(s, id).tapped = true; emit(s, { kind: 'tapped', id }); }
}

/** Attach an Equipment or Aura to a permanent. */
export function attach(s: GameState, attachment: ObjId, host: ObjId): void {
  if (!exists(s, attachment, 'battlefield') || !exists(s, host, 'battlefield')) return;
  if (!canAttach(s, obj(s, attachment), obj(s, host))) return;
  obj(s, attachment).attachedTo = host;
  log(s, `${nameOf(s, attachment)} is attached to ${nameOf(s, host)}`);
}

/** Counter a spell or ability on the stack. Returns false if it can't be countered. */
export function counterItem(s: GameState, stackId: number): boolean {
  const i = s.stack.findIndex((it) => it.id === stackId);
  if (i < 0) return false;
  const it = s.stack[i];
  if (it.kind === 'spell') {
    const card = s.objects[it.obj];
    if (card && hasKw(s, card, "can't be countered")) return false;
    s.stack.splice(i, 1);
    log(s, `${getDef(it.def).name} is countered`);
    if (card) moveObject(s, it.obj, it.extra?.flashback ? 'exile' : 'graveyard');
  } else {
    s.stack.splice(i, 1);
    dropStandIn(s, it);
    log(s, `${getDef(it.def).name}'s ability is countered`);
  }
  return true;
}

/** The stack item for a spell card targeted by a counterspell. */
export function stackItemFor(s: GameState, cardId: ObjId) {
  return s.stack.find((it) => it.kind === 'spell' && it.obj === cardId);
}
/** The ability on the stack whose stand-in object this is (a targeted ability). */
export function abilityItemFor(s: GameState, standIn: ObjId) {
  return s.stack.find((it) => it.kind === 'ability' && it.abilityObj === standIn);
}
/** An ability leaves the stack: its stand-in object ceases to exist. */
export function dropStandIn(s: GameState, it: { abilityObj?: ObjId }): void {
  if (it.abilityObj !== undefined) delete s.objects[it.abilityObj];
}
/** Put an ability on the stack with a stand-in object (zone 'stack', not in any list) so it can be targeted. */
export function pushAbility(s: GameState, it: StackItem): void {
  const o = createObject(s, it.def, it.controller, 'stack', { token: true });
  o.memory = { abilityOf: it.id };
  it.abilityObj = o.id;
  s.stack.push(it);
}

/** Draw a card, then discard a card. */
export function loot(ctx: Ctx, p: PlayerId = ctx.controller): ObjId | undefined {
  draw(ctx.s, p);
  const hand = ctx.s.players[p].hand;
  if (!hand.length) return;
  const [id] = ctx.ask<ObjId[]>(p, { kind: 'objects', prompt: 'Discard a card', options: [...hand], min: 1, max: 1 });
  const wasLand = getDef(obj(ctx.s, id).def).types.includes('Land');
  discard(ctx.s, id);
  return wasLand ? -1 : id;
}

/** Recruit: draw, discard; if the discard was a nonland card, create a 1/1 Human Soldier. */
export function recruit(ctx: Ctx): void {
  const r = loot(ctx);
  if (r !== undefined && r !== -1) makeTokens(ctx.s, 'token-human-soldier', ctx.controller);
}

/** Schedule an engine ability for the beginning of the next end step. */
export function atNextEndStep(ctx: Ctx, special: Special): void {
  const src = ctx.source;
  const snap = 'tapped' in src ? snapshot(ctx.s, src as GameObject) : src;
  ctx.s.delayed.push({ at: 'end', controller: ctx.controller, sourceId: ctx.sourceId, source: snap, special });
}

/** Exile permanents and return them at the beginning of the next end step. */
export function flicker(ctx: Ctx, ids: ObjId[]): void {
  const exiled: ObjId[] = [];
  for (const id of ids) {
    if (!exists(ctx.s, id, 'battlefield')) continue;
    log(ctx.s, `${nameOf(ctx.s, id)} is exiled until the next end step`);
    const n = moveObject(ctx.s, id, 'exile');
    if (n !== null) exiled.push(n);
  }
  if (exiled.length) atNextEndStep(ctx, { name: 'returnFromExile', data: { ids: exiled } });
}

registerSpecial('returnFromExile', {
  text: () => 'Return exiled cards to the battlefield',
  resolve: (ctx, data) => {
    for (const id of data.ids as ObjId[]) {
      if (exists(ctx.s, id, 'exile')) moveObject(ctx.s, id, 'battlefield', { controller: obj(ctx.s, id).owner });
    }
  },
});

registerSpecial('eagles', {
  text: (d) => `Create ${d.n} 4/4 white Bird Soldier${Number(d.n) === 1 ? '' : 's'} with flying`,
  resolve: (ctx, data) => void makeTokens(ctx.s, 'token-bird-soldier', ctx.controller, Number(data.n)),
});

registerSpecial('exileTokens', {
  text: () => 'Exile the token at the end step',
  resolve: (ctx, data) => { for (const id of data.ids as ObjId[]) if (exists(ctx.s, id, 'battlefield')) moveObject(ctx.s, id, 'exile'); },
});

registerSpecial('warpExile', {
  text: () => 'Warp: exile it (it can be cast from exile on a later turn)',
  resolve: (ctx, data) => {
    const id = data.id as ObjId;
    if (!exists(ctx.s, id, 'battlefield')) return;
    const owner = obj(ctx.s, id).owner;
    const n = moveObject(ctx.s, id, 'exile');
    if (n !== null) ctx.s.mayPlay.push({ id: n, player: owner, untilTurn: 1e9, fromTurn: ctx.s.turn + 1 });
  },
});

registerSpecial('sacrifice', {
  text: () => 'Sacrifice tokens at end of turn',
  resolve: (ctx, data) => {
    for (const id of data.ids as ObjId[]) sacrifice(ctx.s, id);
  },
});

/** Search a library for a card matching `filter` (the searcher chooses, or finds nothing). Shuffles. */
export function searchLibrary(ctx: Ctx, p: PlayerId, prompt: string, filter: (o: GameObject) => boolean): ObjId | undefined {
  const lib = ctx.s.players[p].library;
  const options = lib.filter((id) => filter(obj(ctx.s, id)));
  const pick = ctx.ask<ObjId[]>(p, { kind: 'objects', prompt, options, min: 0, max: Math.min(1, options.length), reveal: [...lib], library: p });
  shuffle(ctx.s, lib);
  return pick[0];
}

/** Let a player play a card from exile until the end of a given turn. */
export function mayPlayFromExile(s: GameState, id: ObjId, p: PlayerId, untilTurn: number): void {
  s.mayPlay.push({ id, player: p, untilTurn });
}

export function removeAllCounters(s: GameState, id: ObjId): void {
  if (exists(s, id, 'battlefield')) obj(s, id).counters = {};
}

/** Lands a player controls. */
export function landsOf(s: GameState, p: PlayerId): ObjId[] {
  return s.battlefield.filter((id) => s.objects[id].controller === p && getDef(s.objects[id].def).types.includes('Land'));
}

/** Phase a permanent out (with anything attached to it): it's treated as though it doesn't exist until its controller's next untap step. */
export function phaseOut(s: GameState, id: ObjId): void {
  const o = s.objects[id];
  if (!o || o.zone !== 'battlefield') return;
  const group = [id, ...s.battlefield.filter((x) => s.objects[x].attachedTo === id)];
  for (const x of group) {
    s.battlefield = s.battlefield.filter((y) => y !== x);
    s.objects[x].zone = 'phased';
    (s.phased ??= []).push(x);
    if (s.combat) { s.combat.attackers = s.combat.attackers.filter((a) => a !== x); s.combat.blocks = s.combat.blocks.filter((b) => b.blocker !== x && b.attacker !== x); }
  }
  log(s, `${nameOf(s, id)} phases out`);
}

/** At p's untap step, p's phased-out permanents phase back in. */
export function phaseIn(s: GameState, p: PlayerId): void {
  for (const x of [...(s.phased ?? [])]) {
    const o = s.objects[x];
    if (!o || o.controller !== p) continue;
    s.phased = s.phased!.filter((y) => y !== x);
    o.zone = 'battlefield';
    s.battlefield.push(x);
  }
}

/** Queue a reflexive/delayed ability after this resolution, preserving its source and event. */
export function queueAbility(c: Ctx, name: string, data: Record<string, unknown> = {}): void {
  const source = 'tapped' in c.source ? snapshot(c.s, c.source) : c.source;
  c.s.triggerQueue.push({ def: source.def, ability: -1, controller: c.controller, sourceId: c.sourceId, source,
    event: c.event ?? { kind: 'lifeGain', player: c.controller, amount: 0 }, special: { name, data } });
}

export function copyPermanent(s: GameState, source: GameObject | Snapshot, p: PlayerId, n = 1): ObjId[] {
  if (source.faceDown) return makeTokens(s, 'token-manifest', p, n);
  const memory: Record<string, string | number> = {};
  for (const k of ['food', 'foodCopy', 'nonlegendary']) if (source.memory?.[k]) memory[k] = source.memory[k];
  if (source.def === 'token-treefolk') memory.x = source.memory?.x ?? 0;
  return makeTokens(s, source.def, p, n, { memory });
}

/** Changing control removes a permanent from combat even when it remains tapped. */
export function changeController(s: GameState, id: ObjId, controller: PlayerId): void {
  const o = s.objects[id];
  if (!o || o.zone !== 'battlefield' || o.controller === controller) return;
  o.controller = controller;
  o.controlSince = s.turn;
  if (s.combat) {
    s.combat.attackers = s.combat.attackers.filter(x => x !== id);
    s.combat.blocks = s.combat.blocks.filter(b => b.attacker !== id && b.blocker !== id);
  }
  s.mayPlay = s.mayPlay.filter(m => !m.whileControls || m.whileControls !== id || m.player === controller);
}
