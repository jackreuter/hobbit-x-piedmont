// UI-side logic: what a click on a card can do, building multi-step actions, auto-passing.
import type { SacrificeSpec, TargetSpec } from '../engine/def';
import { abilityByRef, activatedOf } from '../engine/abilities';
import { apply, freeManaSources, graveyardCost, targetCandidates, type Action } from '../engine/engine';
import { xCount } from '../engine/mana';
import type { Override } from '../engine/manual';
import { getDef, getSpecial } from '../engine/registry';
import { chars } from '../engine/state';
import type { GameObject, GameState, ManaType, ObjId, PlayerId, StackItem, Step, Target } from '../engine/types';

export interface MenuItem {
  label: string;
  /** Start building an action (may need targets etc.), or apply directly. */
  build?: Build;
  override?: Override;
  /** cast = puts the card into play (done by dragging from hand); ability = activated ability. */
  group: 'cast' | 'ability' | 'manual';
}

/** An action being assembled: color → sacrifice → targets (one spec at a time) → submit. */
export interface Build {
  label: string;
  action: Extract<Action, { type: 'cast' | 'activate' | 'turnFaceUp' }>;
  sourceId: ObjId;
  colors?: ManaType[];          // needs a color choice
  pair?: boolean;               // two colors (Great Hall: two mana in any combination)
  sac?: SacrificeSpec;
  sacrifice: ObjId[];
  /** The chosen permanents are returned to hand (web-slinging) rather than sacrificed. */
  returnInstead?: boolean;
  /** The chosen cards are discarded from hand (a discard cost) rather than sacrificed. */
  discardInstead?: boolean;
  exileInstead?: boolean;
  /** Crew N: the chosen creatures are tapped; done once their total power reaches N. */
  crew?: number;
  crewSum?: number;
  specs: TargetSpec[];
  targets: Target[][];
  step: number;                 // index of the spec being chosen
}

const ALL: ManaType[] = ['W', 'U', 'B', 'R', 'G'];

function newBuild(label: string, action: Build['action'], sourceId: ObjId, specs: TargetSpec[], sac?: SacrificeSpec, colors?: ManaType[]): Build {
  return { label, action, sourceId, specs, sac, sacrifice: [], targets: specs.map(() => []), step: 0, colors };
}

