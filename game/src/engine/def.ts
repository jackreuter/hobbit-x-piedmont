// Card definition types. A card is data plus small functions that use the effect helpers.
import type {
  CardType, Color, GameEvent, GameObject, GameState, Keyword, ManaType, ObjId, PlayerId,
  Question, Snapshot, StackItem, Target,
} from './types';

/** Context passed to an effect while it resolves. */
export interface Ctx {
  s: GameState;
  controller: PlayerId;
  /** The source object if still around, else its last known information. */
  source: GameObject | Snapshot;
  sourceId: ObjId;
  item?: StackItem;
  /** Legal targets per target spec (illegal ones already removed). */
  targets: Target[][];
  event?: GameEvent;
  /** Ask a player something. Throws internally until the answer is known. */
  ask<T = unknown>(player: PlayerId, q: Question): T;
}

export interface TargetSpec {
  prompt: string;
  min?: number; // default 1
  max?: number; // default 1
  /** Whether t is an acceptable target for a spell/ability controlled by `controller`. */
  filter: (s: GameState, t: Target, controller: PlayerId, sourceId: ObjId) => boolean;
  /** Zone the target lives in (default battlefield for objects). */
  zone?: 'battlefield' | 'graveyard' | 'stack';
}

export interface CostSpec {
  tap?: boolean;
  mana?: string;
  sacrificeSelf?: boolean;
  payLife?: number;
  /** Sacrifice other permanents as a cost; chosen in the activate action. */
  sacrifice?: { count: number; prompt: string; filter: (s: GameState, o: GameObject, sourceId: ObjId) => boolean };
}

export interface ActivatedDef {
  text: string;
  cost: CostSpec;
  /** Present for mana abilities, which resolve immediately without using the stack. */
  mana?: { produce: ManaType[] | 'any'; amount?: number };
  targets?: TargetSpec[];
  resolve?: (ctx: Ctx) => void;
  sorcery?: boolean;
  /** Extra restriction (e.g. "activate only during your turn"). */
  condition?: (s: GameState, self: GameObject) => boolean;
}

export interface TriggerDef {
  text: string;
  /** Does event e trigger this ability on `self`? */
  on: (s: GameState, e: GameEvent, self: GameObject | Snapshot) => boolean;
  /** Check this trigger on the object's last known information after it leaves the battlefield. */
  lookBack?: boolean;
  targets?: TargetSpec[];
  /** "you may" — asks the controller on resolution. */
  optional?: string;
  resolve: (ctx: Ctx) => void;
}

/** Characteristics after continuous effects. */
export interface Chars {
  name: string;
  types: CardType[];
  subtypes: string[];
  supertypes: string[];
  colors: Color[];
  power: number;
  toughness: number;
  keywords: Set<Keyword>;
  manaValue: number;
  noAbilities: boolean;
}

export interface StaticDef {
  text: string;
  layer: 4 | 6 | '7b' | '7c';
  affects: (s: GameState, self: GameObject, o: GameObject) => boolean;
  apply: (c: Chars, s: GameState, self: GameObject, o: GameObject) => void;
}

export interface CardDef {
  key: string;
  name: string;
  cost?: string;
  types: CardType[];
  subtypes?: string[];
  supertypes?: string[];
  colors?: Color[];          // defaults to the colors in the cost
  power?: number;
  toughness?: number;
  keywords?: Keyword[];
  text?: string;
  /** Effect of an instant or sorcery. */
  spell?: { targets?: TargetSpec[]; resolve: (ctx: Ctx) => void };
  triggers?: TriggerDef[];
  activated?: ActivatedDef[];
  statics?: StaticDef[];
  /** Generic mana reduction, decided at cast time (may depend on chosen targets). */
  costReduction?: (s: GameState, controller: PlayerId, targets: Target[][]) => number;
  entersTapped?: boolean;
  entersWithCounters?: Record<string, number>;
  token?: boolean;
  /** Scryfall image for the client. */
  image?: string;
}
