// Shared pieces for card definitions: the Scryfall data, the card() helper and common abilities.
import type { ActivatedDef, CardDef, Chars, Ctx, StaticDef, TargetSpec, TriggerDef } from '../engine/def';
import { addCounters, attach, counterItem, dealDamage, discard, draw, firstObj, makeTokens, stackItemFor, T } from '../engine/effects';
import { getDef } from '../engine/registry';
import { chars, exists, log, moveObject, obj, on, opponent, snapshot } from '../engine/state';
import type { GameEvent, GameObject, GameState, ManaType, ObjId, PlayerId, Snapshot, Step, Target } from '../engine/types';
import data from './data.json';

export interface CardData {
  name: string; cost: string; types: CardDef['types']; subtypes: string[]; supertypes: string[];
  text: string; keywords: string[]; image: string; power?: number; toughness?: number;
  adventure?: { name: string; cost: string; types: CardDef['types']; subtypes: string[]; text: string };
}

/** Card behaviour; an Adventure only needs its spell (name, cost and types come from the data). */
export type Behaviour = Omit<Partial<CardDef>, 'adventure'> & {
  adventure?: Omit<NonNullable<CardDef['adventure']>, 'name' | 'cost' | 'types'>;
};
export const DATA = data as Record<string, CardData>;

/** A card from Scryfall data plus its behaviour. */
export function card(key: string, behaviour: Behaviour = {}): CardDef {
  const d = DATA[key];
  if (!d) throw new Error(`no Scryfall data for ${key}; add it to scripts/card-ids.txt and rerun card_data.py`);
  const adventure = behaviour.adventure && d.adventure
    ? { name: d.adventure.name, cost: d.adventure.cost, types: d.adventure.types, text: d.adventure.text, ...behaviour.adventure }
    : undefined;
  return {
    key, name: d.name, cost: d.cost || undefined, types: d.types, subtypes: d.subtypes, supertypes: d.supertypes,
    power: d.power, toughness: d.toughness, text: d.text, image: d.image,
    ...behaviour,
    adventure,
    keywords: [...(d.keywords as CardDef['keywords'] & object), ...(behaviour.keywords ?? [])],
  };
}

// ---------- shared pieces ----------

/** Subtype check on printed types (safe to use inside static abilities). */
export const hasSubtype = (o: GameObject, t: string) => (getDef(o.def).subtypes ?? []).includes(t) || (o.extraSubtypes ?? []).includes(t);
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
  apply: (c) => {
    c.power += power;
    c.toughness += toughness;
    more?.(c);
  },
});

export const cycling = (cost: string): ActivatedDef => ({
  text: `Cycling ${cost}`, zone: 'hand', cost: { mana: cost, discardSelf: true }, cycling: true,
  resolve: (c) => draw(c.s, c.controller),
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
  makeTokens(c.s, c.s.objects[pick].def, c.controller);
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
  dealDamage(s, snapshot(s, ao), { kind: 'object', id: b }, pa);
  dealDamage(s, snapshot(s, bo), { kind: 'object', id: a }, pb);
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
    prompt, zone: 'stack', filter: (s, t, c) => t.kind === 'object' && s.objects[t.id]?.zone === 'stack' && pred(s, s.objects[t.id], c),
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