export function menuFor(s: GameState, p: PlayerId, id: ObjId): MenuItem[] {
  const o = s.objects[id];
  if (!o) return [];
  const d = getDef(o.def);
  const items: MenuItem[] = [];
  if (o.faceDown && o.controller === p && o.zone === 'battlefield' && d.types.includes('Creature')) items.push({ group: 'ability', label: `Turn face up ${d.cost ?? '{0}'}`, build: newBuild('Turn face up', { type: 'turnFaceUp', card: id }, id, []) });
  const permitted = (o.zone === 'exile' || o.zone === 'graveyard') && s.mayPlay.some((m) => m.id === id && m.player === p && m.untilTurn >= s.turn);
  const fromGraveyard = o.zone === 'graveyard' && o.owner === p && !permitted ? graveyardCost(s, o) : undefined;
  const playable = (o.zone === 'hand' && o.owner === p) || permitted || fromGraveyard !== undefined;
  if (playable) {
    if (d.types.includes('Land')) {
      if (o.zone !== 'graveyard') items.push({ group: 'cast', label: 'Play land', build: newBuild('Play land', { type: 'cast', card: id }, id, []) });
    } else {
      const how = fromGraveyard !== undefined ? ` (${d.flashback ? 'flashback' : 'mayhem'} ${fromGraveyard})` : '';
      // The ways to cast it: normally (each mode), kicked, for each X, for alternative costs.
      type CastExtra = Partial<Omit<Extract<Action, { type: 'cast' }>, 'type' | 'card'>>;
      const variants: { label: string; extra: CastExtra; sac?: SacrificeSpec; returnSpec?: SacrificeSpec }[] = [];
      const xs = xCount(d.cost) ? Array.from({ length: Math.min(9, manaSources(s, p) + 1) }, (_, i) => i).filter((x) => x > 0) : [undefined];
      for (const x of xs) {
        const xl = x !== undefined ? ` with X = ${x}` : '';
        variants.push({ label: `Cast${how}${xl}`, extra: x !== undefined ? { x } : {}, sac: d.additionalCost?.sacrifice });
        if (d.kicker && fromGraveyard === undefined) {
          for (let k = 1; k <= (d.kicker.multi ? 3 : 1); k++) {
            variants.push({ label: `Cast with ${(d.kicker.name ?? 'kicker').toLowerCase()} ${d.kicker.cost}${d.kicker.multi ? ` ×${k}` : ''}${xl}`, extra: { kicked: k, ...(x !== undefined ? { x } : {}) }, sac: d.additionalCost?.sacrifice });
          }
        }
      }
      if (fromGraveyard === undefined) {
        for (const alt of d.altCosts ?? []) {
          variants.push({ label: `Cast for ${alt.name} ${alt.cost}`, extra: { alt: alt.name }, sac: alt.skipAdditional ? undefined : d.additionalCost?.sacrifice, returnSpec: alt.returnPermanent });
        }
      }
      for (const v of variants) {
        const base = { type: 'cast' as const, card: id, ...v.extra };
        const mk = (label: string, mode: number | undefined, specs: TargetSpec[]) => {
          const b = newBuild(`Cast ${d.name}`, { ...base, ...(mode !== undefined ? { mode } : {}) }, id, specs, v.returnSpec ?? v.sac);
          if (v.returnSpec) b.returnInstead = true;
          items.push({ group: 'cast', label, build: b });
        };
        if (d.spell?.modes) d.spell.modes.forEach((m, i) => mk(`${v.label} — ${m.text}`, i, m.targets ?? []));
        else mk(v.label, undefined, d.spell?.targetsFor?.(v.extra) ?? d.spell?.targets ?? []);
      }
      // The Adventure half (from your hand only).
      if (d.adventure && o.zone === 'hand') {
        const a = d.adventure;
        const axs = xCount(a.cost) ? Array.from({ length: Math.min(9, manaSources(s, p) + 1) }, (_, i) => i).filter((x) => x > 0) : [undefined];
        for (const x of axs) {
          const xl = x !== undefined ? ` with X = ${x}` : '';
          const add = (label: string, mode: number | undefined, specs: TargetSpec[]) => items.push({
            group: 'cast', label,
            build: newBuild(`Cast ${a.name}`, { type: 'cast', card: id, adventure: true, ...(mode !== undefined ? { mode } : {}), ...(x !== undefined ? { x } : {}) }, id, specs, a.additionalCost?.sacrifice),
          });
          if (a.spell.modes) a.spell.modes.forEach((m, i) => add(`Cast ${a.name} ${a.cost}${xl} — ${m.text}`, i, m.targets ?? []));
          else add(`Cast ${a.name} ${a.cost}${xl}`, undefined, a.spell.targets ?? []);
        }
      }
    }
  }
  const zoneOk = (z: string) => (z === 'battlefield' ? o.controller === p : o.owner === p);
  activatedOf(s, o).forEach(({ ab }, i) => {
    if ((ab.zone ?? 'battlefield') !== o.zone || !zoneOk(o.zone)) return;
    const colors = ab.mana ? (ab.mana.produce === 'any' ? ALL : ab.mana.produce) : undefined;
    const discardSpec = ab.cost.discard ? { count: ab.cost.discard, another: true, prompt: `Discard ${ab.cost.discard === 1 ? 'a card' : `${ab.cost.discard} cards`}`, filter: () => true, zone: 'hand' as const } : undefined;
    const crewSpec = ab.cost.tapPower ? { count: 99, another: true, prompt: `Crew ${ab.cost.tapPower}: tap creatures with total power ${ab.cost.tapPower}`, filter: (st: GameState, x: GameObject) => !x.tapped && chars(st, x).types.includes('Creature') } : undefined;
    const b = newBuild(ab.text, { type: 'activate', source: id, ability: i }, id, ab.targets ?? [], crewSpec ?? discardSpec ?? ab.cost.exile ?? ab.cost.sacrifice, colors && colors.length > 1 && !ab.mana?.fixed ? colors : undefined);
    if (ab.mana?.pair) b.pair = true;
    if (discardSpec) b.discardInstead = true;
    if (ab.cost.exile) b.exileInstead = true;
    if (crewSpec) { b.crew = ab.cost.tapPower; b.crewSum = 0; }
    items.push({ group: 'ability', label: ab.text, build: b });
  });

  const move = (to: Extract<Override, { op: 'move' }>['to'], position?: 'top' | 'bottom', label?: string): MenuItem =>
    ({ group: 'manual', label: label ?? `Move to ${to}`, override: { op: 'move', obj: id, to, position } });
  if (o.zone === 'battlefield') {
    items.push({ group: 'manual', label: o.tapped ? 'Untap' : 'Tap', override: { op: 'tap', obj: id, tapped: !o.tapped } });
    items.push({ group: 'manual', label: 'Add +1/+1 counter', override: { op: 'counter', obj: id, counter: '+1/+1', delta: 1 } });
    if (o.counters['+1/+1']) items.push({ group: 'manual', label: 'Remove +1/+1 counter', override: { op: 'counter', obj: id, counter: '+1/+1', delta: -1 } });
    for (const k of Object.keys(o.counters).filter((k) => k !== '+1/+1')) {
      items.push({ group: 'manual', label: `Remove ${k} counter`, override: { op: 'counter', obj: id, counter: k, delta: -1 } });
    }
    if (o.damage) items.push({ group: 'manual', label: 'Remove damage', override: { op: 'damage', obj: id, delta: -o.damage } });
    if (o.attachedTo !== null) items.push({ group: 'manual', label: 'Unattach', override: { op: 'attach', obj: id, to: null } });
    items.push({ group: 'manual', label: `Give control to ${s.players[o.controller === 0 ? 1 : 0].name}`, override: { op: 'control', obj: id, player: o.controller === 0 ? 1 : 0 } });
  }
  for (const z of ['battlefield', 'hand', 'graveyard', 'exile'] as const) if (o.zone !== z) items.push(move(z));
  items.push(move('library', 'top', 'Put on top of library'), move('library', 'bottom', 'Put on bottom of library'));
  return items;
}

