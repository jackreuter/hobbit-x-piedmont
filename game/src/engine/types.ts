// Core data types for the rules engine.
// Everything in GameState is plain JSON so it can be cloned, stored and sent over the wire.
// Card behaviour lives in card definitions (code), which state refers to by key.

export type PlayerId = 0 | 1;
export type Color = 'W' | 'U' | 'B' | 'R' | 'G';
/** A color protection can name; 'C' is colorless. */
export type ProtectionColor = Color | 'C';
export type ManaType = Color | 'C';
export type ZoneName = 'library' | 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'stack' | 'phased' | 'companion';
export type ObjId = number;

export type CardType =
  | 'Creature' | 'Artifact' | 'Enchantment' | 'Instant' | 'Sorcery' | 'Land' | 'Kindred' | 'Planeswalker';

export type Keyword =
  | 'flying' | 'reach' | 'haste' | 'vigilance' | 'defender' | 'deathtouch' | 'lifelink'
  | 'first strike' | 'double strike' | 'trample' | 'menace' | 'hexproof' | 'flash'
  | 'indestructible' | "can't be countered" | 'shroud' | 'infect' | 'shadow';

export type Step =
  | 'untap' | 'upkeep' | 'draw' | 'main1' | 'beginCombat' | 'declareAttackers'
  | 'declareBlockers' | 'firstStrikeDamage' | 'combatDamage' | 'endCombat' | 'main2'
  | 'end' | 'cleanup';

export interface GameObject {
  faceDown?: boolean;
  id: ObjId;
  def: string;               // card definition key
  owner: PlayerId;
  controller: PlayerId;
  zone: ZoneName;
  token: boolean;
  tapped: boolean;
  damage: number;
  deathtouchDamage: boolean;
  counters: Record<string, number>;
  attachedTo: ObjId | null;
  controlSince: number;      // turn number it came under its controller's control
  timestamp: number;
  extraSubtypes?: string[];  // e.g. amass "It's also a Goblin"
  /** Card-specific notes kept while it stays where it is (X paid, times kicked, a choice made as it entered...). */
  memory?: Record<string, number | string>;
}

/** Last known information about an object, frozen when it changed zones. */
export interface Snapshot {
  hadAbilities?: boolean;
  timestamp?: number;
  abilityRemovalAt?: number;
  faceDown?: boolean;
  lastTapped?: boolean;
  id: ObjId;
  def: string;
  owner: PlayerId;
  controller: PlayerId;
  zone: ZoneName;
  token: boolean;
  counters: Record<string, number>;
  attachedTo?: ObjId | null;
  power: number;
  toughness: number;
  types: CardType[];
  subtypes: string[];
  keywords: Keyword[];
  /** Its card-specific notes (e.g. what it exiled "until it leaves"). */
  memory?: Record<string, number | string>;
}

export interface PlayerState {
  id: PlayerId;
  name: string;
  life: number;
  library: ObjId[];          // index 0 = top
  hand: ObjId[];
  graveyard: ObjId[];        // last = top
  exile: ObjId[];
  manaPool: Record<ManaType, number>;
  treasurePool?: Partial<Record<ManaType, number>>;
  treasureSpent?: number;
  /** Energy counters ({E}). */
  energy?: number;
  /** Poison counters (ten or more and the player loses). */
  poison?: number;
  /** Mana symbols spent since the current spell's payment began (for converge and sunburst). */
  colorsSpent?: string;
  landsPlayed: number;
  citysBlessing?: boolean;
  /** Its companion, outside the game until it's put into hand ({3}, as a sorcery): a deck's `companion:<key>` entry. */
  companion?: ObjId[];
  /** Skips their next turn (Time Vault). */
  skipNextTurn?: boolean;
  /** The player has protection from everything until their next turn (The One Ring): can't be targeted or dealt damage. */
  protectedFromEverything?: boolean;
  /** Spells this player has cast this game (copies aren't cast): Once Upon a Time. */
  spellsCast?: number;
  /** Can't gain life for the rest of the game (Screaming Nemesis). */
  noLifeGain?: boolean;
  /**
   * Emblems this player has (rule 114): they last for the rest of the game. `def` is an emblem definition
   * (CardDef with emblem: true) whose triggers and statics work from here; `id` identifies it as a trigger
   * source (it isn't a game object).
   */
  emblems?: { id: ObjId; def: string; timestamp: number }[];
  drewFromEmpty: boolean;
  mulligans: number;
  /** Mana in the pool that can only be spent on some things (Woodland Weavemaster, Humble Naturalist, Great Hall). */
  restricted?: { only: ManaRestriction; k: ManaType; n: number }[];
  /** False while this player is still deciding on their opening hand (undefined in old saves). */
  kept?: boolean;
  enduringStory: boolean;
}

