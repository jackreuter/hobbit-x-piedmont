// Card definition types. A card is data (from Scryfall, see cards/data.json) plus small functions
// written with the effect helpers.
import type { CardType, Color, GameEvent, GameObject, GameState, Keyword, ManaRestriction, ManaType, ObjId, PlayerId, ProtectionColor, Question, Snapshot, StackItem, Target } from './types';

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
  /** castingCost: the mode chosen for the spell being cast (escalate). */
  mode?: number;
  /** castingCost: the damage split announced while casting (TargetSpec.divide), one amount per target. */
  divide?: number[];
  /** Ask a player something. Throws internally until the answer is known. */
  ask<T = unknown>(player: PlayerId, q: Question): T;
}

export interface TargetSpec {
  selectionFilter?: (s: GameState, t: Target, groups: Target[][]) => boolean;
  prompt: string;
  min?: number; // default 1
  max?: number; // default 1
  /** Whether t is an acceptable target for a spell/ability controlled by `controller`. */
  filter: (s: GameState, t: Target, controller: PlayerId, sourceId: ObjId) => boolean;
  /**
   * "Damage divided as you choose": the split is announced while casting, one amount (1 or more) per
   * target, sent as the cast action's `divide`. `total` fixes the sum (Pyrokinesis: 4); without it the
   * sum is free, up to your life (Fire Covenant's X life). Without a split (bots), the spell asks on resolving.
   */
  divide?: { total?: number };
  /** Zone the target lives in (default battlefield for objects). */
  zone?: 'battlefield' | 'graveyard' | 'stack';
  /** With zone 'stack': activated and triggered abilities can be targeted too (their stand-in objects). */
  abilities?: boolean;
  /** With zone 'stack': permanents can be targeted too ("target creature or spell": airbend). */
  alsoBattlefield?: boolean;
}

export interface SacrificeSpec {
  count: number;
  another?: boolean;
  prompt: string;
  /** Choose from your hand instead of the battlefield (a discard cost). */
  zone?: 'hand' | 'graveyard';
  filter: (s: GameState, o: GameObject, sourceId: ObjId) => boolean;
}

export interface CostSpec {
  tap?: boolean;
  mana?: string;
  sacrificeSelf?: boolean;
  discardSelf?: boolean;
  exileSelf?: boolean;
  /** Exile chosen cards from your graveyard as an activation cost. */
  exile?: SacrificeSpec;
  payLife?: number;
  removeCounter?: { counter: string; count: number };
  /** Sacrifice other permanents as a cost; chosen in the activate action. */
  sacrifice?: SacrificeSpec;
  /** Discard this many cards as a cost; chosen in the activate action. */
  discard?: number;
  /** Put counters on this permanent as a cost (e.g. a -0/-1 counter). */
  addCounter?: { counter: string; count: number };
  /** Tap untapped creatures you control with this much total power (crew). */
  tapPower?: number;
  /** Tap untapped permanents you control (other than this) matching the spec (Urza: "Tap an untapped artifact you control"); the action's `crew` lists them. */
  tapOther?: SacrificeSpec;
  /**
   * A loyalty ability: put (positive) or remove (negative) this many loyalty counters. Loyalty abilities are
   * activated only as a sorcery and once each turn per permanent (CR 606.3), unless loyaltyAnyTime says otherwise.
   */
  loyalty?: number;
}

