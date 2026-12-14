import { abilityItemFor, amass, loseLife, orderCards } from '../engine/effects';
import { copyPermanent } from '../engine/effects';
import { CREATURE_TYPES } from '../engine/creature-types';
// Shared pieces for card definitions: the Scryfall data, the card() helper and common abilities.
import type { ActivatedDef, CardDef, Chars, Ctx, StaticDef, TargetSpec, TriggerDef } from '../engine/def';
import { addCounters, atNextEndStep, attach, counterItem, dealDamage, discard, draw, firstObj, makeTokens, searchLibrary, stackItemFor, T } from '../engine/effects';
import { isAttackablePlaneswalker, payMana } from '../engine/engine';
import { parseCost } from '../engine/mana';
import { shuffle } from '../engine/rng';
import { getDef, registerSpecial } from '../engine/registry';
import { animate, chars, exists, log, moveObject, obj, on, opponent, snapshot } from '../engine/state';
import type { GameEvent, GameObject, GameState, ManaType, ObjId, PlayerId, Snapshot, StackItem, Step, Target } from '../engine/types';
import data from './data.json';
import dataVintage from './data-vintage.json';

export interface CardData {
  colors?: CardDef['colors'];
  name: string; cost: string; types: CardDef['types']; subtypes: string[]; supertypes: string[];
  text: string; keywords: string[]; image: string; power?: number; toughness?: number; loyalty?: number;
  /** Two-faced cards (transform, modal, split, prepare): both faces' text, for showing and for later work. */
  layout?: string; faces?: { name: string; cost: string; type: string; text: string }[];
  /** A transforming card's back face key. */ back?: string;
  /** A modal double-faced card's back face key, and the flag on that back face. */ modalBack?: string; modalFace?: boolean;
  adventure?: { name: string; cost: string; types: CardDef['types']; subtypes: string[]; text: string };
}

/** Card behaviour; an Adventure only needs its spell (name, cost and types come from the data). */
export type Behaviour = Omit<Partial<CardDef>, 'adventure'> & {
  adventure?: Omit<NonNullable<CardDef['adventure']>, 'name' | 'cost' | 'types'>;
};
export const DATA = { ...dataVintage, ...data } as Record<string, CardData>;

/** A card from Scryfall data plus its behaviour. */
export function card(key: string, behaviour: Behaviour = {}): CardDef {
  const d = DATA[key];
  if (!d) throw new Error(`no Scryfall data for ${key}; add it to scripts/card-ids.txt and rerun card_data.py`);
  const adventure = behaviour.adventure && d.adventure
    ? { name: d.adventure.name, cost: d.adventure.cost, types: d.adventure.types, text: d.adventure.text, ...behaviour.adventure }
    : undefined;
  return {
    key, colors: d.colors, name: d.name, cost: d.cost || undefined, types: d.types, subtypes: d.subtypes, supertypes: d.supertypes,
    power: d.power, toughness: d.toughness, text: d.text, image: d.image, ...(d.back ? { back: d.back } : {}),
    ...(d.modalBack ? { modalBack: d.modalBack } : {}), ...(d.modalFace ? { modalFace: true } : {}),
    // Planeswalkers enter with their printed loyalty (CR 306.5b).
    ...(d.loyalty !== undefined ? { entersWithCounters: { loyalty: d.loyalty } } : {}),
    ...behaviour,
    adventure,
    keywords: [...(d.keywords as CardDef['keywords'] & object), ...(behaviour.keywords ?? [])],
  };
}

// ---------- shared pieces ----------

/** Subtype check on printed types (safe to use inside static abilities). */
export const hasSubtype = (o: GameObject, t: string) => (/^Changeling\b/.test(getDef(o.def).text ?? '') && CREATURE_TYPES.includes(t)) || (getDef(o.def).subtypes ?? []).includes(t) || (o.extraSubtypes ?? []).includes(t);
export const controls = (s: GameState, p: PlayerId, pred: (o: GameObject) => boolean) =>
  s.battlefield.map((id) => s.objects[id]).filter((o) => o.controller === p && pred(o));

export function srcSnap(c: Ctx): Snapshot {
  const src = c.source;
  return 'tapped' in src ? snapshot(c.s, src as GameObject) : src;
}

export const equip = (cost: string): ActivatedDef => ({
  text: `Equip ${cost}`, cost: { mana: cost }, sorcery: true, isEquip: true, targets: [T.creatureYouControl()],
  resolve: (c) => attach(c.s, c.sourceId, firstObj(c)!),
});

