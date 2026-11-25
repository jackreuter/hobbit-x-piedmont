// Objects, zones, characteristics and events.
import type { Chars } from './def';
import { emptyPool, manaValue } from './mana';
import { defColors, getDef } from './registry';
import type {
  GameEvent, GameObject, GameState, Keyword, ObjId, PlayerId, PlayerState, Snapshot, ZoneName,
} from './types';

export const opponent = (p: PlayerId): PlayerId => (p === 0 ? 1 : 0);

export function newPlayer(id: PlayerId, name: string): PlayerState {
  return {
    id, name, life: 20, library: [], hand: [], graveyard: [], exile: [],
    manaPool: emptyPool(), landsPlayed: 0, drewFromEmpty: false, mulligans: 0, enduringStory: false,
  };
}

const LOG_MAX = 300;

export function log(s: GameState, msg: string): void {
  s.log.push(`T${s.turn} ${s.step}: ${msg}`);
  s.logAt.push(s.actionNo);
  if (s.log.length > LOG_MAX) {
    s.log.splice(0, s.log.length - LOG_MAX);
    s.logAt.splice(0, s.logAt.length - LOG_MAX);
  }
}

export function obj(s: GameState, id: ObjId): GameObject {
  const o = s.objects[id];
  if (!o) throw new Error(`no object ${id}`);
  return o;
}

export function exists(s: GameState, id: ObjId, zone?: ZoneName): boolean {
  const o = s.objects[id];
  return !!o && (!zone || o.zone === zone);
}

export function nameOf(s: GameState, id: ObjId): string {
  const o = s.objects[id];
  return o ? getDef(o.def).name : `#${id}`;
}

// ---------- characteristics ----------

let charsDepth = 0;
const KEYWORD_COUNTERS = new Set(['flying', 'first strike', 'deathtouch', 'lifelink', 'trample', 'vigilance', 'reach', 'menace', 'hexproof', 'indestructible', 'haste']);

/** Does some permanent make `o` lose all abilities (e.g. Enchanted River's Grasp)? */
export function lostAbilities(s: GameState, o: GameObject): boolean {
  if (Number(o.memory?.noAbilitiesTurn) === s.turn) return true; // Barrow-Blade: "loses all abilities until end of turn"
  for (const sid of s.battlefield) {
    const src = s.objects[sid];
    const f = getDef(src.def).removesAbilities;
    if (f && f(s, src, o)) return true;
  }
  return false;
}

