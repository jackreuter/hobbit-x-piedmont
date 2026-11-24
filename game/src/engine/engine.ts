// The game loop: turn structure, priority, the stack, casting, combat and state-based actions.
// Public API: newGame(), apply(state, player, action). Both return new state objects.
import type { Ctx, TargetSpec } from './def';
import { dealDamage, discard, draw } from './effects';
import { emptyPool, parseCost, payFrom, totalCost, type ManaCost } from './mana';
import { getDef } from './registry';
import { randInt, shuffle } from './rng';
import {
  chars, createObject, emit, exists, hasKw, isCreature, log, moveObject, nameOf, newPlayer, obj, opponent,
  snapshot, summoningSick,
} from './state';
import type {
  Decision, GameObject, GameState, ManaType, ObjId, PlayerId, Question, StackItem, Step, Target, Task,
} from './types';

export type Action =
  | { type: 'pass' }
  | { type: 'playLand'; card: ObjId }
  | { type: 'cast'; card: ObjId; targets?: Target[][] }
  | { type: 'activate'; source: ObjId; ability: number; targets?: Target[][]; color?: ManaType; sacrifice?: ObjId[] }
  | { type: 'attack'; attackers: ObjId[] }
  | { type: 'block'; blocks: { blocker: ObjId; attacker: ObjId }[] }
  | { type: 'answer'; value: unknown }
  | { type: 'concede' };

export interface NewGameOpts {
  decks: [string[], string[]];
  names?: [string, string];
  seed?: number;
  first?: PlayerId;
  /** Skip the mulligan step (tests). */
  skipMulligan?: boolean;
}

