import { clone } from './clone';
import { crewPower, emblemObject } from './state';
// The game loop: turn structure, priority, the stack, casting, combat and state-based actions.
// Public API: newGame(), apply(state, player, action). Both return new state objects.
import { spellParts, spellTargets } from './spells';
import { canAttach, colorsOfSource, kindOfSource, protectedFrom } from './protection';
import type { ActivatedDef, CardDef, Ctx, SacrificeSpec, TargetSpec } from './def';
import { addCounters, asCost, counterItem, dealDamage, discard, draw, dropStandIn, loseLife, phaseIn, pushAbility, sacrifice, sacrificeQuiet, tap, transform, untap, ventureUndercity, whileResolving } from './effects';
import { addCosts, emptyPool, manaValue, parseCost, payFrom, totalCost, xCount, type ManaCost } from './mana';
import { applyOverride, type Override } from './manual';
import { abilityByRef, activatedOf, manaColorsOf } from './abilities';
import { getDef, getSpecial, hasDef, registerSpecial, sagaFinal } from './registry';
import { randInt, shuffle } from './rng';
import {
  chars, withCharsCache, withCharsCacheUntilChanged, createObject, emit, leavingTogether, exists, hasKw, isCreature, log, lostAbilities, moveObject, nameOf, newPlayer, obj, opponent,
  snapshot, summoningSick, withEntryChoices,
} from './state';
import type {
  Decision, GameObject, GameState, ManaRestriction, ManaType, ObjId, PendingTrigger, PlayerId, Question, StackItem, Step, Target, Task, ZoneName,
} from './types';

export type Action =
  | { type: 'pass' }
  | { type: 'channel' } // Channel: "pay 1 life: add {C}" this turn, any time you could activate a mana ability
  | { type: 'playLand'; card: ObjId; /** Play a modal double-faced card's back face (a land). */ back?: boolean }
  | {
    splices?: { card: ObjId; targets: Target[][]; mode?: number }[];
    type: 'cast'; card: ObjId; targets?: Target[][]; mode?: number; alt?: string; sacrifice?: ObjId[]; pay?: ManaPay;
    /** Cast the Adventure half. */ adventure?: boolean;
    /** Cast a modal double-faced card's back face. */ back?: boolean;
    /** Times kicked (kicker: 0 or 1; multikicker: any). */ kicked?: number;
    /** The value chosen for X. */ x?: number;
    /** The other graveyard cards exiled to escape it; left out, the oldest ones are. */ escapeExile?: ObjId[];
    /** Permanents returned to hand as part of an alternative cost (web-slinging). */ returned?: ObjId[];
    /** How many Phyrexian mana symbols ({U/P}) are paid with 2 life each. */ phyrexian?: number;
    /** Damage divided among the first target group's targets, announced while casting (TargetSpec.divide). */ divide?: number[];
  }
  | { type: 'turnFaceUp'; card: ObjId; pay?: ManaPay }
  | { type: 'activate'; source: ObjId; ability: number; targets?: Target[][]; color?: ManaType; color2?: ManaType; /** The rest of a `combo` mana ability's colors. */ colors?: ManaType[]; sacrifice?: ObjId[]; pay?: ManaPay; discard?: ObjId[]; exile?: ObjId[]; crew?: ObjId[] }
  /** `at`: attackers that attack a planeswalker instead of the defending player (attacker -> planeswalker). */
  | { type: 'attack'; attackers: ObjId[]; at?: Record<ObjId, ObjId> }
  | { type: 'block'; blocks: { blocker: ObjId; attacker: ObjId }[] }
  | { type: 'answer'; value: unknown }
  | { type: 'override'; override: Override }
  | { type: 'concede' };

export type CastAction = Extract<Action, { type: 'cast' }>;

/** Exactly which floating mana to spend on a cost (when the player chose it). */
export type ManaPay = Partial<Record<ManaType, number>>;

export interface NewGameOpts {
  decks: [string[], string[]];
  names?: [string, string];
  seed?: number;
  first?: PlayerId;
  /** Skip the mulligan step (tests). */
  skipMulligan?: boolean;
  /** Tap mana sources automatically to pay costs (default true; the UI turns it off). */
  autoPay?: boolean;
  /** Seats whose costs are paid automatically even when `autoPay` is off (bots). */
  autoPayFor?: PlayerId[];
}

/** A deck entry naming its companion (`companion:<key>`): it starts outside the game, not in the library. */
export const COMPANION_PREFIX = 'companion:';

export function newGame(opts: NewGameOpts): GameState {
  const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
  const names = opts.names ?? ['Player 1', 'Player 2'];
  const s: GameState = {
    seed, rng: seed, nextId: 1, timestamp: 1, turn: 1, active: 0, step: 'untap',
    players: [newPlayer(0, names[0]), newPlayer(1, names[1])],
    objects: {}, battlefield: [], stack: [], effects: [], triggerQueue: [], combat: null,
    priority: 0, passes: 0, flow: 'beginStep', pending: null, task: null, turnLog: [], log: [],
    over: false, winner: null, turnFlags: {}, delayed: [], mayPlay: [], extraCombats: 0, actionNo: 0, logAt: [],
    autoPay: opts.autoPay ?? true,
    ...(opts.autoPayFor?.length ? { autoPayFor: [...opts.autoPayFor] } : {}),
  };
  for (const p of [0, 1] as PlayerId[]) {
    for (const key of opts.decks[p]) {
      if (key.startsWith(COMPANION_PREFIX)) createObject(s, key.slice(COMPANION_PREFIX.length), p, 'companion'); // starts outside the game
      else createObject(s, key, p, 'library');
    }
    shuffle(s, s.players[p].library);
  }
  s.active = opts.first ?? (randInt(s, 2) as PlayerId);
  s.priority = s.active;
  for (const p of [0, 1] as PlayerId[]) draw(s, p, 7);
  s.turnLog = [];
  log(s, `${s.players[s.active].name} goes first`);
  if (!opts.skipMulligan) s.task = { kind: 'mulligan', answers: [] };
  advance(s);
  return s;
}

export interface ApplyResult {
  state: GameState;
  error?: string;
}

export function apply(state: GameState, player: PlayerId, action: Action): ApplyResult {
  let s = clone(state);
  try {
    const err = withEntryChoices(s, <T>(p: PlayerId, q: Question): T => { throw new NeedAnswer(p, q); }, () => applyMut(s, player, action));
    if (err) return { state, error: err };
  } catch (e) {
    if (!(e instanceof NeedAnswer)) throw e;
    s = clone(state);
    s.pending = null;
    s.task = { kind: 'action', action: { player, action }, answers: [], base: clone(state) };
  }
  advance(s);
  s.actionNo++;
  return { state: s };
}

// ---------------------------------------------------------------------------
// Tasks (resumable work that may stop to ask questions)

class NeedAnswer {
  constructor(public player: PlayerId, public question: Question) {}
}

type Ask = <T>(p: PlayerId, q: Question) => T;

const TASKS: Record<Task['kind'], (s: GameState, ask: Ask, task: Task) => void> = {
  action: (s, _ask, task) => { const error = applyMut(s, task.action!.player, task.action!.action); if (error) throw new Error(error); },
  stateActions: (s, ask) => { for (let guard = 0; guard < 1000; guard++) { if (!checkSBA(s, ask) || s.over) return; } throw new Error('State-based action loop'); },
  declareAttackers: (s, ask, task) => { const err = declareAttackers(s, task.attack!.ids, task.attack!.options, ask, task.attack!.at); if (err) throw new Error(err); },
  override: (s, _ask, task) => { const err = applyOverride(s, task.override!.player, task.override!.action); if (err) throw new Error(err); },
  cast: castTask,
  mulligan: mulliganTask,
  putTriggers: putTriggersTask,
  resolve: resolveTopTask,
  cleanupDiscard: cleanupTask,
  combatDamage: combatDamageTask,
};

/**
 * Only a question with nothing to pick is answered automatically. Every real choice is shown to the
 * player, even with a single option, so they always see what's happening.
 */
function forcedAnswer(q: Question): { value: unknown } | null {
  if (q.kind === 'objects' && q.max === 0) return { value: [] };
  if (q.kind === 'objects' && q.options.length === 0) return { value: [] };
  return null;
}

/**
 * Run the current task from its starting state with the answers recorded so far. If it needs
 * another answer, the partial result becomes the visible state (so players see e.g. their new
 * hand while deciding a mulligan) and the task waits; answering re-runs it from `base`.
 */
function runTask(s: GameState): void {
  for (;;) {
    const task = s.task!;
    // The work is done on a copy; `s` itself, untouched, is the starting state to come back to if there's a question.
    task.base ??= { ...s, task: null, pending: null };
    const draft = clone(task.base);
    draft.actionNo = s.actionNo; // the task's base is older; log lines belong to the current action
    let i = 0;
    const ask: Ask = <T>(p: PlayerId, q: Question): T => {
      if (i < task.answers.length) {
        markSeen(draft, p, q);
        return task.answers[i++] as T;
      }
      throw new NeedAnswer(p, q);
    };
    try {
      withEntryChoices(draft, ask, () => TASKS[task.kind](draft, ask, task));
    } catch (e) {
      if (!(e instanceof NeedAnswer)) throw e;
      const forced = forcedAnswer(e.question);
      if (forced) {
        task.answers.push(forced.value);
        continue;
      }
      replaceState(s, draft);
      s.task = task;
      s.pending = { kind: 'question', player: e.player, question: e.question };
      return;
    }
    replaceState(s, draft);
    s.task = draft.task;
    return;
  }
}

/**
 * Cards of another player's hand shown by a question (Thoughtseize, Gitaxian Probe, Elite Spellbinder) are
 * now known to the asker: `memory.known`, kept on them while they stay in that hand (see moveObject).
 * Cards of a library shown by one (Mishra's Bauble, scry, Ponder) are `memory.seen0` / `seen1`, for the player who
 * saw them, until it's shuffled: on top of the library, such a card lies face up for that player (view.ts).
 */
function markSeen(s: GameState, asker: PlayerId, q: Question): void {
  if ((q.kind !== 'objects' && q.kind !== 'option') || (q.kind === 'objects' && q.library !== undefined)) return; // (a search ends in a shuffle)
  for (const id of [...(q.kind === 'objects' ? q.options : []), ...(q.reveal ?? [])]) {
    const o = s.objects[id];
    if (o?.zone === 'hand' && o.owner !== asker) o.memory = { ...(o.memory ?? {}), known: 1 };
    if (o?.zone === 'library') o.memory = { ...(o.memory ?? {}), [`seen${asker}`]: 1 };
  }
}

function replaceState(s: GameState, from: GameState): void {
  for (const k of Object.keys(s) as (keyof GameState)[]) delete s[k];
  Object.assign(s, from);
}

export function validAnswer(q: Question, v: unknown): boolean {
  switch (q.kind) {
    case 'yesno':
      return typeof v === 'boolean';
    case 'option':
      return Number.isInteger(v) && (v as number) >= 0 && (v as number) < q.options.length;
    case 'objects': {
      if (!Array.isArray(v)) return false;
      if (new Set(v).size !== v.length) return false;
      return v.length >= q.min && v.length <= q.max && v.every((x) => q.options.includes(x));
    }
    case 'targets': {
      if (!Array.isArray(v)) return false;
      if (new Set(v).size !== v.length) return false;
      return v.length >= q.min && v.length <= q.max && v.every((x) => Number.isInteger(x) && x >= 0 && x < q.options.length);
    }
    case 'divide': {
      if (!Array.isArray(v) || v.length !== q.options.length) return false;
      if (!v.every((x) => Number.isInteger(x) && x >= (q.minimum ?? 0))) return false;
      if ((v as number[]).reduce((a, b) => a + b, 0) !== q.total) return false;
      if (q.mustKillFirst && v[v.length - 1] > 0) return q.lethal.slice(0, -1).every((l, i) => v[i] >= l);
      return true;
    }
  }
}

function mulliganTask(s: GameState, ask: Ask): void {
  // Casual play: redraw immediately after each mulligan so the player can inspect the new hand
  // while the opponent decides. Decisions still alternate in starting-player order; cards owed
  // go on the bottom after keeping. This intentionally differs from simultaneous redraws.
  const order = [s.active, opponent(s.active)];
  for (const p of order) s.players[p].kept = false;
  while (order.some((p) => !s.players[p].kept)) {
    for (const p of order) {
      const pl = s.players[p];
      if (pl.kept) continue;
      const keep = pl.mulligans >= 7 || ask<boolean>(p, {
        kind: 'yesno',
        prompt: pl.mulligans ? `Keep this hand? (you'll put ${pl.mulligans} on the bottom)` : 'Keep this hand?',
        mulligan: pl.mulligans,
      });
      if (!keep) {
        for (const id of [...pl.hand]) moveObject(s, id, 'library');
        shuffle(s, pl.library);
        draw(s, p, 7);
        pl.mulligans++;
        continue;
      }
      if (pl.mulligans > 0 && pl.hand.length) {
        const k = Math.min(pl.mulligans, pl.hand.length);
        const ids = ask<ObjId[]>(p, { kind: 'objects', prompt: `Put ${k} on the bottom of your library`, options: [...pl.hand], min: k, max: k, mulligan: pl.mulligans });
        for (const id of ids) moveObject(s, id, 'library', { position: 'bottom' });
      }
      pl.kept = true;
    }
  }
  s.turnLog = [];
  s.turnFlags = {}; // opening hands and mulligans aren't draws "this turn"
}

// Triggers that read the same (e.g. a card's two cascade instances) don't need ordering.
const triggerKey = (t: PendingTrigger) => (t.special ? `special:${t.special.name}` : `${t.def}:${(t.granted ? getDef(t.def).grantedTriggers : getDef(t.def).triggers)?.[t.ability]?.text ?? t.ability}`);
function triggerText(t: PendingTrigger): string {
  if (t.special) return getSpecial(t.special.name).text(t.special.data);
  return `${getDef(t.def).name}: ${(t.granted ? getDef(t.def).grantedTriggers : getDef(t.def).triggers)![t.ability].text}`;
}

function putTriggersTask(s: GameState, ask: Ask): void {
  const q = s.triggerQueue;
  s.triggerQueue = [];
  // APNAP: the active player's triggers go on the stack first (so they resolve last).
  // Each player orders their own triggers when they differ.
  for (const p of [s.active, opponent(s.active)]) {
    const mine = q.filter((t) => t.controller === p);
    while (mine.length) {
      let i = 0;
      if (mine.length > 1 && new Set(mine.map(triggerKey)).size > 1) {
        i = ask<number>(p, {
          kind: 'option', prompt: 'Put which trigger on the stack next? (The last one put on resolves first.)',
          options: mine.map(triggerText),
          cards: mine.map((t) => [s.objects[t.sourceId]?.def, t.source?.def, t.def].find((k) => k && hasDef(k)) ?? ''),
        });
      }
      const t = mine.splice(i, 1)[0];
      const trigger = t.special ? undefined : (t.granted ? getDef(t.def).grantedTriggers : getDef(t.def).triggers)![t.ability];
      let mode: number | undefined;
      let modeKey: string | undefined;
      if (trigger?.modes) {
        modeKey = trigger.modeOnce ? `${t.sourceId}:${t.ability}:${trigger.modeOnce === 'turn' ? s.turn : 'source'}` : undefined;
        const used = modeKey ? s.modalChoices?.[modeKey] ?? [] : [];
        const options = trigger.modes.map((m, i) => ({ m, i })).filter(({ m, i }) => !used.includes(i) && (m.targets ?? []).every(spec => targetCandidates(s, spec, t.controller, t.sourceId).length >= (spec.min ?? 1)));
        if (!options.length) continue;
        mode = options[ask<number>(t.controller, { kind: 'option', prompt: 'Choose one', options: options.map(x => x.m.text) })].i;
      }
      const specs = t.special ? getSpecial(t.special.name).targets?.(t.special.data) ?? [] : (mode !== undefined ? trigger!.modes![mode].targets : trigger!.targetsFor?.(t.event) ?? trigger!.targets) ?? [];
      const targets = chooseTargets(s, ask, specs, t.controller, t.sourceId, { def: t.def, text: triggerText(t) });
      if (!targets) {
        log(s, `${triggerText(t).replace(/\.$/, '')}: no legal targets, so it does nothing`);
        continue;
      }
      const division = trigger?.divide ? ask<number[]>(t.controller, { kind: 'divide', prompt: `Divide ${trigger.divide} damage among the chosen targets`, source: t.sourceId, options: targets.flat(), lethal: targets.flat().map(() => 1), minimum: 1, total: trigger.divide }) : undefined;
      if (modeKey && mode !== undefined) { s.modalChoices ??= {}; (s.modalChoices[modeKey] ??= []).push(mode); }
      const id = s.nextId++;
      pushAbility(s, {
        id, kind: 'ability', abilityKind: 'triggered', ability: t.ability, obj: t.sourceId, def: t.def,
        controller: t.controller, granted: t.granted, targets, mode, division, lastKnown: t.lastKnown, lastKnownObjects: t.lastKnownObjects, source: t.source, event: t.event, special: t.special,
      });
      log(s, `${triggerText(t)} (triggered${modePhrase(trigger?.modes, mode).replace(/^ — /, ': ')}${targetsPhrase(s, targets).replace(/^ /, ', ')})`);
      emitTargeted(s, id, t.controller, targets);
    }
  }
}

/** " — the chosen mode" for the log of a modal spell or ability (empty otherwise). */
function modePhrase(modes: { text: string }[] | undefined, mode: number | undefined): string {
  const m = mode !== undefined ? modes?.[mode] : undefined;
  return m ? ` — ${m.text.replace(/\.$/, '')}` : '';
}