/** Characteristics of an object after continuous effects (simplified layer system). */
export function chars(s: GameState, o: GameObject): Chars {
  const d = getDef(o.def);
  const c: Chars = {
    name: d.name,
    types: [...d.types],
    subtypes: [...(d.subtypes ?? []), ...(o.extraSubtypes ?? [])],
    supertypes: [...(d.supertypes ?? [])],
    colors: defColors(d),
    power: d.power ?? 0,
    toughness: d.toughness ?? 0,
    keywords: new Set(d.keywords ?? []),
    manaValue: d.token ? 0 : manaValue(d.cost),
    noAbilities: false,
    noUntap: false,
    ward: 0,
    cantAttack: false,
    cantBlock: false,
    cantBeBlocked: false,
    preventDamageDealt: false,
    protectionFrom: [],
  };
  if (o.zone !== 'battlefield') return c;
  c.noAbilities = lostAbilities(s, o);

  // Static abilities of permanents. Skipped when already computing chars for a static,
  // to avoid loops; statics should test base characteristics.
  const statics: { layer: string; run: () => void }[] = [];
  if (charsDepth === 0) {
    charsDepth++;
    try {
      for (const sid of s.battlefield) {
        const src = s.objects[sid];
        const sd = getDef(src.def);
        if (sd.statics?.length && lostAbilities(s, src)) continue;
        for (const st of sd.statics ?? []) {
          if (st.affects(s, src, o)) statics.push({ layer: String(st.layer), run: () => st.apply(c, s, src, o) });
        }
      }
    } finally {
      charsDepth--;
    }
  }
  // Statics apply with the same guard: anything they look up sees base characteristics (no loops).
  const run = (layer: string) => {
    charsDepth++;
    try { statics.filter((x) => x.layer === layer).forEach((x) => x.run()); } finally { charsDepth--; }
  };

  run('4');
  if (o.memory?.foodCopy) { c.types = ['Artifact']; c.subtypes = ['Food']; } // "a Food artifact ... loses all other card types"
  if (o.memory?.nonlegendary) c.supertypes = c.supertypes.filter((x) => x !== 'Legendary'); // a copy "except it isn't legendary"
  // Minas Morgul's shadow counters: a Wraith for as long as it has one (even after Morgul leaves).
  if ((o.counters.shadow ?? 0) > 0 && !c.subtypes.includes('Wraith')) c.subtypes.push('Wraith');
  for (const e of s.effects) if (e.kind === 'types' && e.objs.includes(o.id)) for (const t of e.addTypes) if (!c.types.includes(t)) c.types.push(t);
  for (const e of s.effects) if (e.kind === 'basept' && e.objs.includes(o.id)) { c.power = e.power; c.toughness = e.toughness; }
  if (c.noAbilities) c.keywords.clear();
  run('6');
  for (const e of s.effects) if (e.kind === 'keywords' && e.objs.includes(o.id)) e.keywords.forEach((k) => c.keywords.add(k));
  const protection = s.effects.filter((e) => e.kind === 'protection' && e.objs.includes(o.id));
  if (protection.length) {
    // Protection is a granted ability in layer 6: a later ability-removal effect removes it.
    let removeAt = Number(o.memory?.noAbilitiesTurn) === s.turn ? Number(o.memory?.noAbilitiesTimestamp ?? 0) : -1;
    for (const id of s.battlefield) {
      const source = s.objects[id];
      if (getDef(source.def).removesAbilities?.(s, source, o)) removeAt = Math.max(removeAt, source.timestamp);
    }
    for (const e of protection) if (e.kind === 'protection' && e.timestamp > removeAt) c.protectionFrom.push(...e.players);
  }
  if (o.memory?.noIndestructible === s.turn) c.keywords.delete('indestructible'); // Smite the Deathless
  // Keyword counters (e.g. a lifelink counter).
  for (const [k, n] of Object.entries(o.counters)) if (n > 0 && KEYWORD_COUNTERS.has(k)) c.keywords.add(k as Keyword);
  run('7b');
  run('7c');
  for (const e of s.effects) {
    if (e.kind === 'pt' && e.objs.includes(o.id)) {
      c.power += e.power;
      c.toughness += e.toughness;
    }
  }
  const plus = o.counters['+1/+1'] ?? 0;
  const minus = o.counters['-1/-1'] ?? 0;
  c.power += plus - minus;
  c.toughness += plus - minus - (o.counters['-0/-1'] ?? 0);
  // Detained (Inaction Injunction): can't attack or block until its controller's next turn.
  if (Number(o.memory?.detainedUntil ?? -1) >= s.turn) { c.cantAttack = true; c.cantBlock = true; }
  return c;
}

export const isType = (s: GameState, o: GameObject, t: string) => chars(s, o).types.includes(t as never);
export const isCreature = (s: GameState, o: GameObject) => isType(s, o, 'Creature');
export const hasKw = (s: GameState, o: GameObject, k: Parameters<Chars['keywords']['has']>[0]) => chars(s, o).keywords.has(k);

export function snapshot(s: GameState, o: GameObject): Snapshot {
  const c = chars(s, o);
  return {
    id: o.id, def: o.def, owner: o.owner, controller: o.controller, zone: o.zone, token: o.token,
    counters: { ...o.counters }, power: c.power, toughness: c.toughness,
    types: c.types, subtypes: c.subtypes, keywords: [...c.keywords],
    ...(o.memory ? { memory: { ...o.memory } } : {}),
  };
}

