// UI-side logic: what a click on a card can do, building multi-step actions, auto-passing.
import type { SacrificeSpec, TargetSpec } from '../engine/def';
import { abilityByRef, activatedOf, manaColorsOf } from '../engine/abilities';
import { apply, escaping, freeManaSources, graveyardCost, graveyardPermit, libraryTopPermit, RETRACE_DISCARD, retraceOf, retracing, targetCandidates, type Action } from '../engine/engine';
import { manaValue, parseCost, xCount } from '../engine/mana';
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
  /**
   * Numbers chosen before casting or activating (X, multikicker / replicate / squad counts): the menu shows a number box for
   * each and calls `make` with the values to get the real item. This item is the one with each field's minimum.
   */
  amounts?: { fields: AmountField[]; make: (values: Record<string, number>) => MenuItem };
  /** One combination of a modal spell's modes (Mystic Confluence): the menu offers these through one mode picker. */
  modes?: { key: string; picks: number[]; from: string[]; label: string };
}

/** One number to choose before casting: X, or how many times a multikicker-style cost is paid. */
export interface AmountField { key: 'x' | 'kicked'; label: string; min: number; max?: number; start: number }

/** A menu item with numbers to choose first: `item` makes the real one from them. */
function withAmounts(fields: AmountField[], item: (values: Record<string, number>) => MenuItem): MenuItem {
  const make = (values: Record<string, number>): MenuItem => ({ ...item(values), amounts: { fields, make } });
  return make(Object.fromEntries(fields.map((f) => [f.key, f.min])));
}

/** An action being assembled: color → sacrifice → targets (one spec at a time) → submit. */
export interface Build {
  label: string;
  action: Extract<Action, { type: 'cast' | 'activate' | 'turnFaceUp' }>;
  sourceId: ObjId;
  colors?: ManaType[];          // needs a color choice
  pair?: boolean;               // two colors (Great Hall: two mana in any combination)
  combo?: number;               // this many colors, picked one at a time (Wizard's Rockets)
  sac?: SacrificeSpec;
  sacrifice: ObjId[];
  /** The chosen permanents are returned to hand (web-slinging) rather than sacrificed. */
  returnInstead?: boolean;
  /** The chosen cards are discarded from hand (a discard cost) rather than sacrificed. */
  discardInstead?: boolean;
  exileInstead?: boolean;
  /** Crew N: the chosen creatures are tapped; done once their total power reaches N. */
  crew?: number;
  tapInstead?: boolean;         // the picked permanents are tapped, not sacrificed (Urza: "tap an untapped artifact you control")
  crewSum?: number;
  specs: TargetSpec[];
  targets: Target[][];
  step: number;                 // index of the spec being chosen
  /** The mana it makes depends on what's sacrificed (Squandered Resources): sacrifice first, then the color. */
  colorsFromSacrifice?: boolean;
  /** Escape: how many other graveyard cards to exile, and the ones picked so far. */
  escape?: number;
  escapeExile?: ObjId[];
  /** Damage divided among the targets while casting (TargetSpec.divide), by target `key`. */
  divide?: Record<string, number>;
}

/**
 * The split of a "damage divided as you choose" step: each chosen target's amount (0 until set), the
 * sum, and whether it can be cast like this. Targets left at 0 are dropped when it's cast.
 */