/** " targeting X and Y" for the log (empty with no targets), so everyone can see what a spell or ability aims at. */
function targetsPhrase(s: GameState, targets: Target[][] | undefined): string {
  const names = (targets ?? []).flat().map((t) => (t.kind === 'player' ? s.players[t.id].name : nameOf(s, t.id)));
  if (!names.length) return '';
  return ` targeting ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`}`;
}

function emitTargeted(s: GameState, stackId: number, controller: PlayerId, targets: Target[][]): void {
  // (An ability's stand-in isn't a permanent or a spell: nothing reacts to it being targeted.)
  const ids = [...new Set(targets.flat().filter((t) => t.kind === 'object' && s.objects[t.id]?.memory?.abilityOf === undefined).map((t) => t.id))];
  const players = [...new Set(targets.flat().filter((t) => t.kind === 'player').map((t) => t.id as PlayerId))];
  if (ids.length || players.length) emit(s, { kind: 'targeted', stackId, controller, targets: ids, ...(players.length ? { players } : {}) });
}

registerSpecial('dashReturn', {
  text: () => 'Dash — return it to its owner’s hand',
  resolve: (c, d) => { const id = Number(d.id); if (exists(c.s, id, 'battlefield')) moveObject(c.s, id, 'hand'); },
});
registerSpecial('stormCopies', {
  text: (d) => `Storm — copy this spell ${d.n} time${d.n === 1 ? '' : 's'}`,
  resolve: (c, d) => { for (let i = 0; i < Number(d.n); i++) copySpell(c, Number(d.stackId), c.controller); },
});
registerSpecial('cascade', {
  text: () => 'Cascade',
  resolve: (c, d) => {
    const p = c.controller;
    const lib = c.s.players[p].library;
    const exiled: ObjId[] = [];
    let hit: ObjId | undefined;
    while (lib.length) {
      const n = moveObject(c.s, lib[0], 'exile');
      if (n === null) break;
      const cd = getDef(c.s.objects[n].def);
      if (!cd.types.includes('Land') && manaValue(cd.cost) < Number(d.mv)) { hit = n; break; }
      exiled.push(n);
    }
    if (hit !== undefined) {
      log(c.s, `Cascade reveals ${nameOf(c.s, hit)}`);
      if (!c.ask<boolean>(p, { kind: 'yesno', prompt: `Cascade: cast ${nameOf(c.s, hit)} without paying its mana cost?` }) || !castWithoutPaying(c, hit)) exiled.push(hit);
    }
    const rest = exiled.filter((id) => c.s.objects[id]?.zone === 'exile');
    shuffle(c.s, rest);
    for (const id of rest) moveObject(c.s, id, 'library', { position: 'bottom' });
  },
});

/** Storm and cascade: "when you cast this spell" keywords. */
function castKeywordTriggers(s: GameState, p: PlayerId, item: StackItem, d: CardDef): void {
  if (!d.storm && !d.cascade) return;
  const src = snapshot(s, obj(s, item.obj));
  const event = { kind: 'cast' as const, stackId: item.id, card: item.obj, def: item.def, controller: p, colors: chars(s, obj(s, item.obj)).colors, types: d.types };
  if (d.storm) {
    const n = s.turnLog.filter((e) => e.kind === 'cast' && e.stackId !== item.id).length;
    if (n) s.triggerQueue.push({ def: item.def, ability: -1, sourceId: item.obj, source: src, controller: p, event, special: { name: 'stormCopies', data: { stackId: item.id, n } } });
  }
  if (d.cascade) s.triggerQueue.push({ def: item.def, ability: -1, sourceId: item.obj, source: src, controller: p, event, special: { name: 'cascade', data: { mv: manaValue(d.cost) } } });
}

registerSpecial('evokeSacrifice', {
  text: () => 'Sacrifice it (evoked)',
  resolve: (c, d) => { const id = Number(d.id); if (exists(c.s, id, 'battlefield')) sacrifice(c.s, id); },
});
registerSpecial('enlistPower', {
  text: () => 'Enlist — add the enlisted creature’s power until end of turn',
  resolve: (c, data) => {
    const enlisted = c.s.objects[Number(data.creature)];
    const power = enlisted?.zone === 'battlefield' ? chars(c.s, enlisted).power : Number(data.power);
    if (exists(c.s, c.sourceId, 'battlefield')) c.s.effects.push({ id: c.s.nextId++, kind: 'pt', objs: [c.sourceId], power: Math.max(0, power), toughness: 0, until: 'eot', timestamp: c.s.timestamp++ });
  },
});

registerSpecial('conspireCopy', {
  text: () => 'Conspire — copy this spell; you may choose new targets',
  resolve: (c, data) => { copySpell(c, Number(data.stackId), c.controller); },
});

registerSpecial('quickReflexes', {
  text: () => 'Whenever this creature becomes tapped, it deals damage equal to its power to up to one target creature',
  targets: () => [{ prompt: 'Up to one target creature', min: 0, max: 1, filter: (s, t) => t.kind === 'object' && !!s.objects[t.id] && isCreature(s, obj(s, t.id)) }],
  resolve: (ctx) => {
    const source = 'tapped' in ctx.source ? snapshot(ctx.s, ctx.source) : ctx.source;
    const target = ctx.targets[0]?.[0];
    if (target) dealDamage(ctx.s, source, target, source.power);
  },
});

registerSpecial('earthbendReturn', {
  text: () => 'Earthbend — return this land to the battlefield tapped',
  resolve: (ctx, d) => {
    const id = Number(d.id);
    const o = ctx.s.objects[id];
    if (o && (o.zone === 'graveyard' || o.zone === 'exile')) moveObject(ctx.s, id, 'battlefield', { controller: o.owner, tapped: true });
  },
});

// Miracle: "You may cast this card for its miracle cost when you draw it if it's the first card you drew this turn." (queued by emit())
registerSpecial('miracle', {
  text: (d) => `Miracle ${getDef(String(d.def)).miracle}`,
  resolve: (ctx, d) => {
    const id = d.card as ObjId, p = ctx.controller;
    if (!exists(ctx.s, id, 'hand')) return;
    const cost = parseCost(getDef(ctx.s.objects[id].def).miracle);
    const trial = clone(ctx.s); trial.autoPay = true;
    if (!payMana(trial, p, cost)) return;
    if (!ctx.ask<boolean>(p, { kind: 'yesno', prompt: `Miracle: cast ${nameOf(ctx.s, id)} for ${getDef(ctx.s.objects[id].def).miracle}?` })) return;
    const auto = ctx.s.autoPay; ctx.s.autoPay = true;
    const paid = payMana(ctx.s, p, cost);
    ctx.s.autoPay = auto;
    if (paid) castWithoutPaying(ctx, id);
  },
});

registerSpecial('ward', {
  text: (d) => (d.life ? `Ward—Pay ${d.life} life` : d.sac ? `Ward—sacrifice ${d.sac} permanents` : `Ward {${d.amount}}`),
  resolve: (ctx, d) => {
    const it = ctx.s.stack.find((i) => i.id === d.stackId);
    if (!it) return;
    if (d.life) {
      const n = Number(d.life), pl = ctx.s.players[it.controller];
      const can = pl.life >= n && !ctx.s.turnFlags[`noLifeLoss:${it.controller}`];
      if (can && ctx.ask<boolean>(it.controller, { kind: 'yesno', prompt: `Ward: pay ${n} life, or ${getDef(it.def).name} is countered` })) { loseLife(ctx.s, it.controller, n); return; }
      counterItem(ctx.s, it.id);
      return;
    }
    if (d.sac) {
      const need = Number(d.sac);
      const mine = ctx.s.battlefield.filter((id) => ctx.s.objects[id].controller === it.controller);
      const pick = mine.length >= need ? ctx.ask<ObjId[]>(it.controller, { kind: 'objects', prompt: `Ward: sacrifice ${need} permanents, or ${getDef(it.def).name} is countered`, options: mine, min: 0, max: need }) : [];
      if (pick.length === need) { asCost(() => { for (const id of pick) sacrificeQuiet(ctx.s, id); }); return; } // paying a cost (Tamiyo doesn't stop it)
      counterItem(ctx.s, it.id);
      return;
    }
    const pay = ctx.ask<boolean>(it.controller, { kind: 'yesno', prompt: `Ward: pay {${d.amount}}, or ${getDef(it.def).name} is countered` });
    if (pay && payMana(ctx.s, it.controller, parseCost(`{${d.amount}}`))) return;
    counterItem(ctx.s, it.id);
  },
});

/** Ask the controller to choose targets for each spec. Null if some spec can't be satisfied. */
function chooseTargets(s: GameState, ask: Ask, specs: TargetSpec[], controller: PlayerId, sourceId: ObjId, from?: { def: string; text: string }): Target[][] | null {
  const out: Target[][] = [];
  for (const spec of specs) {
    const cands = targetCandidates(s, spec, controller, sourceId, out);
    const min = spec.min ?? 1;
    const max = spec.max ?? 1;
    if (cands.length < min) return null;
    if (max === 0 || cands.length === 0) {
      out.push([]);
      continue;
    }
    const idx = ask<number[]>(controller, { kind: 'targets', prompt: spec.prompt, options: cands, min, max: Math.min(max, cands.length), ...(from ? { from } : {}) });
    out.push(idx.map((i) => cands[i]));
  }
  return out;
}

/** The target specs of a spell or ability on the stack. */
export function stackItemSpecs(item: StackItem): TargetSpec[] {
  const d = getDef(item.def);
  if (item.special) return getSpecial(item.special.name).targets?.(item.special.data) ?? [];
  if (item.kind === 'spell') return spellTargets(item);
  if (item.abilityKind === 'triggered') {
    const t = (item.granted ? d.grantedTriggers : d.triggers)?.[item.ability!];
    if (!t) return [];
    const mode = t.modes?.[item.mode ?? 0];
    return mode?.targets ?? t.targetsFor?.(item.event) ?? t.targets ?? [];
  }
  const a = (item.abilityRef && abilityByRef(item.abilityRef)) || d.activated?.[item.ability!];
  return a?.targets ?? [];
}

/** How a stack item reads in a choice: "Lightning Bolt" or "Mother of Runes's ability". */
export function stackItemLabel(s: GameState, item: StackItem): string {
  const name = getDef(item.def).name;
  const what = item.kind === 'spell' ? name : `${name}'s ${item.abilityKind ?? ''} ability`.replace('  ', ' ');
  const targets = item.targets.flat().map((t) => (t.kind === 'player' ? s.players[t.id].name : s.objects[t.id] ? getDef(s.objects[t.id].def).name : '?'));
  return `${what} (${s.players[item.controller].name}${targets.length ? `, targeting ${targets.join(', ')}` : ''})`;
}

/**
 * "Change the target of target spell or ability with a single target" (Redirect Lightning, rule 115.7a):
 * its controller (`chooser`) picks a new legal target; if there isn't one, the target stays. True if changed.
 */
export function changeSingleTarget(c: Ctx, stackId: number, chooser: PlayerId = c.controller): boolean {
  const s = c.s;
  const it = s.stack.find((x) => x.id === stackId);
  if (!it) return false;
  const specs = stackItemSpecs(it);
  const groups = it.targets.map((l, i) => ({ l, i })).filter((g) => g.l.length > 0);
  if (groups.length !== 1 || groups[0].l.length !== 1) return false;
  const i = groups[0].i, old = groups[0].l[0];
  const spec = specs[i];
  if (!spec) return false;
  const others = it.targets.map((l, k) => (k === i ? [] : l));
  const cands = targetCandidates(s, spec, it.controller, it.obj, others).filter((t) => !(t.kind === old.kind && t.id === old.id)
    && !(t.kind === 'object' && t.id === it.obj));
  if (!cands.length) { log(s, `There is no other legal target for ${getDef(it.def).name}`); return false; }
  const [k] = c.ask<number[]>(chooser, { kind: 'targets', prompt: `New target for ${stackItemLabel(s, it)}`, options: cands, min: 1, max: 1 });
  it.targets[i] = [cands[k]];
  const nt = cands[k];
  log(s, `${getDef(it.def).name} now targets ${nt.kind === 'player' ? s.players[nt.id].name : nameOf(s, nt.id)}`);
  emitTargeted(s, it.id, it.controller, it.targets);
  return true;
}

function resolveTopTask(s: GameState, ask: Ask): void {
  // While it resolves, discards and sacrifices it causes are "caused by" its controller (Tamiyo).
  whileResolving(s.stack[s.stack.length - 1].controller, () => resolveTopTaskNow(s, ask));
}
function resolveTopTaskNow(s: GameState, ask: Ask): void {
  const item = s.stack[s.stack.length - 1];
  const d = getDef(item.def);
  let specs: TargetSpec[] = [];
  let fn: ((ctx: Ctx) => void) | undefined;
  let optional: string | undefined;
  if (item.special) {
    const sp = getSpecial(item.special.name);
    const data = item.special.data;
    specs = sp.targets?.(data) ?? [];
    fn = (ctx) => sp.resolve(ctx, data);
  } else if (item.kind === 'spell') {
    const sp = spellFace(d, !!item.extra?.adventure).spell;
    const mode = sp?.modes ? sp.modes[item.mode ?? 0] : undefined;
    specs = spellTargets(item);
    fn = (mode ?? sp)?.resolve;
  } else if (item.abilityKind === 'triggered') {
    const t = (item.granted ? d.grantedTriggers : d.triggers)![item.ability!];
    const mode = t.modes?.[item.mode ?? 0];
    specs = stackItemSpecs(item);
    fn = (mode ?? t).resolve;
    optional = t.optional;
  } else {
    const a = (item.abilityRef && abilityByRef(item.abilityRef)) || d.activated![item.ability!];
    specs = a.targets ?? [];
    fn = a.resolve;
  }
  const legal = specs.map((sp, i) => (item.targets[i] ?? []).filter((t) => targetLegal(s, sp, t, item.controller, item.obj, item.targets)));
  const hadTargets = item.targets.some((l) => l.length > 0);
  const bestowed = item.kind === 'spell' && !!item.alt && !!d.altCosts?.find((x) => x.name === item.alt)?.bestow;
  const fizzle = hadTargets && legal.every((l) => l.length === 0) && !bestowed; // a bestowed spell resolves as a creature
  s.stack.pop();
  dropStandIn(s, item);

  const sourceObj = s.objects[item.obj];
  const ctx: Ctx = {
    s, controller: item.controller, sourceId: item.obj, item, targets: legal, event: item.event,
    source: sourceObj && (item.kind === 'spell' || sourceObj.zone === 'battlefield') ? sourceObj : item.lastKnown ?? item.source ?? snapshot(s, sourceObj),
    ask,
  };

  if (item.kind === 'spell') {
    const adventure = !!item.extra?.adventure;
    const name = adventure ? d.adventure!.name : d.name;
    // Where an instant or sorcery goes afterwards: flashback exiles it; an Adventure waits in exile to be cast.
    const afterwards = () => {
      if (!exists(s, item.obj, 'stack')) return;
      if (item.extra?.copy) { moveObject(s, item.obj, 'graveyard'); return; } // a copy just ceases to exist
      if (item.extra?.flashback) { moveObject(s, item.obj, 'exile'); return; }
      if (adventure && !fizzle && d.adventureShuffles) {
        const owner = s.objects[item.obj].owner;
        moveObject(s, item.obj, 'library');
        shuffle(s, s.players[owner].library);
        return;
      }
      if (adventure && !fizzle) {
        const n = moveObject(s, item.obj, 'exile');
        if (n !== null) s.mayPlay.push({ id: n, player: s.objects[n].owner, untilTurn: 1e9 });
        return;
      }
      moveObject(s, item.obj, 'graveyard');
    };
    if (fizzle) {
      log(s, `${name} fizzles (no legal targets)`);
      afterwards();
    } else if (!adventure && d.types.some((t) => t !== 'Instant' && t !== 'Sorcery' && t !== 'Kindred')) {
      log(s, `${d.name} resolves`);
      const host = legal[0]?.[0];
      if (item.alt && d.altCosts?.find((x) => x.name === item.alt)?.entersAttacking) s.turnFlags[`sneak:${item.obj}`] = true; // "if its sneak cost was paid"
      const n = moveObject(s, item.obj, 'battlefield', { controller: item.controller, memory: { x: item.extra?.x ?? 0, kicked: item.extra?.kicked ?? 0, ...(item.extra?.nonlegendary ? { nonlegendary: 1 } : {}), ...(item.extra?.escaped ? { escaped: 1 } : {}) }, ...(d.subtypes?.includes('Aura') && host?.kind === 'object' ? { attachedTo: host.id } : {}) });
      if (n !== null && d.subtypes?.includes('Aura') && host?.kind === 'object' && canAttach(s, s.objects[n], obj(s, host.id))) s.objects[n].attachedTo = host.id;
      if (n !== null && bestowed && host?.kind === 'object' && exists(s, host.id, 'battlefield')) {
        const o = s.objects[n];
        o.memory = { ...(o.memory ?? {}), bestowed: 1 };
        o.attachedTo = host.id;
        if (!canAttach(s, o, obj(s, host.id))) { o.attachedTo = null; delete o.memory.bestowed; }
        else log(s, `${nameOf(s, n)} is attached to ${nameOf(s, host.id)}`);
      }
      if (n !== null) {
        const o = s.objects[n];
        if (item.extra?.nonlegendary) o.memory = { ...(o.memory ?? {}), nonlegendary: 1 };
        // Sneak: it enters tapped and attacking (unblocked), and remembers it was sneaked this turn.
        if (item.alt && d.altCosts?.find((x) => x.name === item.alt)?.entersAttacking && s.combat) {
          o.tapped = true;
          if (!s.combat.attackers.includes(n)) s.combat.attackers.push(n);
          o.memory = { ...(o.memory ?? {}), sneaked: s.turn };
        }
        if (item.extra?.x !== undefined || item.extra?.kicked) o.memory = { ...(o.memory ?? {}), x: item.extra.x ?? 0, kicked: item.extra.kicked ?? 0 };
        for (const k of Object.keys(item.extra ?? {})) if (k.startsWith('mark:')) o.memory = { ...(o.memory ?? {}), [k.slice(5)]: 1 }; // a graveyard permission's mark
        d.onResolve?.(s, n, item);
        if (item.extra?.hasteRider) s.effects.push({ id: s.nextId++, kind: 'keywords', objs: [n], keywords: ['haste'], until: 'eot', timestamp: s.timestamp++ }); // Arena of Glory
        // Dash: haste, and back to its owner's hand at the beginning of the next end step.
        if (item.alt && d.altCosts?.find((x) => x.name === item.alt)?.dash) {
          s.effects.push({ id: s.nextId++, kind: 'keywords', objs: [n], keywords: ['haste'], until: 'eot', timestamp: s.timestamp++ });
          s.delayed.push({ at: 'end', controller: item.controller, sourceId: n, source: snapshot(s, s.objects[n]), special: { name: 'dashReturn', data: { id: n } } });
        }
        // Evoke: "When it enters, if its evoke cost was paid, its controller sacrifices it."
        if (item.alt && d.altCosts?.find((x) => x.name === item.alt)?.evoke) {
          s.triggerQueue.push({ def: item.def, ability: -1, controller: item.controller, sourceId: n, source: snapshot(s, s.objects[n]), event: { kind: 'lifeGain', player: item.controller, amount: 0 }, special: { name: 'evokeSacrifice', data: { id: n } } });
        }
        // Warp: exiled at the next end step, then castable from exile on a later turn.
        if (item.alt === 'warp') {
          s.delayed.push({ at: 'end', controller: item.controller, sourceId: n, source: snapshot(s, s.objects[n]), special: { name: 'warpExile', data: { id: n } } });
        }
      }
    } else {
      log(s, `${name} resolves`);
      let offset = 0;
      for (const part of spellParts(item)) {
        const count = part?.targets?.length ?? 0;
        part?.resolve?.({ ...ctx, targets: legal.slice(offset, offset + count) });
        offset += count;
      }
      afterwards();
    }
  } else if (!fizzle) {
    if (!optional || ask<boolean>(item.controller, { kind: 'yesno', prompt: optional })) fn?.(ctx);
    if (d.saga && item.abilityKind === 'triggered' && item.ability !== undefined) {
      const chapter = d.saga[item.ability - ((d.triggers?.length ?? 0) - d.saga.length)];
      if (chapter && !item.granted) emit(s, { kind: 'chapterResolved', source: item.source!, controller: item.controller, final: chapter.at.includes(sagaFinal(d)) });
    }
  }
  s.priority = s.active;
  s.passes = 0;
}