export interface ActivatedDef {
  targetPowerX?: boolean;
  /** One of several abilities that are the same but for this X: the menu shows them as one, with a number box. */
  x?: number;
  text: string;
  cost: CostSpec;
  /** Zone the ability works from (default battlefield). */
  zone?: 'battlefield' | 'hand' | 'graveyard' | 'companion';
  /** Bots use this ability only when this says so (combo pieces, abilities that are rarely worth it); people always can. */
  botWhen?: (s: GameState, self: GameObject) => boolean;
  /** Present for mana abilities, which resolve immediately without using the stack. */
  /** A mana cost that depends on the targets (Ent-Draught Basin: {X} where X is the target's power). */
  costFor?: (s: GameState, targets: Target[][], self: GameObject) => string;
  mana?: {
    produce: ManaType[] | 'any'; amount?: number | ((s: GameState, self: GameObject) => number); fixed?: Partial<Record<ManaType, number>>;
    /** Spend this mana only on... */ restrict?: ManaRestriction;
    /** The colors it can make right now, narrowing `produce` (Chrome Mox: the imprinted card's; Squandered Resources: what the sacrificed land could make). */
    colors?: (s: GameState, self: GameObject, sacrificed: ObjId[]) => ManaType[];
    /** Two mana in any combination of colors (the action names both). */ pair?: boolean;
    /** This many (3+) mana in any combination of colors: the action's `color` and then `colors` name them (Wizard's Rockets). */ combo?: number;
    /** Also happens when the mana is made (Ancient Tomb: "This land deals 2 damage to you"). */ after?: (s: GameState, self: GameObject, p: PlayerId) => void;
  };
  targets?: TargetSpec[];
  resolve?: (ctx: Ctx) => void;
  sorcery?: boolean;
  oncePerTurn?: boolean;
  /** This is a cycling ability (emits a "cycle" event). */
  cycling?: boolean;
  /** An equip ability (its cost can be reduced by the creature it targets). */
  isEquip?: boolean;
  /** Generic mana this ability costs less (e.g. {1} less for each Equipment you control). */
  costReduction?: (s: GameState, self: GameObject) => number;
  /** Extra restriction (e.g. "activate only during your turn"). */
  condition?: (s: GameState, self: GameObject) => boolean;
  /** Waterbend: artifacts and creatures you control can tap to help pay for it (restricted {C}). */
  waterbend?: boolean;
  /** Its {T} isn't a tap ability of a creature (improvise/waterbend helpers tap): summoning sickness doesn't matter. */
  tapIgnoresSickness?: boolean;
  /**
   * A special action (rule 116), not an ability: once its costs are paid this runs at once, without using the
   * stack. `extra` holds what the costs did (e.g. exiledAs: the card's id in exile). Plot uses it.
   */
  special?: (s: GameState, p: PlayerId, extra: Record<string, number>, sourceId: ObjId, targets: Target[][]) => void;
}

export interface TriggerDef {
  oneOrMore?: boolean;
  delayedOnly?: boolean;
  text: string;
  modes?: ModeDef[];
  divide?: number;
  modeOnce?: 'source' | 'turn';
  targetsFor?: (event: GameEvent | undefined) => TargetSpec[];
  /** Does event e trigger this ability on `self`? */
  on: (s: GameState, e: GameEvent, self: GameObject | Snapshot) => boolean;
  /** Check this trigger on the object's last known information after it leaves the battlefield. */
  lookBack?: boolean;
  /** Triggers from the card itself when it's cycled ("When you cycle this card"). */
  onCycle?: boolean;
  /** "This ability triggers only once each turn." */
  oncePerTurn?: boolean;
  targets?: TargetSpec[];
  /** "you may" — asks the controller on resolution. */
  optional?: string;
  /** Triggers while the card is in its owner's graveyard (instead of on the battlefield). */
  zone?: 'graveyard';
  /** "When you cast this spell": triggers from the spell itself as it's cast. */
  onCast?: boolean;
  /** With onCast: "When you cast this spell, if it was kicked". */
  ifKicked?: boolean;
  /** "When this is put into a graveyard from anywhere": triggers from the card itself, wherever it came from. */
  intoGraveyard?: boolean;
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
  noUntap: boolean;
  ward: number;
  wardCosts: number[];
  /** Ward—sacrifice N permanents (Emrakul). */
  wardSac?: number;
  /** Ward—Pay N life (Sedgemoor Witch). */
  wardLife?: number;
  cantAttack: boolean;
  cantBlock: boolean;
  cantBeBlocked: boolean;
  /** Damage this would deal is prevented. */
  preventDamageDealt: boolean;
  protectionFrom: PlayerId[];
  /** Protection from colors ('C': colorless). */
  protectionFromColors: ProtectionColor[];
  /** Protection from these card types (e.g. 'Instant', 'Creature'), or 'everything', or 'colored spells'. */
  protectionFromTypes: string[];
}