export const equipped = (power: number, toughness: number, more?: (c: Chars) => void): StaticDef => ({
  text: `Equipped creature gets +${power}/+${toughness}`, layer: '7c',
  affects: (_s, self, o) => self.attachedTo === o.id,
  apply: (c, _s, self) => {
    c.power += power + (self.counters.hone ?? 0); // hone counters on the Equipment
    c.toughness += toughness;
    more?.(c);
  },
});

export const cycling = (cost: string): ActivatedDef => ({
  text: `Cycling ${cost}`, zone: 'hand', cost: { mana: cost, discardSelf: true }, cycling: true,
  resolve: (c) => draw(c.s, c.controller),
});

/**
 * A loyalty ability: "+1: ...", "−2: ...", "0: ...". The loyalty change is its cost (CR 606.4); the engine lets
 * it be activated as a sorcery, one loyalty ability per planeswalker each turn (see CostSpec.loyalty).
 */
export const loyalty = (n: number, text: string, resolve: (c: Ctx) => void, more: Partial<ActivatedDef> = {}): ActivatedDef => ({
  text: `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}: ${text}`, cost: { loyalty: n }, resolve, ...more,
});

export const mana = (...produce: ManaType[]): ActivatedDef => ({
  text: `{T}: Add ${produce.map((m) => `{${m}}`).join(' or ')}.`, cost: { tap: true }, mana: { produce },
});

export const castThisTurn = (s: GameState, p: PlayerId) => s.turnLog.filter((e) => e.kind === 'cast' && e.controller === p);

/** Put all of a dead creature's counters on the chosen target (Host of the Hereafter). */
export function moveCounters(c: Ctx): void {
  const t = firstObj(c);
  if (t === undefined || c.event?.kind !== 'zoneChange') return;
  for (const [k, n] of Object.entries(c.event.obj.counters)) addCounters(c.s, t, k, n);
}


// ---------- more shared pieces (the rest of the cube) ----------

type Extra = Partial<TriggerDef>;
/** "When this enters, ..." */
export const etb = (text: string, resolve: (c: Ctx) => void, more: Extra = {}): TriggerDef => ({ text, on: on.selfEnters, resolve, ...more });
/** "When this dies, ..." */
export const dies = (text: string, resolve: (c: Ctx) => void, more: Extra = {}): TriggerDef => ({ text, lookBack: true, on: on.selfDies, resolve, ...more });
/** "When this leaves the battlefield, ..." */
export const leaves = (text: string, resolve: (c: Ctx) => void, more: Extra = {}): TriggerDef => ({ text, lookBack: true, on: on.selfLeaves, resolve, ...more });
/** "Whenever this attacks, ..." */
export const attacks = (text: string, resolve: (c: Ctx) => void, more: Extra = {}): TriggerDef => ({ text, on: on.selfAttacks, resolve, ...more });

/** A land entering under self's controller. */
export const landEnters = (s: GameState, e: GameEvent, self: { controller: PlayerId }): ObjId | null => {
  if (e.kind !== 'zoneChange' || e.to !== 'battlefield' || e.newId === null) return null;
  const o = s.objects[e.newId];
  return o && o.controller === self.controller && chars(s, o).types.includes('Land') ? o.id : null;
};
/** "Landfall — Whenever a land you control enters, ..." */
export const landfall = (text: string, resolve: (c: Ctx) => void, more: Extra = {}): TriggerDef => ({
  text, on: (s, e, self) => landEnters(s, e, self) !== null, resolve, ...more,
});
/** "At the beginning of your upkeep / combat on your turn / end step, ..." */
export const atYour = (step: Step, text: string, resolve: (c: Ctx) => void, more: Extra = {}): TriggerDef => ({
  text, on: (_s, e, self) => e.kind === 'step' && e.step === step && e.active === self.controller, resolve, ...more,
});
/** Another permanent entering under self's controller that matches pred. */
export const anotherEnters = (pred: (s: GameState, o: GameObject) => boolean) => (s: GameState, e: GameEvent, self: { id: ObjId; controller: PlayerId }) =>
  e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && e.newId !== self.id && !!s.objects[e.newId]
  && s.objects[e.newId].controller === self.controller && pred(s, s.objects[e.newId]);