/** "Becomes a copy of ... until end of turn" (Shifting Woodland) ends in the cleanup step. */
function revertTemporaryCopy(s: GameState, o: GameObject): void {
  const m = o.memory;
  if (!m || m.copyUntilEot === undefined || typeof m.cardDef !== 'string') return;
  o.def = m.cardDef;
  for (const k of ['cardDef', 'copyUntilEot', 'copyAddTypes', 'copyAddSubtypes', 'copyAddKeywords']) delete m[k];
  log(s, `${getDef(o.def).name} is no longer a copy`);
}

/** Delayed triggers for this point ('main': only the active player's own). */
function queueDelayed(s: GameState, at: 'main', active: PlayerId): void {
  const now = s.delayed.filter((x) => x.at === at && x.controller === active);
  if (!now.length) return;
  for (const d of now) s.triggerQueue.push({ def: d.source.def, ability: -1, controller: d.controller, sourceId: d.sourceId, source: d.source, event: { kind: 'lifeGain', player: d.controller, amount: 0 }, special: d.special });
  s.delayed = s.delayed.filter((x) => !now.includes(x));
}

function cleanupTask(s: GameState, ask: Ask): void {
  const p = s.active;
  const hand = s.players[p].hand;
  if (hand.length > 7 && !(s.players[p].emblems ?? []).some((em) => getDef(em.def).noMaxHandSize)) {
    const k = hand.length - 7;
    const ids = ask<ObjId[]>(p, { kind: 'objects', prompt: `Discard down to 7 (discard ${k})`, options: [...hand], min: k, max: k });
    for (const id of ids) discard(s, id);
  }
  // "Sacrifices it at the beginning of the next cleanup step" (Necromancy cast at instant speed). Done here directly:
  // this engine gives no priority in the cleanup step.
  for (const id of s.battlefield.filter((x) => s.objects[x].memory?.sacrificeAtCleanup)) sacrifice(s, id);
  for (const id of s.battlefield) {
    s.objects[id].damage = 0;
    s.objects[id].deathtouchDamage = false;
    revertTemporaryCopy(s, s.objects[id]);
  }
  s.effects = s.effects.filter((e) => e.until !== 'eot');
  // Time Vault: "If you would begin your turn while this artifact is tapped, you may skip that turn instead." Asked
  // here, just before that turn (nothing can happen in between); the turn is skipped as it would begin.
  const next = s.extraTurns?.[0] ?? opponent(p);
  const vault = s.battlefield.find((id) => { const o = s.objects[id]; return o.controller === next && o.tapped && getDef(o.def).skipTurnToUntap && !lostAbilities(s, o); });
  if (vault !== undefined && !s.players[next].skipNextTurn && ask<boolean>(next, { kind: 'yesno', prompt: `Skip your next turn to untap ${nameOf(s, vault)}?`, preferNo: true, botNo: true })) {
    s.players[next].skipNextTurn = true;
    untap(s, vault);
  }
  nextStep(s);
}

// ---------------------------------------------------------------------------
// Main loop

export function advance(s: GameState): void {
  for (let guard = 0; guard < 100000; guard++) {
    if (s.over) {
      s.pending = { kind: 'gameOver', winner: s.winner };
      return;
    }
    if (s.pending) return;
    if (s.task) {
      runTask(s);
      continue;
    }
    s.task = { kind: 'stateActions', answers: [] };
    runTask(s);
    if (s.pending || s.over) continue;
    if (s.triggerQueue.length) {
      s.task = { kind: 'putTriggers', answers: [] };
      continue;
    }
    if (s.flow === 'beginStep') {
      beginStep(s);
      continue;
    }
    s.pending = { kind: 'priority', player: s.priority };
  }
  throw new Error('advance: loop guard hit');
}

const ORDER: Step[] = [
  'untap', 'upkeep', 'draw', 'main1', 'beginCombat', 'declareAttackers', 'declareBlockers',
  'firstStrikeDamage', 'combatDamage', 'endCombat', 'main2', 'end', 'cleanup',
];

function givePriority(s: GameState): void {
  s.flow = 'priority';
  s.priority = s.active;
  s.passes = 0;
}

function beginStep(s: GameState): void {
  const a = s.active;
  switch (s.step) {
    case 'untap':
      // "Until your next turn" effects end as that turn begins.
      s.effects = s.effects.filter((e) => e.until !== `next:${a}`);
      s.players[a].protectedFromEverything = false; // "until your next turn"
      phaseIn(s, a);
      for (const id of s.battlefield) if (s.objects[id].memory?.detainedBy === a) delete s.objects[id].memory!.detainedBy;
      for (const id of s.battlefield) {
        const o = s.objects[id];
        if (o.controller === a && !chars(s, o).noUntap && o.memory?.skipUntapPlayer !== a) untap(s, id);
        if (o.memory?.skipUntapPlayer === a) delete o.memory.skipUntapPlayer;
      }
      nextStep(s);
      return;
    case 'main1':
      // After the draw step, each Saga you control gets a lore counter.
      for (const id of [...s.battlefield]) {
        const o = s.objects[id];
        if (o && o.controller === a && getDef(o.def).saga) addCounters(s, id, 'lore', 1);
      }
      emit(s, { kind: 'step', step: 'main1', active: a });
      queueDelayed(s, 'main', a);
      givePriority(s);
      return;
    case 'upkeep':
      emit(s, { kind: 'step', step: 'upkeep', active: a });
      for (const d of s.delayed.filter((x) => x.at === 'upkeep')) {
        s.triggerQueue.push({ def: d.source.def, ability: -1, controller: d.controller, sourceId: d.sourceId, source: d.source, event: { kind: 'lifeGain', player: d.controller, amount: 0 }, special: d.special });
      }
      s.delayed = s.delayed.filter((x) => x.at !== 'upkeep');
      // "At the beginning of the upkeep of the player who has the initiative, that player ventures into Undercity."
      if (s.initiative === a) ventureUndercity(s, a);
      givePriority(s);
      return;
    case 'main2':
      emit(s, { kind: 'step', step: 'main2', active: a });
      queueDelayed(s, 'main', a);
      givePriority(s);
      return;
    case 'end':
      emit(s, { kind: 'step', step: 'end', active: a });
      // "At the beginning of the monarch's end step, that player draws a card."
      // (Drawn right away rather than as a trigger on the stack: nothing in the cube responds to it.)
      if (s.monarch === a) { log(s, `${s.players[a].name} draws a card for being the monarch`); draw(s, a, 1); }
      for (const d of s.delayed.filter((x) => x.at === 'end')) {
        s.triggerQueue.push({ def: d.source.def, ability: -1, controller: d.controller, sourceId: d.sourceId, source: d.source, event: { kind: 'lifeGain', player: d.controller, amount: 0 }, special: d.special });
      }
      s.delayed = s.delayed.filter((x) => x.at !== 'end');
      givePriority(s);
      return;
    case 'draw':
      if (s.turn !== 1) draw(s, a, 1);
      emit(s, { kind: 'step', step: 'draw', active: a });
      givePriority(s);
      return;
    case 'beginCombat':
      s.combat = { attackers: [], blocks: [], blocked: [], firstStrikeDone: false, dealtFirstStrike: [] };
      emit(s, { kind: 'step', step: 'beginCombat', active: a });
      givePriority(s);
      return;
    case 'declareAttackers': {
      const options = possibleAttackers(s);
      givePriority(s);
      if (options.length) s.pending = { kind: 'attackers', player: a, options };
      return;
    }
    case 'declareBlockers': {
      const options = possibleBlockers(s);
      // The step's event comes once blocks are known (here when nobody can block; else after they're declared).
      if (!options.length) emit(s, { kind: 'step', step: 'declareBlockers', active: a });
      givePriority(s);
      if (options.length) s.pending = { kind: 'blockers', player: opponent(a), options };
      return;
    }
    case 'firstStrikeDamage':
    case 'combatDamage':
      // A task, since the attacking player may have to split damage among several blockers.
      s.task = { kind: 'combatDamage', answers: [] };
      return;
    case 'cleanup':
      s.task = { kind: 'cleanupDiscard', answers: [] };
      return;
    default:
      givePriority(s);
  }
}

function nextStep(s: GameState): void {
  for (const p of s.players) { p.manaPool = emptyPool(); p.restricted = undefined; p.treasurePool = undefined; }
  for (const p of [0, 1]) delete s.turnFlags[`treasureMana:${p}`];
  if (s.step === 'endCombat') s.combat = null;
  if (s.step === 'endCombat' && s.extraCombats > 0) {
    s.extraCombats--;
    s.step = 'beginCombat';
  } else if (s.step === 'cleanup') {
    s.turn++;
    // Extra turns ("take an extra turn after this one") come first, the most recently created first (CR 500.7).
    const prevActive = s.active;
    let extra = s.extraTurns?.shift();
    let next = extra ?? opponent(s.active);
    // A skipped turn (Time Vault): play goes on as if it had happened.
    while (s.players[next].skipNextTurn) {
      s.players[next].skipNextTurn = false;
      log(s, `${s.players[next].name} skips their turn`);
      s.turn++;
      extra = s.extraTurns?.shift();
      next = extra ?? opponent(next);
    }
    s.active = next;
    if (extra !== undefined) log(s, `${s.players[extra].name} takes an extra turn`);
    s.step = 'untap';
    // Day and night: "if it's day and the previous turn's active player cast no spells, it becomes night; if it's night
    // and they cast two or more, it becomes day" (rule 726.3a), as the new turn begins.
    if (s.dayNight) {
      const spells = s.turnLog.filter((e) => e.kind === 'cast' && e.controller === prevActive).length;
      if (s.dayNight === 'day' && spells === 0) setDayNight(s, 'night');
      else if (s.dayNight === 'night' && spells >= 2) setDayNight(s, 'day');
    }
    s.turnLog = [];
    s.turnFlags = {};
    s.extraCombats = 0;
    s.mayPlay = s.mayPlay.filter((m) => m.untilTurn >= s.turn && s.objects[m.id]?.zone === 'exile');
    for (const p of s.players) p.landsPlayed = 0;
  } else {
    let next = ORDER[ORDER.indexOf(s.step) + 1];
    const attacking = !!s.combat && s.combat.attackers.length > 0;
    if (!attacking && next === 'declareBlockers') next = 'endCombat';
    if (next === 'firstStrikeDamage' && !anyFirstStrike(s)) next = 'combatDamage';
    s.step = next;
  }
  s.flow = 'beginStep';
  s.passes = 0;
}

// ---------------------------------------------------------------------------
// Player actions

const isMain = (s: GameState) => s.step === 'main1' || s.step === 'main2';
const sorcerySpeed = (s: GameState, p: PlayerId) => isMain(s) && s.active === p && s.stack.length === 0;

function applyMut(s: GameState, p: PlayerId, a: Action): string | undefined {
  if (a.type === 'concede') {
    s.over = true;
    s.winner = opponent(p);
    log(s, `${s.players[p].name} concedes`);
    return;
  }
  if (a.type === 'override') {
    if (s.over) return 'game is over';
    if (a.override.op === 'move' && a.override.to === 'battlefield' && s.objects[a.override.obj] && getDef(s.objects[a.override.obj].def).asEnters) {
      if (s.task) return 'finish the current choice first';
      s.task = { kind: 'override', answers: [], override: { player: p, action: a.override } };
      s.pending = null; return;
    }
    const err = applyOverride(s, p, a.override);
    if (err) return err;
    // Let state-based actions and triggers react, then priority returns to whoever had it.
    if (s.pending?.kind === 'priority') {
      s.pending = null;
      s.passes = 0;
    }
    return;
  }
  const pend = s.pending;
  if (!pend || pend.kind === 'gameOver') return 'game is over';
  if (pend.player !== p) return 'not your decision';

  switch (pend.kind) {
    case 'question': {
      if (a.type !== 'answer') return 'answer the question first';
      if (!validAnswer(pend.question, a.value)) return 'invalid answer';
      s.task!.answers.push(a.value);
      s.pending = null;
      return;
    }
    case 'attackers': {
      if (a.type !== 'attack') return 'declare attackers first';
      if (a.attackers.some(id => s.objects[id] && (getDef(obj(s, id).def).enlist || getDef(obj(s, id).def).exertOnAttack) && !lostAbilities(s, obj(s, id)))) {
        const err = declareAttackers(clone(s), a.attackers, pend.options, undefined, a.at);
        if (err) return err;
        s.task = { kind: 'declareAttackers', answers: [], attack: { ids: a.attackers, options: pend.options, ...(a.at ? { at: a.at } : {}) } };
        s.pending = null;
        return;
      }
      return declareAttackers(s, a.attackers, pend.options, undefined, a.at);
    }
    case 'blockers': {
      if (a.type !== 'block') return 'declare blockers first';
      return declareBlockers(s, a.blocks, pend.options);
    }
    case 'priority': {
      let err: string | undefined;
      switch (a.type) {
        case 'pass':
          s.pending = null;
          s.passes++;
          if (s.passes >= 2) {
            if (s.stack.length === 0) nextStep(s);
            else s.task = { kind: 'resolve', answers: [] };
          } else {
            s.priority = opponent(p);
          }
          return;
        case 'playLand': err = useBackFace(s, a.card, a.back) ?? playLand(s, p, a.card); break;
        case 'cast': err = cast(s, p, a); break;
        case 'activate': err = activate(s, p, a); break;
        case 'channel': err = channelMana(s, p); break;
        case 'turnFaceUp': {
          const o = s.objects[a.card];
          if (!o || o.zone !== 'battlefield' || o.controller !== p || !o.faceDown || !getDef(o.def).types.includes('Creature')) return 'only a manifested creature card can turn face up';
          err = payWith(s, p, parseCost(getDef(o.def).cost), a.pay);
          if (!err) { o.faceDown = false; log(s, `${s.players[p].name} turns ${getDef(o.def).name} face up`); }
          break;
        }
        default: return `can't ${a.type} now`;
      }
      if (err) return err;
      s.pending = null;
      s.passes = 0;
      s.priority = p;
      return;
    }
  }
}

function landLimit(s: GameState, p: PlayerId): number {
  let n = 1 + (Number(s.turnFlags[`extraLand:${p}`]) || 0);
  for (const id of s.battlefield) {
    const o = s.objects[id];
    const f = getDef(o.def).extraLands;
    if (f && o.controller === p && !chars(s, o).noAbilities) n += f(s, o);
  }
  return n;
}

/** Can p play/cast this card from where it is (hand, or exile with permission)? */
function playableZone(s: GameState, p: PlayerId, o: GameObject): boolean {
  if (o.zone === 'hand') return o.owner === p;
  if (o.zone === 'library') return libraryTopPermit(s, p, o) !== undefined;
  if (o.zone === 'graveyard' && s.mayPlay.some((m) => m.id === o.id && m.player === p && m.untilTurn >= s.turn)) return true;
  if (o.zone === 'graveyard') return o.owner === p && (graveyardCost(s, o) !== undefined || graveyardPermit(s, p, o) !== undefined || retraceOf(s, p, o));
  return o.zone === 'exile' && s.mayPlay.some((m) => m.id === o.id && m.player === p && m.untilTurn >= s.turn && (m.fromTurn ?? 0) <= s.turn && (!m.rogueTurnsOnly || attackedWithRogue(s, p))
    && (m.whileControls === undefined || (s.objects[m.whileControls]?.zone === 'battlefield' && s.objects[m.whileControls].controller === p)));
}

function playLand(s: GameState, p: PlayerId, id: ObjId): string | undefined {
  const o = s.objects[id];
  if (!o || !playableZone(s, p, o)) return "you can't play that card";
  if (!getDef(o.def).types.includes('Land')) return 'not a land';
  if (!sorcerySpeed(s, p)) return 'can only play lands in your main phase with an empty stack';
  if (s.players[p].landsPlayed >= landLimit(s, p)) return 'already played a land this turn';
  s.players[p].landsPlayed++;
  const mark = o.zone === 'graveyard' ? useGraveyardPermit(s, p, o) : undefined;
  log(s, `${s.players[p].name} plays ${nameOf(s, id)}`);
  s.turnFlags.landPlayed = id; // "whenever you play a land" (Fastbond) tells a land play from a land put onto the battlefield
  moveObject(s, id, 'battlefield', { controller: p, ...(mark ? { memory: { [mark]: 1 } } : {}) });
  return;
}

/** The cards that could pay a sacrifice-style cost: permanents to sacrifice, or cards in hand (a discard) or the graveyard. */
export function costOptions(s: GameState, p: PlayerId, spec: SacrificeSpec, sourceId: ObjId): ObjId[] {
  const zone = spec.zone ?? 'battlefield';
  const pool = zone === 'battlefield' ? s.battlefield : s.players[p][zone];
  return pool.filter((x) => {
    const o = s.objects[x];
    return o && (zone === 'battlefield' ? o.controller === p : o.owner === p) && !((spec.another || zone !== 'battlefield') && x === sourceId) && spec.filter(s, o, sourceId);
  });
}

function validateSacrifice(s: GameState, p: PlayerId, spec: SacrificeSpec | undefined, ids: ObjId[], sourceId: ObjId): string | undefined {
  if (!spec) return ids.length ? 'there is no sacrifice cost' : undefined;
  if (ids.length !== spec.count || new Set(ids).size !== ids.length) return spec.prompt;
  for (const id of ids) {
    const so = s.objects[id];
    const zone = spec.zone ?? 'battlefield';
    const yours = zone === 'battlefield' ? so?.controller === p : so?.owner === p;
    if (!so || so.zone !== zone || !yours || ((spec.another || zone !== 'battlefield') && id === sourceId) || !spec.filter(s, so, sourceId)) return spec.prompt;
  }
  return;
}