/** Has this permanent been under its controller's control since their most recent turn began? */
export function summoningSick(s: GameState, o: GameObject): boolean {
  const lastOwnTurn = s.active === o.controller ? s.turn : s.turn - 1;
  return o.controlSince >= lastOwnTurn;
}

// ---------- zones ----------

function zoneList(s: GameState, o: { zone: ZoneName; owner: PlayerId }): ObjId[] | null {
  const p = s.players[o.owner];
  switch (o.zone) {
    case 'battlefield': return s.battlefield;
    case 'stack': return null; // stack items hold spell cards
    case 'phased': return (s.phased ??= []);
    default: return p[o.zone];
  }
}

export function createObject(
  s: GameState, def: string, owner: PlayerId, zone: ZoneName, opts: { token?: boolean; controller?: PlayerId } = {},
): GameObject {
  const o: GameObject = {
    id: s.nextId++, def, owner, controller: opts.controller ?? owner, zone, token: !!opts.token,
    tapped: false, damage: 0, deathtouchDamage: false, counters: {}, attachedTo: null,
    controlSince: s.turn, timestamp: s.timestamp++,
  };
  s.objects[o.id] = o;
  const list = zoneList(s, o);
  if (list) list.push(o.id);
  return o;
}

export interface MoveOpts {
  controller?: PlayerId;
  position?: 'top' | 'bottom';
  tapped?: boolean;
}

/**
 * Move an object to another zone. Per the rules it becomes a new object with a new id.
 * Returns the new id (null if a token left the battlefield and ceased to exist).
 */
export function moveObject(s: GameState, id: ObjId, to: ZoneName, opts: MoveOpts = {}): ObjId | null {
  // eslint-disable-next-line no-param-reassign
  const o = obj(s, id);
  const from = o.zone;
  // "If it would die, exile it instead" (Gnashing of Teeth; Head of the Hunt).
  if (from === 'battlefield' && to === 'graveyard' && chars(s, o).types.includes('Creature')) {
    if (o.memory?.exileIfDies === s.turn) to = 'exile';
    else for (const pid of s.battlefield) {
      const src = s.objects[pid];
      const rd = getDef(src.def).replaceDies;
      if (rd && pid !== id && !lostAbilities(s, src) && rd(s, src, o)) { to = 'exile'; break; }
    }
  }
  const snap = snapshot(s, o);
  const list = zoneList(s, o);
  if (list) {
    const i = list.indexOf(id);
    if (i >= 0) list.splice(i, 1);
  }
  delete s.objects[id];
  if (from === 'stack') s.stack = s.stack.filter((it) => !(it.kind === 'spell' && it.obj === id));
  if (from === 'battlefield' && s.combat) {
    // A creature that leaves the battlefield is removed from combat (attackers stay "blocked").
    s.combat.attackers = s.combat.attackers.filter((a) => a !== id);
    s.combat.blocks = s.combat.blocks.filter((b) => b.blocker !== id && b.attacker !== id);
  }

  let newId: ObjId | null = null;
  // Tokens leaving the battlefield, and copies of spells leaving the stack (other than a permanent spell's
  // copy resolving into a token), cease to exist.
  if (!(o.token && (from === 'battlefield' || (from === 'stack' && o.memory?.copy && to !== 'battlefield')))) {
    const d = getDef(o.def);
    const n: GameObject = {
      id: s.nextId++, def: o.def, owner: o.owner,
      controller: to === 'battlefield' || to === 'stack' ? opts.controller ?? o.controller : o.owner,
      zone: to, token: o.token, tapped: false, damage: 0, deathtouchDamage: false, counters: {},
      attachedTo: null, controlSince: s.turn, timestamp: s.timestamp++,
    };
    if (to === 'battlefield') {
      const et = typeof d.entersTapped === 'function' ? d.entersTapped(s, n.controller) : d.entersTapped;
      n.tapped = !!(opts.tapped || et);
      if (d.entersWithCounters) n.counters = { ...d.entersWithCounters };
      if (d.saga) n.counters.lore = (n.counters.lore ?? 0) + 1; // "As this Saga enters, add a lore counter"
    }
    s.objects[n.id] = n;
    const nl = zoneList(s, n);
    if (nl) {
      if (to === 'library' && opts.position !== 'bottom') nl.unshift(n.id);
      else nl.push(n.id);
    }
    newId = n.id;
  }
  emit(s, { kind: 'zoneChange', obj: snap, newId, from, to });
  if (newId !== null && to === 'battlefield') emitEntersWithCounters(s, s.objects[newId]);
  return newId;
}

