// Shared pieces for card definitions: the Scryfall data, the card() helper and common abilities.
import type { ActivatedDef, CardDef, Chars, Ctx, StaticDef } from '../engine/def';
import { addCounters, attach, draw, firstObj, T } from '../engine/effects';
import { getDef } from '../engine/registry';
import { snapshot } from '../engine/state';
import type { GameObject, GameState, ManaType, PlayerId, Snapshot } from '../engine/types';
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
  text: `Equip ${cost}`, cost: { mana: cost }, sorcery: true, targets: [T.creatureYouControl()],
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