/** Total generic reduction for a spell from the card itself and from permanents (e.g. Highspire Bell-Ringer). */
function spellReduction(s: GameState, p: PlayerId, d: CardDef, targets: Target[][], from: ZoneName = 'hand'): number {
  let n = d.costReduction?.(s, p, targets) ?? 0;
  // Don & Raph: the next noncreature spell this turn has affinity for artifacts.
  if (s.turnFlags[`affinity:${p}`] && !d.types.includes('Creature')) n += s.battlefield.filter((id) => s.objects[id].controller === p && chars(s, s.objects[id]).types.includes('Artifact')).length;
  // Ballad of the Black Flag IV: historic spells cost {2} less this turn.
  if (s.turnFlags[`historic2:${p}`] && (d.types.includes('Artifact') || (d.supertypes ?? []).includes('Legendary') || (d.subtypes ?? []).includes('Saga'))) n += 2;
  for (const id of s.battlefield) {
    const src = s.objects[id];
    const f = getDef(src.def).spellCostReduction;
    if (f && !chars(s, src).noAbilities) n += f(s, src, p, d, from);
  }
  return n;
}

/** Cards in hand that can pay a pitch cost ("exile a blue card from your hand"). */
function pitchOptions(s: GameState, p: PlayerId, source: ObjId, spec: { filter: (d: CardDef) => boolean }): ObjId[] {
  return s.players[p].hand.filter((id) => id !== source && !!s.objects[id] && spec.filter(getDef(s.objects[id].def)));
}

function castTask(s: GameState, ask: Ask, task: Task): void {
  const { player: p, action } = task.cast!;
  const o = obj(s, action.card), d = getDef(o.def);
  const paid = !action.adventure ? d.castingCost?.({ s, controller: p, sourceId: o.id, source: o, targets: action.targets ?? [], ask, mode: action.mode, divide: action.divide }) ?? {} : {};
  const pitch = action.alt ? d.altCosts?.find((x) => x.name === action.alt)?.exileFromHand : undefined;
  if (pitch) {
    const options = pitchOptions(s, p, o.id, pitch);
    const pick = options.length === pitch.count ? options : ask<ObjId[]>(p, { kind: 'objects', prompt: pitch.prompt, options, min: pitch.count, max: pitch.count }); // picked by clicking them in your hand
    for (const id of pick) { log(s, `${s.players[p].name} exiles ${getDef(s.objects[id].def).name} from their hand`); moveObject(s, id, 'exile'); }
    paid.pitched = pick.length;
  }
  const selected = chooseSplices(s, ask, p, action.card, (parts) => {
    const trial = clone(s);
    trial.autoPay = true;
    return !cast(trial, p, { ...action, pay: undefined, splices: parts }, paid);
  });
  const autoPay = s.autoPay;
  if (selected.length) s.autoPay = true;
  const error = cast(s, p, { ...action, ...(selected.length ? { pay: undefined } : {}), splices: selected }, paid);
  s.autoPay = autoPay;
  if (error) throw new Error(`Validated cast failed: ${error}`);
}

/** Can `card` be spliced onto a spell of `host`? */
function spliceFits(host: CardDef, card: CardDef): boolean {
  return !!card.splice && (!card.spliceOnto || (host.subtypes ?? []).includes(card.spliceOnto));
}

function chooseSplices(s: GameState, ask: Ask, p: PlayerId, source: ObjId,
  affordable: (parts: NonNullable<CastAction['splices']>) => boolean): NonNullable<CastAction['splices']> {
  const selected: NonNullable<CastAction['splices']> = [];
  for (const id of s.players[p].hand) {
    const d = getDef(s.objects[id].def);
    if (id === source || !spliceFits(getDef(s.objects[source].def), d)) continue;
    const choices = d.spell?.modes ?? [d.spell];
    const viable = choices.map((text, mode) => ({ text, mode })).filter(({ text }) =>
      (text?.targets ?? []).every((spec) => targetCandidates(s, spec, p, source).length >= (spec.min ?? 1)));
    if (!viable.length) continue;
    // Do not reveal cards in declined offers, including through the opponent's question prompt.
    if (!ask<boolean>(p, { kind: 'yesno', prompt: `Splice ${d.name} for ${d.splice}? (Available mana sources are tapped automatically.)` })) continue;
    const choice = viable.length === 1 ? viable[0] : viable[ask<number>(p, { kind: 'option', prompt: 'Choose splice mode', options: viable.map((v) => (v.text as { text: string }).text) })];
    const targets = chooseTargets(s, ask, choice.text?.targets ?? [], p, source)!;
    const part = { card: id, targets, ...(d.spell?.modes ? { mode: choice.mode } : {}) };
    if (!affordable([...selected, part])) { log(s, `Cannot pay the total cost with ${d.name} spliced`); continue; }
    selected.push(part);
  }
  if (selected.length > 1) {
    const order = ask<ObjId[]>(p, { kind: 'objects', prompt: 'Order spliced effects (main spell resolves first)', options: selected.map((x) => x.card), min: selected.length, max: selected.length });
    return order.map((id) => selected.find((x) => x.card === id)!);
  }
  return selected;
}

/**
 * Turn a modal double-faced card in its owner's hand (or another zone it's being played from) into its back face for
 * casting or playing it (moveObject keeps that face on the stack and battlefield). An error if it has no back face.
 */
function useBackFace(s: GameState, id: ObjId, back: boolean | undefined): string | undefined {
  if (!back) return undefined;
  const o = s.objects[id];
  if (!o || o.zone === 'battlefield' || o.zone === 'stack') return "you can't play that face";
  if (getDef(o.def).modalFace) return undefined; // already (a resumed cast)
  const b = getDef(o.def).modalBack;
  if (!b) return "that card has no back face to play";
  o.def = b;
  return undefined;
}

/** Where a stack item's `extra` keeps the damage announced for a target (see the cast action's `divide`). */
export const divideKey = (t: Target) => `dmg:${t.kind === 'player' ? 'p' : 'o'}${t.id}`;

/** The damage split announced while casting, for these (still legal) targets, if one was announced. */
export function announcedSplit(item: StackItem | undefined, targets: Target[]): number[] | null {
  const extra = item?.extra ?? {};
  if (!Object.keys(extra).some((k) => k.startsWith('dmg:'))) return null;
  return targets.map((t) => extra[divideKey(t)] ?? 0);
}

function cast(s: GameState, p: PlayerId, a: Extract<Action, { type: 'cast' }>, paidCastingCost?: Record<string, number>): string | undefined {
  const backErr = useBackFace(s, a.card, a.back);
  if (backErr) return backErr;
  const o = s.objects[a.card];
  if (!o || !playableZone(s, p, o)) return "you can't cast that card";
  const d = getDef(o.def);
  if (d.types.includes('Land')) return 'lands are played, not cast';
  if (s.stack.some((it) => it.kind === 'spell' && getDef(it.def).splitSecond)) return "split second: nothing can be cast while it's on the stack";
  if (a.adventure && (!d.adventure || o.zone !== 'hand')) return "you can't cast that card's Adventure from there";
  const face = spellFace(d, !!a.adventure);
  const grantedFlash = !!s.turnFlags[`flashAll:${p}`] || s.battlefield.some((id) => { const x = s.objects[id]; const g = getDef(x.def).grantsFlash; return !!g && x.controller === p && g(s, x, d); });
  const altAnyTime = !!(a.alt && d.altCosts?.find((x) => x.name === a.alt)?.anyTime) || s.mayPlay.some((m) => m.id === o.id && m.player === p && m.anyTime);
  const sorceryFlash = face.types.includes('Sorcery') && s.effects.some((e) => e.kind === 'sorceryFlash' && e.players.includes(p));
  const instantSpeed = altAnyTime || face.types.includes('Instant') || grantedFlash || sorceryFlash || (!a.adventure && ((d.keywords ?? []).includes('flash') || !!d.flashIf?.(s, p)));
  if (!instantSpeed && !sorcerySpeed(s, p)) return 'can only cast this at sorcery speed';
  for (const id of s.battlefield) {
    const x = s.objects[id];
    const xd = getDef(x.def);
    if (!xd.oneSpellPerTurn && !xd.opponentsCantCastOnYourTurn) continue;
    if (lostAbilities(s, x)) continue;
    if (xd.opponentsCantCastOnYourTurn && x.controller !== p && s.active === x.controller) return "you can't cast spells during this opponent's turn";
    if (xd.oneSpellPerTurn && s.turnLog.some((e) => e.kind === 'cast' && e.controller === p)) return "you can't cast more than one spell each turn";
  }
  // Teferi, Time Raveler: an opponent's permanent can hold every spell to sorcery timing.
  if (!sorcerySpeed(s, p) && s.battlefield.some((id) => { const x = s.objects[id]; return x.controller !== p && getDef(x.def).opponentsSorcerySpeed && !lostAbilities(s, x); })) {
    return 'an opponent lets you cast spells only at sorcery speed';
  }

  let specs: TargetSpec[];
  if (face.spell?.modes) {
    if (a.mode === undefined || !face.spell.modes[a.mode]) return 'choose a mode';
    specs = face.spell.modes[a.mode].targets ?? [];
  } else specs = ('targetsFor' in (face.spell ?? {}) ? (face.spell as NonNullable<CardDef['spell']>).targetsFor?.(a) : undefined) ?? face.spell?.targets ?? [];
  const targets = a.targets ?? specs.map(() => []);
  const terr = validateTargets(s, specs, targets, p, o.id, true); // casting it
  if (terr) return terr;

  const alt = a.alt ? d.altCosts?.find((x) => x.name === a.alt) : undefined;
  if (a.alt) {
    if (!alt) return `no ${a.alt} cost`;
    if (!alt.condition(s, p)) return `can't use ${a.alt} now`;
    if (alt.life && s.players[p].life < alt.life) return `you need ${alt.life} life to pay`;
    if (alt.exileFromHand && paidCastingCost?.pitched === undefined && pitchOptions(s, p, o.id, alt.exileFromHand).length < alt.exileFromHand.count) return alt.exileFromHand.prompt.replace(/^Exile/, 'you need to exile');
  }
  const phyrexian = a.phyrexian ?? 0;
  if (phyrexian) {
    const symbols = parseCost(a.adventure ? d.adventure?.cost : a.alt ? alt?.cost : d.cost).phyrexian ?? [];
    if (!Number.isInteger(phyrexian) || phyrexian < 0 || phyrexian > symbols.length) return 'too many Phyrexian symbols paid with life';
    if (s.players[p].life < 2 * phyrexian) return `you need ${2 * phyrexian} life to pay`;
  }
  if (a.kicked && !d.kicker) return "that spell can't be kicked";
  if (a.kicked && !d.kicker!.multi && a.kicked > 1) return 'it can only be kicked once';
  if (a.x !== undefined && (!Number.isInteger(a.x) || a.x < 0 || a.x > 30)) return 'choose a value for X';
  const cost = castCost(s, p, d, a, targets);
  const sac = a.sacrifice ?? [];
  const retrace = retracing(s, p, o); // its land discard replaces any other additional sacrifice here
  const serr = validateSacrifice(s, p, retrace ? RETRACE_DISCARD : alt?.sacrifice ?? (alt?.skipAdditional ? undefined : face.additionalCost?.sacrifice), sac, o.id);
  if (serr) return serr;
  const returned = a.returned ?? [];
  const rerr = validateSacrifice(s, p, alt?.returnPermanent, returned, o.id);
  if (rerr) return rerr;

  // (Checked before it's paid: once castingCost has run, `paidCastingCost` holds what was paid.)
  if (!a.adventure && d.canPayCastingCost && paidCastingCost === undefined && !d.canPayCastingCost(s, p, o.id, a.mode)) return 'cannot pay the additional casting cost';
  if (!a.adventure && (d.castingCost || alt?.exileFromHand) && paidCastingCost === undefined) {
    const err = cast(clone(s), p, { ...a, splices: [] }, {});
    if (err) return err;
    s.task = { kind: 'cast', answers: [], cast: { player: p, action: a } };
    return;
  }
  if (a.splices === undefined && face.types.some((t) => t === 'Instant' || t === 'Sorcery')
    && s.players[p].hand.some((id) => id !== a.card && !!s.objects[id] && spliceFits(d, getDef(s.objects[id].def)))) {
    // Validate payment before starting a resumable casting decision. No cast event or priority yet.
    const err = cast(clone(s), p, { ...a, splices: [] });
    if (err) return err;
    s.task = { kind: 'cast', answers: [], cast: { player: p, action: a } };
    return;
  }
  const seen = new Set<ObjId>();
  const addedTargets: Target[][] = [];
  for (const part of a.splices ?? []) {
    const h = s.objects[part.card];
    const sd = h && getDef(h.def);
    if (!face.types.some((t) => t === 'Instant' || t === 'Sorcery') || !h || h.zone !== 'hand' || h.owner !== p
      || part.card === a.card || seen.has(part.card) || !sd || !spliceFits(d, sd)) return 'illegal splice card';
    seen.add(part.card);
    if (sd.spell?.modes && (part.mode === undefined || !sd.spell.modes[part.mode])) return 'choose a splice mode';
    const text = sd.spell?.modes ? sd.spell.modes[part.mode!] : sd.spell;
    const err = validateTargets(s, text?.targets ?? [], part.targets, p, o.id, true);
    if (err) return err;
    addedTargets.push(...part.targets);
  }
  // A damage split announced while casting: one amount, at least 1, for each target of the first group.
  if (a.divide) {
    const group = a.targets?.[0] ?? [];
    if (!Array.isArray(a.divide) || a.divide.length !== group.length || a.divide.some((n) => !Number.isInteger(n) || n < 1 || n > 999)) return 'divide the damage: at least 1 to each target';
  }
  const fromGraveyard = o.zone === 'graveyard';
  // Bolas's Citadel: "pay life equal to its mana value rather than pay its mana cost".
  const fromTop = o.zone === 'library';
  const citadelLife = fromTop ? manaValue(a.adventure ? d.adventure?.cost : d.cost) : 0;
  if (citadelLife > s.players[p].life) return `you need ${citadelLife} life to pay for it`;
  const sorceryTiming = sorcerySpeed(s, p); // (before it's on the stack) Necromancy: "if you cast it any time a sorcery couldn't have been cast"
  const permit = s.mayPlay.find((m) => m.id === o.id && m.player === p); // (read before it's used up)
  s.mayPlay = s.mayPlay.filter((m) => m.id !== o.id && !(permit?.group && m.group === permit.group));
  const esc = permit ? undefined : escaping(s, o); // (read while it's still in the graveyard)
  const card = moveObject(s, o.id, 'stack', { controller: p })!;
  const extra: Record<string, number> = { ...paidCastingCost,};
  if (a.adventure) extra.adventure = 1;
  if (fromGraveyard && !permit && graveyardCost(s, o) === undefined) {
    const mark = useGraveyardPermit(s, p, o);
    if (mark) extra[`mark:${mark}`] = 1; // copied into the permanent's memory as it resolves
  }
  if (fromGraveyard) { extra.fromGraveyard = 1; if (d.flashback || permit?.exileAfter) extra.flashback = 1; if (retrace) extra.retraced = 1; }
  if (esc) {
    // Escape's additional cost: exile other cards from your graveyard (the chosen ones, else the oldest).
    const free = s.players[p].graveyard.filter((id) => !sac.includes(id));
    const others = a.escapeExile ?? free.slice(0, esc.exile);
    if (others.length < esc.exile) return 'not enough other cards in your graveyard to escape';
    if (others.length > esc.exile || new Set(others).size !== others.length || others.some((id) => !free.includes(id))) return `choose ${esc.exile} other cards in your graveyard to exile`;
    for (const id of others) moveObject(s, id, 'exile');
    extra.escaped = 1;
  }
  if (a.kicked) extra.kicked = a.kicked;
  if (a.x !== undefined) extra.x = a.x;
  if (a.divide) a.divide.forEach((n, i) => { extra[divideKey(a.targets![0][i])] = n; });
  if (!sorceryTiming) extra.notSorceryTiming = 1;
  s.players[p].spellsCast = (s.players[p].spellsCast ?? 0) + 1;
  const item: StackItem = { id: s.nextId++, kind: 'spell', obj: card, def: o.def, controller: p, targets: [...targets, ...addedTargets], splices: a.splices?.map((part) => ({ def: s.objects[part.card].def, mode: part.mode })), mode: a.mode, extra, ...(a.alt ? { alt: a.alt } : {}) };
  s.stack.push(item);
  const treasureBefore = s.players[p].treasureSpent ?? 0;
  s.players[p].colorsSpent = '';
  const hasteMana = () => (s.players[p].restricted ?? []).filter((r) => r.only === 'haste').reduce((n, r) => n + r.n, 0);
  const hasteBefore = hasteMana();
  const perr = payWith(s, p, cost, a.pay, castMayUse(d, !!a.adventure));
  if (perr) return perr;
  // Arena of Glory: "If any of that mana is spent on a creature spell, it gains haste until end of turn."
  if (hasteMana() < hasteBefore && face.types.includes('Creature')) extra.hasteRider = 1;
  // Converge / sunburst: the number of colors of mana spent to cast it.
  extra.converge = new Set((s.players[p].colorsSpent ?? '').replace(/C/g, '')).size;
  if (s.turnFlags[`affinity:${p}`] && !d.types.includes('Creature')) delete s.turnFlags[`affinity:${p}`];
  if (d.delve) {
    const n = castCost(s, p, d, a, targets, true).generic - cost.generic;
    for (const id of s.players[p].graveyard.slice(0, Math.max(0, n))) moveObject(s, id, 'exile');
    if (n > 0) log(s, `${s.players[p].name} delves ${n} card${n === 1 ? '' : 's'}`);
  }
  for (const id of sac) {
    // A discard cost (Bone Shards: "or discard a card") or a graveyard exile cost, rather than a sacrifice.
    if (s.objects[id]?.zone === 'hand') { discard(s, id); continue; }
    if (s.objects[id]?.zone === 'graveyard') { moveObject(s, id, 'exile'); continue; }
    extra.sacrificedPower = chars(s, obj(s, id)).power;
    extra.sacrificedToughness = chars(s, obj(s, id)).toughness;
    if (getDef(obj(s, id).def).supertypes?.includes('Legendary')) extra.sacrificedLegendary = 1;
    sacrificeQuiet(s, id);
  }
  for (const id of returned) moveObject(s, id, 'hand');
  const life = (alt?.life ?? 0) + 2 * phyrexian + citadelLife;
  if (life) { loseLife(s, p, life); log(s, `${s.players[p].name} pays ${life} life`); }
  for (const part of item.splices ?? []) log(s, `${s.players[p].name} splices ${getDef(part.def).name} onto ${a.adventure ? d.adventure!.name : d.name}`);
  const how = fromTop ? ` from the top of their library, paying ${citadelLife} life` : a.adventure ? ` as ${d.adventure!.name}` : fromGraveyard ? (extra.escaped ? ' with escape' : extra.retraced ? ' with retrace' : d.flashback ? ' with flashback' : d.mayhem ? ' with mayhem' : ' from their graveyard') : a.alt ? ` (${a.alt})` : '';
  log(s, `${s.players[p].name} casts ${d.name}${how}${a.kicked ? ` (kicked${a.kicked > 1 ? ` ×${a.kicked}` : ''})` : ''}${a.x !== undefined ? ` (X=${a.x})` : ''}${modePhrase(a.adventure ? undefined : d.spell?.modes, item.mode)}${targetsPhrase(s, item.targets)}`);
  emit(s, { kind: 'cast', stackId: item.id, card, def: o.def, controller: p, colors: chars(s, obj(s, card)).colors, types: chars(s, obj(s, card)).types, manaValue: chars(s, obj(s, card)).manaValue, manaSpent: totalCost(cost), treasureSpent: (s.players[p].treasureSpent ?? 0) - treasureBefore });
  if (extra.conspired) s.triggerQueue.push({ def: item.def, ability: -1, sourceId: card, source: snapshot(s, obj(s, card)), controller: p, event: { kind: 'cast', stackId: item.id, card, def: item.def, controller: p, colors: chars(s, obj(s, card)).colors, types: chars(s, obj(s, card)).types }, special: { name: 'conspireCopy', data: { stackId: item.id } } });
  castKeywordTriggers(s, p, item, d);
  emitTargeted(s, item.id, p, item.targets);
  return;
}