export function divideStatus(b: Build, life: number): { amounts: number[]; sum: number; total: number | null; max: number; ok: boolean } | null {
  const spec = b.specs[b.step];
  if (!spec?.divide) return null;
  const amounts = b.targets[b.step].map((t) => b.divide?.[key(t)] ?? 0);
  const sum = amounts.reduce((n, x) => n + x, 0);
  const total = spec.divide.total ?? null;
  const max = total ?? life;
  return { amounts, sum, total, max, ok: total !== null ? sum === total : sum <= life };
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
  const gyPermit = o.zone === 'graveyard' && !permitted ? graveyardPermit(s, p, o) : undefined;
  const fromGraveyard = o.zone === 'graveyard' && o.owner === p && !permitted ? graveyardCost(s, o) ?? (gyPermit !== undefined || retraceOf(s, p, o) ? d.cost ?? '' : undefined) : undefined;
  const retrace = fromGraveyard !== undefined && retracing(s, p, o);
  const fromTop = o.zone === 'library' && libraryTopPermit(s, p, o) !== undefined; // Bolas's Citadel
  const playable = (o.zone === 'hand' && o.owner === p) || permitted || fromGraveyard !== undefined || fromTop;
  if (playable) {
    if (d.types.includes('Land')) {
      if (o.zone !== 'graveyard' || gyPermit !== undefined || graveyardCost(s, o) !== undefined) items.push({ group: 'cast', label: 'Play land', build: newBuild('Play land', { type: 'cast', card: id }, id, []) });
    } else {
      const esc = fromGraveyard !== undefined ? escaping(s, o) : undefined;
      const how = fromTop ? ` from your library (pay ${manaValue(d.cost)} life)` : fromGraveyard !== undefined ? ` (${d.flashback ? 'flashback' : d.mayhem && s.turnFlags[`discarded:${o.id}`] ? 'mayhem' : esc ? `escape, exiling ${esc.exile} other cards` : retrace ? 'retrace, discarding a land card' : `from your graveyard, ${getDef(s.objects[gyPermit ?? id].def).name}`} ${fromGraveyard})` : '';
      // The ways to cast it: normally (each mode), kicked, for each X, for alternative costs.
      type CastExtra = Partial<Omit<Extract<Action, { type: 'cast' }>, 'type' | 'card'>>;
      const variants: { label: string; extra: CastExtra; sac?: SacrificeSpec; returnSpec?: SacrificeSpec; amounts?: AmountField[] }[] = [];
      // X and multikicker-style counts are numbers chosen in the menu (any amount), not one line per value.
      const sources = manaSources(s, p);
      const xField: AmountField[] = xCount(d.cost) ? [{ key: 'x', label: 'X', min: 1, start: Math.max(1, Math.min(sources, 20)) }] : [];
      variants.push({ label: `Cast${how}`, extra: {}, sac: retrace ? RETRACE_DISCARD : d.additionalCost?.sacrifice, amounts: xField });
      if (d.kicker && fromGraveyard === undefined) {
        const name = (d.kicker.name ?? 'kicker').toLowerCase();
        if (d.kicker.x || d.kicker.multi) {
          const label = d.kicker.x ? 'Cast kicked' : `Cast with ${name} ${d.kicker.cost}`;
          variants.push({ label, extra: {}, sac: d.additionalCost?.sacrifice, amounts: [...xField, { key: 'kicked', label: d.kicker.x ? 'X' : `Times (${name})`, min: 1, start: 1 }] });
        } else variants.push({ label: `Cast with ${name} ${d.kicker.cost}`, extra: { kicked: 1 }, sac: d.additionalCost?.sacrifice, amounts: xField });
      }
      if (fromGraveyard === undefined) {
        for (const alt of d.altCosts ?? []) {
          const also = [alt.exileFromHand?.prompt.replace(/^Exile/, 'exile'), alt.life ? `pay ${alt.life} life` : ''].filter(Boolean).join(', ');
          const cost = alt.cost && alt.cost !== '{0}' ? ` ${alt.cost}` : '';
          variants.push({ label: `Cast for ${alt.name}${cost}${also ? ` (${also})` : ''}`, extra: { alt: alt.name }, sac: alt.sacrifice ?? (alt.skipAdditional ? undefined : d.additionalCost?.sacrifice), returnSpec: alt.returnPermanent });
        }
        // Phyrexian mana: pay some or all of the {U/P} symbols with 2 life each.
        const phyrexian = parseCost(d.cost).phyrexian ?? [];
        for (let n = 1; n <= phyrexian.length; n++) {
          variants.push({ label: `Cast paying ${2 * n} life for ${phyrexian.slice(0, n).map((k) => `{${k}/P}`).join('')}`, extra: { phyrexian: n }, sac: d.additionalCost?.sacrifice });
        }
      }
      for (const v of variants) {
        const mk = (label: string, mode: number | undefined, specsFor: (extra: CastExtra) => TargetSpec[], modes?: MenuItem['modes']) => {
          const item = (values: Record<string, number>): MenuItem => {
            const extra = { ...v.extra, ...values };
            const b = newBuild(`Cast ${d.name}`, { type: 'cast' as const, card: id, ...extra, ...(mode !== undefined ? { mode } : {}) }, id, specsFor(extra), v.returnSpec ?? v.sac);
            if (v.returnSpec) b.returnInstead = true;
            if (esc) b.escape = esc.exile;
            return { group: 'cast', label, build: b, ...(modes ? { modes } : {}) };
          };
          const fields = v.amounts ?? [];
          if (!fields.length) { items.push(item({})); return; }
          items.push(withAmounts(fields, item));
        };
        if (d.spell?.modes) d.spell.modes.forEach((m, i) => mk(`${v.label} — ${m.text}`, i, () => m.targets ?? [],
          m.combo ? { key: `${id}:${v.label}`, picks: m.combo.picks, from: m.combo.from, label: v.label } : undefined));
        else mk(v.label, undefined, (extra) => d.spell?.targetsFor?.(extra) ?? d.spell?.targets ?? []);
      }
      // A modal double-faced card's back face (from your hand): play it if it's a land, else cast it.
      if (d.modalBack && o.zone === 'hand') {
        const bd = getDef(d.modalBack);
        if (bd.types.includes('Land')) items.push({ group: 'cast', label: `Play ${bd.name}`, build: newBuild('Play land', { type: 'cast', card: id, back: true }, id, []) });
        else items.push({ group: 'cast', label: `Cast ${bd.name} ${bd.cost ?? ''}`.trim(), build: newBuild(`Cast ${bd.name}`, { type: 'cast', card: id, back: true }, id, bd.spell?.targets ?? [], bd.additionalCost?.sacrifice) });
      }
      // The Adventure half (from your hand only).
      if (d.adventure && o.zone === 'hand') {
        const a = d.adventure;
        const add = (label: string, mode: number | undefined, specs: TargetSpec[]) => {
          const item = (values: Record<string, number>): MenuItem => ({
            group: 'cast', label,
            build: newBuild(`Cast ${a.name}`, { type: 'cast', card: id, adventure: true, ...(mode !== undefined ? { mode } : {}), ...values }, id, specs, a.additionalCost?.sacrifice),
          });
          items.push(xCount(a.cost) ? withAmounts([{ key: 'x', label: 'X', min: 1, start: Math.max(1, Math.min(manaSources(s, p), 20)) }], item) : item({}));
        };
        if (a.spell.modes) a.spell.modes.forEach((m, i) => add(`Cast ${a.name} ${a.cost} — ${m.text}`, i, m.targets ?? []));
        else add(`Cast ${a.name} ${a.cost}`, undefined, a.spell.targets ?? []);
      }
    }
  }
  const zoneOk = (z: string) => (z === 'battlefield' ? o.controller === p : o.owner === p);
  const byX = new Map<string, Map<number, MenuItem>>();
  activatedOf(s, o).forEach(({ ab }, i) => {
    if ((ab.zone ?? 'battlefield') !== o.zone || !zoneOk(o.zone)) return;
    const colors = ab.mana ? manaColorsOf(s, ab, o) : undefined;
    const discardSpec = ab.cost.discard ? { count: ab.cost.discard, another: true, prompt: `Discard ${ab.cost.discard === 1 ? 'a card' : `${ab.cost.discard} cards`}`, filter: () => true, zone: 'hand' as const } : undefined;
    const crewSpec = ab.cost.tapPower ? { count: 99, another: true, prompt: `Crew ${ab.cost.tapPower}: tap creatures with total power ${ab.cost.tapPower}`, filter: (st: GameState, x: GameObject) => !x.tapped && chars(st, x).types.includes('Creature') } : undefined;
    const b = newBuild(ab.text, { type: 'activate', source: id, ability: i }, id, ab.targets ?? [], crewSpec ?? discardSpec ?? ab.cost.exile ?? ab.cost.tapOther ?? ab.cost.sacrifice, colors && colors.length > 1 && !ab.mana?.fixed ? colors : undefined);
    if (ab.mana?.colors && ab.cost.sacrifice) b.colorsFromSacrifice = true;
    if (ab.mana?.pair) b.pair = true;
    if (ab.mana?.combo) b.combo = ab.mana.combo;
    if (discardSpec) b.discardInstead = true;
    if (ab.cost.exile) b.exileInstead = true;
    if (crewSpec) { b.crew = ab.cost.tapPower; b.crewSum = 0; }
    if (ab.cost.tapOther) b.tapInstead = true;
    const it: MenuItem = { group: 'ability', label: ab.text, build: b };
    if (ab.x === undefined) { items.push(it); return; }
    // The same ability for each X: one line, with a number box.
    const same = byX.get(ab.text);
    if (same) same.set(ab.x, it); else { byX.set(ab.text, new Map([[ab.x, it]])); items.push(it); }
  });
  for (const versions of byX.values()) {
    const xs = [...versions.keys()], min = Math.min(...xs), max = Math.max(...xs);
    items[items.indexOf(versions.get(xs[0])!)] = withAmounts([{ key: 'x', label: 'X', min, max, start: Math.max(min, Math.min(manaSources(s, p), max)) }], ({ x }) => versions.get(x)!);
  }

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
    if (chars(s, o).types.includes('Planeswalker')) items.push({ group: 'manual', label: 'Add loyalty counter', override: { op: 'counter', obj: id, counter: 'loyalty', delta: 1 } });
  }
  // A card the engine doesn't automate: let its player add the mana its text makes, by hand.
  if (d.manual && /\badd\b/i.test(d.text ?? '')) {
    const after = (d.text ?? '').split(/\badd\b/i).slice(1).join(' ');
    const kinds = /any (?:one )?(?:color|combination)/.test(after)
      ? (['W', 'U', 'B', 'R', 'G', 'C'] as const)
      : [...new Set([...after.matchAll(/\{([WUBRGC])\}/g)].map((m) => m[1] as ManaType))];
    for (const k of kinds) items.push({ group: 'manual', label: `Add {${k}} to your mana pool`, override: { op: 'mana', player: p, mana: k, count: 1 } });
  }
  for (const z of ['battlefield', 'hand', 'graveyard', 'exile'] as const) if (o.zone !== z) items.push(move(z));
  items.push(move('library', 'top', 'Put on top of library'), move('library', 'bottom', 'Put on bottom of library'));
  return items;
}