/** "Whenever you draw your second card each turn" (p = self's controller). */
export const secondDraw = (who: 'you' | 'opponent') => (s: GameState, e: GameEvent, self: { controller: PlayerId }) => {
  if (e.kind !== 'draw') return false;
  const p = who === 'you' ? self.controller : opponent(self.controller);
  return e.player === p && Number(s.turnFlags[`draws:${p}`]) === 2;
};
/** "Whenever you cast a ... spell" */
export const youCast = (pred: (s: GameState, e: Extract<GameEvent, { kind: 'cast' }>) => boolean = () => true) => (s: GameState, e: GameEvent, self: { controller: PlayerId }) =>
  e.kind === 'cast' && e.controller === self.controller && pred(s, e);

export const isCreatureObj = (s: GameState, o: GameObject) => chars(s, o).types.includes('Creature');
export const isArtifactObj = (s: GameState, o: GameObject) => chars(s, o).types.includes('Artifact');

/** Investigate: create a Clue. */
export const investigate = (s: GameState, p: PlayerId) => makeTokens(s, 'token-clue', p);
/** Create a Food. */
export const food = (s: GameState, p: PlayerId) => makeTokens(s, 'token-food', p);
/** Create a Treasure. */
export const treasure = (s: GameState, p: PlayerId, n = 1) => makeTokens(s, 'token-treasure', p, n);

/** Populate: copy a creature token you control (you choose which). */
export function populate(c: Ctx): void {
  const toks = c.s.battlefield.filter((id) => { const o = c.s.objects[id]; return o.token && o.controller === c.controller && isCreatureObj(c.s, o); });
  if (!toks.length) return;
  const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Populate: choose a creature token to copy', options: toks, min: 1, max: 1 });
  copyPermanent(c.s, c.s.objects[pick], c.controller);
}

/** Mill n cards. Returns the cards milled (their new ids). */
export function mill(s: GameState, p: PlayerId, n: number): ObjId[] {
  const out: ObjId[] = [];
  for (let i = 0; i < n && s.players[p].library.length; i++) {
    const id = moveObject(s, s.players[p].library[0], 'graveyard');
    if (id !== null) out.push(id);
  }
  if (out.length) log(s, `${s.players[p].name} mills ${out.length}`);
  return out;
}

/** Two creatures fight (each deals damage equal to its power to the other). */
export function fight(s: GameState, a: ObjId, b: ObjId): void {
  if (!exists(s, a, 'battlefield') || !exists(s, b, 'battlefield')) return;
  const ao = obj(s, a), bo = obj(s, b);
  const pa = chars(s, ao).power, pb = chars(s, bo).power;
  const aSource = snapshot(s, ao), bSource = snapshot(s, bo);
  dealDamage(s, aSource, { kind: 'object', id: b }, pa);
  dealDamage(s, bSource, { kind: 'object', id: a }, pb);
}

/** Connive: draw, discard; a nonland discard puts a +1/+1 counter on the creature. */
export function connive(c: Ctx, id: ObjId): void {
  draw(c.s, c.controller);
  const hand = c.s.players[c.controller].hand;
  if (!hand.length) return;
  const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Connive: discard a card', options: [...hand], min: 1, max: 1 });
  const land = chars(c.s, obj(c.s, d)).types.includes('Land');
  discard(c.s, d);
  if (!land && exists(c.s, id, 'battlefield')) addCounters(c.s, id, '+1/+1', 1);
}

/** Counter the spell targeted by the first target. */
export function counterTargetSpell(c: Ctx, i = 0): boolean {
  const id = firstObj(c, i);
  const it = id !== undefined ? stackItemFor(c.s, id) : undefined;
  return !!it && counterItem(c.s, it.id);
}

/** Return a permanent to its owner's hand. */
export function bounce(s: GameState, id: ObjId): void {
  if (exists(s, id, 'battlefield')) moveObject(s, id, 'hand');
}