/** What the current build step is waiting for. */
export function buildNeed(b: Build): 'color' | 'sacrifice' | 'targets' | 'ready' {
  if (b.colors && !b.action.type.startsWith('cast') && !(b.action as { color?: ManaType }).color) return 'color';
  if (b.pair && b.action.type === 'activate' && !b.action.color2) return 'color';
  if (b.crew !== undefined) { if ((b.crewSum ?? 0) < b.crew) return 'sacrifice'; } else if (b.sac && b.sacrifice.length < b.sac.count) return 'sacrifice';
  if (b.step < b.specs.length) return 'targets';
  return 'ready';
}

export function buildCandidates(s: GameState, p: PlayerId, b: Build): Target[] {
  const need = buildNeed(b);
  if (need === 'sacrifice') {
    const pool = b.sac!.zone ? s.players[p][b.sac!.zone] : s.battlefield;
    return pool.filter((id) => (!b.sac!.another || id !== b.sourceId) && s.objects[id].controller === p && b.sac!.filter(s, s.objects[id], b.sourceId))
      .map((id) => ({ kind: 'object', id }));
  }
  if (need === 'targets') {
    return targetCandidates(s, b.specs[b.step], p, b.sourceId, b.targets);
  }
  return [];
}

/**
 * A target step the player never needs to see: it takes no targets (a kicked Galadriel's Dismissal
 * has no creature target), or it's optional and there's nothing to choose.
 */
export function skippableStep(s: GameState, p: PlayerId, b: Build): boolean {
  const spec = b.specs[b.step];
  return !!spec && ((spec.max ?? 1) === 0 || ((spec.min ?? 1) === 0 && buildCandidates(s, p, b).length === 0));
}

/**
 * What the dialog says while choosing targets: the spec's own wording ("Target creature an opponent
 * controls") with how many to pick, which step this is when there are several, and where to click.
 */
export function targetGuidance(s: GameState, p: PlayerId, b: Build): { title: string; count?: string; step?: string; where: string } {
  const spec = b.specs[b.step];
  const min = spec.min ?? 1, max = spec.max ?? 1;
  const title = spec.prompt;
  const said = /^(up to|any number|one or|one,|two|three)/i.test(title);
  const count = said ? undefined
    : max >= 99 ? (min === 0 ? 'any number' : `${min} or more`)
    : min === max ? (max > 1 ? `choose ${max}` : undefined)
    : min === 0 ? (max === 1 ? 'optional' : `up to ${max}`)
    : `${min}–${max}`;
  const steps = b.specs.map((sp, i) => i).filter((i) => (b.specs[i].max ?? 1) > 0);
  const step = steps.length > 1 ? `step ${steps.indexOf(b.step) + 1} of ${steps.length}` : undefined;
  const cands = buildCandidates(s, p, b);
  const players = cands.some((t) => t.kind === 'player');
  const objects = cands.some((t) => t.kind === 'object');
  const place = spec.zone === 'graveyard' ? 'a highlighted card in a graveyard'
    : spec.zone === 'stack' ? 'a highlighted spell on the stack' : 'a highlighted permanent';
  const where = !cands.length ? 'Nothing can be chosen right now.'
    : players && objects ? `Click ${place} or a player's name.`
    : players ? "Click a player's name." : `Click ${place}.`;
  return { title, count, step, where };
}