export type Target = { kind: 'object'; id: ObjId } | { kind: 'player'; id: PlayerId };

/** What restricted mana may be spent on. 'powerstone': anything but nonartifact spells (so abilities and other costs too). */
export type ManaRestriction = 'elf' | 'creature' | 'legendary' | 'artifact' | 'powerstone' | 'improvise' | 'waterbend' | 'haste';

export interface StackItem {
  granted?: boolean;
  lastKnown?: Snapshot;
  lastKnownObjects?: Record<number, Snapshot>;
  division?: number[];
  id: number;
  kind: 'spell' | 'ability';
  obj: ObjId;                // spell: the card on the stack; ability: its source (may be gone)
  def: string;
  controller: PlayerId;
  abilityKind?: 'triggered' | 'activated';
  ability?: number;          // index into def.triggers / def.activated
  targets: Target[][];       // one list per target spec
  source?: Snapshot;         // source as it last existed
  event?: GameEvent;         // what triggered it
  extra?: Record<string, number>; // e.g. sacrificed creature's toughness
  splices?: { def: string; mode?: number }[];
  mode?: number;             // chosen mode of a modal spell
  special?: Special;         // engine-defined ability (ward, delayed triggers)
  /** The alternative cost it was cast for (e.g. warp). */
  alt?: string;
  /** An activated ability's origin (for abilities a permanent gained). */
  /** An ability's stand-in object on the stack (memory.abilityOf = this item's id), so it can be targeted (Tishana's Tidebinder). */
  abilityObj?: ObjId;
  abilityRef?: { def: string; index: number } | { special: 'food' | 'cc' | 'improvise' | 'companion' | 'waterbend' } | { granted: string; index: number } | { basic: ManaType };
}

/** An ability defined by the engine rather than a card (ward, "at the beginning of the next end step"...). */
export interface Special {
  name: string;
  data: Record<string, unknown>;
}

export interface DelayedTrigger {
  /** 'main': at the beginning of the controller's next main phase (Mana Drain). */
  at: 'end' | 'upkeep' | 'main';
  controller: PlayerId;
  sourceId: ObjId;
  source: Snapshot;
  special: Special;
}

/** Permission to play a card from exile (e.g. Snowslope Hunter). */
export interface MayPlay {
  id: ObjId;
  player: PlayerId;
  untilTurn: number;         // through the end of this turn number
  /** May be cast without paying its mana cost. */
  free?: boolean;
  /** Exiled instead of going to the graveyard after it resolves (cast from a graveyard). */
  exileAfter?: boolean;
  /** Only from this turn on (warp: "on a later turn"). */
  fromTurn?: number;
  /** Mana of any type can be spent to cast it (Shadow of the Enemy, Kotose). */
  anyType?: boolean;
  /** Only while this player controls that permanent (Kotose). */
  whileControls?: ObjId;
  /** Playing one card of the group ends the others' permissions ("you may play one of them"). */
  group?: string;
  /** Cast it for this cost rather than its mana cost (airbend: {2}). */
  costInstead?: string;
  /** A spell cast this way costs this much more (Elite Spellbinder: {2}). */
  extraCost?: number;
  /** Only during a turn this player attacked with a Rogue (Robber of the Rich). */
  rogueTurnsOnly?: boolean;
  /** May be cast at any time it has priority, ignoring sorcery timing (Bilbo, Thief in the Night). */
  anyTime?: boolean;
}

/** 'eot': until end of turn. 'next:N': until player N's next turn (it ends as that turn begins). */
export type Duration = 'eot' | `next:${PlayerId}`;

export type ContinuousEffect =
  | { id: number; kind: 'watch'; source: Snapshot; def: string; ability: number; until: Duration; timestamp: number }
  | { id: number; kind: 'trigger'; objs: ObjId[]; def: string; ability: number; until: Duration; timestamp: number }
  | { id: number; kind: 'protection'; objs: ObjId[]; players: PlayerId[]; /** Protection from these colors ('C': colorless). */ colors?: ProtectionColor[]; /** From these card types, 'everything' or 'colored spells'. */ types?: string[]; until: Duration; timestamp: number }
  | { id: number; kind: 'pt'; objs: ObjId[]; power: number; toughness: number; until: Duration; timestamp: number }
  | { id: number; kind: 'keywords'; objs: ObjId[]; keywords: Keyword[]; until: Duration; timestamp: number }
  | { id: number; kind: 'types'; objs: ObjId[]; addTypes: CardType[]; until: Duration; timestamp: number }
  | { id: number; kind: 'basept'; objs: ObjId[]; power: number; toughness: number; until: Duration; timestamp: number }
  /** These players may cast sorcery spells as though they had flash (Teferi, Time Raveler). */
  | { id: number; kind: 'sorceryFlash'; players: PlayerId[]; until: Duration; timestamp: number };