/** What the current build step is waiting for. */
export function buildNeed(b: Build): 'color' | 'sacrifice' | 'escape' | 'targets' | 'ready' {
  if (b.colorsFromSacrifice && b.sac && b.sacrifice.length < b.sac.count) return 'sacrifice';
  if (b.colors && !b.action.type.startsWith('cast') && !(b.action as { color?: ManaType }).color) return 'color';
  if (b.pair && b.action.type === 'activate' && !b.action.color2) return 'color';
  if (b.combo && b.action.type === 'activate' && (b.action.colors?.length ?? 0) < b.combo - 1) return 'color';
  if (b.crew !== undefined) { if ((b.crewSum ?? 0) < b.crew) return 'sacrifice'; } else if (b.sac && b.sacrifice.length < b.sac.count) return 'sacrifice';
  if (b.escape && (b.escapeExile?.length ?? 0) < b.escape) return 'escape';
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
  if (need === 'escape') return s.players[p].graveyard.filter((id) => id !== b.sourceId && !b.sacrifice.includes(id)).map((id) => ({ kind: 'object', id }));
  if (need === 'targets') {
    return targetCandidates(s, b.specs[b.step], p, b.sourceId, b.targets, b.action.type === 'cast');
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

/** The one legal choice for a step that needs exactly one target, when there is only one; else null. */
export function loneTarget(s: GameState, p: PlayerId, b: Build): Target | null {
  const spec = b.specs[b.step];
  if (!spec || (spec.min ?? 1) !== 1 || (spec.max ?? 1) !== 1 || b.targets[b.step]?.length) return null;
  const c = buildCandidates(s, p, b);
  return c.length === 1 ? c[0] : null;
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
    : spec.zone === 'stack' ? (spec.alsoBattlefield ? 'a highlighted permanent or spell' : spec.abilities ? 'a highlighted spell or ability on the stack' : 'a highlighted spell on the stack') : 'a highlighted permanent';
  const where = !cands.length ? 'Nothing can be chosen right now.'
    : players && objects ? `Click ${place} or a player's name.`
    : players ? "Click a player's name." : `Click ${place}.`;
  return { title, count, step, where };
}

export const key = (t: Target) => `${t.kind}:${t.id}`;

export function finishBuild(b: Build): Action {
  const a = finished(b);
  return a.type === 'cast' && b.escapeExile?.length ? { ...a, escapeExile: b.escapeExile } : a;
}

function finished(b: Build): Action {
  if (b.action.type === 'turnFaceUp') return b.action;
  if (b.action.type === 'cast' && b.label === 'Play land') return { type: 'playLand', card: b.action.card, ...(b.action.back ? { back: true } : {}) };
  if (b.returnInstead && b.action.type === 'cast') return { ...b.action, targets: b.targets, returned: b.sacrifice };
  if (b.exileInstead && b.action.type === 'activate') return { ...b.action, targets: b.targets, exile: b.sacrifice };
  if (b.discardInstead && b.action.type === 'activate') return { ...b.action, targets: b.targets, discard: b.sacrifice };
  if ((b.crew !== undefined || b.tapInstead) && b.action.type === 'activate') return { ...b.action, targets: b.targets, crew: b.sacrifice };
  // A damage split chosen while casting: targets left at 0 aren't targets at all.
  const div = b.specs.findIndex((sp) => sp.divide);
  if (b.action.type === 'cast' && div >= 0 && b.divide) {
    const chosen = b.targets[div].filter((t) => (b.divide![key(t)] ?? 0) > 0);
    const targets = b.targets.map((l, i) => (i === div ? chosen : l));
    return { ...b.action, targets, sacrifice: b.sac ? b.sacrifice : undefined, divide: chosen.map((t) => b.divide![key(t)]) };
  }
  return { ...b.action, targets: b.targets, sacrifice: b.sac ? b.sacrifice : undefined };
}

/**
 * A creature card in a hand or graveyard whose power and toughness come from an ability (the Lhurgoyfs:
 * "card types in all graveyards"): its size if it were cast now. It counts as gone from where it is.
 * Null for any other card (its printed numbers are on the card).
 */
export function castPT(s: GameState, id: ObjId | null): { power: number; toughness: number } | null {
  const o = id === null ? undefined : s.objects[id];
  if (!o || (o.zone !== 'hand' && o.zone !== 'graveyard' && o.zone !== 'exile')) return null;
  const d = getDef(o.def);
  if (!d.types.includes('Creature')) return null;
  const cdas = (d.statics ?? []).filter((x) => x.layer === '7a' && x.affects(s, o, o));
  if (!cdas.length) return null;
  const without = { ...s, players: s.players.map((pl) => ({ ...pl, graveyard: pl.graveyard.filter((x) => x !== o.id), hand: pl.hand.filter((x) => x !== o.id) })) } as GameState;
  const c = { ...chars(s, o) };
  for (const st of cdas) st.apply(c, without, o, o);
  return { power: c.power, toughness: c.toughness };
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

/**
 * Could p do anything right now besides pass: cast something (instant, flash, from the graveyard...) or use a
 * permanent's ability that isn't just making mana?
 */
export function hasInstantAction(state: GameState, p: PlayerId): boolean {
  if (playableCards(state, p).size) return true;
  for (const id of state.battlefield) {
    const o = state.objects[id];
    if (!o || o.controller !== p) continue;
    const abs = activatedOf(state, o);
    if (!abs.some(({ ab }) => !ab.mana)) continue;
    for (const m of menuFor(state, p, id)) {
      if (m.group !== 'ability' || m.build?.action.type !== 'activate') continue;
      if (abs[m.build.action.ability]?.ab.mana) continue;
      if (menuItemOk(state, p, m, true)) return true;
    }
  }
  return false;
}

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
    const targets = specs.map((sp) => targetCandidates(s, sp, p, id, [], true).slice(0, sp.min ?? 1));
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
/**
 * Where you get priority by default. On the opponent's turn: once attackers are declared (combat tricks,
 * removal) and at their end step (instants), so "pass until next turn" on your turn never skips theirs.
 */
export const DEFAULT_STOPS: PhaseStops = { mine: ['main1', 'beginCombat', 'main2', 'end'], theirs: ['declareAttackers', 'end'] };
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
  if (step === 'declareBlockers' && s.players[p].hand.some((id) => !!s.objects[id] && getDef(s.objects[id].def).altCosts?.some((a) => a.name === 'sneak' && a.condition(s, p)))) return false;
  // A stop at declare attackers only matters once someone attacks.
  if (step === 'declareAttackers' && !s.combat?.attackers?.length) return true;
  // Blocks are in and damage is next: whoever could do something now (sacrifice the Servo that blocked for
  // a Thopter, a pump spell, a removal spell) stops here, whatever their stops say.
  if (step === 'declareBlockers' && s.combat?.attackers?.length && s.step === 'declareBlockers' && hasInstantAction(s, p)) return false;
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
/**
 * A card in p's graveyard that can be cast or activated from there at all (flashback, escape, retrace,
 * a graveyard permission, or an ability like Seasoned Pyromancer's), whether or not it's affordable now.
 */
export function usableFromGraveyard(s: GameState, p: PlayerId, id: ObjId): boolean {
  const o = s.objects[id];
  if (!o || o.zone !== 'graveyard' || o.owner !== p) return false;
  try {
    if (graveyardCost(s, o) !== undefined || graveyardPermit(s, p, o) !== undefined || retraceOf(s, p, o)) return true;
    return activatedOf(s, o).some(({ ab }) => ab.zone === 'graveyard');
  } catch { return false; }
}

export function playableCards(state: GameState, p: PlayerId): Set<ObjId> {
  const s = withAutoPay(state);
  const out = new Set<ObjId>();
  if (s.pending?.kind !== 'priority' || s.pending.player !== p) return out;
  const ids = [
    ...s.players[p].hand,
    ...s.mayPlay.filter((m) => m.player === p && m.untilTurn >= s.turn).map((m) => m.id),
    ...s.players[p].graveyard.filter((id) => usableFromGraveyard(s, p, id)),
    ...s.players[p].library.slice(0, 1).filter((id) => s.objects[id] && libraryTopPermit(s, p, s.objects[id]) !== undefined),
    ...(s.players[p].companion ?? []), // its {3} special action
  ];
  for (const id of ids) {
    if (!s.objects[id]) continue;
    // Try each way of casting it with the first legal choices.
    for (const m of menuFor(s, p, id)) {
      if ((m.group !== 'cast' && !(m.group === 'ability' && (s.objects[id].zone === 'companion' || s.objects[id].zone === 'graveyard'))) || !m.build) continue;
      const b = m.build;
      try {
        const targets = b.specs.map((sp) => targetCandidates(s, sp, p, id, [], b.action.type === 'cast').slice(0, sp.min ?? 1));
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
  /lands are played/, /mode/, /only one loyalty ability/, /not enough loyalty/,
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
    const targets = b.specs.map((sp) => targetCandidates(s, sp, p, b.sourceId, [], b.action.type === 'cast').slice(0, sp.min ?? 1));
    if (targets.some((t, i) => t.length < (b.specs[i].min ?? 1))) return false;
    const chosen = b.sac ? s.battlefield.filter((x) => s.objects[x].controller === p && (!b.sac!.another || x !== b.sourceId) && b.sac!.filter(s, s.objects[x], b.sourceId)).slice(0, b.sac.count) : [];
    const a = finishBuild({ ...b, targets, sacrifice: chosen, step: b.specs.length });
    const withColor = a.type === 'activate' && b.colors?.length && !a.color ? { ...a, color: b.colors[0], ...(b.pair ? { color2: b.colors[0] } : {}), ...(b.combo ? { colors: Array(b.combo - 1).fill(b.colors[0]) } : {}) } : a;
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