export const key = (t: Target) => `${t.kind}:${t.id}`;

export function finishBuild(b: Build): Action {
  if (b.action.type === 'turnFaceUp') return b.action;
  if (b.action.type === 'cast' && b.label === 'Play land') return { type: 'playLand', card: b.action.card };
  if (b.returnInstead && b.action.type === 'cast') return { ...b.action, targets: b.targets, returned: b.sacrifice };
  if (b.exileInstead && b.action.type === 'activate') return { ...b.action, targets: b.targets, exile: b.sacrifice };
  if (b.discardInstead && b.action.type === 'activate') return { ...b.action, targets: b.targets, discard: b.sacrifice };
  if (b.crew !== undefined && b.action.type === 'activate') return { ...b.action, targets: b.targets, crew: b.sacrifice };
  return { ...b.action, targets: b.targets, sacrifice: b.sac ? b.sacrifice : undefined };
}

/** Roughly how much mana p could make right now (for offering values of X). */
function manaSources(s: GameState, p: PlayerId): number {
  return freeManaSources(s, p).reduce((n, m) => n + m.amount, 0) + Object.values(s.players[p].manaPool).reduce((a, b) => a + b, 0);
}

// ---------- display helpers ----------

export function stackText(s: GameState, it: StackItem): string {
  const d = getDef(it.def);
  if (it.special) return `${d.name}: ${getSpecial(it.special.name).text(it.special.data)}`;
  if (it.kind === 'spell') return d.spell?.modes && it.mode !== undefined ? `${d.name} — ${d.spell.modes[it.mode].text}` : d.name;
  const ab = it.abilityKind === 'triggered' ? (it.granted ? d.grantedTriggers : d.triggers)?.[it.ability!] : (it.abilityRef && abilityByRef(it.abilityRef)) || d.activated?.[it.ability!];
  return `${d.name}: ${ab?.text ?? 'ability'}`;
}

export function targetLabel(s: GameState, t: Target): string {
  if (t.kind === 'player') return s.players[t.id].name;
  const o = s.objects[t.id];
  return o ? getDef(o.def).name : 'a card';
}

export const STEP_LABEL: Record<Step, string> = {
  untap: 'Untap', upkeep: 'Upkeep', draw: 'Draw', main1: 'Main 1', beginCombat: 'Combat', declareAttackers: 'Declare Attackers',
  declareBlockers: 'Declare Blockers', firstStrikeDamage: 'First Strike Damage', combatDamage: 'Combat Damage', endCombat: 'End of Combat',
  main2: 'Main 2', end: 'End Step', cleanup: 'Cleanup',
};

/**
 * What passing with an empty stack does, as a button label: the step the game moves to
 * (skipping blockers/damage when nobody attacked), or "End turn" at the end step.
 */
export function moveLabel(s: GameState): string {
  const attacked = !!s.combat && s.combat.attackers.length > 0;
  const next: Partial<Record<Step, Step>> = {
    upkeep: 'draw', draw: 'main1', main1: 'beginCombat', beginCombat: 'declareAttackers',
    declareAttackers: attacked ? 'declareBlockers' : 'endCombat', declareBlockers: 'combatDamage',
    firstStrikeDamage: 'combatDamage', combatDamage: 'endCombat', endCombat: 'main2', main2: 'end',
  };
  const n = next[s.step];
  return n ? `Move to ${STEP_LABEL[n]}` : 'End turn';
}

// ---------- auto-pass ----------