export function newGame(opts: NewGameOpts): GameState {
  const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
  const names = opts.names ?? ['Player 1', 'Player 2'];
  const s: GameState = {
    seed, rng: seed, nextId: 1, timestamp: 1, turn: 1, active: 0, step: 'untap',
    players: [newPlayer(0, names[0]), newPlayer(1, names[1])],
    objects: {}, battlefield: [], stack: [], effects: [], triggerQueue: [], combat: null,
    priority: 0, passes: 0, flow: 'beginStep', pending: null, task: null, turnLog: [], log: [],
    over: false, winner: null,
  };
  for (const p of [0, 1] as PlayerId[]) {
    for (const key of opts.decks[p]) createObject(s, key, p, 'library');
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
  const s = structuredClone(state);
  const err = applyMut(s, player, action);
  if (err) return { state, error: err };
  advance(s);
  return { state: s };
}

// ---------------------------------------------------------------------------
// Tasks (resumable work that may stop to ask questions)

class NeedAnswer {
  constructor(public player: PlayerId, public question: Question) {}
}

type Ask = <T>(p: PlayerId, q: Question) => T;

const TASKS: Record<Task['kind'], (s: GameState, ask: Ask) => void> = {
  mulligan: mulliganTask,
  putTriggers: putTriggersTask,
  resolve: resolveTopTask,
  cleanupDiscard: cleanupTask,
};

/** If a question has only one possible answer, give it automatically. */
function forcedAnswer(q: Question): { value: unknown } | null {
  if (q.kind === 'objects' && q.min === q.max && q.options.length === q.min) return { value: [...q.options] };
  if (q.kind === 'objects' && q.max === 0) return { value: [] };
  if (q.kind === 'targets' && q.min === q.max && q.options.length === q.min) return { value: q.options.map((_, i) => i) };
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
    if (!task.base) {
      const b = structuredClone(s);
      b.task = null;
      b.pending = null;
      task.base = b;
    }
    const draft = structuredClone(task.base);
    let i = 0;
    const ask: Ask = <T>(p: PlayerId, q: Question): T => {
      if (i < task.answers.length) return task.answers[i++] as T;
      throw new NeedAnswer(p, q);
    };
    try {
      TASKS[task.kind](draft, ask);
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
    s.task = null;
    return;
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
  }
}

function mulliganTask(s: GameState, ask: Ask): void {
  for (const p of [s.active, opponent(s.active)]) {
    const pl = s.players[p];
    while (pl.mulligans < 7) {
      const keep = ask<boolean>(p, {
        kind: 'yesno',
        prompt: pl.mulligans ? `Keep this hand? (you'll put ${pl.mulligans} on the bottom)` : 'Keep this hand?',
      });
      if (keep) break;
      for (const id of [...pl.hand]) moveObject(s, id, 'library');
      shuffle(s, pl.library);
      draw(s, p, 7);
      pl.mulligans++;
    }
    if (pl.mulligans > 0 && pl.hand.length) {
      const k = Math.min(pl.mulligans, pl.hand.length);
      const ids = ask<ObjId[]>(p, { kind: 'objects', prompt: `Put ${k} on the bottom of your library`, options: [...pl.hand], min: k, max: k });
      for (const id of ids) moveObject(s, id, 'library', { position: 'bottom' });
    }
  }
  s.turnLog = [];
}

function putTriggersTask(s: GameState, ask: Ask): void {
  const q = s.triggerQueue;
  s.triggerQueue = [];
  // APNAP: active player's triggers go on the stack first (so resolve last).
  const ordered = [...q.filter((t) => t.controller === s.active), ...q.filter((t) => t.controller !== s.active)];
  for (const t of ordered) {
    const td = getDef(t.def).triggers![t.ability];
    const targets = chooseTargets(s, ask, td.targets ?? [], t.controller, t.sourceId);
    if (!targets) continue; // no legal targets: removed from the stack
    s.stack.push({
      id: s.nextId++, kind: 'ability', abilityKind: 'triggered', ability: t.ability, obj: t.sourceId, def: t.def,
      controller: t.controller, targets, source: t.source, event: t.event,
    });
    log(s, `${getDef(t.def).name} triggers`);
  }
}

/** Ask the controller to choose targets for each spec. Null if some spec can't be satisfied. */
function chooseTargets(s: GameState, ask: Ask, specs: TargetSpec[], controller: PlayerId, sourceId: ObjId): Target[][] | null {
  const out: Target[][] = [];
  for (const spec of specs) {
    const cands = targetCandidates(s, spec, controller, sourceId);
    const min = spec.min ?? 1;
    const max = spec.max ?? 1;
    if (cands.length < min) return null;
    if (max === 0 || cands.length === 0) {
      out.push([]);
      continue;
    }
    const idx = ask<number[]>(controller, { kind: 'targets', prompt: spec.prompt, options: cands, min, max: Math.min(max, cands.length) });
    out.push(idx.map((i) => cands[i]));
  }
  return out;
}

function resolveTopTask(s: GameState, ask: Ask): void {
  const item = s.stack[s.stack.length - 1];
  const d = getDef(item.def);
  let specs: TargetSpec[] = [];
  let fn: ((ctx: Ctx) => void) | undefined;
  let optional: string | undefined;
  if (item.kind === 'spell') {
    specs = d.spell?.targets ?? [];
    fn = d.spell?.resolve;
  } else if (item.abilityKind === 'triggered') {
    const t = d.triggers![item.ability!];
    specs = t.targets ?? [];
    fn = t.resolve;
    optional = t.optional;
  } else {
    const a = d.activated![item.ability!];
    specs = a.targets ?? [];
    fn = a.resolve;
  }
  const legal = specs.map((sp, i) => (item.targets[i] ?? []).filter((t) => targetLegal(s, sp, t, item.controller, item.obj)));
  const hadTargets = item.targets.some((l) => l.length > 0);
  const fizzle = hadTargets && legal.every((l) => l.length === 0);
  s.stack.pop();

  const sourceObj = s.objects[item.obj];
  const ctx: Ctx = {
    s, controller: item.controller, sourceId: item.obj, item, targets: legal, event: item.event,
    source: sourceObj && (item.kind === 'spell' || sourceObj.zone === 'battlefield') ? sourceObj : item.source ?? snapshot(s, sourceObj),
    ask,
  };

  if (item.kind === 'spell') {
    if (fizzle) {
      log(s, `${d.name} fizzles (no legal targets)`);
      moveObject(s, item.obj, 'graveyard');
    } else if (d.types.some((t) => t !== 'Instant' && t !== 'Sorcery' && t !== 'Kindred')) {
      log(s, `${d.name} resolves`);
      moveObject(s, item.obj, 'battlefield', { controller: item.controller });
    } else {
      log(s, `${d.name} resolves`);
      fn?.(ctx);
      if (exists(s, item.obj, 'stack')) moveObject(s, item.obj, 'graveyard');
    }
  } else if (!fizzle) {
    if (!optional || ask<boolean>(item.controller, { kind: 'yesno', prompt: optional })) fn?.(ctx);
  }
  s.priority = s.active;
  s.passes = 0;
}

function cleanupTask(s: GameState, ask: Ask): void {
  const p = s.active;
  const hand = s.players[p].hand;
  if (hand.length > 7) {
    const k = hand.length - 7;
    const ids = ask<ObjId[]>(p, { kind: 'objects', prompt: `Discard down to 7 (discard ${k})`, options: [...hand], min: k, max: k });
    for (const id of ids) discard(s, id);
  }
  for (const id of s.battlefield) {
    s.objects[id].damage = 0;
    s.objects[id].deathtouchDamage = false;
  }
  s.effects = s.effects.filter((e) => e.until !== 'eot');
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
    if (checkSBA(s)) continue;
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
      for (const id of s.battlefield) if (s.objects[id].controller === a) s.objects[id].tapped = false;
      nextStep(s);
      return;
    case 'draw':
      if (s.turn !== 1) draw(s, a, 1);
      givePriority(s);
      return;
    case 'beginCombat':
      s.combat = { attackers: [], blocks: [], blocked: [], firstStrikeDone: false, dealtFirstStrike: [] };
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
      givePriority(s);
      if (options.length) s.pending = { kind: 'blockers', player: opponent(a), options };
      return;
    }
    case 'firstStrikeDamage':
      combatDamage(s, true);
      givePriority(s);
      return;
    case 'combatDamage':
      combatDamage(s, false);
      givePriority(s);
      return;
    case 'cleanup':
      s.task = { kind: 'cleanupDiscard', answers: [] };
      return;
    default:
      givePriority(s);
  }
}