/** More target specs. */
export const TT = {
  spell: (prompt = 'Target spell', pred: (s: GameState, o: GameObject, controller: PlayerId) => boolean = () => true): TargetSpec => ({
    prompt, zone: 'stack', filter: (s, t, c) => t.kind === 'object' && s.objects[t.id]?.zone === 'stack' && s.objects[t.id].memory?.abilityOf === undefined && pred(s, s.objects[t.id], c),
  }),
  /** Target activated or triggered ability (its stand-in object on the stack); `pred` sees its stack item. */
  ability: (prompt = 'Target activated or triggered ability', pred: (s: GameState, it: StackItem, controller: PlayerId) => boolean = () => true): TargetSpec => ({
    prompt, zone: 'stack', abilities: true,
    filter: (s, t, c) => { if (t.kind !== 'object') return false; const it = abilityItemFor(s, t.id); return !!it && pred(s, it, c); },
  }),
  /** Target spell, activated ability, or triggered ability; `pred` sees its stack item. */
  spellOrAbility: (prompt = 'Target spell or ability', pred: (s: GameState, it: StackItem, controller: PlayerId) => boolean = () => true): TargetSpec => ({
    prompt, zone: 'stack', abilities: true,
    filter: (s, t, c) => { if (t.kind !== 'object') return false; const it = abilityItemFor(s, t.id) ?? stackItemFor(s, t.id); return !!it && pred(s, it, c); },
  }),
  any: (prompt = 'Any target'): TargetSpec => ({
    prompt, filter: (s, t) => t.kind === 'player' || (exists(s, t.id, 'battlefield') && ['Creature', 'Planeswalker', 'Battle'].some((k) => chars(s, obj(s, t.id)).types.includes(k as never))),
  }),
  cardInGraveyard: (prompt: string, pred: (s: GameState, o: GameObject, controller: PlayerId) => boolean, opts: { min?: number; max?: number } = {}): TargetSpec => ({
    prompt, zone: 'graveyard', ...opts, filter: (s, t, c) => t.kind === 'object' && s.objects[t.id]?.zone === 'graveyard' && pred(s, s.objects[t.id], c),
  }),
  creatureCardInYourGraveyard: (prompt = 'Target creature card in your graveyard', pred: (s: GameState, o: GameObject) => boolean = () => true): TargetSpec => ({
    prompt, zone: 'graveyard', filter: (s, t, c) => t.kind === 'object' && s.objects[t.id]?.zone === 'graveyard' && s.objects[t.id].owner === c && getDef(s.objects[t.id].def).types.includes('Creature') && pred(s, s.objects[t.id]),
  }),
  upTo: (spec: TargetSpec, n = 1): TargetSpec => ({ ...spec, min: 0, max: n }),
};

/** All targets of target spec i. */
export const allTargets = (c: Ctx, i = 0): Target[] => c.targets[i] ?? [];

/** Mana ability helpers. */
export const manaAny = (text = '{T}: Add one mana of any color.'): ActivatedDef => ({ text, cost: { tap: true }, mana: { produce: 'any' } });

// ---------- shared pieces for the rest of the cube ----------

export const isBasicLand = (o: GameObject) => (getDef(o.def).supertypes ?? []).includes('Basic') && getDef(o.def).types.includes('Land');
export const isInstantOrSorcery = (o: GameObject) => getDef(o.def).types.some((t) => t === 'Instant' || t === 'Sorcery');
export const hasType = (o: GameObject, t: string) => getDef(o.def).types.includes(t as never);
export const counterOn = (s: GameState, id: ObjId | undefined | null, n = 1, kind = '+1/+1') => { if (id != null && exists(s, id, 'battlefield')) addCounters(s, id, kind, n); };
export const landCount = (s: GameState, p: PlayerId) => s.battlefield.filter((id) => s.objects[id].controller === p && hasType(s.objects[id], 'Land')).length;
export const ferocious = (s: GameState, p: PlayerId) => controls(s, p, (o) => isCreatureObj(s, o) && chars(s, o).power >= 4).length > 0;
export const creatureDiedThisTurn = (s: GameState) => s.turnLog.some((e) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.types.includes('Creature'));
export const spellsCastThisTurn = (s: GameState, p: PlayerId) => s.turnLog.filter((e) => e.kind === 'cast' && e.controller === p).length;
/** A card's printed mana value. */
export function mvOf(def: string): number {
  return (getDef(def).cost ?? '').match(/\{[^}]+\}/g)?.reduce((n, sym) => n + (/^\{\d+\}$/.test(sym) ? Number(sym.slice(1, -1)) : sym === '{X}' ? 0 : 1), 0) ?? 0;
}

/**
 * Creatures put onto the battlefield attacking: for each, its controller chooses whether it attacks the defending
 * player or one of their planeswalkers (CR 508.4).
 */
