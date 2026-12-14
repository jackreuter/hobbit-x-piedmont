import { CREATURE_TYPES } from './creature-types';
// Objects, zones, characteristics and events.
import type { Chars, Ctx } from './def';
import { emptyPool, manaValue } from './mana';
import { defColors, getDef } from './registry';
import { shuffle } from './rng';
import type { Color, GameEvent, GameObject, GameState, Keyword, ObjId, PlayerId, PlayerState, Snapshot, ZoneName } from './types';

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
  return o ? (o.faceDown ? 'Face-down creature' : getDef(o.def).name) : `#${id}`;
}

// ---------- characteristics ----------

let charsBefore = Infinity;
let characteristicsCache: Map<string, Chars> | null = null;
const LAYERS = ['4', '6', '7a', '7b', '7c'];
const KEYWORD_COUNTERS = new Set(['flying', 'first strike', 'deathtouch', 'lifelink', 'trample', 'vigilance', 'reach', 'menace', 'hexproof', 'indestructible', 'haste']);

/** Does some permanent make `o` lose all abilities (e.g. Enchanted River's Grasp)? */
export function lostAbilities(s: GameState, o: GameObject): boolean {
  if (o.faceDown) return true;
  if (Number(o.memory?.noAbilitiesTurn) === s.turn) return true; // Barrow-Blade: "loses all abilities until end of turn"
  if (o.memory?.elk !== undefined) return true; // Oko, Thief of Crowns: an Elk for good
  for (const sid of s.battlefield) {
    const src = s.objects[sid];
    const f = getDef(src.def).removesAbilities;
    if (f && f(s, src, o)) return true;
  }
  return false;
}

/** Timestamp of the latest effect removing all this permanent's abilities. */
export function abilityRemovalTime(s: GameState, o: GameObject): number {
  let at = Number(o.memory?.noAbilitiesTurn) === s.turn ? Number(o.memory?.noAbilitiesTimestamp ?? 0) : -1;
  if (o.memory?.elk !== undefined) at = Math.max(at, Number(o.memory.elk));
  for (const id of s.battlefield) {
    const source = s.objects[id];
    if (getDef(source.def).removesAbilities?.(s, source, o)) at = Math.max(at, source.timestamp);
  }
  return at;
}

// ---------- scoped characteristics cache ----------
// chars() is recomputed on every call, and the engine calls it a lot. A scope caches it only while
// a block of code runs that cannot change the game state; the cache is thrown away when the block
// ends. In verify mode (CHARS_CACHE_VERIFY=1) every cache hit is recomputed and compared, and pure
// scopes also check that the state is byte-for-byte the same at the end, so tests catch a wrong scope.

interface CharsScope { s: GameState; map: Map<string, Chars> }
let charsScope: CharsScope | null = null;
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
export const charsCacheOptions = { verify: env?.CHARS_CACHE_VERIFY === '1' };

function fingerprint(v: unknown): string {
  return JSON.stringify(v, (_k, x) => x instanceof Set ? { $set: [...x].sort() } : x instanceof Map ? { $map: [...x] } : x);
}

/** Run `fn`, which must not change `s`, with chars() cached for `s`; the cache is dropped afterwards. */
export function withCharsCache<T>(s: GameState, fn: () => T): T {
  if (charsScope) return fn(); // an outer scope is already open (for this state, or not caching this one)
  const before = charsCacheOptions.verify ? fingerprint(s) : '';
  charsScope = { s, map: new Map() };
  try {
    const out = fn();
    if (charsCacheOptions.verify && fingerprint(s) !== before) throw new Error('withCharsCache: the state changed inside a read-only scope');
    return out;
  } finally { charsScope = null; }
}

/**
 * Like withCharsCache for a block that makes a few known changes: it calls `changed()` right after
 * each one, which throws the cache away, so nothing computed before a change is reused after it.
 */
export function withCharsCacheUntilChanged<T>(s: GameState, fn: (changed: () => void) => T): T {
  if (charsScope) return fn(() => { if (charsScope?.s === s) charsScope.map.clear(); });
  const scope: CharsScope = { s, map: new Map() };
  charsScope = scope;
  try { return fn(() => scope.map.clear()); } finally { charsScope = null; }
}

/** Characteristics of an object after continuous effects (simplified layer system). */
export function chars(s: GameState, o: GameObject): Chars {
  const key = `${o.id}:${charsBefore}`;
  if (charsScope && charsScope.s === s) {
    const cached = charsScope.map.get(key);
    if (cached) {
      if (charsCacheOptions.verify) {
        const fresh = uncachedChars(s, o);
        if (fingerprint(fresh) !== fingerprint(cached)) throw new Error(`chars cache: stale characteristics for ${o.id} (${fresh.name})`);
      }
      return cached;
    }
    const value = computeChars(s, o);
    charsScope.map.set(key, value);
    return value;
  }
  const root = characteristicsCache === null;
  if (root) characteristicsCache = new Map();
  try {
    const cached = characteristicsCache!.get(key);
    if (cached) return cached;
    const value = computeChars(s, o);
    characteristicsCache!.set(key, value);
    return value;
  } finally { if (root) characteristicsCache = null; }
}

/** chars() computed from scratch, ignoring any open scope (for verify mode). */
function uncachedChars(s: GameState, o: GameObject): Chars {
  const scope = charsScope, cache = characteristicsCache;
  charsScope = null; characteristicsCache = null;
  try { return chars(s, o); } finally { charsScope = scope; characteristicsCache = cache; }
}