export type GameEvent =
  | { kind: 'transform'; obj: ObjId; from: string; to: string }
  | { kind: 'exert'; source: Snapshot; controller: PlayerId }
  | { kind: 'chapterResolved'; source: Snapshot; controller: PlayerId; final: boolean }
  | { kind: 'zoneChange'; obj: Snapshot; newId: ObjId | null; from: ZoneName | null; to: ZoneName | null }
  | { kind: 'copy'; stackId: number; controller: PlayerId; types: CardType[] } // a spell was copied (magecraft: "cast or copy")
  | { kind: 'cast'; stackId: number; card: ObjId; def: string; controller: PlayerId; colors: Color[]; types: CardType[]; manaValue?: number; manaSpent?: number; treasureSpent?: number }
  | { kind: 'attacks'; attacker: ObjId; controller: PlayerId; /** The planeswalker it attacks (else the player). */ at?: ObjId }
  | { kind: 'attackersDeclared'; controller: PlayerId; attackers: ObjId[]; totalPower: number; attackerSnapshots?: Snapshot[] }
  | { kind: 'targeted'; stackId: number; controller: PlayerId; targets: ObjId[]; /** Players it targets (Leovold). */ players?: PlayerId[] }
  | { kind: 'cycle'; player: PlayerId; def: string; card: ObjId }
  | { kind: 'damage'; source: Snapshot; target: Target; amount: number; combat: boolean }
  | { kind: 'draw'; player: PlayerId; card: ObjId }
  | { kind: 'monarch'; player: PlayerId }
  | { kind: 'initiative'; player: PlayerId }
  | { kind: 'scry'; player: PlayerId; surveil: boolean }
  | { kind: 'tapped'; id: ObjId }
  | { kind: 'discard'; player: PlayerId; card: Snapshot; newId?: ObjId | null }
  | { kind: 'lifeGain'; player: PlayerId; amount: number }
  | { kind: 'lifeLoss'; player: PlayerId; amount: number }
  | { kind: 'counters'; obj: ObjId; counter: string; amount: number; before: number }
  | { kind: 'activated'; source: ObjId; controller: PlayerId; mana: boolean; creature: boolean; /** A loyalty ability. */ loyalty?: boolean }
  /** The beginning of a step (upkeep, beginning of combat, end step). */
  | { kind: 'step'; step: Step; active: PlayerId }
  /** A permanent was sacrificed. */
  | { kind: 'sacrifice'; obj: Snapshot; controller: PlayerId; newId?: ObjId | null }
  /** An attacking creature became blocked. */
  | { kind: 'blocked'; attacker: ObjId; blockers: ObjId[] };

export interface PendingTrigger {
  granted?: boolean;
  lastKnown?: Snapshot;
  lastKnownObjects?: Record<number, Snapshot>;
  def: string;
  ability: number;           // -1 for specials
  special?: Special;
  controller: PlayerId;
  sourceId: ObjId;
  source: Snapshot;
  event: GameEvent;
}

export interface Combat {
  attackers: ObjId[];
  blocks: { blocker: ObjId; attacker: ObjId }[];
  blocked: ObjId[];          // attackers that became blocked (stay blocked if blockers leave)
  firstStrikeDone: boolean;
  dealtFirstStrike: ObjId[];
  /** Attackers attacking a planeswalker (attacker -> planeswalker); the others attack the defending player. */
  at?: Record<ObjId, ObjId>;
}