export function joinAttack(c: Ctx, ids: readonly ObjId[]): void {
  const { s } = c;
  if (!s.combat) return;
  const walkers = s.battlefield.filter((id) => isAttackablePlaneswalker(s, id));
  const options: Target[] = [{ kind: 'player', id: opponent(s.active) }, ...walkers.map((id) => ({ kind: 'object' as const, id }))];
  ids.forEach((id, i) => {
    s.combat!.attackers.push(id);
    if (!walkers.length) return;
    const which = `${getDef(obj(s, id).def).name}${ids.length > 1 ? ` (${i + 1} of ${ids.length})` : ''}`;
    const [k] = c.ask<number[]>(c.controller, { kind: 'targets', prompt: `What does the attacking ${which} attack?`, options, min: 1, max: 1 });
    const at = options[k];
    if (at.kind === 'object') s.combat!.at = { ...(s.combat!.at ?? {}), [id]: at.id };
  });
}

/** Mobilize N: that many tapped and attacking 1/1 red Warriors, sacrificed together (one trigger) at the next end step. */
export function mobilize(c: Ctx, n: number): void {
  const ids = makeTokens(c.s, 'token-warrior', c.controller, n, { tapped: true });
  joinAttack(c, ids);
  atNextEndStep(c, { name: 'sacrifice', data: { ids } });
}

/** Put cards on the bottom of their owner's library in a random order. */
export function toBottomRandom(s: GameState, p: PlayerId, ids: ObjId[]): void {
  const lib = s.players[p].library;
  const rest = ids.filter((id) => lib.includes(id));
  shuffle(s, rest);
  for (const id of rest) { lib.splice(lib.indexOf(id), 1); lib.push(id); }
}

/** Look at the top n; you may take up to `take` matching cards into your hand; the rest go to the bottom (or graveyard). */
export function lookAndTake(c: Ctx, n: number, pred: (o: GameObject) => boolean, prompt: string, take = 1, rest: 'bottom' | 'graveyard' | 'ordered-bottom' = 'bottom', mandatory = false): ObjId[] {
  const top = c.s.players[c.controller].library.slice(0, n);
  const ok = top.filter((id) => pred(c.s.objects[id]));
  const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt, options: ok, min: mandatory ? Math.min(take, ok.length) : 0, max: Math.min(take, ok.length), reveal: top });
  for (const id of pick) moveObject(c.s, id, 'hand');
  const others = top.filter((id) => !pick.includes(id));
  if (rest === 'graveyard') for (const id of others) moveObject(c.s, id, 'graveyard');
  else if (rest === 'ordered-bottom') { const lib = c.s.players[c.controller].library; for (const id of orderCards(c, others, 'Order the remaining cards on the bottom (last = very bottom)')) { lib.splice(lib.indexOf(id), 1); lib.push(id); } }
  else toBottomRandom(c.s, c.controller, others);
  return pick;
}

/** Search for a card and put it somewhere. */
export function fetchCard(c: Ctx, prompt: string, pred: (o: GameObject) => boolean, where: 'hand' | 'battlefield' | 'battlefield-tapped' | 'top'): ObjId | null {
  const id = searchLibrary(c, c.controller, prompt, pred);
  if (id === undefined) return null;
  if (where === 'hand') return moveObject(c.s, id, 'hand');
  if (where === 'top') { const lib = c.s.players[c.controller].library; lib.splice(lib.indexOf(id), 1); lib.unshift(id); return id; }
  const n = moveObject(c.s, id, 'battlefield', { controller: c.controller });
  if (n !== null && where === 'battlefield-tapped') c.s.objects[n].tapped = true;
  return n;
}

/** Typecycling ({cost}, discard: search for a card of that type and put it into your hand). */
export const typecycling = (name: string, cost: string, pred: (o: GameObject) => boolean): ActivatedDef => ({
  text: `${name} ${cost}`, zone: 'hand', cycling: true, cost: { mana: cost, discardSelf: true },
  resolve: (c) => void fetchCard(c, `Search for a card (${name})`, pred, 'hand'),
});
export const landcycling = (type: string, cost: string) => typecycling(`${type}cycling`, cost, (o) => hasType(o, 'Land') && (type === 'Basic land' ? isBasicLand(o) : hasSubtype(o, type)));