function computeChars(s: GameState, o: GameObject): Chars {
  const d = getDef(o.faceDown ? 'token-manifest' : o.def);
  const c: Chars = {
    name: d.name,
    types: [...d.types],
    subtypes: [...(d.subtypes ?? []), ...(o.extraSubtypes ?? [])],
    supertypes: [...(d.supertypes ?? [])],
    colors: defColors(d),
    power: d.power ?? 0,
    toughness: d.toughness ?? 0,
    keywords: new Set(d.keywords ?? []),
    manaValue: d.token ? 0 : d.frontFace && !d.modalFace ? (o.token ? 0 : manaValue(getDef(d.frontFace).cost)) : manaValue(d.cost),
    noAbilities: false,
    noUntap: false,
    ward: 0, wardCosts: [],
    cantAttack: false,
    cantBlock: false,
    cantBeBlocked: false,
    preventDamageDealt: false,
    protectionFrom: [],
    protectionFromColors: [],
    protectionFromTypes: [],
  };
  if (d.variableTokenPT) c.power = c.toughness = Number(o.memory?.x ?? 0);
  if (/^Changeling\b/.test(d.text ?? '')) c.subtypes = [...CREATURE_TYPES];
  if (o.zone !== 'battlefield') {
    if (charsBefore > 2) {
      const before = charsBefore; charsBefore = 2;
      try { for (const st of d.statics ?? []) if (st.layer === '7a') st.apply(c, s, o, o); } finally { charsBefore = before; }
    }
    const spell = s.stack.find(it => it.kind === 'spell' && it.obj === o.id);
    if (spell) { const face = spell.extra?.adventure ? d.adventure! : d; c.types = [...face.types]; c.colors = defColors({ ...d, cost: face.cost, colors: spell.extra?.adventure ? undefined : d.colors }); c.name = face.name; c.manaValue = manaValue(face.cost) + (spell.extra?.x ?? 0) * ((face.cost ?? '').match(/\{X\}/g)?.length ?? 0);
      // A bestowed spell is an Aura enchantment spell, not a creature spell (702.103b).
      if (spell.alt && d.altCosts?.find((x) => x.name === spell.alt)?.bestow) { c.types = c.types.filter((t) => t !== 'Creature'); c.subtypes = ['Aura']; }
    }
    return c;
  }
  c.noAbilities = lostAbilities(s, o);

  // A static reading another object's characteristics sees completed earlier layers.
  // This preserves type changes while preventing recursive power/toughness bonuses.
  const sources = s.battlefield.filter((sid) => getDef(s.objects[sid].def).statics?.length); // few permanents have any
  const anyEmblems = s.players.some((pl) => pl.emblems?.length);
  const run = (layer: string) => {
    const index = LAYERS.indexOf(layer);
    if (index >= charsBefore) return;
    if (!sources.length && !anyEmblems && layer !== '7b') return;
    const before = charsBefore; charsBefore = index;
    try {
      const effects: { timestamp: number; apply: () => void }[] = [];
      for (const sid of sources) {
        const src = s.objects[sid];
        const applicable = (getDef(src.def).statics ?? []).filter(st => String(st.layer) === layer);
        if (!applicable.length || lostAbilities(s, src)) continue;
        for (const st of applicable) {
          effects.push({ timestamp: src.timestamp, apply: () => {
            if (!st.affects(s, src, o)) return;
            const keywords = new Set(c.keywords), ward = c.ward, wardCosts = [...c.wardCosts], wardSac = c.wardSac, wardLife = c.wardLife;
            st.apply(c, s, src, o);
            if (layer === '6' && src.timestamp <= abilityRemovalTime(s, o)) { c.keywords = keywords; c.ward = ward; c.wardCosts = wardCosts; c.wardSac = wardSac; c.wardLife = wardLife; }
          } });
        }
      }
      // Emblems' statics ("Ninjas you control get +1/+1").
      for (const pl of s.players) for (const em of pl.emblems ?? []) {
        const self = emblemObject(pl.id, em);
        for (const st of getDef(em.def).statics ?? []) if (String(st.layer) === layer) effects.push({ timestamp: em.timestamp, apply: () => {
          if (!st.affects(s, self, o)) return;
          const keywords = new Set(c.keywords);
          st.apply(c, s, self, o);
          if (layer === '6' && em.timestamp <= abilityRemovalTime(s, o)) c.keywords = keywords; // it lost all abilities later
        } });
      }
      // An ability an object grants itself is not a CDA (604.3a); this setter applies in 7b.
      if (layer === '7b' && o.memory?.bear && Number(o.memory.bearTimestamp ?? o.timestamp) > abilityRemovalTime(s, o)) effects.push({ timestamp: Number(o.memory.bearTimestamp ?? o.timestamp), apply: () => {
        c.power = c.toughness = s.battlefield.filter(id => s.objects[id].controller === o.controller && chars(s, s.objects[id]).types.includes('Land')).length;
      } });
      if (layer === '7b' && o.memory?.elk !== undefined) effects.push({ timestamp: Number(o.memory.elk), apply: () => { c.power = c.toughness = 3; } });
      // "It becomes a P/T [type] creature" with no duration (Does Machines' Robot): see animate().
      if (layer === '7b' && o.memory?.animatedAt !== undefined) effects.push({ timestamp: Number(o.memory.animatedAt), apply: () => { c.power = Number(o.memory!.animatedPower ?? 0); c.toughness = Number(o.memory!.animatedToughness ?? 0); } });
      if (layer === '7b' && o.memory?.earthbent) effects.push({ timestamp: Number(o.memory.earthbendTimestamp ?? o.timestamp), apply: () => { c.power = c.toughness = 0; } });
      if (layer === '7b') for (const e of s.effects) if (e.kind === 'basept' && e.objs.includes(o.id)) effects.push({ timestamp: e.timestamp, apply: () => { c.power = e.power; c.toughness = e.toughness; } });
      effects.sort((a, b) => a.timestamp - b.timestamp).forEach(e => e.apply());
    } finally { charsBefore = before; }
  };

  run('4');
  if (o.memory?.artifactOnly) c.types = ['Artifact'];
  if (o.memory?.bear) { if (!c.types.includes('Creature')) c.types.push('Creature'); if (!c.subtypes.includes('Bear')) c.subtypes.push('Bear'); }
  if (o.memory?.earthbent) { if (!c.types.includes('Creature')) c.types.push('Creature'); }
  if (o.memory?.animatedAt !== undefined) {
    if (!c.types.includes('Creature')) c.types.push('Creature');
    const t = o.memory.animatedSubtype;
    if (typeof t === 'string' && t && !c.subtypes.includes(t)) c.subtypes.push(t);
  }
  // Oko's +1: "loses all abilities and becomes a green Elk creature with base power and toughness 3/3". It keeps
  // its other card types (an artifact stays one) but its creature types become Elk.
  if (o.memory?.elk !== undefined) {
    if (!c.types.includes('Creature')) c.types.push('Creature');
    c.subtypes = [...c.subtypes.filter((t) => !CREATURE_TYPES.includes(t)), 'Elk'];
    c.colors = ['G'];
  }
  if (typeof o.memory?.setColors === 'string') c.colors = o.memory.setColors.split('').filter(Boolean) as Color[]; // "except it's black" (eternalize)
  if (o.memory?.foodCopy) { c.types = ['Artifact']; c.subtypes = ['Food']; } // "a Food artifact ... loses all other card types"
  if (o.memory?.notCreature) c.types = c.types.filter((t) => t !== 'Creature'); // Enduring Innocence: "It's an enchantment. (It's not a creature.)"
  if (typeof o.memory?.copyAddKeywords === 'string') for (const k of o.memory.copyAddKeywords.split(',')) if (k) c.keywords.add(k as never);
  if (typeof o.memory?.copyAddTypes === 'string') for (const t of o.memory.copyAddTypes.split(',')) if (t && !c.types.includes(t as never)) c.types.push(t as never);
  if (typeof o.memory?.copyAddSubtypes === 'string') for (const t of o.memory.copyAddSubtypes.split(',')) if (t && !c.subtypes.includes(t)) c.subtypes.push(t);
  if (o.memory?.nonlegendary) c.supertypes = c.supertypes.filter((x) => x !== 'Legendary'); // a copy "except it isn't legendary"
  // Minas Morgul's shadow counters: a Wraith for as long as it has one (even after Morgul leaves).
  if ((o.counters.shadow ?? 0) > 0 && !c.subtypes.includes('Wraith')) c.subtypes.push('Wraith');
  for (const e of s.effects) if (e.kind === 'types' && e.objs.includes(o.id)) for (const t of e.addTypes) if (!c.types.includes(t)) c.types.push(t);
  if (c.noAbilities) c.keywords.clear();
  run('6');
  if (o.memory?.earthbent && Number(o.memory.earthbendTimestamp ?? o.timestamp) > abilityRemovalTime(s, o)) c.keywords.add('haste');
  for (const e of s.effects) if (e.kind === 'keywords' && e.objs.includes(o.id) && e.timestamp > abilityRemovalTime(s, o)) e.keywords.forEach((k) => c.keywords.add(k));
  const protection = s.effects.filter((e) => e.kind === 'protection' && e.objs.includes(o.id));
  if (protection.length) {
    // Protection is a granted ability in layer 6: a later ability-removal effect removes it.
    let removeAt = Number(o.memory?.noAbilitiesTurn) === s.turn ? Number(o.memory?.noAbilitiesTimestamp ?? 0) : -1;
    for (const id of s.battlefield) {
      const source = s.objects[id];
      if (getDef(source.def).removesAbilities?.(s, source, o)) removeAt = Math.max(removeAt, source.timestamp);
    }
    for (const e of protection) if (e.kind === 'protection' && e.timestamp > removeAt) { c.protectionFrom.push(...e.players); c.protectionFromColors.push(...(e.colors ?? [])); c.protectionFromTypes.push(...(e.types ?? [])); }
  }
  // Protection its own card gives it right now (Hexdrinker's levels, Emrakul).
  const dp = getDef(o.def).protection;
  if (dp && !c.noAbilities) c.protectionFromTypes.push(...dp(s, o));
  // True-Name Nemesis: protection from a player chosen as it entered.
  if (o.memory?.protectedFromPlayer !== undefined && !c.noAbilities) c.protectionFrom.push(Number(o.memory.protectedFromPlayer) as PlayerId);
  // "Protection from each of your opponents" gained with no duration (Figure of Fable): follows its controller.
  if (o.memory?.protectedFromOpponents && !c.noAbilities) for (const pl of s.players) if (pl.id !== o.controller) c.protectionFrom.push(pl.id);
  if (o.memory?.noIndestructible === s.turn) c.keywords.delete('indestructible'); // Smite the Deathless
  // Keyword counters (e.g. a lifelink counter).
  for (const [k, n] of Object.entries(o.counters)) if (n > 0 && KEYWORD_COUNTERS.has(k) && Number(o.memory?.[`counterAt:${k}`] ?? o.timestamp) > abilityRemovalTime(s, o)) c.keywords.add(k as Keyword);
  run('7a');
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
  if (o.memory?.detainedBy !== undefined || Number(o.memory?.detainedUntil ?? -1) >= s.turn) { c.cantAttack = true; c.cantBlock = true; }
  if (o.memory?.cantBlockTurn === s.turn) c.cantBlock = true; // Aragorn, King of Gondor
  if (o.memory?.cantBeBlockedTurn === s.turn) c.cantBeBlocked = true; // Creeping Tar Pit
  return c;
}