function nextStep(s: GameState): void {
  for (const p of s.players) p.manaPool = emptyPool();
  if (s.step === 'endCombat') s.combat = null;
  if (s.step === 'cleanup') {
    s.turn++;
    s.active = opponent(s.active);
    s.step = 'untap';
    s.turnLog = [];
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
      return declareAttackers(s, a.attackers, pend.options);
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
        case 'playLand': err = playLand(s, p, a.card); break;
        case 'cast': err = cast(s, p, a); break;
        case 'activate': err = activate(s, p, a); break;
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

function playLand(s: GameState, p: PlayerId, id: ObjId): string | undefined {
  const o = s.objects[id];
  if (!o || o.zone !== 'hand' || o.owner !== p) return 'not in your hand';
  if (!getDef(o.def).types.includes('Land')) return 'not a land';
  if (!sorcerySpeed(s, p)) return 'can only play lands in your main phase with an empty stack';
  if (s.players[p].landsPlayed >= 1) return 'already played a land this turn';
  s.players[p].landsPlayed++;
  log(s, `${s.players[p].name} plays ${nameOf(s, id)}`);
  moveObject(s, id, 'battlefield', { controller: p });
  return;
}

function cast(s: GameState, p: PlayerId, a: Extract<Action, { type: 'cast' }>): string | undefined {
  const o = s.objects[a.card];
  if (!o || o.zone !== 'hand' || o.owner !== p) return 'not in your hand';
  const d = getDef(o.def);
  if (d.types.includes('Land')) return 'lands are played, not cast';
  const instantSpeed = d.types.includes('Instant') || (d.keywords ?? []).includes('flash');
  if (!instantSpeed && !sorcerySpeed(s, p)) return 'can only cast this at sorcery speed';

  const specs = d.spell?.targets ?? [];
  const targets = a.targets ?? specs.map(() => []);
  const terr = validateTargets(s, specs, targets, p, o.id);
  if (terr) return terr;

  const cost = parseCost(d.cost);
  if (d.costReduction) cost.generic = Math.max(0, cost.generic - d.costReduction(s, p, targets));

  const card = moveObject(s, o.id, 'stack', { controller: p })!;
  const item: StackItem = { id: s.nextId++, kind: 'spell', obj: card, def: o.def, controller: p, targets };
  s.stack.push(item);
  if (!payMana(s, p, cost)) return "can't pay the mana cost";
  log(s, `${s.players[p].name} casts ${d.name}`);
  emit(s, { kind: 'cast', stackId: item.id, card, def: o.def, controller: p, colors: chars(s, obj(s, card)).colors });
  return;
}

function activate(s: GameState, p: PlayerId, a: Extract<Action, { type: 'activate' }>): string | undefined {
  const o = s.objects[a.source];
  if (!o || o.zone !== 'battlefield' || o.controller !== p) return "you don't control that permanent";
  const d = getDef(o.def);
  const ab = d.activated?.[a.ability];
  if (!ab) return 'no such ability';
  if (chars(s, o).noAbilities) return 'it has no abilities';
  if (ab.sorcery && !sorcerySpeed(s, p)) return 'sorcery speed only';
  if (ab.condition && !ab.condition(s, o)) return "can't activate that now";
  const c = ab.cost;
  if (c.tap) {
    if (o.tapped) return 'already tapped';
    if (isCreature(s, o) && summoningSick(s, o) && !hasKw(s, o, 'haste')) return 'summoning sick';
  }
  const sac = a.sacrifice ?? [];
  if (c.sacrifice) {
    if (sac.length !== c.sacrifice.count || new Set(sac).size !== sac.length) return c.sacrifice.prompt;
    for (const id of sac) {
      const so = s.objects[id];
      if (!so || so.zone !== 'battlefield' || so.controller !== p || id === o.id || !c.sacrifice.filter(s, so, o.id)) return c.sacrifice.prompt;
    }
  } else if (sac.length) return 'this ability has no sacrifice cost';
  if (c.payLife && s.players[p].life < c.payLife) return 'not enough life';

  const specs = ab.targets ?? [];
  const targets = a.targets ?? specs.map(() => []);
  const terr = validateTargets(s, specs, targets, p, o.id);
  if (terr) return terr;

  let color: ManaType | undefined;
  if (ab.mana) {
    const opts = ab.mana.produce === 'any' ? (['W', 'U', 'B', 'R', 'G'] as ManaType[]) : ab.mana.produce;
    color = a.color ?? (opts.length === 1 ? opts[0] : undefined);
    if (!color || !opts.includes(color)) return 'choose a mana color';
  }

  const source = snapshot(s, o);
  const extra: Record<string, number> = {};
  if (c.tap) o.tapped = true;
  if (c.mana && !payMana(s, p, parseCost(c.mana))) return "can't pay the mana cost";
  if (c.payLife) s.players[p].life -= c.payLife;
  for (const id of sac) {
    extra.sacrificedToughness = chars(s, obj(s, id)).toughness;
    extra.sacrificedPower = chars(s, obj(s, id)).power;
    moveObject(s, id, 'graveyard');
  }
  if (c.sacrificeSelf) moveObject(s, o.id, 'graveyard');

  if (ab.mana) {
    s.players[p].manaPool[color!] += ab.mana.amount ?? 1;
    emit(s, { kind: 'activated', source: o.id, controller: p, mana: true });
    return;
  }
  s.stack.push({
    id: s.nextId++, kind: 'ability', abilityKind: 'activated', ability: a.ability, obj: o.id, def: o.def,
    controller: p, targets, source, extra,
  });
  log(s, `${s.players[p].name} activates ${d.name}`);
  emit(s, { kind: 'activated', source: o.id, controller: p, mana: false });
  return;
}

// ---------------------------------------------------------------------------
// Targeting

export function targetLegal(s: GameState, spec: TargetSpec, t: Target, controller: PlayerId, sourceId: ObjId): boolean {
  if (t.kind === 'object') {
    const o = s.objects[t.id];
    if (!o) return false;
    if (o.zone !== (spec.zone ?? 'battlefield')) return false;
    if (o.zone === 'battlefield' && o.controller !== controller && hasKw(s, o, 'hexproof')) return false;
  }
  return spec.filter(s, t, controller, sourceId);
}

export function targetCandidates(s: GameState, spec: TargetSpec, controller: PlayerId, sourceId: ObjId): Target[] {
  const out: Target[] = [];
  for (const p of [0, 1] as PlayerId[]) {
    const t: Target = { kind: 'player', id: p };
    if (targetLegal(s, spec, t, controller, sourceId)) out.push(t);
  }
  const pool = spec.zone === 'graveyard'
    ? [...s.players[0].graveyard, ...s.players[1].graveyard]
    : spec.zone === 'stack' ? s.stack.filter((i) => i.kind === 'spell').map((i) => i.obj) : s.battlefield;
  for (const id of pool) {
    const t: Target = { kind: 'object', id };
    if (targetLegal(s, spec, t, controller, sourceId)) out.push(t);
  }
  return out;
}

function validateTargets(s: GameState, specs: TargetSpec[], given: Target[][], p: PlayerId, sourceId: ObjId): string | undefined {
  if (given.length !== specs.length) return `expected ${specs.length} target group(s)`;
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const list = given[i];
    const min = spec.min ?? 1;
    const max = spec.max ?? 1;
    if (list.length < min || list.length > max) return `${spec.prompt}: choose ${min === max ? min : `${min}-${max}`}`;
    const keys = list.map((t) => `${t.kind}:${t.id}`);
    if (new Set(keys).size !== keys.length) return 'same target chosen twice';
    for (const t of list) if (!targetLegal(s, spec, t, p, sourceId)) return `illegal target for "${spec.prompt}"`;
  }
  return;
}

// ---------------------------------------------------------------------------
// Mana payment

interface ManaSource { id: ObjId; produce: ManaType[]; amount: number }

/** Untapped permanents with a free "{T}: Add ..." ability, usable for automatic payment. */
export function freeManaSources(s: GameState, p: PlayerId): ManaSource[] {
  const out: ManaSource[] = [];
  for (const id of s.battlefield) {
    const o = s.objects[id];
    if (o.controller !== p || o.tapped) continue;
    if (isCreature(s, o) && summoningSick(s, o) && !hasKw(s, o, 'haste')) continue;
    if (chars(s, o).noAbilities) continue;
    const d = getDef(o.def);
    for (const ab of d.activated ?? []) {
      const c = ab.cost;
      if (!ab.mana || !c.tap || c.mana || c.sacrificeSelf || c.sacrifice || c.payLife) continue;
      out.push({ id, produce: ab.mana.produce === 'any' ? ['W', 'U', 'B', 'R', 'G'] : ab.mana.produce, amount: ab.mana.amount ?? 1 });
      break;
    }
  }
  return out.sort((a, b) => a.produce.length - b.produce.length);
}

/** Pay a cost from the mana pool, tapping free mana sources for the rest. False if impossible. */
export function payMana(s: GameState, p: PlayerId, cost: ManaCost): boolean {
  const pl = s.players[p];
  const direct = payFrom(pl.manaPool, cost);
  if (direct) {
    pl.manaPool = direct;
    return true;
  }
  const sources = freeManaSources(s, p);
  const neededColors = (Object.keys(cost.colored) as ManaType[]).filter((k) => cost.colored[k] > 0);
  const choicesFor = (src: ManaSource): ManaType[] => {
    const useful = src.produce.filter((m) => neededColors.includes(m));
    const any = src.produce[0];
    return [...new Set([...useful, any])];
  };
  const need = totalCost(cost);
  let nodes = 0;
  const chosen: { id: ObjId; m: ManaType; amount: number }[] = [];

  const search = (start: number, k: number): Record<ManaType, number> | null => {
    if (++nodes > 50000) return null;
    if (chosen.length === k) {
      const mana = { ...pl.manaPool };
      for (const c of chosen) mana[c.m] += c.amount;
      return payFrom(mana, cost);
    }
    for (let i = start; i < sources.length; i++) {
      for (const m of choicesFor(sources[i])) {
        chosen.push({ id: sources[i].id, m, amount: sources[i].amount });
        const r = search(i + 1, k);
        if (r) return r;
        chosen.pop();
      }
    }
    return null;
  };

  for (let k = 1; k <= Math.min(need, sources.length); k++) {
    const left = search(0, k);
    if (left) {
      for (const c of chosen) s.objects[c.id].tapped = true;
      pl.manaPool = left;
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Combat

export function possibleAttackers(s: GameState): ObjId[] {
  return s.battlefield.filter((id) => {
    const o = s.objects[id];
    if (o.controller !== s.active || o.tapped || !isCreature(s, o)) return false;
    const c = chars(s, o);
    if (c.keywords.has('defender')) return false;
    return !summoningSick(s, o) || c.keywords.has('haste');
  });
}

export function possibleBlockers(s: GameState): ObjId[] {
  const d = opponent(s.active);
  return s.battlefield.filter((id) => {
    const o = s.objects[id];
    return o.controller === d && !o.tapped && isCreature(s, o);
  });
}

function declareAttackers(s: GameState, ids: ObjId[], options: ObjId[]): string | undefined {
  if (new Set(ids).size !== ids.length) return 'duplicate attacker';
  for (const id of ids) if (!options.includes(id)) return `${nameOf(s, id)} can't attack`;
  s.pending = null;
  s.combat!.attackers = [...ids];
  for (const id of ids) {
    const o = obj(s, id);
    if (!hasKw(s, o, 'vigilance')) o.tapped = true;
  }
  if (ids.length) log(s, `${s.players[s.active].name} attacks with ${ids.map((i) => nameOf(s, i)).join(', ')}`);
  for (const id of ids) emit(s, { kind: 'attacks', attacker: id, controller: s.active });
  return;
}

export function canBlock(s: GameState, blocker: GameObject, attacker: GameObject): boolean {
  const a = chars(s, attacker);
  const b = chars(s, blocker);
  if (a.keywords.has('flying') && !b.keywords.has('flying') && !b.keywords.has('reach')) return false;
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
  }
  s.pending = null;
  c.blocks = [...blocks];
  c.blocked = [...new Set(blocks.map((b) => b.attacker))];
  for (const b of blocks) log(s, `${nameOf(s, b.blocker)} blocks ${nameOf(s, b.attacker)}`);
  return;
}

function anyFirstStrike(s: GameState): boolean {
  const c = s.combat;
  if (!c) return false;
  const ids = [...c.attackers, ...c.blocks.map((b) => b.blocker)];
  return ids.some((id) => exists(s, id, 'battlefield') && (hasKw(s, obj(s, id), 'first strike') || hasKw(s, obj(s, id), 'double strike')));
}

function combatDamage(s: GameState, firstStrikeStep: boolean): void {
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
    let power = ac.power;
    if (power <= 0) continue;
    const blockers = c.blocks.filter((b) => b.attacker === a && exists(s, b.blocker, 'battlefield')).map((b) => b.blocker);
    if (!c.blocked.includes(a)) {
      assignments.push({ source: a, target: { kind: 'player', id: defender }, amount: power });
      continue;
    }
    const trample = ac.keywords.has('trample');
    if (!blockers.length) {
      if (trample) assignments.push({ source: a, target: { kind: 'player', id: defender }, amount: power });
      continue;
    }
    // Assign lethal damage to each blocker in turn; the rest to the last one (or the player with trample).
    for (let i = 0; i < blockers.length && power > 0; i++) {
      const bo = obj(s, blockers[i]);
      const lethal = ac.keywords.has('deathtouch') ? 1 : Math.max(0, chars(s, bo).toughness - bo.damage);
      const last = i === blockers.length - 1;
      const amt = last && !trample ? power : Math.min(power, lethal);
      if (amt > 0) assignments.push({ source: a, target: { kind: 'object', id: blockers[i] }, amount: amt });
      power -= amt;
    }
    if (power > 0 && trample) assignments.push({ source: a, target: { kind: 'player', id: defender }, amount: power });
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

function checkSBA(s: GameState): boolean {
  const losers = s.players.filter((p) => p.life <= 0 || p.drewFromEmpty).map((p) => p.id);
  if (losers.length) {
    s.over = true;
    s.winner = losers.length === 2 ? null : opponent(losers[0]);
    for (const l of losers) log(s, `${s.players[l].name} loses the game`);
    return true;
  }
  let acted = false;
  const toGy = new Set<ObjId>();
  const legends = new Map<string, ObjId[]>();
  for (const id of s.battlefield) {
    const o = s.objects[id];
    const c = chars(s, o);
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
      acted = true;
    }
    if (c.subtypes.includes('Aura') && (o.attachedTo === null || !exists(s, o.attachedTo, 'battlefield'))) toGy.add(id);
    if (c.subtypes.includes('Equipment') && o.attachedTo !== null) {
      const host = s.objects[o.attachedTo];
      if (!host || host.zone !== 'battlefield' || !isCreature(s, host)) {
        o.attachedTo = null;
        acted = true;
      }
    }
    if (c.supertypes.includes('Legendary')) {
      const k = `${o.controller}:${c.name}`;
      legends.set(k, [...(legends.get(k) ?? []), id]);
    }
  }
  for (const ids of legends.values()) {
    if (ids.length < 2) continue;
    // TODO: let the controller choose which to keep. For now keep the newest.
    const keep = ids.reduce((a, b) => (s.objects[a].timestamp > s.objects[b].timestamp ? a : b));
    for (const id of ids) if (id !== keep) toGy.add(id);
  }
  for (const id of toGy) {
    if (!exists(s, id, 'battlefield')) continue;
    log(s, `${nameOf(s, id)} is put into the graveyard`);
    moveObject(s, id, 'graveyard');
    acted = true;
  }
  return acted;
}

export type { Decision };