/** Recruit: draw, discard; a nonland discard makes a 1/1 Human Soldier. */
export function recruitC(c: Ctx): void {
  draw(c.s, c.controller);
  const hand = c.s.players[c.controller].hand;
  if (!hand.length) return;
  const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Recruit: discard a card (a nonland card makes a 1/1 Human Soldier)', options: [...hand], min: 1, max: 1 });
  const land = hasType(c.s.objects[d], 'Land');
  discard(c.s, d);
  if (!land) makeTokens(c.s, 'token-human-soldier', c.controller);
}

/** Draw n, then discard m (you choose). */
export function drawDiscard(c: Ctx, n: number, m: number): void {
  draw(c.s, c.controller, n);
  for (let i = 0; i < m; i++) {
    const hand = c.s.players[c.controller].hand;
    if (!hand.length) return;
    const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `Discard a card${m > 1 ? ` (${i + 1} of ${m})` : ''}`, options: [...hand], min: 1, max: 1 });
    discard(c.s, d);
  }
}

/** Counter the targeted spell unless its controller pays {n} (from their floating mana). */
export function counterUnlessPays(c: Ctx, n: number, i = 0): void {
  const id = firstObj(c, i);
  const it = id !== undefined ? stackItemFor(c.s, id) : undefined;
  if (!it) return;
  const pays = c.ask<boolean>(it.controller, { kind: 'yesno', prompt: `Pay {${n}} so your spell isn't countered? (have the mana floating)` });
  if (pays && payMana(c.s, it.controller, parseCost(`{${n}}`))) return;
  counterItem(c.s, it.id);
}

/** Exile a permanent until the source leaves the battlefield (remembered on the source). */
export function exileUntilLeaves(c: Ctx, id: ObjId | undefined): void {
  if (id === undefined || !exists(c.s, id, 'battlefield') || !exists(c.s, c.sourceId, 'battlefield')) return;
  const owner = obj(c.s, id).owner;
  const n = moveObject(c.s, id, 'exile');
  const src = c.s.objects[c.sourceId];
  if (n !== null && src && src.zone === 'battlefield') src.memory = { ...(src.memory ?? {}), held: `${src.memory?.held ?? ''}${n}:${owner},` };
  else if (n !== null) moveObject(c.s, n, 'battlefield', { controller: owner });
}
export function returnHeld(c: Ctx): void {
  const held = String((c.source as { memory?: Record<string, string | number> }).memory?.held ?? '');
  for (const part of held.split(',').filter(Boolean)) {
    const [id, owner] = part.split(':').map(Number);
    if (exists(c.s, id, 'exile')) moveObject(c.s, id, 'battlefield', { controller: owner as PlayerId });
  }
}
/** "Exile ... until this leaves the battlefield" as a pair of triggers. */
export const oRing = (text: string, spec: TargetSpec): TriggerDef[] => [
  etb(text, (c) => exileUntilLeaves(c, firstObj(c)), { targets: [spec] }),

];

/** A one-shot "damage from your creature" (bite): the creature is the source. */
export function biteDamage(c: Ctx, from: ObjId | undefined, to: Target | undefined, amount?: number): void {
  if (from === undefined || to === undefined || !exists(c.s, from, 'battlefield')) return;
  const o = obj(c.s, from);
  dealDamage(c.s, snapshot(c.s, o), to, amount ?? chars(c.s, o).power);
}

/** "This creature gets +N/+N until end of turn" helper. */
export const pumpSelf = (c: Ctx, p: number, t: number) => { if (exists(c.s, c.sourceId, 'battlefield')) c.s.effects.push({ id: c.s.nextId++, kind: 'pt', objs: [c.sourceId], power: p, toughness: t, until: 'eot', timestamp: c.s.timestamp++ }); };

/** Sneak {cost}: cast it during the declare blockers step by returning an unblocked attacker you control to hand; it enters tapped and attacking. */
// (function declarations, not consts: card files import this module in a cycle and call these as they load)
export function sneak(cost: string): NonNullable<CardDef['altCosts']> {
  return [{
    name: 'sneak', cost, anyTime: true, entersAttacking: true,
    condition: (s, p) => s.step === 'declareBlockers' && !!s.combat && s.combat.attackers.some((id) => s.objects[id]?.controller === p && !s.combat!.blocked.includes(id)),
    returnPermanent: { count: 1, prompt: 'Return an unblocked attacker you control to hand', filter: (s, o) => !!s.combat && s.combat.attackers.includes(o.id) && !s.combat.blocked.includes(o.id) },
  }];
}
/** Did this permanent enter by having its sneak cost paid (this turn)? */
export function wasSneaked(s: GameState, o: GameObject | undefined): boolean { return !!o && o.memory?.sneaked === s.turn; }