export const crewPower = (s: GameState, o: GameObject) => chars(s, o).power + (chars(s, o).noAbilities ? 0 : getDef(o.def).crewBonus ?? 0);

export const isType = (s: GameState, o: GameObject, t: string) => chars(s, o).types.includes(t as never);
export const isCreature = (s: GameState, o: GameObject) => isType(s, o, 'Creature');
export const hasKw = (s: GameState, o: GameObject, k: Parameters<Chars['keywords']['has']>[0]) => chars(s, o).keywords.has(k);

export function snapshot(s: GameState, o: GameObject): Snapshot {
  const c = chars(s, o);
  return {
    id: o.id, def: o.def, owner: o.owner, controller: o.controller, zone: o.zone, token: o.token,
    hadAbilities: !c.noAbilities, timestamp: o.timestamp, abilityRemovalAt: abilityRemovalTime(s, o),
    faceDown: o.faceDown, lastTapped: o.tapped, attachedTo: o.attachedTo, counters: { ...o.counters }, power: c.power, toughness: c.toughness,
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
    case 'companion': return (p.companion ??= []);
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
  counters?: Record<string, number>;
  faceDown?: boolean;
  controller?: PlayerId;
  position?: 'top' | 'bottom';
  tapped?: boolean;
  memory?: GameObject['memory'];
  attachedTo?: ObjId;
  extraSubtypes?: string[];
  /** Enter the battlefield as its back face ("return it transformed"). */
  transformed?: boolean;
}

/**
 * Move an object to another zone. Per the rules it becomes a new object with a new id.
 * Returns the new id (null if a token left the battlefield and ceased to exist).
 */
export function moveObject(s: GameState, id: ObjId, to: ZoneName, opts: MoveOpts = {}): ObjId | null {
  // eslint-disable-next-line no-param-reassign
  const o = obj(s, id);
  const from = o.zone;
  // Containment Priest: "If a nontoken creature would enter and it wasn't cast, exile it instead."
  if (to === 'battlefield' && from !== 'stack' && !o.token && !opts.faceDown && getDef(typeof o.memory?.cardDef === 'string' ? o.memory.cardDef : getDef(o.def).frontFace ?? o.def).types.includes('Creature')
    && s.battlefield.some((pid) => getDef(s.objects[pid].def).exilesUncastCreatures && !lostAbilities(s, s.objects[pid]))) {
    log(s, `${getDef(o.def).name} is exiled instead of entering the battlefield`);
    to = 'exile';
  }
  // Yawgmoth's Will: "If a card would be put into your graveyard from anywhere this turn, exile that card instead."
  if (to === 'graveyard' && !o.token && s.turnFlags[`yawgWill:${o.owner}`] && !getDef(o.def).shufflesInsteadOfGraveyard) {
    log(s, `${getDef(o.def).name} is exiled instead (Yawgmoth's Will)`);
    to = 'exile';
  }
  // Blightsteel Colossus: "If it would be put into a graveyard from anywhere, shuffle it into its owner's library instead."
  const shuffledIn = to === 'graveyard' && !o.token && !!getDef(o.def).shufflesInsteadOfGraveyard;
  if (shuffledIn) { to = 'library'; log(s, `${getDef(o.def).name} is shuffled into its owner's library instead`); }
  // Dauthi Voidwalker: "If a card would be put into an opponent's graveyard from anywhere, instead exile it with a void counter on it."
  let voided = false;
  if (to === 'graveyard' && !o.token && s.battlefield.some((pid) => { const x = s.objects[pid]; return x.controller !== o.owner && getDef(x.def).voidsOpponentGraveyards && !lostAbilities(s, x); })) { to = 'exile'; voided = true; }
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
  for (const it of [...s.stack, ...s.triggerQueue]) {
    if (('obj' in it ? it.obj : it.sourceId) === id) it.lastKnown = snap;
    if (it.event?.kind === 'attackersDeclared' && it.event.attackers.includes(id)) { it.lastKnownObjects ??= {}; it.lastKnownObjects[id] = snap; }
    if (it.special?.data.from === id) it.special.data.source = snap;
  }
  for (const it of [...s.stack, ...s.triggerQueue]) if (it.special?.name === 'enlistPower' && it.special.data.creature === id) it.special.data.power = snap.power;
  for (const it of s.stack) if (it.extra?.chosenPowerSource === id) it.extra.chosenPower = snap.power;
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
    // A clone ("enter as a copy") is its own card again once it leaves.
    const printed = typeof o.memory?.cardDef === 'string' ? o.memory.cardDef : o.def;
    // A modal double-faced card cast or played as its back face stays that face on the stack and battlefield.
    const front = getDef(printed).modalFace && (to === 'stack' || to === 'battlefield') ? printed : getDef(printed).frontFace ?? printed;
    // "Return it to the battlefield transformed": it enters as its back face.
    const startDef = to === 'battlefield' && opts.transformed && getDef(front).back ? getDef(front).back! : front;
    const d = getDef(startDef);
    const n: GameObject = {
      id: s.nextId++, def: startDef, owner: o.owner,
      controller: to === 'battlefield' || to === 'stack' ? opts.controller ?? o.controller : o.owner,
      zone: to, token: o.token, faceDown: to === 'battlefield' && !!opts.faceDown, tapped: false, damage: 0, deathtouchDamage: false, counters: {},
      attachedTo: null, controlSince: s.turn, timestamp: s.timestamp++,
    };
    if (to === 'battlefield' && !n.faceDown) {
      const et = typeof d.entersTapped === 'function' ? d.entersTapped(s, n.controller) : d.entersTapped;
      n.tapped = !!(opts.tapped || et || s.battlefield.some((id) => { const x = s.objects[id]; const f = getDef(x.def).makesEnterTapped; return !!f && f(s, x, n) && !lostAbilities(s, x); }));
      if (d.entersWithCounters) n.counters = { ...d.entersWithCounters };
      if (d.saga) n.counters.lore = (n.counters.lore ?? 0) + 1; // "As this Saga enters, add a lore counter"
    }
    if (to === 'battlefield' && opts.counters) for (const [key, value] of Object.entries(opts.counters)) n.counters[key] = (n.counters[key] ?? 0) + value;
    if (to === 'battlefield') { n.memory = opts.memory; n.attachedTo = opts.attachedTo ?? null; n.extraSubtypes = opts.extraSubtypes; }
    s.objects[n.id] = n;
    if (voided) n.counters = { ...n.counters, void: 1 };
    if (to === 'battlefield') {
      try { prepareEntry(s, n); }
      catch (e) {
        // A suspended entry choice still needs a zone for rendering/serialization. No ETB
        // event has happened, and the locked task replays entry before giving priority.
        s.battlefield.push(n.id);
        throw e;
      }
    }
    const nl = zoneList(s, n);
    if (nl) {
      if (to === 'library' && opts.position !== 'bottom') nl.unshift(n.id);
      else if (to === 'battlefield' && zoneBatches.has(s)) zoneBatches.get(s)!.entering.push(n.id);
      else nl.push(n.id);
    }
    newId = n.id;
  }
  emit(s, { kind: 'zoneChange', obj: newId !== null && to === 'battlefield' ? { ...snapshot(s, obj(s, newId)), id: snap.id, zone: snap.zone } : snap, newId, from, to });
  if (from === 'battlefield' && o.memory?.held) simultaneousZoneChanges(s, [], () => { for (const part of String(o.memory!.held).split(',').filter(Boolean)) {
    const [held, owner] = part.split(':').map(Number);
    if (exists(s, held, 'exile')) moveObject(s, held, 'battlefield', { controller: owner as PlayerId });
  } });
  if (shuffledIn) shuffle(s, s.players[o.owner].library);
  if (newId !== null && to === 'battlefield') emitEntersWithCounters(s, s.objects[newId]);
  // A card put from a hand into the library (Brainstorm, Time Spiral...): the opponent can't tell which, so
  // none of that hand's cards stay known (see markSeen in engine.ts).
  if (from === 'hand' && to === 'library') for (const id of s.players[o.owner].hand) if (s.objects[id]?.memory?.known) delete s.objects[id].memory!.known;
  return newId;
}