/** Counters an object enters with count as being put on it (e.g. a Saga's first lore counter). */
function emitEntersWithCounters(s: GameState, o: GameObject): void {
  for (const [counter, amount] of Object.entries(o.counters)) {
    if (amount > 0) emit(s, { kind: 'counters', obj: o.id, counter, amount, before: 0 });
  }
}

/** Put a token onto the battlefield. */
export function createToken(s: GameState, def: string, controller: PlayerId, opts: { tapped?: boolean } = {}): GameObject {
  const o = createObject(s, def, controller, 'battlefield', { token: true });
  o.tapped = !!opts.tapped;
  const d = getDef(def);
  if (d.entersWithCounters) o.counters = { ...d.entersWithCounters };
  emit(s, { kind: 'zoneChange', obj: snapshot(s, o), newId: o.id, from: null, to: 'battlefield' });
  emitEntersWithCounters(s, o);
  return o;
}

// ---------- events & triggers ----------

/**
 * Permanents leaving the battlefield together (creatures dying to the same combat damage). While they
 * go, those already gone still "see" the others leave: rule 603.10a (e.g. Gimli trading in combat still
 * deals his damage for the creature he traded with).
 */
let simultaneous: Snapshot[] = [];
export function leavingTogether(snaps: Snapshot[]): void { simultaneous = snaps; }