function activate(s: GameState, p: PlayerId, a: Extract<Action, { type: 'activate' }>): string | undefined {
  const o = s.objects[a.source];
  if (!o) return 'no such card';
  const d = getDef(o.def);
  const entry = activatedOf(s, o)[a.ability];
  const ab = entry?.ab;
  if (!ab) return 'no such ability';
  if (!ab.mana && s.stack.some((it) => it.kind === 'spell' && getDef(it.def).splitSecond)) return "split second: only mana abilities while it's on the stack";
  const zone = ab.zone ?? 'battlefield';
  if (o.zone !== zone) return "that ability can't be activated from there";
  if (zone === 'battlefield' ? o.controller !== p : o.owner !== p) return "that isn't yours";
  if (zone === 'battlefield' && (o.memory?.detainedBy !== undefined || Number(o.memory?.detainedUntil ?? -1) >= s.turn)) return 'it is detained';
  if (zone === 'battlefield' && chars(s, o).noAbilities) return 'it has no abilities';
  if (ab.sorcery && !sorcerySpeed(s, p)) return 'sorcery speed only';
  if (ab.condition && !ab.condition(s, o)) return "can't activate that now";
  const onceKey = `act:${o.id}:${a.ability}`;
  if (ab.oncePerTurn && s.turnFlags[onceKey]) return 'only once each turn';
  const c = ab.cost;
  // Loyalty abilities: as a sorcery, one per planeswalker each turn, and enough loyalty to remove (CR 606.3, 606.6).
  const loyaltyKey = `loyalty:${o.id}`;
  if (c.loyalty !== undefined) {
    if (!(d.loyaltyAnyTime?.(s, o) && !lostAbilities(s, o)) && !sorcerySpeed(s, p)) return 'loyalty abilities: sorcery speed only';
    if (s.turnFlags[loyaltyKey] && !(Number(s.turnFlags[`extraLoyalty:${o.id}`]) > 0)) return 'only one loyalty ability per planeswalker each turn';
    if (c.loyalty < 0 && (o.counters.loyalty ?? 0) < -c.loyalty) return 'not enough loyalty';
  }
  if (c.tap) {
    if (o.tapped) return 'already tapped';
    if (!ab.tapIgnoresSickness && isCreature(s, o) && summoningSick(s, o) && !hasKw(s, o, 'haste')) return `${nameOf(s, o.id)} has summoning sickness`;
  }
  if (c.removeCounter && (o.counters[c.removeCounter.counter] ?? 0) < c.removeCounter.count) return `needs a ${c.removeCounter.counter} counter`;
  const sac = a.sacrifice ?? [];
  const serr = validateSacrifice(s, p, c.sacrifice, sac, o.id);
  if (serr) return serr;
  if (c.payLife && (s.players[p].life < c.payLife || s.turnFlags[`noLifeLoss:${p}`])) return 'not enough life';
  // Crew: tap creatures with enough total power.
  const crew = a.crew ?? [];
  if (c.tapPower) {
    if (new Set(crew).size !== crew.length) return 'choose different creatures to crew';
    for (const id of crew) { const x = s.objects[id]; if (!x || x.zone !== 'battlefield' || x.controller !== p || x.tapped || id === o.id || !isCreature(s, x)) return 'crew with untapped creatures you control'; }
    if (crew.reduce((n, id) => n + crewPower(s, obj(s, id)), 0) < c.tapPower) return `crew ${c.tapPower}: tap creatures with total power ${c.tapPower} or more`;
  } else if (c.tapOther) {
    const spec = c.tapOther;
    if (crew.length !== spec.count || new Set(crew).size !== crew.length) return spec.prompt;
    for (const id of crew) { const x = s.objects[id]; if (!x || x.zone !== 'battlefield' || x.controller !== p || x.tapped || id === o.id || !spec.filter(s, x, o.id)) return spec.prompt; }
  } else if (crew.length) return 'there is no crew cost';
  const toExile = a.exile ?? [];
  if (c.exile) {
    if (toExile.length !== c.exile.count || new Set(toExile).size !== toExile.length) return c.exile.prompt;
    if (toExile.some(id => !s.objects[id] || s.objects[id].zone !== 'graveyard' || s.objects[id].owner !== p || !c.exile!.filter(s, s.objects[id], o.id))) return c.exile.prompt;
  } else if (toExile.length) return 'there is no exile cost';
  const toDiscard = a.discard ?? [];
  if (c.discard) {
    if (toDiscard.length !== c.discard || new Set(toDiscard).size !== toDiscard.length) return `discard ${c.discard} card${c.discard > 1 ? 's' : ''}`;
    for (const id of toDiscard) if (s.objects[id]?.zone !== 'hand' || s.objects[id].owner !== p || id === o.id) return 'discard a card from your hand';
  } else if (toDiscard.length) return 'there is no discard cost';

  const specs = ab.targets ?? [];
  const targets = a.targets ?? specs.map(() => []);
  const terr = validateTargets(s, specs, targets, p, o.id);
  if (terr) return terr;

  let color: ManaType | undefined;
  if (ab.mana) {
    const opts = manaColorsOf(s, ab, o, a.sacrifice ?? []);
    color = a.color ?? (opts.length === 1 ? opts[0] : undefined);
    if (!ab.mana.fixed && (!color || !opts.includes(color))) return 'choose a mana color';
    if (ab.mana.pair && (!a.color2 || !opts.includes(a.color2))) return 'choose a mana color';
    if (ab.mana.combo && ((a.colors?.length ?? 0) !== ab.mana.combo - 1 || a.colors!.some((k) => !opts.includes(k)))) return `choose ${ab.mana.combo} mana colors`;
  }

  const source = snapshot(s, o);
  const creature = zone === 'battlefield' && isCreature(s, o);
  const extra: Record<string, number> = {};
  if (ab.targetPowerX) { const target = targets[0]?.[0]; if (target?.kind === 'object') extra.x = chars(s, obj(s, target.id)).power; }
  if (c.tap) tap(s, o.id);
  if (c.mana || ab.costFor) {
    const perr = payWith(s, p, abilityCost(s, ab, targets, o), a.pay, abilityMayUse(s, o, ab));
    if (perr) return perr;
  }
  if (ab.isEquip) s.turnFlags[`equipped:${p}`] = true; // (after paying: Kíli makes the first one free)
  if (c.payLife) { s.players[p].life -= c.payLife; emit(s, { kind: 'lifeLoss', player: p, amount: c.payLife }); }
  for (const id of toExile) moveObject(s, id, 'exile');
  for (const id of toDiscard) discard(s, id);
  if (c.removeCounter) o.counters[c.removeCounter.counter] -= c.removeCounter.count;
  for (const id of sac) {
    extra.sacrificedToughness = chars(s, obj(s, id)).toughness;
    extra.sacrificedPower = chars(s, obj(s, id)).power;
    extra.sacrificedManaValue = chars(s, obj(s, id)).manaValue;
    if (getDef(obj(s, id).def).supertypes?.includes('Legendary')) extra.sacrificedLegendary = 1;
    sacrificeQuiet(s, id);
  }
  if (c.addCounter) o.counters[c.addCounter.counter] = (o.counters[c.addCounter.counter] ?? 0) + c.addCounter.count;
  if (c.loyalty !== undefined) {
    o.counters.loyalty = (o.counters.loyalty ?? 0) + c.loyalty;
    if (s.turnFlags[loyaltyKey]) s.turnFlags[`extraLoyalty:${o.id}`] = Number(s.turnFlags[`extraLoyalty:${o.id}`]) - 1; // Comet's extra activations
    s.turnFlags[loyaltyKey] = true;
  }
  for (const id of crew) tap(s, id);
  if (c.sacrificeSelf) sacrificeQuiet(s, o.id);
  let cycled: ObjId | null = null;
  if (c.discardSelf) {
    log(s, `${s.players[p].name} discards ${d.name}`);
    cycled = moveObject(s, o.id, 'graveyard');
    emit(s, { kind: 'discard', player: p, card: source, newId: cycled });
  }
  if (c.exileSelf) { const n = moveObject(s, o.id, 'exile'); if (n !== null) extra.exiledAs = n; }
  if (ab.oncePerTurn) s.turnFlags[onceKey] = true;

  if (ab.special) { ab.special(s, p, extra, o.id, targets); return; }
  if (ab.mana?.fixed) {
    for (const [k, n] of Object.entries(ab.mana.fixed) as [ManaType, number][]) {
      s.players[p].manaPool[k] += n ?? 0;
      if (ab.mana.restrict) (s.players[p].restricted ??= []).push({ only: ab.mana.restrict, k, n: n ?? 0 });
    }
    if (c.tap) extraManaOnTap(s, o, p);
    ab.mana.after?.(s, o, p);
    emit(s, { kind: 'activated', source: o.id, controller: p, mana: true, creature });
    return;
  }
  if (ab.mana) {
    const pl = s.players[p];
    const add = (k: ManaType, n: number) => {
      pl.manaPool[k] += n;
      if (c.sacrificeSelf && source.subtypes.includes('Treasure')) { pl.treasurePool ??= {}; pl.treasurePool[k] = (pl.treasurePool[k] ?? 0) + n; }
      if (ab.mana!.restrict) pl.restricted = [...(pl.restricted ?? []), { only: ab.mana!.restrict, k, n }];
    };
    if (ab.mana.pair) { add(color!, 1); add(a.color2!, 1); } else if (ab.mana.combo) { add(color!, 1); for (const k of a.colors ?? []) add(k, 1); } else add(color!, manaAmount(s, ab, o));
    if (c.tap) extraManaOnTap(s, o, p);
    ab.mana.after?.(s, o, p);
    emit(s, { kind: 'activated', source: o.id, controller: p, mana: true, creature });
    return;
  }
  const id = s.nextId++;
  pushAbility(s, {
    id, kind: 'ability', abilityKind: 'activated', ability: a.ability, obj: o.id, def: o.def,
    controller: p, targets, source, extra, abilityRef: entry.ref,
  });
  log(s, `${s.players[p].name} ${ab.cycling ? 'cycles' : 'activates'} ${d.name}${targetsPhrase(s, targets)}`);
  emit(s, { kind: 'activated', source: o.id, controller: p, mana: false, creature, ...(c.loyalty !== undefined ? { loyalty: true } : {}) });
  if (ab.cycling && cycled !== null) emit(s, { kind: 'cycle', player: p, def: o.def, card: cycled });
  emitTargeted(s, id, p, targets);
  return;
}

// ---------------------------------------------------------------------------
// Targeting

/** `casting`: the source is a spell being cast (still in a hand or graveyard), for protection from spells. */
export function targetLegal(s: GameState, spec: TargetSpec, t: Target, controller: PlayerId, sourceId: ObjId, groups: Target[][] = [], casting = false): boolean {
  if (groups.length && spec.selectionFilter && !spec.selectionFilter(s, t, groups)) return false;
  if (t.kind === 'object') {
    const o = s.objects[t.id];
    if (!o) return false;
    if (o.zone !== (spec.zone ?? 'battlefield') && !(spec.alsoBattlefield && o.zone === 'battlefield')) return false;
    if (o.zone === 'battlefield' && protectedFrom(s, o, controller, colorsOfSource(s, s.objects[sourceId]), kindOfSource(s, s.objects[sourceId], casting))) return false;
    if (o.zone === 'battlefield' && o.controller !== controller && hasKw(s, o, 'hexproof')) return false;
    if (o.zone === 'battlefield' && hasKw(s, o, 'shroud')) return false;
  } else if (s.players[t.id]?.protectedFromEverything) return false; // The One Ring: protection from everything
  return spec.filter(s, t, controller, sourceId);
}

/**
 * Copy a spell on the stack (rule 707.10): the copy goes on top under `controller`, keeps the original's
 * choices (mode, X, kicker), and its controller may choose new targets. A copy isn't cast and isn't a card:
 * when it resolves or is countered it ceases to exist.
 */
export function copySpell(c: Ctx, stackId: number, controller: PlayerId, opts: { nonLegendary?: boolean } = {}): number | null {
  const it = c.s.stack.find((x) => x.id === stackId && x.kind === 'spell');
  return it ? copyStackItem(c, it, controller, opts) : null;
}

/**
 * "You may choose new targets for it" (a copy, or a stolen spell): the player is asked, then picks the same number
 * of targets for each group (including zero for optional targets).
 */
export function chooseNewTargets(c: Ctx, it: StackItem, controller: PlayerId, what: string): void {
  const specs = spellTargets(it);
  if (!specs.length || !c.ask<boolean>(controller, { kind: 'yesno', prompt: `Choose new targets for ${what}?` })) return;
  const name = getDef(it.def).name;
  it.targets = specs.map((spec, i) => {
    const cands = targetCandidates(c.s, spec, controller, it.obj);
    const min = it.targets[i]?.length ?? 0, max = min;
    if (!min || cands.length < min) return it.targets[i] ?? [];
    const idx = c.ask<number[]>(controller, { kind: 'targets', prompt: `${name}: ${spec.prompt}`, options: cands, min, max });
    return idx.length ? idx.map((k) => cands[k]) : it.targets[i] ?? [];
  });
}

/**
 * Cast a copy of a spell that isn't a card (a "prepared" creature's spell): it goes on the stack as a cast spell
 * (cast events, can be countered) and ceases to exist when it leaves the stack. Costs are paid by the caller.
 */
export function castSpellCopy(s: GameState, p: PlayerId, def: string, targets: Target[][]): void {
  const o = createObject(s, def, p, 'stack', { token: true });
  o.memory = { copy: 1 };
  const item: StackItem = { id: s.nextId++, kind: 'spell', obj: o.id, def, controller: p, targets, extra: { copy: 1 } };
  s.stack.push(item);
  log(s, `${s.players[p].name} casts a copy of ${getDef(def).name}`);
  s.players[p].spellsCast = (s.players[p].spellsCast ?? 0) + 1;
  const c = chars(s, o);
  emit(s, { kind: 'cast', stackId: item.id, card: o.id, def, controller: p, colors: c.colors, types: c.types, manaValue: c.manaValue });
  emitTargeted(s, item.id, p, targets);
}

/** Copy a spell from its stack item, even one that's resolving now (Chain Lightning: "copy this spell"). */
export function copyStackItem(c: Ctx, it: StackItem, controller: PlayerId, opts: { nonLegendary?: boolean } = {}): number | null {
  const s = c.s;
  if (it.kind !== 'spell' || getDef(it.def).uncopyable) return null;
  const o = createObject(s, it.def, controller, 'stack', { token: true });
  o.memory = { copy: 1 };
  const { flashback: _f, fromGraveyard: _g, ...keep } = it.extra ?? {};
  const copy: StackItem = { ...it, id: s.nextId++, obj: o.id, controller, targets: it.targets.map((l) => [...l]), extra: { ...keep, copy: 1, ...(opts.nonLegendary ? { nonlegendary: 1 } : {}) }, alt: undefined };
  const d = getDef(it.def);
  const name = it.extra?.adventure ? d.adventure!.name : d.name;
  chooseNewTargets(c, copy, controller, `the copy of ${name}`);
  s.stack.push(copy);
  emit(s, { kind: 'copy', stackId: copy.id, controller, types: d.types });
  log(s, `${s.players[controller].name} copies ${name}${d.types.some((t) => t !== 'Instant' && t !== 'Sorcery') ? ' (the copy will be a token)' : ''}`);
  return copy.id;
}

/**
 * Cast a card right now without paying its mana cost (cascade, "you may cast that card without paying",
 * Sorcerous Squall). Ignores timing; chooses a mode and targets by asking. Returns false if it can't be
 * cast (a land, or no legal targets). `exileAfter`: an instant/sorcery cast this way is exiled afterwards.
 */
export function castWithoutPaying(c: Ctx, id: ObjId, opts: { exileAfter?: boolean } = {}): boolean {
  return transactionalCast(c, trial => castFree({ ...c, s: trial }, id, opts));
}

function transactionalCast(c: Ctx, work: (s: GameState) => boolean): boolean {
  const trial = clone(c.s);
  try {
    const ok = withEntryChoices(trial, c.ask, () => work(trial));
    if (ok) replaceState(c.s, trial);
    return ok;
  } catch (e) {
    if (e instanceof NeedAnswer) replaceState(c.s, trial);
    throw e;
  }
}