/** Counters an object enters with count as being put on it (e.g. a Saga's first lore counter). */
function emitEntersWithCounters(s: GameState, o: GameObject): void {
  for (const [counter, amount] of Object.entries(o.counters)) {
    if (amount > 0) emit(s, { kind: 'counters', obj: o.id, counter, amount, before: 0 });
  }
}

/** Put a token onto the battlefield. */
export function createToken(s: GameState, def: string, controller: PlayerId, opts: Pick<MoveOpts, 'tapped' | 'memory' | 'extraSubtypes'> = {}): GameObject {
  const o = createObject(s, def, controller, 'battlefield', { token: true });
  o.tapped = !!opts.tapped; o.memory = opts.memory ? { ...opts.memory } : undefined; o.extraSubtypes = opts.extraSubtypes;
  const d = getDef(def);
  if (d.entersWithCounters) o.counters = { ...d.entersWithCounters };
  s.battlefield.splice(s.battlefield.indexOf(o.id), 1);
  try { prepareEntry(s, o); } finally { if (zoneBatches.has(s)) zoneBatches.get(s)!.entering.push(o.id); else s.battlefield.push(o.id); }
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
const batchTriggers = new Set<string>();
export function leavingTogether(snaps: Snapshot[]): void { simultaneous = snaps; batchTriggers.clear(); }
function batchTriggered(source: number, ability: number, oneOrMore?: boolean): boolean {
  if (!oneOrMore || !simultaneous.length) return false;
  const key = `${source}:${ability}`;
  if (batchTriggers.has(key)) return true;
  batchTriggers.add(key); return false;
}

const zoneBatches = new WeakMap<GameState, { events: GameEvent[]; entering: ObjId[] }>();
/** Zone changes in one instruction see the whole group enter or leave together. */
export function simultaneousZoneChanges<T>(s: GameState, ids: ObjId[], work: () => T): T {
  if (zoneBatches.has(s)) return work();
  const batch = { events: [] as GameEvent[], entering: [] as ObjId[] };
  zoneBatches.set(s, batch);
  const snaps = ids.filter(id => exists(s, id, 'battlefield')).map(id => snapshot(s, obj(s, id)));
  let completed = false;
  try { const result = work(); completed = true; return result; }
  finally {
    zoneBatches.delete(s);
    for (const id of batch.entering) if (exists(s, id, 'battlefield') && !s.battlefield.includes(id)) s.battlefield.push(id);
    if (completed) {
      const previous = simultaneous, previousTriggers = [...batchTriggers];
      leavingTogether(snaps);
      try { for (const event of batch.events) {
        if (event.kind === 'zoneChange' && event.to === 'battlefield' && event.newId !== null && exists(s, event.newId, 'battlefield')) event.obj = { ...snapshot(s, obj(s, event.newId)), id: event.obj.id, zone: event.obj.zone };
        emit(s, event);
      } } finally { simultaneous = previous; batchTriggers.clear(); previousTriggers.forEach(key => batchTriggers.add(key)); }
    }
  }
}

function enqueueTrigger(s: GameState, trigger: import('./types').PendingTrigger): void {
  const source = trigger.source;
  const providers = new Map<number, GameObject | Snapshot>(s.battlefield.map(id => [id, s.objects[id]]));
  if (trigger.event.kind === 'zoneChange' && trigger.event.from === 'battlefield') {
    for (const snap of simultaneous) providers.set(snap.id, snap);
    providers.set(trigger.event.obj.id, trigger.event.obj);
  }
  let count = 1;
  for (const provider of providers.values()) {
    const double = getDef(provider.def).doublesTriggers;
    if (double && provider.controller === source.controller && ('power' in provider ? provider.hadAbilities !== false : !lostAbilities(s, provider)) && double(s, provider, source)) count *= 2;
  }
  for (let i = 0; i < count; i++) s.triggerQueue.push({ ...trigger });
}

export function emit(s: GameState, e: GameEvent): void {
  const batch = zoneBatches.get(s);
  if (batch) { batch.events.push(e); return; }
  s.turnLog.push(e);
  for (const p of s.players) if (!p.citysBlessing && s.battlefield.filter(id => s.objects[id].controller === p.id).length >= 10 && s.battlefield.some(id => s.objects[id].controller === p.id && getDef(s.objects[id].def).ascend && !lostAbilities(s, s.objects[id]))) p.citysBlessing = true;
  if (e.kind === 'zoneChange' && e.from === 'battlefield' && simultaneous.length) {
    for (const snap of simultaneous) {
      if (snap.hadAbilities === false || snap.faceDown || snap.id === e.obj.id || s.objects[snap.id]?.zone === 'battlefield') continue; // itself, or not gone yet (it'll see it the normal way)
      getDef(snap.def).triggers?.forEach((t, i) => {
        if (t.delayedOnly || t.lookBack || t.onCycle || t.onCast || t.zone === 'graveyard') return;
        if (!t.on(s, e, snap as unknown as GameObject) || batchTriggered(snap.id, i, t.oneOrMore)) return;
        enqueueTrigger(s, { def: snap.def, ability: i, controller: snap.controller, sourceId: snap.id, source: snap, event: e });
      });
    }
  }
  for (const id of s.battlefield) {
    const o = s.objects[id];
    const d = getDef(o.def);
    if (!d.triggers?.length) continue;
    if (chars(s, o).noAbilities) continue;
    d.triggers.forEach((t, i) => {
      if (t.delayedOnly || t.lookBack || t.onCycle || !t.on(s, e, o)) return;
      if (batchTriggered(o.id, i, t.oneOrMore)) return;
      if (t.oncePerTurn) {
        const k = `trig:${o.id}:${i}`;
        if (s.turnFlags[k]) return;
        s.turnFlags[k] = true;
      }
      if (t.zone === 'graveyard') return;
      const pt = { def: o.def, ability: i, controller: o.controller, sourceId: o.id, source: snapshot(s, o), event: e };
      enqueueTrigger(s, pt);
    });
  }
  // Granted abilities belong to the recipient, including their controller and LKI.
  const hosts = new Map<number, GameObject | Snapshot>(s.battlefield.map(id => [id, s.objects[id]]));
  if (e.kind === 'zoneChange' && e.from === 'battlefield') {
    for (const snap of simultaneous) if (!hosts.has(snap.id)) hosts.set(snap.id, snap);
    hosts.set(e.obj.id, e.obj);
  }
  const removalAt = (host: GameObject | Snapshot) => 'damage' in host ? abilityRemovalTime(s, host) : host.abilityRemovalAt ?? -1;
  const enqueueGrant = (host: GameObject | Snapshot, def: string, ability: number, timestamp: number) => {
    if (timestamp <= removalAt(host)) return;
    const t = getDef(def).grantedTriggers![ability];
    if (!t.on(s, e, host)) return;
    const source = 'damage' in host ? snapshot(s, host) : host;
    const pt = { def, ability, granted: true, sourceId: host.id, source, controller: host.controller, event: e };
    enqueueTrigger(s, pt);
  };
  for (const provider of hosts.values()) {
    const d = getDef(provider.def);
    if (!d.grantsTriggersTo || !d.grantedTriggers || ('damage' in provider ? lostAbilities(s, provider) : provider.hadAbilities === false)) continue;
    for (const host of hosts.values()) if (d.grantsTriggersTo(s, provider, host)) d.grantedTriggers.forEach((_t, i) => enqueueGrant(host, provider.def, i, provider.timestamp ?? 0));
  }
  for (const effect of s.effects) if (effect.kind === 'trigger') for (const id of effect.objs) {
    const host = hosts.get(id);
    if (host) enqueueGrant(host, effect.def, effect.ability, effect.timestamp);
  }
  for (const pl of s.players) for (const em of pl.emblems ?? []) {
    const source = emblemObject(pl.id, em);
    getDef(em.def).triggers?.forEach((t, i) => { if (t.on(s, e, source)) s.triggerQueue.push({ def: em.def, ability: i, sourceId: em.id, source: snapshot(s, source), controller: pl.id, event: e }); });
  }
  for (const effect of s.effects) if (effect.kind === 'watch' && getDef(effect.def).triggers![effect.ability].on(s, e, effect.source)) s.triggerQueue.push({ def: effect.def, ability: effect.ability, sourceId: effect.source.id, source: effect.source, controller: effect.source.controller, event: e });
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
  if (e.kind === 'zoneChange' && e.from === 'battlefield' && (e.to === 'graveyard' || e.to === 'exile') && e.newId !== null && e.obj.memory?.earthbent && Number(e.obj.memory.earthbendTimestamp ?? e.obj.timestamp ?? 0) > (e.obj.abilityRemovalAt ?? -1)) {
    s.triggerQueue.push({ def: e.obj.def, ability: -1, controller: e.obj.owner, sourceId: e.newId, source: e.obj, event: e, special: { name: 'earthbendReturn', data: { id: e.newId } } });
  }
  // Palace Jailer: "exile target creature an opponent controls until an opponent becomes the monarch". The exiled card
  // remembers the Jailer's controller (memory.jailer), so it returns even if the Jailer is gone.
  if (e.kind === 'monarch') for (const pl of s.players) for (const id of [...pl.exile]) {
    const o = s.objects[id];
    if (o?.memory?.jailer !== undefined && Number(o.memory.jailer) !== e.player) moveObject(s, id, 'battlefield', { controller: o.owner });
  }
  // Miracle: the first card a player draws each turn (revealed as it's drawn).
  if (e.kind === 'draw' && Number(s.turnFlags[`draws:${e.player}`]) === 1 && s.objects[e.card] && getDef(s.objects[e.card].def).miracle) {
    const card = s.objects[e.card];
    s.triggerQueue.push({ def: card.def, ability: -1, controller: e.player, sourceId: card.id, source: snapshot(s, card), event: e, special: { name: 'miracle', data: { card: card.id, def: card.def } } });
  }
  // Day and night: the first daybound/nightbound permanent makes it day (if neither); one entering at night is its night face.
  if (e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && s.objects[e.newId]) {
    const o = s.objects[e.newId], d = getDef(o.def);
    if (d.daybound || d.nightbound) {
      if (!s.dayNight) { s.dayNight = d.nightbound ? 'night' : 'day'; log(s, `It becomes ${s.dayNight}`); }
      if (s.dayNight === 'night' && d.daybound && d.back) o.def = d.back;
      else if (s.dayNight === 'day' && d.nightbound && d.frontFace) o.def = d.frontFace;
    }
  }
  // Serra Paragon's rider: "When this permanent is put into a graveyard from the battlefield, exile it and you gain 2 life."
  if (e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.newId !== null && e.obj.memory?.paragon) {
    s.triggerQueue.push({ def: e.obj.def, ability: -1, controller: e.obj.controller, sourceId: e.newId, source: e.obj, event: e, special: { name: 'paragonRider', data: { id: e.newId } } });
  }
  if (e.kind === 'cast') {
    const card = s.objects[e.card];
    getDef(e.def).triggers?.forEach((t, i) => {
      if (t.onCast && card && (!t.ifKicked || s.stack.find((it) => it.id === e.stackId)?.extra?.kicked)) s.triggerQueue.push({ def: e.def, ability: i, controller: e.controller, sourceId: card.id, source: snapshot(s, card), event: e });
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
    if (o && Number(o.memory?.quickReflexes) === s.turn && Number(o.memory?.quickReflexesTimestamp ?? 0) > abilityRemovalTime(s, o)) {
      for (let i = 0; i < Number(o.memory?.quickReflexesCount ?? 1); i++)
      s.triggerQueue.push({ def: o.def, ability: -1, controller: o.controller, sourceId: o.id, source: snapshot(s, o), event: e, special: { name: 'quickReflexes', data: { id: o.id } } });
    }
  }
  // Ward: counter the spell or ability unless its controller pays.
  if (e.kind === 'targeted') {
    for (const id of e.targets) {
      const o = s.objects[id];
      if (!o || o.zone !== 'battlefield' || o.controller === e.controller) continue;
      const wards = chars(s, o).wardCosts;
      const wardSac = chars(s, o).wardSac ?? 0, wardLife = chars(s, o).wardLife ?? 0;
      for (const payment of [...wards.map(amount => ({ amount, sac: 0 })), ...(wardSac > 0 ? [{ amount: 0, sac: wardSac }] : []), ...(wardLife > 0 ? [{ amount: 0, sac: 0, life: wardLife }] : [])]) {
        s.triggerQueue.push({
          def: o.def, ability: -1, controller: o.controller, sourceId: o.id, source: snapshot(s, o), event: e,
          special: { name: 'ward', data: { stackId: e.stackId, ...payment } },
        });
      }
    }
  }
  // "When this is put into a graveyard from anywhere" (discarded, milled, countered, died...): the card itself triggers.
  if (e.kind === 'zoneChange' && e.to === 'graveyard' && e.newId !== null && s.objects[e.newId]) {
    const card = s.objects[e.newId];
    getDef(card.def).triggers?.forEach((t, i) => {
      if (t.intoGraveyard) s.triggerQueue.push({ def: card.def, ability: i, controller: card.owner, sourceId: card.id, source: snapshot(s, card), event: e });
    });
  }
  // Leaves-the-battlefield abilities "look back" at the object as it last existed.
  if (e.kind === 'zoneChange' && e.from === 'battlefield' && !e.obj.faceDown && e.obj.hadAbilities !== false) {
    const d = getDef(e.obj.def);
    d.triggers?.forEach((t, i) => {
      if (t.lookBack && t.on(s, e, e.obj)) {
        enqueueTrigger(s, { def: e.obj.def, ability: i, controller: e.obj.controller, sourceId: e.obj.id, source: e.obj, event: e });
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

const entryAsks = new WeakMap<GameState, Ctx['ask']>();
export function withEntryChoices<T>(s: GameState, ask: Ctx['ask'], work: () => T): T {
  entryAsks.set(s, ask);
  try { return work(); } finally { entryAsks.delete(s); }
}
function prepareEntry(s: GameState, o: GameObject): void {
  if (o.faceDown) return;
  const d = getDef(o.def);
  if (d.kickerCounter && o.memory?.kicked) o.counters[d.kickerCounter] = Number(o.memory.kicked);
  if (d.asEnters) {
    const ask = entryAsks.get(s);
    if (!ask) throw new Error('Entry choice requires a resumable rules task');
    d.asEnters({ s, controller: o.controller, source: o, sourceId: o.id, targets: [], ask });
  }
  for (const counter of Object.keys(o.counters)) {
    if (o.counters[counter] <= 0) continue;
    for (const id of s.battlefield) {
      const source = obj(s, id);
      if (!lostAbilities(s, source)) o.counters[counter] += getDef(source.def).counterBonus?.(s, source, o, counter) ?? 0;
    }
  }
}

/**
 * "You may have this enter as a copy of ...": the permanent takes the copied card's definition (its copiable
 * values) until it leaves the battlefield, plus any listed exceptions. Call it from asEnters.
 */
/**
 * An emblem as its triggers and statics see it ("self"): it has an id, a controller and a timestamp, but it isn't
 * in s.objects or any zone, and it has no characteristics of its own.
 */
export function emblemObject(p: PlayerId, em: { id: ObjId; def: string; timestamp: number }): GameObject {
  return { id: em.id, def: em.def, owner: p, controller: p, zone: 'command' as ZoneName, token: true, tapped: false, damage: 0, deathtouchDamage: false,
    counters: {}, attachedTo: null, controlSince: 0, timestamp: em.timestamp } as GameObject;
}

/** `p` gets an emblem (rule 114.1): `def` is an emblem definition (CardDef with emblem: true). */
export function giveEmblem(s: GameState, p: PlayerId, def: string): void {
  const pl = s.players[p];
  pl.emblems = [...(pl.emblems ?? []), { id: s.nextId++, def, timestamp: s.timestamp++ }];
  log(s, `${pl.name} gets an emblem: ${getDef(def).text ?? getDef(def).name}`);
}

/** A permanent "becomes a P/T [subtype] creature" in addition to its other types, with no duration (until it leaves). */
export function animate(s: GameState, id: ObjId, power: number, toughness: number, subtype?: string): void {
  const o = s.objects[id];
  if (!o || o.zone !== 'battlefield') return;
  o.memory = { ...(o.memory ?? {}), animatedAt: s.timestamp++, animatedPower: power, animatedToughness: toughness, ...(subtype ? { animatedSubtype: subtype } : {}) };
}

export function becomeCopy(s: GameState, id: ObjId, def: string, except: { addTypes?: string[]; addSubtypes?: string[]; addKeywords?: string[] } = {}): void {
  const o = s.objects[id];
  if (!o) return;
  const printed = typeof o.memory?.cardDef === 'string' ? o.memory.cardDef : o.def;
  o.memory = { ...(o.memory ?? {}), cardDef: printed };
  if (except.addTypes?.length) o.memory.copyAddTypes = except.addTypes.join(',');
  if (except.addSubtypes?.length) o.memory.copyAddSubtypes = except.addSubtypes.join(',');
  if (except.addKeywords?.length) o.memory.copyAddKeywords = except.addKeywords.join(',');
  const d = getDef(def);
  o.def = def;
  log(s, `${getDef(printed).name} enters as a copy of ${d.name}`);
}