// Reflexive abilities are put on the stack independently after the parent effect resolves.
registerSpecial('returnFromGraveyard', {
  text: () => 'Return target card from your graveyard to the battlefield',
  targets: data => [TT.cardInGraveyard('Target card to return', (s, o, ctl) => o.owner === ctl &&
    chars(s, o).types.includes(data.land ? 'Land' : 'Creature') &&
    (data.maxPower === undefined || chars(s, o).power <= Number(data.maxPower)) &&
    (data.maxManaValue === undefined || chars(s, o).manaValue <= Number(data.maxManaValue)))],
  resolve: (c, data) => { const id = firstObj(c); if (id !== undefined) moveObject(c.s, id, 'battlefield', { controller: c.controller, tapped: !!data.tapped }); },
});
registerSpecial('attachCreatedEquipment', {
  text: () => 'Attach the created Equipment to target creature you control',
  targets: () => [T.creatureYouControl()],
  resolve: (c, data) => { const id = firstObj(c); if (id !== undefined) for (const equipment of data.ids as ObjId[]) attach(c.s, equipment, id); },
});

registerSpecial('shirriffExile', {
  text: () => 'Exile target creature an opponent controls until Shire Shirriff leaves',
  targets: () => [T.where('Target creature an opponent controls', (s, o, ctl) => o.controller !== ctl && isCreatureObj(s, o))],
  resolve: c => exileUntilLeaves(c, firstObj(c)),
});

registerSpecial('createWolves', {
  text: () => 'Create a 2/2 Wolf token',
  resolve: c => { makeTokens(c.s, 'token-wolf', c.controller); },
});

registerSpecial('bolgDamage', {
  text: data => `Bolg deals ${data.power} damage to another target creature`,
  targets: () => [T.where('Another target creature', (s, o, _p, source) => o.id !== source && isCreatureObj(s, o))],
  resolve: (c, data) => {
    const id = firstObj(c); if (id === undefined) return;
    const victim = obj(c.s, id), source = srcSnap(c);
    const remaining = Math.max(0, chars(c.s, victim).toughness - victim.damage);
    const lethal = victim.deathtouchDamage ? 0 : source.keywords.includes('deathtouch') ? Math.min(1, remaining) : remaining;
    const dealt = dealDamage(c.s, source, { kind: 'object', id }, Number(data.power));
    if (dealt > lethal) amass(c, 'Goblin', dealt - lethal);
  },
});
registerSpecial('equippedCreatureDamage', {
  text: () => 'That creature deals damage equal to its power to up to one target creature',
  targets: () => [TT.upTo(T.creature())],
  resolve: (c, data) => {
    const source = exists(c.s, Number(data.from), 'battlefield') ? snapshot(c.s, obj(c.s, Number(data.from))) : data.source as Snapshot;
    if (c.targets[0]?.[0]) dealDamage(c.s, source, c.targets[0][0], source.power);
  },
});

/**
 * "Put three +1/+1 counters on target artifact you control. If it isn't a creature, it becomes a 0/0 Robot
 * artifact creature." (Does Machines level 3, Tezzeret's emblem.)
 */
export const artifactYouControl = (prompt = 'Target artifact you control'): TargetSpec => ({
  prompt, filter: (s, t, p) => t.kind === 'object' && exists(s, t.id, 'battlefield') && s.objects[t.id].controller === p && chars(s, obj(s, t.id)).types.includes('Artifact'),
});
export function robotCounters(s: GameState, id: ObjId | undefined): void {
  if (id === undefined || !exists(s, id, 'battlefield')) return;
  counterOn(s, id, 3);
  if (!isCreatureObj(s, obj(s, id))) animate(s, id, 0, 0, 'Robot');
}

/** "As this land enters, you may pay N life. If you don't, it enters tapped." (modal double-faced lands) */
export const payLifeOrTapped = (n: number) => (c: Ctx): void => {
  const o = c.s.objects[c.sourceId];
  const can = c.s.players[c.controller].life >= n;
  if (can && c.ask<boolean>(c.controller, { kind: 'yesno', prompt: `Pay ${n} life to have it enter untapped?` })) loseLife(c.s, c.controller, n);
  else if (o) o.tapped = true;
};