/** Cast immediately during an effect's resolution, paying the normal cost. */
export function castDuringResolution(c: Ctx, id: ObjId, exileAfter = false): boolean {
  return transactionalCast(c, s => {
    const o = obj(s, id), d = getDef(o.def), p = c.controller;
    const mode = d.spell?.modes ? c.ask<number>(p, { kind: 'option', prompt: 'Choose a mode', options: d.spell.modes.map(m => m.text) }) : undefined;
    const x = xCount(d.cost) ? c.ask<number>(p, { kind: 'option', prompt: 'Choose X', options: Array.from({ length: 31 }, (_, n) => String(n)) }) : undefined;
    let kicked = 0;
    if (d.kicker) while (c.ask<boolean>(p, { kind: 'yesno', prompt: `Pay kicker ${d.kicker.cost}${kicked ? ' again' : ''}?` })) { kicked++; if (!d.kicker.multi) break; }
    const action: CastAction = { type: 'cast', card: id, mode, x, kicked, splices: [] };
    const specs = (mode !== undefined ? d.spell!.modes![mode].targets : d.spell?.targetsFor?.(action) ?? d.spell?.targets) ?? [];
    const targets = chooseTargets(s, c.ask, specs, p, id);
    if (!targets) return false;
    action.targets = targets;
    if (d.additionalCost?.sacrifice) {
      const spec = d.additionalCost.sacrifice;
      const options = costOptions(s, p, spec, id);
      if (options.length < spec.count) return false;
      action.sacrifice = c.ask<ObjId[]>(p, { kind: 'objects', prompt: spec.prompt, options, min: spec.count, max: spec.count });
    }
    const paid = d.castingCost?.({ ...c, s, source: o, sourceId: id, targets, mode: action.mode }) ?? {};
    s.mayPlay.push({ id, player: p, untilTurn: s.turn, anyTime: true, exileAfter });
    const autoPay = s.autoPay; s.autoPay = true;
    action.splices = chooseSplices(s, c.ask, p, id, parts => !cast(clone(s), p, { ...action, splices: parts }, paid));
    const error = cast(s, p, action, paid);
    s.autoPay = autoPay;
    if (error) { log(c.s, `Cannot cast ${d.name}: ${error}`); return false; }
    return true;
  });
}

function castFree(c: Ctx, id: ObjId, opts: { exileAfter?: boolean } = {}): boolean {
  const s = c.s;
  const o = s.objects[id];
  if (!o) return false;
  const d = getDef(o.def);
  if (d.types.includes('Land')) return false;
  const p = c.controller;
  if (d.canPayCastingCost && !d.canPayCastingCost(s, p, id)) return false;
  const sp = d.spell;
  let mode: number | undefined;
  if (sp?.modes) mode = c.ask<number>(p, { kind: 'option', prompt: `${d.name}: choose a mode`, options: sp.modes.map((m) => m.text) });
  const specs = (sp?.modes ? sp.modes[mode ?? 0].targets : sp?.targetsFor?.({}) ?? sp?.targets) ?? [];
  const targets = chooseTargets(s, c.ask, specs, p, id, undefined);
  if (!targets) { log(s, `${d.name} has no legal targets, so it can't be cast`); return false; }
  const additional = d.castingCost?.({ ...c, source: o, sourceId: id, targets, mode }) ?? {};
  if (d.additionalCost?.sacrifice) {
    const spec = d.additionalCost.sacrifice;
    const options = costOptions(s, p, spec, id);
    if (options.length < spec.count) return false;
    const chosen = c.ask<ObjId[]>(p, { kind: 'objects', prompt: spec.prompt, options, min: spec.count, max: spec.count });
    for (const x of chosen) {
      if (s.objects[x]?.zone === 'hand') discard(s, x);
      else if (s.objects[x]?.zone === 'graveyard') moveObject(s, x, 'exile');
      else sacrificeQuiet(s, x);
    }
  }
  const canSplice = d.types.some((t) => t === 'Instant' || t === 'Sorcery');
  const spliceCost = (parts: NonNullable<CastAction['splices']>) => {
    let cost = parseCost('');
    for (const part of parts) cost = addCosts(cost, parseCost(getDef(s.objects[part.card].def).splice));
    cost.generic = Math.max(0, cost.generic - spellReduction(s, p, d, targets, o.zone));
    return cost;
  };
  const parts = canSplice ? chooseSplices(s, c.ask, p, id, (chosen) => {
    const trial = clone(s);
    trial.autoPay = true;
    return payMana(trial, p, spliceCost(chosen));
  }) : [];
  const autoPay = s.autoPay;
  s.autoPay = true;
  const treasureBefore = s.players[p].treasureSpent ?? 0;
  const paid = payMana(s, p, spliceCost(parts));
  s.autoPay = autoPay;
  if (!paid) return false;
  const splices = parts.map((part) => ({ def: s.objects[part.card].def, mode: part.mode }));
  const card = moveObject(s, id, 'stack', { controller: p })!;
  const extra: Record<string, number> = { ...additional, free: 1, ...(d.cost?.includes('{X}') ? { x: 0 } : {}) };
  s.players[p].spellsCast = (s.players[p].spellsCast ?? 0) + 1;
  if (opts.exileAfter) extra.flashback = 1; // "if it would be put into a graveyard, exile it instead"
  const item: StackItem = { id: s.nextId++, kind: 'spell', obj: card, def: o.def, controller: p, targets: [...targets, ...parts.flatMap((part) => part.targets)], splices, mode, extra };
  s.stack.push(item);
  for (const part of splices) log(s, `${s.players[p].name} splices ${getDef(part.def).name} onto ${d.name}`);
  log(s, `${s.players[p].name} casts ${d.name} without paying its mana cost${modePhrase(d.spell?.modes, item.mode)}${targetsPhrase(s, item.targets)}`);
  emit(s, { kind: 'cast', stackId: item.id, card, def: o.def, controller: p, colors: chars(s, obj(s, card)).colors, types: chars(s, obj(s, card)).types, manaValue: chars(s, obj(s, card)).manaValue, manaSpent: totalCost(spliceCost(parts)), treasureSpent: (s.players[p].treasureSpent ?? 0) - treasureBefore });
  if (extra.conspired) s.triggerQueue.push({ def: item.def, ability: -1, sourceId: card, source: snapshot(s, obj(s, card)), controller: p, event: { kind: 'cast', stackId: item.id, card, def: item.def, controller: p, colors: chars(s, obj(s, card)).colors, types: chars(s, obj(s, card)).types }, special: { name: 'conspireCopy', data: { stackId: item.id } } });
  castKeywordTriggers(s, p, item, d);
  emitTargeted(s, item.id, p, item.targets);
  return true;
}

/** `casting`: the source is a spell being cast (for protection from spells). */
export function targetCandidates(s: GameState, spec: TargetSpec, controller: PlayerId, sourceId: ObjId, groups: Target[][] = [], casting = false): Target[] {
  return withCharsCache(s, () => targetCandidatesNow(s, spec, controller, sourceId, groups, casting));
}

function targetCandidatesNow(s: GameState, spec: TargetSpec, controller: PlayerId, sourceId: ObjId, groups: Target[][], casting: boolean): Target[] {
  const out: Target[] = [];
  for (const p of [0, 1] as PlayerId[]) {
    const t: Target = { kind: 'player', id: p };
    if (targetLegal(s, spec, t, controller, sourceId, groups, casting)) out.push(t);
  }
  const pool = spec.zone === 'graveyard'
    ? [...s.players[0].graveyard, ...s.players[1].graveyard]
    : spec.zone === 'stack' ? [...s.stack.flatMap((i) => (i.kind === 'spell' ? [i.obj] : spec.abilities && i.abilityObj !== undefined ? [i.abilityObj] : [])), ...(spec.alsoBattlefield ? s.battlefield : [])] : s.battlefield;
  for (const id of pool) {
    const t: Target = { kind: 'object', id };
    if (targetLegal(s, spec, t, controller, sourceId, groups, casting)) out.push(t);
  }
  return out;
}

function validateTargets(s: GameState, specs: TargetSpec[], given: Target[][], p: PlayerId, sourceId: ObjId, casting = false): string | undefined {
  if (given.length !== specs.length) return `expected ${specs.length} target group(s)`;
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const list = given[i];
    const min = spec.min ?? 1;
    const max = spec.max ?? 1;
    if (list.length < min || list.length > max) return `${spec.prompt}: choose ${min === max ? min : `${min}-${max}`}`;
    const keys = list.map((t) => `${t.kind}:${t.id}`);
    if (new Set(keys).size !== keys.length) return 'same target chosen twice';
    for (const t of list) if (!targetLegal(s, spec, t, p, sourceId, given, casting)) return `illegal target for "${spec.prompt}"`;
  }
  return;
}

// ---------------------------------------------------------------------------
// Mana payment

interface ManaSource { id: ObjId; produce: ManaType[]; amount: number; ab: ActivatedDef }

/** Untapped permanents with a free "{T}: Add ..." ability, usable for automatic payment. */
export function freeManaSources(s: GameState, p: PlayerId): ManaSource[] {
  const out: ManaSource[] = [];
  for (const id of s.battlefield) {
    const o = s.objects[id];
    if (o.controller !== p || o.tapped || (o.memory?.detainedBy !== undefined || Number(o.memory?.detainedUntil ?? -1) >= s.turn)) continue;
    if (isCreature(s, o) && summoningSick(s, o) && !hasKw(s, o, 'haste')) continue;
    if (chars(s, o).noAbilities) continue;
    for (const { ab } of activatedOf(s, o)) {
      const c = ab.cost;
      if (!ab.mana || !c.tap || c.mana || c.sacrificeSelf || c.sacrifice || c.payLife || c.discard || c.exile || c.tapOther || c.tapPower) continue;
      if (c.removeCounter && (o.counters[c.removeCounter.counter] ?? 0) < c.removeCounter.count) continue;
      if (ab.condition && !ab.condition(s, o)) continue;
      const produce = manaColorsOf(s, ab, o);
      if (!produce.length) continue; // e.g. Chrome Mox with nothing imprinted
      const fixed = Object.values(ab.mana.fixed ?? {}); // {C}{C}: two of the one kind it makes
      const amount = fixed.length === 1 ? fixed[0]! : manaAmount(s, ab, o);
      if (amount > 0) out.push({ id, produce, amount, ab });
      break;
    }
  }
  // The least flexible first; those that cost something (damage, a counter) after the rest.
  const price = (m: ManaSource) => (m.ab.mana!.after || m.ab.cost.removeCounter ? 10 : 0) + m.produce.length;
  return out.sort((a, b) => price(a) - price(b));
}

/** Pay a cost from the mana pool, tapping free mana sources for the rest. False if impossible. */
/** The half of a card being cast: the card itself, or its Adventure. */
function spellFace(d: CardDef, adventure: boolean): { types: CardDef['types']; cost?: string; spell?: CardDef['spell']; additionalCost?: CardDef['additionalCost'] } {
  if (adventure && d.adventure) return { types: d.adventure.types, cost: d.adventure.cost, spell: d.adventure.spell, additionalCost: d.adventure.additionalCost };
  return { types: d.types, cost: d.cost, spell: d.spell, additionalCost: d.additionalCost };
}

/** Flashback or mayhem cost if this graveyard card may be cast right now. */
export function graveyardCost(s: GameState, o: GameObject): string | undefined {
  const d = getDef(o.def);
  if (d.flashback) return d.flashback;
  if (d.mayhem && s.turnFlags[`discarded:${o.id}`]) return d.mayhem;
  const esc = escaping(s, o);
  if (esc) return esc.cost;
  // Yawgmoth's Will: "Until end of turn, you may play lands and cast spells from your graveyard" (their normal costs).
  if (s.turnFlags[`yawgWill:${o.owner}`]) return d.cost ?? '';
  return undefined;
}

/** The permanent letting p play this card from the top of their library (Bolas's Citadel), if any. */
export function libraryTopPermit(s: GameState, p: PlayerId, o: GameObject): ObjId | undefined {
  if (o.zone !== 'library' || o.owner !== p || s.players[p].library[0] !== o.id) return undefined;
  return s.battlefield.find((id) => { const x = s.objects[id]; return x.controller === p && !!getDef(x.def).playsFromLibraryTop && !lostAbilities(s, x); });
}

/** The permanent letting p play this card from their graveyard (Lurrus, Icetill Explorer), if any. */
export function graveyardPermit(s: GameState, p: PlayerId, o: GameObject): ObjId | undefined {
  if (o.owner !== p) return undefined;
  return s.battlefield.find((id) => {
    const x = s.objects[id];
    const perm = x.controller === p ? getDef(x.def).graveyardPermission : undefined;
    return !!perm && (!perm.oncePerTurn || !s.turnFlags[`gyPermit:${id}`]) && (!perm.yourTurnOnly || s.active === p) && perm.allows(s, x, o) && !lostAbilities(s, x);
  });
}
/** Use up a graveyard permission (once each turn ones); returns its mark for the permanent, if it has one. */
function useGraveyardPermit(s: GameState, p: PlayerId, o: GameObject): string | undefined {
  const id = graveyardPermit(s, p, o);
  if (id === undefined) return undefined;
  const perm = getDef(s.objects[id].def).graveyardPermission;
  if (perm?.oncePerTurn) s.turnFlags[`gyPermit:${id}`] = true;
  return perm?.mark;
}

/**
 * The possible attackers that must attack if able: goaded ones, ones whose card says so right now (mustAttack),
 * and ones told to this turn (memory.mustAttackTurn: Ursine Monstrosity).
 */
export function mustAttackers(s: GameState, options: ObjId[]): ObjId[] {
  return options.filter((id) => {
    const o = s.objects[id];
    if (Number(o.memory?.goadUntil) > s.turn || Number(o.memory?.mustAttackTurn) === s.turn) return true;
    const f = getDef(o.def).mustAttack;
    return !!f && !lostAbilities(s, o) && f(s, o);
  });
}

/** "Whenever you tap a creature/Forest for mana, add an additional {G}" (Badgermole Cub, Nissa): a triggered mana ability, done at once. */
function extraManaOnTap(s: GameState, tapped: GameObject, p: PlayerId): void {
  for (const id of s.battlefield) {
    const x = s.objects[id], f = getDef(x.def).extraManaOnTap;
    if (!f || x.controller !== p || lostAbilities(s, x)) continue;
    const k = f(s, x, tapped);
    if (k) s.players[p].manaPool[k] += 1;
  }
}

/** Did p attack with a Rogue this turn? (Robber of the Rich) */
function attackedWithRogue(s: GameState, p: PlayerId): boolean {
  return s.turnLog.some((e) => e.kind === 'attacks' && e.controller === p && !!s.objects[e.attacker] && chars(s, s.objects[e.attacker]).subtypes.includes('Rogue'));
}

/** It becomes day or night: daybound permanents turn to their nightbound faces at night, and back by day. */
export function setDayNight(s: GameState, to: 'day' | 'night'): void {
  if (s.dayNight === to) return;
  s.dayNight = to;
  log(s, `It becomes ${to}`);
  for (const id of [...s.battlefield]) {
    const d = getDef(s.objects[id].def);
    if ((to === 'night' && d.daybound) || (to === 'day' && d.nightbound)) transform(s, id);
  }
}

/** Channel: "Until end of turn, any time you could activate a mana ability, you may pay 1 life. If you do, add {C}." */
function channelMana(s: GameState, p: PlayerId): string | undefined {
  if (!s.turnFlags[`channel:${p}`]) return "Channel isn't active";
  if (s.players[p].life < 1) return "you don't have the life to pay";
  loseLife(s, p, 1);
  s.players[p].manaPool.C += 1;
  log(s, `${s.players[p].name} pays 1 life for {C} (Channel)`);
  return undefined;
}

/** Retrace's additional cost: discard a land card. */
export const RETRACE_DISCARD: SacrificeSpec = { count: 1, zone: 'hand', prompt: 'Retrace: discard a land card', filter: (_s, o) => getDef(o.def).types.includes('Land') };

/** Does a permanent p controls, or one of p's emblems, give this card in p's graveyard retrace? */
export function retraceOf(s: GameState, p: PlayerId, o: GameObject): boolean {
  if (o.zone !== 'graveyard' || o.owner !== p || getDef(o.def).types.includes('Land') || !getDef(o.def).cost) return false;
  if (s.battlefield.some((id) => { const x = s.objects[id]; const g = getDef(x.def).grantsRetrace; return !!g && x.controller === p && !lostAbilities(s, x) && g(s, x, o); })) return true;
  return (s.players[p].emblems ?? []).some((em) => getDef(em.def).grantsRetrace?.(s, emblemObject(p, em), o));
}

/** Is casting this graveyard card a retrace (retrace applies and no other way to cast it from there does)? */
export function retracing(s: GameState, p: PlayerId, o: GameObject): boolean {
  return o.zone === 'graveyard' && !s.mayPlay.some((m) => m.id === o.id && m.player === p && m.untilTurn >= s.turn)
    && graveyardCost(s, o) === undefined && graveyardPermit(s, p, o) === undefined && retraceOf(s, p, o);
}

/** A card's escape ability: its own, or one granted to nonland cards in your graveyard (Underworld Breach). */
export function escapeOf(s: GameState, o: GameObject): { cost: string; exile: number } | undefined {
  const d = getDef(o.def);
  if (d.escape) return d.escape;
  if (d.types.includes('Land') || !d.cost) return undefined;
  const granted = s.battlefield.some((id) => { const x = s.objects[id]; return x.controller === o.owner && getDef(x.def).grantsEscape && !lostAbilities(s, x); });
  return granted ? { cost: d.cost, exile: 3 } : undefined;
}

/** The escape a graveyard card would be cast with: it has escape, enough other cards to exile, and no flashback or mayhem instead. */
export function escaping(s: GameState, o: GameObject): { cost: string; exile: number } | undefined {
  const d = getDef(o.def);
  if (o.zone !== 'graveyard' || d.flashback || (d.mayhem && s.turnFlags[`discarded:${o.id}`])) return undefined;
  const esc = escapeOf(s, o);
  return esc && s.players[o.owner].graveyard.length - 1 >= esc.exile ? esc : undefined;
}

function castCost(s: GameState, p: PlayerId, d: CardDef, a: Extract<Action, { type: 'cast' }>, targets: Target[][], noDelve = false): ManaCost {
  const o = s.objects[a.card];
  const permitted = !!o && o.zone === 'graveyard' && s.mayPlay.some((m) => m.id === o.id && m.player === p);
  const instead = o?.zone === 'exile' ? s.mayPlay.find((m) => m.id === o.id && m.player === p)?.costInstead : undefined; // airbend
  const base = instead !== undefined ? instead : o?.zone === 'library' ? '' // Bolas's Citadel: life instead of the mana cost
    : a.adventure ? d.adventure?.cost
    : o?.zone === 'graveyard' && !permitted ? graveyardCost(s, o) ?? (graveyardPermit(s, p, o) !== undefined || retraceOf(s, p, o) ? d.cost : undefined)
    : a.alt ? d.altCosts?.find((x) => x.name === a.alt)?.cost
    : d.cost;
  const free = o?.zone === 'exile' && s.mayPlay.some((m) => m.id === o.id && m.player === p && m.free);
  let cost = parseCost(free ? '' : base);
  for (const part of a.splices ?? []) {
    const card = s.objects[part.card];
    if (card) cost = addCosts(cost, parseCost(getDef(card.def).splice));
  }
  // "Mana of any type can be spent to cast it": its colored symbols act as generic.
  if (o && s.mayPlay.some((m) => m.id === o.id && m.player === p && m.anyType)) {
    const colored = Object.values(cost.colored).reduce((a2, b2) => a2 + b2, 0) + (cost.hybrid?.length ?? 0);
    cost = { generic: cost.generic + colored, colored: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }, hybrid: [] };
  }
  // Phyrexian symbols paid with 2 life each instead of mana.
  for (const k of (cost.phyrexian ?? []).slice(0, a.phyrexian ?? 0)) cost.colored[k] = Math.max(0, cost.colored[k] - 1);
  if (a.x) cost.generic += a.x * xCount(base);
  if (a.kicked && d.kicker) for (let i = 0; i < a.kicked; i++) cost = addCosts(cost, parseCost(d.kicker.cost));
  cost.generic = Math.max(0, cost.generic - spellReduction(s, p, d, targets, o?.zone ?? 'hand'));
  // Emerge: "reduced by that creature's/artifact's mana value".
  const emerge = a.alt ? d.altCosts?.find((x) => x.name === a.alt) : undefined;
  const sacrificed = a.sacrifice?.[0] !== undefined ? s.objects[a.sacrifice[0]] : undefined;
  if (emerge?.reduceBySacrifice && sacrificed) cost.generic = Math.max(0, cost.generic - chars(s, sacrificed).manaValue);
  const permitCost = o && o.zone === 'exile' ? s.mayPlay.find((m) => m.id === o.id && m.player === p)?.extraCost : undefined;
  if (permitCost) cost.generic += permitCost; // Elite Spellbinder
  // Delve: each card exiled from your graveyard pays {1} (as many as help; the oldest cards go first).
  if (d.delve && !noDelve) cost.generic -= Math.min(cost.generic, s.players[p].graveyard.filter((id) => id !== a.card).length);
  return cost;
}