export function emit(s: GameState, e: GameEvent): void {
  s.turnLog.push(e);
  if (e.kind === 'zoneChange' && e.from === 'battlefield' && simultaneous.length) {
    for (const snap of simultaneous) {
      if (snap.id === e.obj.id || s.objects[snap.id]?.zone === 'battlefield') continue; // itself, or not gone yet (it'll see it the normal way)
      getDef(snap.def).triggers?.forEach((t, i) => {
        if (t.lookBack || t.onCycle || t.onCast || t.zone === 'graveyard') return;
        if (!t.on(s, e, snap as unknown as GameObject)) return;
        s.triggerQueue.push({ def: snap.def, ability: i, controller: snap.controller, sourceId: snap.id, source: snap, event: e });
      });
    }
  }
  for (const id of s.battlefield) {
    const o = s.objects[id];
    const d = getDef(o.def);
    if (!d.triggers?.length) continue;
    if (chars(s, o).noAbilities) continue;
    d.triggers.forEach((t, i) => {
      if (t.lookBack || t.onCycle || !t.on(s, e, o)) return;
      if (t.oncePerTurn) {
        const k = `trig:${o.id}:${i}`;
        if (s.turnFlags[k]) return;
        s.turnFlags[k] = true;
      }
      if (t.zone === 'graveyard') return;
      const pt = { def: o.def, ability: i, controller: o.controller, sourceId: o.id, source: snapshot(s, o), event: e };
      s.triggerQueue.push(pt);
      // Bifur: Dwarves' triggered abilities trigger an additional time.
      if (s.battlefield.some((x) => { const b = s.objects[x]; const dt = getDef(b.def).doublesTriggers; return !!dt && b.controller === o.controller && !lostAbilities(s, b) && dt(s, b, o); })) s.triggerQueue.push({ ...pt });
    });
  }
  // Abilities that trigger from a graveyard.
  for (const p of s.players) {
    for (const id of p.graveyard) {
      const o = s.objects[id];
      getDef(o.def).triggers?.forEach((t, i) => {
        if (t.zone !== 'graveyard' || !t.on(s, e, o)) return;
        s.triggerQueue.push({ def: o.def, ability: i, controller: o.owner, sourceId: o.id, source: snapshot(s, o), event: e });
      });
    }
  }
  // "When you cast this spell" triggers from the spell itself.
  // Earthbend: "When it dies or is exiled, return it to the battlefield tapped."
  if (e.kind === 'zoneChange' && e.from === 'battlefield' && (e.to === 'graveyard' || e.to === 'exile') && e.newId !== null && e.obj.memory?.earthbent) {
    s.triggerQueue.push({ def: e.obj.def, ability: -1, controller: e.obj.owner, sourceId: e.newId, source: e.obj, event: e, special: { name: 'earthbendReturn', data: { id: e.newId } } });
  }
  if (e.kind === 'cast') {
    const card = s.objects[e.card];
    getDef(e.def).triggers?.forEach((t, i) => {
      if (t.onCast && card) s.triggerQueue.push({ def: e.def, ability: i, controller: e.controller, sourceId: card.id, source: snapshot(s, card), event: e });
    });
  }
  // "When you cycle this card" triggers from the cycled card itself.
  if (e.kind === 'cycle') {
    const card = s.objects[e.card];
    getDef(e.def).triggers?.forEach((t, i) => {
      if (t.onCycle && card) {
        s.triggerQueue.push({ def: e.def, ability: i, controller: e.player, sourceId: card.id, source: snapshot(s, card), event: e });
      }
    });
  }
  // Legolas's Quick Reflexes: "Whenever this creature becomes tapped, it deals damage equal to its power..."
  if (e.kind === 'tapped') {
    const o = s.objects[e.id];
    if (o && Number(o.memory?.quickReflexes) === s.turn) {
      s.triggerQueue.push({ def: o.def, ability: -1, controller: o.controller, sourceId: o.id, source: snapshot(s, o), event: e, special: { name: 'quickReflexes', data: { id: o.id } } });
    }
  }
  // Ward: counter the spell or ability unless its controller pays.
  if (e.kind === 'targeted') {
    for (const id of e.targets) {
      const o = s.objects[id];
      if (!o || o.zone !== 'battlefield' || o.controller === e.controller) continue;
      const ward = chars(s, o).ward;
      const wardSac = chars(s, o).wardSac ?? 0;
      if (ward > 0 || wardSac > 0) {
        s.triggerQueue.push({
          def: o.def, ability: -1, controller: o.controller, sourceId: o.id, source: snapshot(s, o), event: e,
          special: { name: 'ward', data: { stackId: e.stackId, amount: ward, sac: wardSac } },
        });
      }
    }
  }
  // Leaves-the-battlefield abilities "look back" at the object as it last existed.
  if (e.kind === 'zoneChange' && e.from === 'battlefield') {
    const d = getDef(e.obj.def);
    d.triggers?.forEach((t, i) => {
      if (t.lookBack && t.on(s, e, e.obj)) {
        s.triggerQueue.push({ def: e.obj.def, ability: i, controller: e.obj.controller, sourceId: e.obj.id, source: e.obj, event: e });
      }
    });
  }
}

/** Common trigger matchers. */
export const on = {
  /** "When this enters" */
  selfEnters: (_s: GameState, e: GameEvent, self: { id: ObjId }) =>
    e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId === self.id,
  /** "When this dies" (use with lookBack) */
  selfDies: (_s: GameState, e: GameEvent, self: { id: ObjId }) =>
    e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id === self.id,
  /** "When this leaves the battlefield" (use with lookBack) */
  selfLeaves: (_s: GameState, e: GameEvent, self: { id: ObjId }) =>
    e.kind === 'zoneChange' && e.from === 'battlefield' && e.obj.id === self.id,
  /** "Whenever this attacks" */
  selfAttacks: (_s: GameState, e: GameEvent, self: { id: ObjId }) => e.kind === 'attacks' && e.attacker === self.id,
};