/** Could p do something at instant speed right now? (Tries casting instants/flash cards.) */
export function hasInstantPlay(state: GameState, p: PlayerId): boolean {
  const s = withAutoPay(state);
  for (const id of s.players[p].hand) {
    const o = s.objects[id];
    if (!o) continue;
    const d = getDef(o.def);
    if (!(d.types.includes('Instant') || (d.keywords ?? []).includes('flash'))) continue;
    const mode = d.spell?.modes ? 0 : undefined;
    const specs = (mode !== undefined ? d.spell!.modes![0] : d.spell)?.targets ?? [];
    const targets = specs.map((sp) => targetCandidates(s, sp, p, id).slice(0, sp.min ?? 1));
    if (targets.some((t, i) => t.length < (specs[i].min ?? 1))) continue;
    try {
      if (!apply(s, p, { type: 'cast', card: id, mode, targets }).error) return true;
    } catch { /* a redacted copy can't always simulate; assume no */ }
  }
  return false;
}

/**
 * Phase stops, like MTGO: the steps where you want the game to stop and give you priority, chosen
 * separately for your own turn and your opponent's. Anywhere else, with nothing on the stack, you pass.
 */
export interface PhaseStops { mine: Step[]; theirs: Step[] }
/** By default you click through your own turn's main phases, combat and end step yourself. */
export const DEFAULT_STOPS: PhaseStops = { mine: ['main1', 'beginCombat', 'main2', 'end'], theirs: [] };
/** Steps shown on the phase bar (where a stop can be set). */
export const STOP_STEPS: Step[] = ['upkeep', 'draw', 'main1', 'beginCombat', 'declareAttackers', 'declareBlockers', 'combatDamage', 'main2', 'end'];

export function shouldAutoPass(s: GameState, p: PlayerId, stops: PhaseStops, skipTurn: number | null): boolean {
  const d = s.pending;
  if (!d || d.kind !== 'priority' || d.player !== p) return false;
  if (Object.values(s.players[p].manaPool).some((n) => n > 0)) return false; // mid-payment: wait for them
  // "Pass until next turn": pass everything (responses too) until the next turn starts.
  if (skipTurn !== null && s.turn <= skipTurn) return true;
  if (s.stack.length) {
    // Every time your opponent puts something on the stack you get the chance to respond (whatever is in
    // your hand). After casting or activating something yourself you pass so they can; but your own
    // triggered abilities (a saga chapter, Gimli, an Equipment attaching) stop for you too, so you see
    // them and can respond before passing.
    const top = s.stack[s.stack.length - 1];
    return top.controller === p && !(top.kind === 'ability' && top.abilityKind === 'triggered');
  }
  const step: Step = s.step === 'firstStrikeDamage' ? 'combatDamage' : s.step;
  // Holding a card you could sneak in right now (an unblocked attacker to return): stop to offer it.
  if (step === 'declareBlockers' && s.players[p].hand.some((id) => getDef(s.objects[id].def).altCosts?.some((a) => a.name === 'sneak' && a.condition(s, p)))) return false;
  return !(s.active === p ? stops.mine : stops.theirs).includes(step);
}

export function ptOf(s: GameState, id: ObjId): { power: number; toughness: number; base?: [number, number] } | null {
  const o = s.objects[id];
  if (!o) return null;
  const c = chars(s, o);
  if (!c.types.includes('Creature')) return null;
  const d = getDef(o.def);
  return { power: c.power, toughness: c.toughness - o.damage, base: [d.power ?? 0, d.toughness ?? 0] };
}

// ---------- hints ----------

/** Cards p could play right now (hand, or exile with permission), tried with the first legal choices. */
export function playableCards(state: GameState, p: PlayerId): Set<ObjId> {
  const s = withAutoPay(state);
  const out = new Set<ObjId>();
  if (s.pending?.kind !== 'priority' || s.pending.player !== p) return out;
  const ids = [
    ...s.players[p].hand,
    ...s.mayPlay.filter((m) => m.player === p && m.untilTurn >= s.turn).map((m) => m.id),
    ...s.players[p].graveyard.filter((id) => s.objects[id] && graveyardCost(s, s.objects[id]) !== undefined),
  ];
  for (const id of ids) {
    if (!s.objects[id]) continue;
    // Try each way of casting it with the first legal choices.
    for (const m of menuFor(s, p, id)) {
      if (m.group !== 'cast' || !m.build) continue;
      const b = m.build;
      try {
        const targets = b.specs.map((sp) => targetCandidates(s, sp, p, id).slice(0, sp.min ?? 1));
        if (targets.some((t, i) => t.length < (b.specs[i].min ?? 1))) continue;
        const chosen = b.sac ? s.battlefield.filter((x) => s.objects[x].controller === p && x !== id && b.sac!.filter(s, s.objects[x], id)).slice(0, b.sac.count) : [];
        const a = finishBuild({ ...b, targets, sacrifice: chosen, step: b.specs.length });
        if (!apply(s, p, a).error) { out.add(id); break; }
      } catch { /* redacted copy can't simulate this one */ }
    }
  }
  return out;
}