/** The mana an action would cost right now (after reductions), or null if it costs none / isn't valid. */
export function manaCostOf(s: GameState, p: PlayerId, a: Action): ManaCost | null {
  if (a.type === 'cast') {
    const o = s.objects[a.card];
    if (!o) return null;
    const d = getDef(o.def);
    const sp = spellFace(d, !!a.adventure).spell;
    const specs = (sp?.modes ? sp.modes[a.mode ?? 0]?.targets : sp?.targets) ?? [];
    return castCost(s, p, d, a, a.targets ?? specs.map(() => []));
  }
  if (a.type === 'turnFaceUp') return s.objects[a.card] ? parseCost(getDef(s.objects[a.card].def).cost) : null;
  if (a.type === 'activate') {
    const o = s.objects[a.source];
    const ab = o && activatedOf(s, o)[a.ability]?.ab;
    return ab?.cost.mana || ab?.costFor ? abilityCost(s, ab, a.targets ?? [], o) : null;
  }
  return null;
}

/** An activated ability's mana cost, after reductions (an equip ability targeting a creature that discounts it). */
function abilityCost(s: GameState, ab: ActivatedDef, targets: Target[][], self?: GameObject): ManaCost {
  const cost = parseCost(ab.costFor && self ? ab.costFor(s, targets, self) : ab.cost.mana);
  // Kíli: with an enduring story, the first equip ability you activate each turn may cost {0}.
  if (ab.isEquip && self && !s.turnFlags[`equipped:${self.controller}`] && s.players[self.controller].enduringStory
    && s.battlefield.some((id) => s.objects[id].controller === self.controller && getDef(s.objects[id].def).freeFirstEquip && !lostAbilities(s, s.objects[id]))) return parseCost('');
  if (ab.costReduction && self) cost.generic = Math.max(0, cost.generic - ab.costReduction(s, self));
  if (self) for (const id of s.battlefield) {
    const x = s.objects[id], f = getDef(x.def).abilityDiscount;
    if (!f || lostAbilities(s, x)) continue;
    const total = cost.generic + Object.values(cost.colored).reduce((a, b) => a + b, 0) + (cost.hybrid?.length ?? 0);
    const v = f(s, x, self, ab);
    if (v < 0) cost.generic -= v; // a tax (Anointed Peacekeeper)
    else cost.generic -= Math.max(0, Math.min(v, cost.generic, total - 1)); // a discount: not below one mana
  }
  if (ab.isEquip) {
    const t = targets[0]?.[0];
    const disc = t?.kind === 'object' && s.objects[t.id] ? getDef(s.objects[t.id].def).equipDiscount ?? 0 : 0;
    cost.generic = Math.max(0, cost.generic - disc);
  }
  return cost;
}

/** Which restricted mana may be spent to cast this spell. */
const castMayUse = (d: CardDef, adventure: boolean) => (r: ManaRestriction): boolean => {
  const { types } = spellFace(d, adventure);
  return r === 'improvise' ? !!d.improvise && !adventure : r === 'artifact' || r === 'powerstone' ? types.includes('Artifact') : r === 'creature' ? types.includes('Creature')
    : r === 'legendary' ? !!d.supertypes?.includes('Legendary') : r === 'elf' && !!d.subtypes?.includes('Elf');
};
/** Which restricted mana may be spent on a cost that's neither a spell nor an ability. */
const anyCostMayUse = (r: ManaRestriction): boolean => r === 'powerstone';
/** Which restricted mana may be spent to activate this ability. */
const abilityMayUse = (s: GameState, o: GameObject, ab: ActivatedDef) => (r: ManaRestriction): boolean =>
  anyCostMayUse(r) || (r === 'elf' && chars(s, o).subtypes.includes('Elf')) || (r === 'waterbend' && !!ab.waterbend);

/** The floating mana p may spend on this action: all of it but restricted mana meant for something else (Mishra's Workshop). */
export function spendablePool(s: GameState, p: PlayerId, a: Action): Record<ManaType, number> {
  const pool = { ...s.players[p].manaPool };
  let may: (r: ManaRestriction) => boolean = anyCostMayUse;
  if (a.type === 'cast' && s.objects[a.card]) {
    const d = getDef(s.objects[a.card].def);
    may = castMayUse(a.back && d.modalBack ? getDef(d.modalBack) : d, !!a.adventure);
  } else if (a.type === 'activate' && s.objects[a.source]) {
    const o = s.objects[a.source], ab = activatedOf(s, o)[a.ability]?.ab;
    if (ab) may = abilityMayUse(s, o, ab);
  }
  for (const r of s.players[p].restricted ?? []) if (r.only !== 'haste' && !may(r.only)) pool[r.k] = Math.max(0, pool[r.k] - r.n);
  return pool;
}

/**
 * Pay a cost from p's pool (exactly the chosen floating mana, if the player picked it). Restricted mana that this payment doesn't qualify for (`ok`) is held back;
 * restricted mana it does qualify for is used first.
 */
function payWith(s: GameState, p: PlayerId, cost: ManaCost, pay: ManaPay | undefined, restrictionOk: (r: ManaRestriction) => boolean = anyCostMayUse): string | undefined {
  // 'haste' mana (Arena of Glory) is spendable on anything: it's a rider, not a restriction.
  const ok = (r: ManaRestriction) => r === 'haste' || restrictionOk(r);
  const pl = s.players[p];
  const held: Record<ManaType, number> = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  for (const r of pl.restricted ?? []) if (!ok(r.only)) held[r.k] += r.n;
  for (const k of Object.keys(held) as ManaType[]) pl.manaPool[k] -= held[k];
  const before = { ...pl.manaPool };
  const err = payWithPool(s, p, cost, pay, ok);
  const spent = Object.fromEntries((Object.keys(held) as ManaType[]).map((k) => [k, before[k] - pl.manaPool[k]])) as Record<ManaType, number>;
  for (const k of Object.keys(held) as ManaType[]) pl.manaPool[k] += held[k];
  if (pl.restricted?.length) {
    // Mana that's only good for things like this goes first, leaving the mana that's good for anything.
    for (const r of pl.restricted) if (r.only !== 'haste' && ok(r.only) && spent[r.k] > 0) {
      const take = Math.min(r.n, spent[r.k]);
      r.n -= take;
      spent[r.k] -= take;
    }
    // Any other restricted mana no longer in the pool was spent too.
    for (const k of Object.keys(held) as ManaType[]) {
      let excess = pl.restricted.filter((r) => r.k === k).reduce((n, r) => n + r.n, 0) - pl.manaPool[k];
      for (const r of [...pl.restricted.filter((x) => x.k === k && ok(x.only)), ...pl.restricted.filter((x) => x.k === k && !ok(x.only))]) {
        if (excess <= 0) break;
        const take = Math.min(r.n, excess);
        r.n -= take;
        excess -= take;
      }
    }
    pl.restricted = pl.restricted.filter((r) => r.n > 0);
  }
  return err;
}

function payWithPool(s: GameState, p: PlayerId, cost: ManaCost, pay: ManaPay | undefined, ok: (r: ManaRestriction) => boolean): string | undefined {
  if (!pay) return payMana(s, p, cost, ok) ? undefined : "can't pay the mana cost";
  const pool = s.players[p].manaPool;
  const use = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, ...pay } as Record<ManaType, number>;
  for (const k of Object.keys(use) as ManaType[]) {
    if (!Number.isInteger(use[k]) || use[k] < 0) return 'bad mana choice';
    if (use[k] > pool[k]) return "that mana isn't in your pool";
  }
  const left = payFrom(use, cost);
  if (!left || Object.values(left).some((n) => n > 0)) return "that mana doesn't pay the cost exactly";
  const before = { ...pool };
  for (const k of Object.keys(use) as ManaType[]) pool[k] -= use[k];
  recordManaSpent(s, p, before, pool);
  return;
}

/** Pay a cost, tapping permanents for the mana when payment is automatic. `ok`: which restricted mana may be used for it. */
export function payMana(s: GameState, p: PlayerId, cost: ManaCost, ok: (r: ManaRestriction) => boolean = anyCostMayUse): boolean {
  if (payFree(s, p, cost, ok)) return true;
  // Bots (and their simulations) also sacrifice Treasures and the like when free mana falls short;
  // people do that themselves.
  if (s.autoPay === false && !s.autoPayFor?.includes(p)) return false;
  if (!s.simulated && !s.autoPayFor?.includes(p)) return false;
  return payWithSacrifices(s, p, cost, ok);
}

/** Mana abilities that cost tapping and sacrificing the source and nothing else (Treasures, Gold). */
function sacrificeManaSources(s: GameState, p: PlayerId): { id: ObjId; ability: number; produce: ManaType[] }[] {
  const out: { id: ObjId; ability: number; produce: ManaType[] }[] = [];
  for (const id of s.battlefield) {
    const o = s.objects[id];
    if (o.controller !== p || o.tapped || chars(s, o).noAbilities) continue;
    if (isCreature(s, o) && summoningSick(s, o) && !hasKw(s, o, 'haste')) continue;
    activatedOf(s, o).forEach(({ ab }, ability) => {
      const c = ab.cost;
      if (!ab.mana || ab.mana.restrict || ab.mana.fixed || ab.mana.pair || ab.mana.after || !c.sacrificeSelf || c.mana || c.sacrifice || c.payLife || c.discard || c.exile || c.removeCounter || c.addCounter || c.tapPower || c.tapOther || ab.costFor) return;
      if (out.some((x) => x.id === id)) return;
      out.push({ id, ability, produce: ab.mana.produce === 'any' ? ['W', 'U', 'B', 'R', 'G'] : ab.mana.produce });
    });
  }
  return out;
}

/** Pay with free sources plus as few sacrificed mana sources as will do. */
function payWithSacrifices(s: GameState, p: PlayerId, cost: ManaCost, ok: (r: ManaRestriction) => boolean): boolean {
  const sources = sacrificeManaSources(s, p);
  if (!sources.length) return false;
  const needed = (Object.keys(cost.colored) as ManaType[]).filter((k) => cost.colored[k] > 0 || cost.hybrid?.some((symbol) => symbol.includes(k)));
  let tries = 0;
  for (let k = 1; k <= Math.min(sources.length, totalCost(cost)); k++) {
    const use = sources.slice(0, k);
    const colorsOf = (src: (typeof use)[number]) => [...new Set([...src.produce.filter((m) => needed.includes(m)), src.produce[0]])];
    const pick: ManaType[] = [];
    const attempt = (i: number): boolean => {
      if (++tries > 2000) return false;
      if (i === use.length) {
        const trial = clone(s);
        for (let j = 0; j < use.length; j++) if (activate(trial, p, { type: 'activate', source: use[j].id, ability: use[j].ability, color: pick[j] })) return false;
        if (!payFree(trial, p, cost, ok)) return false;
        replaceState(s, trial);
        return true;
      }
      for (const m of colorsOf(use[i])) { pick.push(m); if (attempt(i + 1)) return true; pick.pop(); }
      return false;
    };
    if (attempt(0)) return true;
  }
  return false;
}

/** Pay from the pool, tapping free mana sources (no other cost) for the rest. */
function payFree(s: GameState, p: PlayerId, cost: ManaCost, ok: (r: ManaRestriction) => boolean): boolean {
  const pl = s.players[p];
  const direct = payFrom(pl.manaPool, cost);
  if (direct) {
    recordManaSpent(s, p, pl.manaPool, direct);
    pl.manaPool = direct;
    return true;
  }
  if (s.autoPay === false && !s.autoPayFor?.includes(p)) return false;
  const sources = freeManaSources(s, p).filter((m) => !m.ab.mana!.restrict || m.ab.mana!.restrict === 'haste' || ok(m.ab.mana!.restrict));
  const neededColors = (Object.keys(cost.colored) as ManaType[]).filter((k) => cost.colored[k] > 0 || cost.hybrid?.some((symbol) => symbol.includes(k)));
  const choicesFor = (src: ManaSource): ManaType[] => {
    const useful = src.produce.filter((m) => neededColors.includes(m));
    const any = src.produce[0];
    return [...new Set([...useful, any])];
  };
  const need = totalCost(cost);
  let nodes = 0;
  const chosen: { id: ObjId; m: ManaType; amount: number; ab: ActivatedDef }[] = [];

  const search = (start: number, k: number): Record<ManaType, number> | null => {
    if (++nodes > 50000) return null;
    if (chosen.length === k) {
      const mana = { ...pl.manaPool };
      for (const c of chosen) mana[c.m] += c.amount;
      return payFrom(mana, cost);
    }
    for (let i = start; i < sources.length; i++) {
      for (const m of choicesFor(sources[i])) {
        chosen.push({ id: sources[i].id, m, amount: sources[i].amount, ab: sources[i].ab });
        const r = search(i + 1, k);
        if (r) return r;
        chosen.pop();
      }
    }
    return null;
  };

  // k sources make at most the k biggest amounts: skip the k that can't reach the total (a {15} cost
  // would otherwise spend the search budget on every smaller set of lands first).
  const biggest = sources.map((x) => x.amount).sort((x, y) => y - x);
  const reach = (k: number) => biggest.slice(0, k).reduce((x, y) => x + y, 0) + Object.values(pl.manaPool).reduce((x, y) => x + y, 0);
  for (let k = 1; k <= Math.min(need, sources.length); k++) {
    if (reach(k) < need) continue;
    const left = search(0, k);
    if (left) {
      for (const c of chosen) tap(s, c.id);
      const available = { ...pl.manaPool };
      for (const c of chosen) available[c.m] += c.amount;
      recordManaSpent(s, p, available, left);
      pl.manaPool = left;
      // What using each of them does besides: its restriction, its counter, its damage (Workshop, Gemstone Mine, Ancient Tomb).
      for (const { id, m, amount, ab } of chosen) {
        const o = s.objects[id];
        if (ab.mana!.restrict) pl.restricted = [...(pl.restricted ?? []), { only: ab.mana!.restrict, k: m, n: amount }];
        if (ab.cost.removeCounter) o.counters[ab.cost.removeCounter.counter] -= ab.cost.removeCounter.count;
        ab.mana!.after?.(s, o, p);
      }
      return true;
    }
  }
  return false;
}

/** Resolution-time payment may use mana abilities, including Treasures and costly sources. */
export function payDuringResolution(c: Ctx, cost: ManaCost): boolean {
  const s = c.s, p = c.controller;
  for (;;) {
    const trial = clone(s); trial.autoPay = true;
    if (!payWith(trial, p, cost, undefined)) {
      const autoPay = s.autoPay; replaceState(s, trial); s.autoPay = autoPay; return true;
    }
    const actions: Extract<Action, { type: 'activate' }>[] = [];
    const labels: string[] = [];
    for (const id of s.battlefield) {
      const o = s.objects[id]; if (o.controller !== p) continue;
      activatedOf(s, o).forEach(({ ab }, ability) => {
        if (!ab.mana || (ab.mana.restrict && !anyCostMayUse(ab.mana.restrict))) return;
        const colors = ab.mana.fixed ? [undefined] : manaColorsOf(s, ab, o);
        const sac = ab.cost?.sacrifice;
        const sacrifices: ObjId[][] = sac ? s.battlefield.filter(x => s.objects[x].controller === p && (!sac.another || x !== id) && sac.filter(s, obj(s, x), id)).map(x => [x]) : [[]];
        for (const color of colors) for (const color2 of ab.mana.pair ? colors : [undefined]) for (const sacrifice of sacrifices) {
          const action: Extract<Action, { type: 'activate' }> = { type: 'activate', source: id, ability, color, color2, sacrifice };
          const test = clone(s); test.autoPay = true;
          let valid = false;
          try { valid = withEntryChoices(test, <T>(player: PlayerId, question: Question): T => { throw new NeedAnswer(player, question); }, () => !activate(test, p, action)); }
          catch (e) { if (!(e instanceof NeedAnswer)) throw e; valid = true; }
          if (valid) { actions.push(action); labels.push(`${getDef(o.def).name}: ${ab.text}${color ? ` (${color}${color2 ?? ''})` : ''}${sacrifice.length ? ` — sacrifice ${nameOf(s, sacrifice[0])}` : ''}`); }
        }
      });
    }
    if (!actions.length) return false;
    const choice = c.ask<number>(p, { kind: 'option', prompt: 'Activate a mana ability to pay the cost', options: ['Do not pay', ...labels] });
    if (choice === 0) return false;
    const autoPay = s.autoPay; s.autoPay = true;
    try { const error = activate(s, p, actions[choice - 1]); if (error) throw new Error(error); }
    finally { s.autoPay = autoPay; }
  }
}

// ---------------------------------------------------------------------------
// Combat

/** How much mana a mana ability makes (some depend on the permanent, e.g. charge counters). */
export function manaAmount(s: GameState, ab: ActivatedDef, o: GameObject): number {
  const a = ab.mana?.amount ?? 1;
  return typeof a === 'function' ? a(s, o) : a;
}

export function possibleAttackers(s: GameState): ObjId[] {
  return s.battlefield.filter((id) => {
    const o = s.objects[id];
    if (o.controller !== s.active || o.tapped || !isCreature(s, o)) return false;
    const c = chars(s, o);
    if (c.keywords.has('defender') || c.cantAttack) return false;
    return !summoningSick(s, o) || c.keywords.has('haste');
  });
}