/** A question an effect asks a player in the middle of resolving. */
export type Question =
  | { kind: 'objects'; prompt: string; options: ObjId[]; min: number; max: number; reveal?: ObjId[]; /** Part of the mulligan (cards to the bottom). */ mulligan?: number; /** A library search: show this player's whole library (in order), the options highlighted. */ library?: PlayerId }
  | { kind: 'targets'; prompt: string; options: Target[]; min: number; max: number; /** The triggered ability being put on the stack. */ from?: { def: string; text: string } } // answer: indices
  | { kind: 'yesno'; prompt: string; /** "No" is the main button (Space), and the basic bot's answer. */ preferNo?: boolean; /** Bots always answer no. */ botNo?: boolean; /** A keep-or-mulligan decision (how many mulligans so far). */ mulligan?: number }
  | { kind: 'option'; prompt: string; options: string[]; /** The card each option comes from (shown beside it), e.g. when ordering triggers. */ cards?: string[]; /** Cards shown to the chooser while deciding (Ponder's top three). */ reveal?: ObjId[] }
  /**
   * Split `total` among `options` (answer: one number per option, summing to total). Each option's
   * `lethal` is what it takes to kill it; with `mustKillFirst`, the last option (the player, for
   * trample) may only get damage once every other option has its lethal amount.
   */
  | { kind: 'divide'; prompt: string; source: ObjId; options: Target[]; lethal: number[]; total: number; mustKillFirst?: boolean; minimum?: number };

export type Decision =
  | { kind: 'priority'; player: PlayerId }
  | { kind: 'attackers'; player: PlayerId; options: ObjId[] }
  | { kind: 'blockers'; player: PlayerId; options: ObjId[] }
  | { kind: 'question'; player: PlayerId; question: Question }
  | { kind: 'gameOver'; winner: PlayerId | null };

/**
 * Work the engine is in the middle of. Tasks are re-run from the start with the answers
 * recorded so far, which keeps state serializable even when an effect stops to ask a question.
 */
export interface Task {
  kind: 'stateActions' | 'action' | 'mulligan' | 'putTriggers' | 'resolve' | 'cleanupDiscard' | 'combatDamage' | 'cast' | 'override' | 'declareAttackers';
  action?: { player: PlayerId; action: import('./engine').Action };
  attack?: { ids: ObjId[]; options: ObjId[]; at?: Record<ObjId, ObjId> };
  override?: { player: PlayerId; action: import('./manual').Override };
  cast?: { player: PlayerId; action: import('./engine').CastAction };
  answers: unknown[];
  /** State as it was when the task started; the task re-runs from here with the answers so far. */
  base?: GameState;
}

export type Flow = 'beginStep' | 'priority';

export interface GameState {
  modalChoices?: Record<string, number[]>;
  /** Phased-out permanents: treated as though they don't exist until their controller's next untap. */
  phased?: ObjId[];
  seed: number;
  rng: number;
  nextId: number;
  timestamp: number;
  turn: number;
  active: PlayerId;
  step: Step;
  players: [PlayerState, PlayerState];
  objects: Record<number, GameObject>;
  battlefield: ObjId[];
  stack: StackItem[];
  effects: ContinuousEffect[];
  triggerQueue: PendingTrigger[];
  combat: Combat | null;
  priority: PlayerId;
  passes: number;
  flow: Flow;
  pending: Decision | null;
  task: Task | null;
  turnLog: GameEvent[];      // events this turn, for "this turn" conditions
  /** Pay mana costs by tapping lands automatically (off: players tap mana sources themselves). */
  autoPay: boolean;
  /** Players whose costs are always paid automatically, even with `autoPay` off (a bot's seat). */
  autoPayFor?: PlayerId[];
  /** A bot's simulation of the game: automatic payment covers every seat and may sacrifice Treasures. */
  simulated?: boolean;
  /** Index of the action being applied (= actions taken so far). */
  actionNo: number;
  /** For each log line, the action that produced it: rewinding to that number returns to just before it. */
  logAt: number[];
  /** Who is the monarch (CR 724), if anyone. */
  monarch?: PlayerId;
  /** Who has the initiative (CR 725), if anyone. */
  initiative?: PlayerId;
  /** Each player's current room in the Undercity (absent: not in it). */
  undercity?: Partial<Record<PlayerId, number>>;
  /** How many dungeons each player has completed. */
  dungeonsCompleted?: Partial<Record<PlayerId, number>>;
  /** Extra turns to take after this one, next first. */
  extraTurns?: PlayerId[];
  turnFlags: Record<string, true | number>; // per-turn bookkeeping ("once each turn", draws), cleared each turn
  delayed: DelayedTrigger[];
  mayPlay: MayPlay[];
  extraCombats: number;
  /** Day and night (rule 726): unset until a daybound or nightbound permanent appears. */
  dayNight?: 'day' | 'night';
  log: string[];
  over: boolean;
  winner: PlayerId | null;
}