/** Errors that mean "not now" whatever you'd choose (mana isn't one: you may start a play and tap lands while paying) (as opposed to "pick different targets/crew/cards"). */
const HARD = [
  /answer the question/, /not your decision/, /not your turn/, /sorcery speed/, /already played a land/, // not mana: you can still try, and tap lands while paying
  /can only play lands/, /only once each turn/, /summoning sickness/, /already tapped/, /can't activate/, /can't cast/,
  /needs a .* counter/, /not enough life/, /no .* cost/, /can't use/, /isn't yours/, /no abilities/, /can't be activated from there/,
  /lands are played/, /mode/,
];

/**
 * Could this menu item (a way to cast, play or activate) be done right now? Tried with the first legal
 * choices and lands tapped for you; choice-dependent failures (targets, crew, discards) still count as yes.
 * strict: any failure counts as no (e.g. not enough mana even after tapping everything).
 */
export function menuItemOk(state: GameState, p: PlayerId, m: MenuItem, strict = false): boolean {
  if (m.group === 'manual' || !m.build) return true;
  if (state.pending?.kind !== 'priority' || state.pending.player !== p) return false;
  const s = withAutoPay(state);
  const b = m.build;
  try {
    const targets = b.specs.map((sp) => targetCandidates(s, sp, p, b.sourceId).slice(0, sp.min ?? 1));
    if (targets.some((t, i) => t.length < (b.specs[i].min ?? 1))) return false;
    const chosen = b.sac ? s.battlefield.filter((x) => s.objects[x].controller === p && (!b.sac!.another || x !== b.sourceId) && b.sac!.filter(s, s.objects[x], b.sourceId)).slice(0, b.sac.count) : [];
    const a = finishBuild({ ...b, targets, sacrifice: chosen, step: b.specs.length });
    const withColor = a.type === 'activate' && b.colors?.length && !a.color ? { ...a, color: b.colors[0], ...(b.pair ? { color2: b.colors[0] } : {}) } : a;
    const err = apply(s, p, withColor).error;
    return !err || (!strict && !HARD.some((re) => re.test(err)));
  } catch {
    return true; // a redacted copy (online) can't simulate it: let the server decide
  }
}

/** Untapped mana p could make without sacrificing anything, e.g. "R R R/W". */
export function manaAvailable(s: GameState, p: PlayerId): string[] {
  return freeManaSources(s, p).map((m) => (m.produce.length === 5 ? 'any' : m.produce.join('/')).repeat(1) + (m.amount > 1 ? `×${m.amount}` : ''));
}