export function possibleBlockers(s: GameState): ObjId[] {
  const d = opponent(s.active);
  return s.battlefield.filter((id) => {
    const o = s.objects[id];
    return o.controller === d && !o.tapped && isCreature(s, o) && !chars(s, o).cantBlock;
  });
}

function declareAttackers(s: GameState, ids: ObjId[], options: ObjId[], ask?: Ask, at?: Record<ObjId, ObjId>): string | undefined {
  if (new Set(ids).size !== ids.length) return 'duplicate attacker';
  for (const id of ids) if (!options.includes(id)) return `${nameOf(s, id)} can't attack`;
  // Attacking a planeswalker: it must be one the defending player controls (CR 506.1, 508.1b).
  const attackAt: Record<ObjId, ObjId> = {};
  for (const [k, pw] of Object.entries(at ?? {})) {
    const id = Number(k);
    if (!ids.includes(id)) return 'only attackers can attack a planeswalker';
    if (!isAttackablePlaneswalker(s, pw)) return "that isn't a planeswalker you can attack";
    attackAt[id] = pw;
  }
  // Goad (Fell Beast's Shriek) and "attacks each combat if able".
  for (const id of mustAttackers(s, options)) if (!ids.includes(id)) return `${nameOf(s, id)} must attack this combat if able`;
  // Dáin, Lord of the Iron Hills: with an enduring story, attacking him costs {1} per creature (tapped for you).
  const defender = opponent(s.active);
  if (ids.length && s.players[defender].enduringStory && s.battlefield.some((x) => s.objects[x].controller === defender && getDef(s.objects[x].def).attackTax && !lostAbilities(s, s.objects[x]))) {
    const was = s.autoPay;
    s.autoPay = true;
    const paid = payMana(s, s.active, parseCost(`{${ids.length}}`));
    s.autoPay = was;
    if (!paid) return `Dáin: attacking costs {1} for each creature ({${ids.length}}), and you can't pay it`;
    log(s, `${s.players[s.active].name} pays {${ids.length}} to attack (Dáin)`);
  }
  s.pending = null;
  s.combat!.attackers = [...ids];
  if (Object.keys(attackAt).length) s.combat!.at = attackAt; else delete s.combat!.at;
  for (const id of ids) {
    const o = obj(s, id);
    if (!hasKw(s, o, 'vigilance')) { o.tapped = true; emit(s, { kind: 'tapped', id }); }
  }
  if (ask) for (const id of ids) {
    const o = obj(s, id), d = getDef(o.def);
    if (lostAbilities(s, o)) continue;
    if (d.exertOnAttack && ask<boolean>(o.controller, { kind: 'yesno', prompt: `Exert ${d.name}?` })) {
      o.memory = { ...(o.memory ?? {}), skipUntapPlayer: o.controller };
      emit(s, { kind: 'exert', source: snapshot(s, o), controller: o.controller });
    }
    if (d.enlist) {
      const options = s.battlefield.filter(x => { const candidate = obj(s, x); return !ids.includes(x) && candidate.controller === o.controller && !candidate.tapped && isCreature(s, candidate) && (!summoningSick(s, candidate) || hasKw(s, candidate, 'haste')); });
      const [chosen] = ask<ObjId[]>(o.controller, { kind: 'objects', prompt: 'Enlist: you may tap a nonattacking creature', options, min: 0, max: Math.min(1, options.length) });
      if (chosen !== undefined) {
        tap(s, chosen);
        s.triggerQueue.push({ def: o.def, ability: -1, controller: o.controller, sourceId: id, source: snapshot(s, o), event: { kind: 'attacks', attacker: id, controller: o.controller }, special: { name: 'enlistPower', data: { creature: chosen, power: chars(s, obj(s, chosen)).power } } });
      }
    }
  }
  if (ids.length) {
    const toPlayer = ids.filter((i) => attackAt[i] === undefined);
    const parts = [
      ...(toPlayer.length ? [`${toPlayer.map((i) => nameOf(s, i)).join(', ')}`] : []),
      ...[...new Set(Object.values(attackAt))].map((pw) => `${ids.filter((i) => attackAt[i] === pw).map((i) => nameOf(s, i)).join(', ')} at ${nameOf(s, pw)}`),
    ];
    log(s, `${s.players[s.active].name} attacks with ${parts.join('; ')}`);
  }
  for (const id of ids) emit(s, { kind: 'attacks', attacker: id, controller: s.active, ...(attackAt[id] !== undefined ? { at: attackAt[id] } : {}) });
  if (ids.length) {
    const totalPower = ids.reduce((n, id) => n + chars(s, obj(s, id)).power, 0);
    emit(s, { kind: 'attackersDeclared', controller: s.active, attackers: [...ids], totalPower, attackerSnapshots: ids.map(id => snapshot(s, obj(s, id))) });
  }
  return;
}

/** A planeswalker the active player's creatures may attack: one the defending player controls. */
export function isAttackablePlaneswalker(s: GameState, id: ObjId): boolean {
  const o = s.objects[id];
  return !!o && o.zone === 'battlefield' && o.controller === opponent(s.active) && chars(s, o).types.includes('Planeswalker');
}

/**
 * What an attacker deals its combat damage to when unblocked (or past its blockers with trample): the planeswalker
 * it attacks, or the defending player. Null if it attacked a planeswalker that has since left (CR 506.4c).
 */
export function attackedTarget(s: GameState, attacker: ObjId): Target | null {
  const pw = s.combat?.at?.[attacker];
  if (pw === undefined) return { kind: 'player', id: opponent(s.active) };
  const o = s.objects[pw];
  return o && o.zone === 'battlefield' && chars(s, o).types.includes('Planeswalker') ? { kind: 'object', id: pw } : null;
}

export function canBlock(s: GameState, blocker: GameObject, attacker: GameObject): boolean {
  const a = chars(s, attacker);
  const b = chars(s, blocker);
  if (a.protectionFrom.includes(blocker.controller)) return false;
  if ((a.protectionFromColors.length || a.protectionFromTypes.length) && protectedFrom(s, attacker, blocker.controller, b.colors, { types: b.types, spell: false })) return false;
  if (a.cantBeBlocked || a.keywords.has('unblockable' as never)) return false;
  if (a.keywords.has('shadow') !== b.keywords.has('shadow')) return false; // shadow blocks and is blocked only by shadow
  if (s.turnFlags.groundCantBlock && !b.keywords.has('flying')) return false; // Fire of Orthanc
  const br = getDef(attacker.def).blockRestriction;
  if (br && !lostAbilities(s, attacker) && !br(s, attacker, blocker)) return false;
  const bo = getDef(blocker.def).blocksOnly;
  if (bo && !lostAbilities(s, blocker) && !bo(s, blocker, attacker)) return false;
  if (a.keywords.has('flying') && !b.keywords.has('flying') && !b.keywords.has('reach')) return false;
  // Shadow (a shadow counter, from Minas Morgul): blocks and is blocked only by creatures with shadow.
  if (((attacker.counters.shadow ?? 0) > 0) !== ((blocker.counters.shadow ?? 0) > 0)) return false;
  return true;
}

function declareBlockers(s: GameState, blocks: { blocker: ObjId; attacker: ObjId }[], options: ObjId[]): string | undefined {
  const c = s.combat!;
  const seen = new Set<ObjId>();
  for (const b of blocks) {
    if (!options.includes(b.blocker)) return `${nameOf(s, b.blocker)} can't block`;
    if (seen.has(b.blocker)) return `${nameOf(s, b.blocker)} can only block one creature`;
    seen.add(b.blocker);
    if (!c.attackers.includes(b.attacker)) return 'that creature is not attacking';
    if (!canBlock(s, obj(s, b.blocker), obj(s, b.attacker))) return `${nameOf(s, b.blocker)} can't block ${nameOf(s, b.attacker)}`;
  }
  for (const a of c.attackers) {
    const n = blocks.filter((b) => b.attacker === a).length;
    if (n === 1 && hasKw(s, obj(s, a), 'menace')) return `${nameOf(s, a)} has menace: block it with two or more creatures`;
    if (n > 1 && Object.values(obj(s, a).counters).some((x) => x > 0) && s.battlefield.some((id) => s.objects[id].controller === obj(s, a).controller && getDef(s.objects[id].def).limitsBlockersOfCountered && !lostAbilities(s, s.objects[id]))) return `${nameOf(s, a)} can't be blocked by more than one creature`;
    const min = getDef(obj(s, a).def).minBlockers;
    if (n > 0 && min && n < min && !lostAbilities(s, obj(s, a))) return `${nameOf(s, a)} can't be blocked except by ${min} or more creatures`;
  }
  s.pending = null;
  c.blocks = [...blocks];
  c.blocked = [...new Set(blocks.map((b) => b.attacker))];
  for (const b of blocks) log(s, `${nameOf(s, b.blocker)} blocks ${nameOf(s, b.attacker)}`);
  for (const atk of c.blocked) emit(s, { kind: 'blocked', attacker: atk, blockers: blocks.filter((b) => b.attacker === atk).map((b) => b.blocker) });
  emit(s, { kind: 'step', step: 'declareBlockers', active: s.active });
  return;
}

function anyFirstStrike(s: GameState): boolean {
  const c = s.combat;
  if (!c) return false;
  const ids = [...c.attackers, ...c.blocks.map((b) => b.blocker)];
  return ids.some((id) => exists(s, id, 'battlefield') && (hasKw(s, obj(s, id), 'first strike') || hasKw(s, obj(s, id), 'double strike')));
}

function combatDamageTask(s: GameState, ask: Ask): void {
  combatDamage(s, s.step === 'firstStrikeDamage', ask);
  givePriority(s);
}

function combatDamage(s: GameState, firstStrikeStep: boolean, ask: Ask): void {
  const c = s.combat!;
  const defender = opponent(s.active);
  const dealsNow = (id: ObjId): boolean => {
    const o = obj(s, id);
    const fs = hasKw(s, o, 'first strike');
    const ds = hasKw(s, o, 'double strike');
    if (firstStrikeStep) return fs || ds;
    return !c.dealtFirstStrike.includes(id) || ds;
  };
  const assignments: { source: ObjId; target: Target; amount: number }[] = [];

  for (const a of c.attackers) {
    if (!exists(s, a, 'battlefield') || !dealsNow(a)) continue;
    const ao = obj(s, a);
    const ac = chars(s, ao);
    let power = Number(ao.memory?.damageByToughness) === s.turn ? ac.toughness : ac.power; // Bill the Pony
    if (power <= 0) continue;
    const blockers = c.blocks.filter((b) => b.attacker === a && exists(s, b.blocker, 'battlefield')).map((b) => b.blocker);
    const attacked = attackedTarget(s, a); // the defending player, or the planeswalker it attacks
    if (!c.blocked.includes(a)) {
      if (attacked) assignments.push({ source: a, target: attacked, amount: power });
      continue;
    }
    const trample = ac.keywords.has('trample') && attacked !== null;
    if (!blockers.length) {
      if (trample) assignments.push({ source: a, target: attacked!, amount: power });
      continue;
    }
    const lethal = blockers.map((b) => {
      const bo = obj(s, b);
      return ac.keywords.has('deathtouch') ? 1 : Math.max(0, chars(s, bo).toughness - bo.damage);
    });
    const lethalTotal = lethal.reduce((x, y) => x + y, 0);
    const options: Target[] = blockers.map((id) => ({ kind: 'object', id }));
    if (trample) options.push(attacked!);
    let split: number[];
    if (blockers.length === 1 && !trample) split = [power];
    else if (blockers.length === 1 && trample && power <= lethalTotal) split = [power, 0];
    // One blocker and trample: lethal to the blocker, the rest to the player (no need to ask).
    else if (blockers.length === 1 && trample) split = [lethalTotal, power - lethalTotal];
    else if (!trample || power > lethalTotal || blockers.length > 1) {
      // The attacking player divides the damage as they like (trample: only past lethal to the player).
      split = ask<number[]>(s.active, {
        kind: 'divide', prompt: `Divide ${ac.name}'s ${power} damage${trample ? ` (trample: the rest can go to ${attacked!.kind === 'player' ? 'the player' : nameOf(s, attacked!.id)})` : ''}`,
        source: a, options, lethal: trample ? [...lethal, 0] : lethal, total: power, mustKillFirst: trample,
      });
    } else split = [power, 0];
    split.forEach((amt, i) => { if (amt > 0) assignments.push({ source: a, target: options[i], amount: amt }); });
    power = 0;
  }
  for (const b of c.blocks) {
    if (!exists(s, b.blocker, 'battlefield') || !exists(s, b.attacker, 'battlefield') || !dealsNow(b.blocker)) continue;
    const power = chars(s, obj(s, b.blocker)).power;
    if (power > 0) assignments.push({ source: b.blocker, target: { kind: 'object', id: b.attacker }, amount: power });
  }

  const snaps = new Map(assignments.map((x) => [x.source, snapshot(s, obj(s, x.source))]));
  for (const x of assignments) dealDamage(s, snaps.get(x.source)!, x.target, x.amount, true);
  if (firstStrikeStep) {
    c.firstStrikeDone = true;
    c.dealtFirstStrike = [...new Set(assignments.map((x) => x.source))];
  }
}

// ---------------------------------------------------------------------------
// State-based actions

function checkSBA(s: GameState, ask: Ask): boolean {
  // An effect that says a player wins the game (Jace, Wielder of Mysteries).
  const winners = s.players.filter((p) => s.turnFlags[`wins:${p.id}`]).map((p) => p.id);
  if (winners.length) {
    s.over = true;
    s.winner = winners.length === 2 ? null : winners[0];
    for (const w of winners) log(s, `${s.players[w].name} wins the game`);
    return true;
  }
  const losers = s.players.filter((p) => (p.life <= 0 || p.drewFromEmpty || (p.poison ?? 0) >= 10) && !s.turnFlags[`cantLose:${p.id}`]).map((p) => p.id);
  if (losers.length) {
    s.over = true;
    s.winner = losers.length === 2 ? null : opponent(losers[0]);
    for (const l of losers) log(s, `${s.players[l].name} loses the game`);
    return true;
  }
  let acted = false;
  const legends = new Map<string, ObjId[]>();
  const toGy = new Set<ObjId>();
  withCharsCacheUntilChanged(s, (changed) => {
  // Storied: an enduring story lasts the rest of the game once you control 3+ artifacts, legendaries and/or Sagas.
  for (const pl of s.players) {
    if (pl.enduringStory) continue;
    const mine = s.battlefield.map((id) => s.objects[id]).filter((o) => o.controller === pl.id);
    if (!mine.some((o) => getDef(o.def).storied && !chars(s, o).noAbilities)) continue;
    const count = mine.filter((o) => {
      const c = chars(s, o);
      return c.types.includes('Artifact') || c.supertypes.includes('Legendary') || c.subtypes.includes('Saga');
    }).length;
    if (count >= 3) {
      pl.enduringStory = true;
      changed();
      log(s, `${pl.name} has an enduring story`);
      acted = true;
    }
  }
  for (const id of s.battlefield) {
    const o = s.objects[id];
    const c = chars(s, o);
    // A planeswalker with no loyalty is put into its owner's graveyard (CR 704.5i).
    if (c.types.includes('Planeswalker') && !(o.counters.loyalty > 0)) toGy.add(id);
    if (c.types.includes('Creature')) {
      if (c.toughness <= 0) toGy.add(id);
      else if ((o.damage >= c.toughness || (o.deathtouchDamage && o.damage > 0)) && !c.keywords.has('indestructible')) toGy.add(id);
    }
    const plus = o.counters['+1/+1'] ?? 0;
    const minus = o.counters['-1/-1'] ?? 0;
    if (plus && minus) {
      const n = Math.min(plus, minus);
      o.counters['+1/+1'] = plus - n;
      o.counters['-1/-1'] = minus - n;
      changed();
      acted = true;
    }
    if (c.subtypes.includes('Aura') && (o.attachedTo === null || !exists(s, o.attachedTo, 'battlefield') || !canAttach(s, o, obj(s, o.attachedTo)))) {
      if (o.memory?.bestowed) { o.attachedTo = null; delete o.memory.bestowed; changed(); acted = true; } // bestow: it becomes a creature again
      else toGy.add(id);
    }
    if (c.subtypes.includes('Equipment') && o.attachedTo !== null) {
      const host = s.objects[o.attachedTo];
      if (!host || host.zone !== 'battlefield' || !isCreature(s, host) || !canAttach(s, o, host)) {
        o.attachedTo = null;
        changed();
        acted = true;
      }
    }
    const d = getDef(o.def);
    if (d.saga && (o.counters.lore ?? 0) >= sagaFinal(d)
      && !s.stack.some((it) => it.obj === id && it.abilityKind === 'triggered')
      && !s.triggerQueue.some((t) => t.sourceId === id)) toGy.add(id);
    if (c.supertypes.includes('Legendary')) {
      const k = `${o.controller}:${c.name}`;
      legends.set(k, [...(legends.get(k) ?? []), id]);
    }
  }
  });
  for (const ids of legends.values()) {
    if (ids.length < 2) continue;
    const options = [...ids].sort((a, b) => s.objects[b].timestamp - s.objects[a].timestamp);
    const [keep] = ask<ObjId[]>(s.objects[ids[0]].controller, { kind: 'objects', prompt: `Legend rule: choose one ${chars(s, s.objects[ids[0]]).name} to keep`, options, min: 1, max: 1 });
    for (const id of ids) if (id !== keep) toGy.add(id);
  }
  leavingTogether([...toGy].filter((id) => exists(s, id, 'battlefield')).map((id) => snapshot(s, s.objects[id])));
  try { for (const id of toGy) {
    if (!exists(s, id, 'battlefield')) continue;
    log(s, `${nameOf(s, id)} is put into the graveyard`);
    moveObject(s, id, 'graveyard');
    acted = true;
  }
  } finally { leavingTogether([]); }

  return acted;
}

export type { Decision };

/** Mana identity survives floating; spend Treasure mana first within each chosen color. */
function recordManaSpent(s: GameState, p: PlayerId, before: Record<ManaType, number>, after: Record<ManaType, number>): void {
  const pl = s.players[p];
  for (const k of Object.keys(before) as ManaType[]) if (before[k] > after[k] && !(pl.colorsSpent ?? '').includes(k)) pl.colorsSpent = (pl.colorsSpent ?? '') + k;
  if (!pl.treasurePool) return;
  for (const k of Object.keys(before) as ManaType[]) {
    const spent = Math.min(pl.treasurePool[k] ?? 0, Math.max(0, before[k] - after[k]));
    pl.treasurePool[k] = (pl.treasurePool[k] ?? 0) - spent;
    pl.treasureSpent = (pl.treasureSpent ?? 0) + spent;
  }
}