export interface StaticDef {
  text: string;
  layer: 4 | 6 | '7a' | '7b' | '7c';
  affects: (s: GameState, self: GameObject, o: GameObject) => boolean;
  apply: (c: Chars, s: GameState, self: GameObject, o: GameObject) => void;
}

export interface ModeDef {
  text: string;
  /**
   * A combination of several modes ("choose three, you may choose the same mode more than once"): the base
   * modes it's made of (indexes into `from`, ascending). The client offers the base modes to click instead
   * of listing every combination (see chooseModes).
   */
  combo?: { picks: number[]; from: string[] };
  targets?: TargetSpec[];
  resolve: (ctx: Ctx) => void;
}

export interface SagaChapter {
  at: number[];
  text: string;
  targets?: TargetSpec[];
  resolve: (ctx: Ctx) => void;
}

export interface CardDef {
  /** "This spell can't be copied." */
  uncopyable?: boolean;
  /** Michelangelo: your creatures with counters can't be blocked by more than one creature. */
  limitsBlockersOfCountered?: boolean;
  /** Kíli: with an enduring story, the first equip each turn may cost {0}. */
  freeFirstEquip?: boolean;
  /** Split second: while it's on the stack, players can't cast spells or activate non-mana abilities. */
  splitSecond?: boolean;
  /** Splice onto instant or sorcery: as you cast one, you may reveal this from your hand and pay this cost to add its effects. */
  splice?: string;
  /** Improvise: untapped artifacts you control can tap for {C} to help cast it (restricted mana, tapped while paying). */
  improvise?: boolean;
  /** Miracle cost: when it's the first card you drew this turn, you may cast it for this. */
  miracle?: string;
  /** Splice only onto spells with this subtype ("Splice onto Arcane"); without it, onto any instant or sorcery. */
  spliceOnto?: string;
  /** Dáin: with an enduring story, creatures can't attack you unless their controller pays {1} each. */
  attackTax?: boolean;
  /** Delve: exile cards from your graveyard to pay generic mana. */
  delve?: boolean;
  /** Has the activated abilities of Elf cards in its controller's graveyard (Thranduil, the Elvenking). */
  borrowsElfAbilities?: boolean;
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
  image?: string;
  token?: boolean;
  /** As an emblem: its owner has no maximum hand size. */
  noMaxHandSize?: boolean;
  /** An emblem's definition (see PlayerState.emblems and giveEmblem()): only its triggers and statics are used. */
  emblem?: boolean;
  frontFace?: string;
  /** A transforming card's back face (its own definition, '<key>b'); the permanent swaps to it when it transforms. */
  back?: string;
  /** A modal double-faced card's back face ('<key>b'): it may be cast or played instead of the front (cast/playLand `back`). */
  modalBack?: string;
  /** This is a modal double-faced card's back face: on the stack and battlefield it stays this face, with its own mana value. */
  modalFace?: boolean;
  crewBonus?: number;
  enlist?: boolean;
  exertOnAttack?: boolean;
  /** X/X token: X is a copiable base value, not an ability. */
  variableTokenPT?: boolean;
  /** Not fully implemented: shown in the UI so players know to use manual overrides. */
  partial?: string;
  /**
   * Not automated at all: the engine knows the card's cost, types and stats (and simple "{T}: Add"
   * mana abilities), and players carry out the rest of its text with manual overrides.
   * Cards from the vintage cube start like this until they're implemented (see CARD_SUPPORT.md).
   */
  manual?: boolean;
  /** Each opponent can cast spells only any time they could cast a sorcery (Teferi, Time Raveler). */
  opponentsSorcerySpeed?: boolean;
  /** As a permanent: these permanents' activated abilities can't be activated (Clarion Conqueror). */
  locksActivations?: (s: GameState, self: GameObject, o: GameObject) => boolean;
  /** As a permanent: a nontoken creature that would enter without being cast is exiled instead (Containment Priest). */
  exilesUncastCreatures?: boolean;
  /**
   * As a permanent: its controller may play matching cards from their graveyard (paying their normal costs),
   * e.g. lands (Icetill Explorer) or a cheap permanent spell once each turn (Lurrus).
   */
  /** Bolas's Citadel: its controller may look at and play the top card of their library, paying life equal to a spell's mana value instead of its mana cost. */
  playsFromLibraryTop?: boolean;
  graveyardPermission?: {
    allows: (s: GameState, self: GameObject, card: GameObject) => boolean; oncePerTurn?: boolean; yourTurnOnly?: boolean;
    /** The permanent played or cast this way gets memory[mark] = 1 (Serra Paragon's rider). */
    mark?: string;
  };
  /** As a permanent: each nonland card in its controller's graveyard has escape for its mana cost plus exiling three other cards (Underworld Breach). */
  grantsEscape?: boolean;
  /**
   * Retrace for cards in its controller's graveyard that match (Six; Wrenn and Six's emblem): they may be cast from
   * there by discarding a land card in addition to their other costs. Works from a permanent or an emblem.
   */
  grantsRetrace?: (s: GameState, self: GameObject, card: GameObject) => boolean;
  /** As a permanent: damage that can't be prevented, protection included (Questing Beast: "Combat damage that would be dealt by creatures you control can't be prevented"). */
  damageCantBePrevented?: (s: GameState, self: GameObject, source: Snapshot, combat: boolean) => boolean;
  /** As a creature: it attacks each combat if able while this holds (Dragon's Rage Channeler with delirium). */
  mustAttack?: (s: GameState, self: GameObject) => boolean;
  /** As a permanent: protection it has right now beyond colors and players (Hexdrinker: ['Instant'], then ['everything']). */
  protection?: (s: GameState, self: GameObject) => string[];
  /** As a permanent: an extra mana when its controller taps a matching permanent for mana (Badgermole Cub: creatures; Nissa: Forests). */
  extraManaOnTap?: (s: GameState, self: GameObject, tapped: GameObject) => ManaType | undefined;
  /**
   * As a permanent: generic mana this much less for an activated ability of `source` (Forensic Gadgeteer, Zirda);
   * it can't reduce the mana in the cost to less than one mana.
   */
  abilityDiscount?: (s: GameState, self: GameObject, source: GameObject, ab: ActivatedDef) => number;
  /** "If this would be put into a graveyard from anywhere, shuffle it into its owner's library instead" (Blightsteel Colossus). */
  shufflesInsteadOfGraveyard?: boolean;
  /** "If you would begin your turn while this is tapped, you may skip that turn instead. If you do, untap it." (Time Vault) */
  skipTurnToUntap?: boolean;
  /** As a permanent: while its controller has one or fewer cards in hand, each draw instruction draws one more (Quantum Riddler). */
  drawsPlusOne?: boolean;
  /** Companion: the deckbuilding condition (a deck's starting cards, without the companion) and its text. */
  companion?: { text: string; ok: (deck: string[]) => boolean };
  /** Daybound (the front face) / nightbound (the back face): it's that face while it's day / night (rule 702.145). */
  daybound?: boolean;
  nightbound?: boolean;
  /** As a permanent: spells and abilities its controller's opponents control can't cause them to discard or sacrifice (Tamiyo, Collector of Tales). */
  shieldsDiscardSacrifice?: boolean;
  /** As a permanent: an opponent's draws (except the first in their draw step) become Treasures for you (Hullbreacher). */
  stealsOpponentDraws?: boolean;
  /** As a permanent: cards that would go to an opponent's graveyard are exiled with a void counter instead (Dauthi Voidwalker). */
  voidsOpponentGraveyards?: boolean;
  /** As a permanent: these permanents enter tapped (Spider-Woman, Archon of Emeria). */
  makesEnterTapped?: (s: GameState, self: GameObject, entering: GameObject) => boolean;
  /** As a permanent: each player can't cast more than one spell each turn (Archon of Emeria). */
  oneSpellPerTurn?: boolean;
  /** As a permanent: its controller's opponents can't cast spells during its controller's turn (Jennifer Walters). */
  opponentsCantCastOnYourTurn?: boolean;
  /** Each opponent can't draw more than one card each turn (Narset, Parter of Veils). */
  limitsOpponentDraws?: boolean;
  /** If you would draw a card while your library has no cards in it, you win the game instead (Jace, Wielder of Mysteries). */
  winsDrawingFromEmpty?: boolean;
  /** Its loyalty abilities may be activated any time you could cast an instant (The Wandering Emperor). */
  loyaltyAnyTime?: (s: GameState, self: GameObject) => boolean;