const FRIENDLY: [RegExp, string][] = [
  [/can't pay the mana cost/, 'Not enough mana in your pool. Tap your lands first (click a land).'],
  [/sorcery speed/, 'Only during your main phase, with nothing on the stack.'],
  [/already played a land/, "You've already played a land this turn."],
  [/can only play lands in your main phase/, 'Lands can only be played in your main phase, with nothing on the stack.'],
  [/not your decision/, "It's not your turn to decide."],
  [/illegal target/, "That isn't a legal target."],
];
export function friendlyError(msg: string): string {
  for (const [re, text] of FRIENDLY) if (re.test(msg)) return text;
  return msg.charAt(0).toUpperCase() + msg.slice(1);
}

/** Hints assume you'd tap your lands, even when mana is paid by hand. */
function withAutoPay(s: GameState): GameState {
  return s.autoPay ? s : { ...s, autoPay: true };
}

/** Clicking an untapped land (or other source) whose only abilities make mana taps it right away. */
export function quickMana(s: GameState, p: PlayerId, id: ObjId): MenuItem | null {
  const o = s.objects[id];
  if (!o || o.zone !== 'battlefield' || o.controller !== p || o.tapped) return null;
  const abs = activatedOf(s, o).map((x) => x.ab);
  // A Treasure-like source: its one mana ability (Treasures are sacrificed for the mana).
  if (abs.length === 1 && abs[0].mana && !abs[0].cost.mana) return menuFor(s, p, id).find((m) => m.group === 'ability') ?? null;
  // A land: its plain "{T}: Add ..." ability.
  if (!chars(s, o).types.includes('Land')) return null;
  const i = abs.findIndex((ab) => ab.mana && ab.cost.tap && !ab.cost.mana && !ab.cost.sacrificeSelf && !ab.cost.sacrifice && !ab.cost.payLife);
  if (i < 0) return null;
  const menu = menuFor(s, p, id);
  const isPlain = (m: MenuItem) => m.group === 'ability' && m.build?.action.type === 'activate' && m.build.action.ability === i;
  // If another of its abilities could be used right now (Daily Bugle's {1},{T}: any color, a Vivid land's
  // charge counter, Iron Hills' sacrifice...), a click opens the card to choose instead of just tapping.
  // (strict: only when it could really be done, mana included, so a lone Daily Bugle still just taps.)
  if (menu.some((m) => m.group === 'ability' && !isPlain(m) && menuItemOk(s, p, m, true))) return null;
  return menu.find(isPlain) ?? null;
}

// ---------- prompt wording ----------

const list = (xs: string[]) => xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/** "Your turn · Main 1" or "Eric's turn · Declare Blockers", from the point of view of `p` (who is deciding). */
export function turnTitle(s: GameState, p: PlayerId): string {
  return `${s.active === p ? 'Your' : `${s.players[s.active].name}'s`} turn · ${STEP_LABEL[s.step]}`;
}

/** What's going on that `p` is being asked to respond to, and what they can do about it, in a sentence or two. */
export function prioritySituation(s: GameState, p: PlayerId): string {
  const top = s.stack[s.stack.length - 1];
  if (top) {
    const d = getDef(top.def);
    const who = top.controller === p ? 'You' : s.players[top.controller].name;
    const name = top.kind === 'spell' && top.extra?.adventure ? d.adventure?.name ?? d.name : d.name;
    const what = top.kind === 'spell' ? `${who} cast ${name}`
      : top.abilityKind === 'triggered' ? `${top.controller === p ? 'Your' : `${s.players[top.controller].name}'s`} ${name} triggered`
      : `${who} activated ${name}`;
    const targets = top.targets.flat().map((t) => (t.kind === 'player' && t.id === p ? 'you' : targetLabel(s, t)));
    const more = s.stack.length > 1 ? ` (${s.stack.length - 1} more below it on the stack)` : '';
    const then = top.controller === p ? 'Pass to let it resolve, or add another spell or ability.' : 'Respond with an instant or ability, or pass to let it resolve.';
    return `${what}${targets.length ? ` targeting ${list(targets)}` : ''}${more}. ${then}`;
  }
  const attackers = s.combat?.attackers.filter((id) => s.objects[id]).map((id) => getDef(s.objects[id].def).name) ?? [];
  if (s.active === p) {
    const next = moveLabel(s).replace(/^Move to /, '').toLowerCase();
    const go = next === 'end turn' ? 'pass to end your turn' : `pass to move to ${next}`;
    if (s.step === 'main1' || s.step === 'main2') return `Play a land or cast spells, or ${go}.`;
    if (s.step === 'declareAttackers' && attackers.length) return `You're attacking with ${list(attackers)}. Cast an instant before blocks, or ${go}.`;
    return `You can cast instants and activate abilities, or ${go}.`;
  }
  const them = s.players[s.active].name;
  if (s.step === 'declareAttackers' && attackers.length) return `${them} is attacking with ${list(attackers)}. Cast an instant before you block, or pass.`;
  if ((s.step === 'declareBlockers' || s.step === 'firstStrikeDamage') && attackers.length) return 'Blocks are set. Cast an instant before damage, or pass.';
  return `It's ${them}'s ${STEP_LABEL[s.step].toLowerCase()}. Cast an instant or activate an ability, or pass.`;
}

/** The attack a defending player is about to block, e.g. "Eric attacks you with Bombur and Wood Elves." */
export function attackSummary(s: GameState, p: PlayerId): string {
  const attackers = s.combat?.attackers.filter((id) => s.objects[id]).map((id) => getDef(s.objects[id].def).name) ?? [];
  return attackers.length ? `${s.players[s.active].name} attacks you with ${list(attackers)}.` : '';
}