  /** Instants and sorceries, and the "enchant" target of Auras. */
  spell?: { targetsFor?: (extra: { kicked?: number; x?: number; alt?: string }) => TargetSpec[]; targets?: TargetSpec[]; resolve?: (ctx: Ctx) => void; modes?: ModeDef[] };
  triggers?: TriggerDef[];
  grantedTriggers?: TriggerDef[];
  grantsTriggersTo?: (s: GameState, provider: GameObject | Snapshot, host: GameObject | Snapshot) => boolean;
  activated?: ActivatedDef[];
  statics?: StaticDef[];
  saga?: SagaChapter[];

  /** Generic mana reduction for this spell, decided at cast time (may depend on chosen targets). */
  costReduction?: (s: GameState, controller: PlayerId, targets: Target[][]) => number;
  /** As a permanent: reduce the generic cost of spells `caster` casts. */
  spellCostReduction?: (s: GameState, self: GameObject, caster: PlayerId, spell: CardDef, from: 'hand' | string) => number;
  /** As a permanent: extra land plays for its controller each turn. */
  extraLands?: (s: GameState, self: GameObject) => number;
  /** As a permanent: other objects that lose all abilities (checked without computing characteristics). */
  removesAbilities?: (s: GameState, self: GameObject, o: GameObject) => boolean;
  /** "As an additional cost to cast this spell, sacrifice ..." */
  additionalCost?: { sacrifice: SacrificeSpec };
  castingCost?: (ctx: Ctx) => Record<string, number>;
  canPayCastingCost?: (s: GameState, p: PlayerId, source: ObjId, mode?: number) => boolean;
  /** Alternative costs, e.g. freerunning. */
  altCosts?: {
    name: string; cost: string; condition: (s: GameState, p: PlayerId) => boolean;
    /** Paying this cost replaces the card's additional cost (e.g. "sacrifice ... or pay {4}"). */
    skipAdditional?: boolean;
    /** Also return one of your permanents to its owner's hand as part of the cost (web-slinging). */
    returnPermanent?: SacrificeSpec;
    /** Castable whenever its condition holds, not only at sorcery speed (sneak, in the declare blockers step). */
    anyTime?: boolean;
    /** Sneak: the creature enters tapped and attacking. */
    entersAttacking?: boolean;
    /** Pitch: also exile cards from your hand (Force of Will: "exile a blue card from your hand"). */
    exileFromHand?: { count: number; prompt: string; filter: (d: CardDef) => boolean };
    /** Sacrifice permanents instead of the card's additional cost (Mine Collapse: "sacrifice a Mountain"). */
    sacrifice?: SacrificeSpec;
    /** Also pay this much life. */
    life?: number;
    /** Evoke: sacrificed when it enters. */
    evoke?: boolean;
    /** Dash: it gains haste and returns to its owner's hand at the beginning of the next end step. */
    dash?: boolean;
    /** Emerge: the cost is reduced by the sacrificed permanent's mana value. */
    reduceBySacrifice?: boolean;
    /**
     * Bestow: cast as an Aura targeting a creature (the card's own statics make it an Aura while bestowed, see
     * bestow() in cards/vintage/keywords.ts). If the target is illegal it resolves as a creature instead of
     * fizzling, and when it becomes unattached it stays on the battlefield as a creature.
     */
    bestow?: boolean;
  }[];
  /** Storied: grants an enduring story once you control three or more artifacts, legendaries and/or Sagas. */
  storied?: boolean;
  ascend?: boolean;
  entersTapped?: boolean | ((s: GameState, controller: PlayerId) => boolean);
  entersWithCounters?: Record<string, number>;
  kickerCounter?: string;
  asEnters?: (ctx: Ctx) => void;
  /** Flashback cost: may be cast from the graveyard for this cost, then exiled. */
  flashback?: string;
  /** Escape: may be cast from the graveyard for this cost, exiling this many other cards from it. */
  escape?: { cost: string; exile: number };
  /** Storm: when cast, copy it for each spell cast before it this turn. */
  storm?: boolean;
  /** Cascade: when cast, exile cards from the top until a cheaper nonland card, which may be cast free. */
  cascade?: boolean;
  /** Mayhem cost: may be cast from the graveyard for this cost if discarded this turn. */
  mayhem?: string;
  /** Kicker (multi: multikicker, any number of times; x: "Kicker {X}", paid as cost {1} once per point of X). */
  kicker?: { cost: string; multi?: boolean; name?: string; x?: boolean };
  /** The Adventure half of an adventurer card (name, cost and types come from Scryfall data). */
  adventure?: {
    name: string; cost: string; types: CardType[]; text?: string;
    spell: { targets?: TargetSpec[]; resolve?: (ctx: Ctx) => void; modes?: ModeDef[] };
    additionalCost?: { sacrifice: SacrificeSpec };
  castingCost?: (ctx: Ctx) => Record<string, number>;
  canPayCastingCost?: (s: GameState, p: PlayerId, source: ObjId, mode?: number) => boolean;
  };
  /** Runs as this permanent spell enters the battlefield, with what was paid (X, kicker). */
  onResolve?: (s: GameState, id: ObjId, item: StackItem) => void;
  /** As a permanent: multiplies tokens created under its controller's control (Bard, King of Dale). */
  tokenMultiplier?: number;
  /** As a permanent: draws after the first in your draw step become two (Bard, King of Dale). */
  drawsTwo?: boolean;
  /** As a creature: equip abilities targeting it cost this much less (Dwarven Mauler). */
  equipDiscount?: number;
  /** As a blocking creature: the attackers it may block (Brazen Borrower: only creatures with flying). */
  blocksOnly?: (s: GameState, blocker: GameObject, attacker: GameObject) => boolean;
  /** As an attacking creature: blockers it can't be blocked by (e.g. power 2 or less). */
  blockRestriction?: (s: GameState, attacker: GameObject, blocker: GameObject) => boolean;
  /** As a permanent: replace a creature dying with exile (return true if replaced; may do more, like make a token). */
  replaceDies?: (s: GameState, self: GameObject, dying: GameObject) => boolean;
  /** May be cast as though it had flash when this holds. */
  flashIf?: (s: GameState, p: PlayerId) => boolean;
  /** As a permanent: triggered abilities of matching permanents its controller controls trigger an additional time. */
  doublesTriggers?: (s: GameState, self: GameObject | Snapshot, source: GameObject | Snapshot) => boolean;
  /** As a permanent: extra +1/+1 counters whenever some would be put on a matching permanent. */
  counterBonus?: (s: GameState, self: GameObject, target: GameObject, counter: string) => number;
  /** As an attacking creature: it can't be blocked except by this many or more creatures. */
  minBlockers?: number;
  /** As a permanent: spells its controller may cast as though they had flash. */
  grantsFlash?: (s: GameState, self: GameObject, spell: CardDef) => boolean;
  /** An Adventure that's shuffled into the library afterwards instead of exiled (Whirlwing Stormbrood). */
  adventureShuffles?: boolean;
  /** As a permanent: matching permanents have these activated abilities (Avatar of Burgeoning Echoes: "Planeswalkers you control have ..."). */
  grantsActivated?: { to: (s: GameState, self: GameObject, o: GameObject) => boolean; abilities: ActivatedDef[] };
  /** Warp: cast from hand for this cost; exiled at the next end step, then castable from exile on a later turn. */
  warp?: string;
}
