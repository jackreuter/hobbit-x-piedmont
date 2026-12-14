// A simple rule-based player: keeps sensible hands, plays a land and its biggest spells each turn,
// attacks when it's safe or lethal, blocks to survive or trade well, and aims harmful effects at you.
// It never responds at instant speed or uses non-mana abilities yet. A starting point to improve on.
import type { Action } from '../../engine/engine';
import { canBlock, mustAttackers } from '../../engine/engine';
import { manaValue } from '../../engine/mana';
import { getDef } from '../../engine/registry';
import { chars, obj } from '../../engine/state';
import type { GameObject, GameState, ObjId, PlayerId, Target } from '../../engine/types';
import type { BotContext, BotPolicy } from '../types';

export const HARMFUL = /destroy|damage|exile|sacrifices?|-\d+\/-\d+|gets -|fights?|tap target|return target .* to its owner's hand|counter target|loses? \d+ life|can't block|discard/i;

const isCreature = (s: GameState, o: GameObject) => chars(s, o).types.includes('Creature');
const creaturesOf = (s: GameState, p: PlayerId) => s.battlefield.map((id) => obj(s, id)).filter((o) => o.controller === p && isCreature(s, o));
const power = (s: GameState, o: GameObject) => chars(s, o).power;
const toughness = (s: GameState, o: GameObject) => chars(s, o).toughness - o.damage;
const has = (s: GameState, o: GameObject, k: string) => (chars(s, o).keywords as Set<string>).has(k);
const value = (s: GameState, o: GameObject) => manaValue(getDef(o.def).cost) + power(s, o) + chars(s, o).toughness / 2;
const isLand = (s: GameState, id: ObjId) => !!s.objects[id] && getDef(s.objects[id].def).types.includes('Land');

/** How much we like these targets for an effect: harmful effects should hit the opponent's side. */
export function targetScore(s: GameState, seat: PlayerId, targets: Target[], harmful: boolean): number {
  let n = 0;
  for (const t of targets) {
    const mine = t.kind === 'player' ? t.id === seat : s.objects[t.id]?.controller === seat;
    const weight = t.kind === 'object' && s.objects[t.id] ? 1 + value(s, s.objects[t.id]) / 10 : 1;
    n += (mine === harmful ? -1 : 1) * weight;
  }
  return n;
}

export function cardText(s: GameState, id: ObjId): string {
  const o = s.objects[id];
  return o ? getDef(o.def).text ?? '' : '';
}

export function answerQuestion(ctx: BotContext): Action | undefined {
  const { view: s, seat } = ctx;
  if (s.pending?.kind !== 'question') return;
  const q = s.pending.question;
  if (q.kind === 'yesno') {
    if (q.mulligan !== undefined) {
      const lands = s.players[seat].hand.filter((id) => isLand(s, id)).length;
      const keep = q.mulligan >= 2 || (lands >= 2 && lands <= 5);
      return { type: 'answer', value: keep };
    }
    return { type: 'answer', value: !q.preferNo };
  }
  if (q.kind === 'targets') {
    const harmful = HARMFUL.test(q.from?.text ?? q.prompt);
    const answers = ctx.candidates().filter((a): a is Extract<Action, { type: 'answer' }> => a.type === 'answer');
    let best: Action | undefined, bestScore = -Infinity;
    for (const a of answers) {
      const picked = (a.value as number[]).map((i) => q.options[i]);
      const score = targetScore(s, seat, picked, harmful);
      if (score > bestScore) { best = a; bestScore = score; }
    }
    return best;
  }
  if (q.kind === 'objects' && q.mulligan !== undefined) {
    // Bottom the most expensive cards (keeping lands unless there are too many).
    const hand = [...q.options].sort((a, b) => manaValue(getDef(s.objects[b].def).cost) - manaValue(getDef(s.objects[a].def).cost));
    return { type: 'answer', value: hand.slice(0, q.min) };
  }
  return ctx.candidates()[0];
}

/** Combat damage a creature deals to a player if unblocked: double strike hits twice. */
const damage = (s: GameState, o: GameObject) => Math.max(0, power(s, o)) * (has(s, o, 'double strike') ? 2 : 1);

function declareAttackers(ctx: BotContext): Action | undefined {
  return chooseAttackers(ctx.view, ctx.seat, ctx.isLegal);
}

/** Attack with what's safe (nothing that can block it would kill it and live), or everything if it's lethal. */
export function chooseAttackers(s: GameState, seat: PlayerId, isLegal: (a: Action) => boolean): Action | undefined {
  if (s.pending?.kind !== 'attackers') return;
  const opp = (1 - seat) as PlayerId;
  const blockers = creaturesOf(s, opp).filter((o) => !o.tapped);
  const options = s.pending.options.map((id) => obj(s, id));
  const total = options.reduce((n, o) => n + damage(s, o), 0);
  const lethal = total >= s.players[opp].life && blockers.length === 0;
  const attackers = options.filter((a) => {
    if (power(s, a) <= 0) return false;
    if (lethal) return true;
    const able = blockers.filter((b) => canBlock(s, b, a));
    // Safe: nothing that can block it would kill it without dying itself.
    return able.every((b) => power(s, b) < toughness(s, a) && !has(s, b, 'deathtouch')) || able.length === 0;
  }).map((o) => o.id);
  const must = mustAttackers(s, s.pending.options); // goaded, "attacks each combat if able"
  for (const id of must) if (!attackers.includes(id)) attackers.push(id);
  // Not going for the kill: spend attackers on the opponent's planeswalkers, the easiest to finish off first,
  // while it takes no more than what's needed (the rest still go at the player).
  const at: Record<ObjId, ObjId> = {};
  if (!lethal) {
    const walkers = s.battlefield.map((id) => s.objects[id])
      .filter((o) => o.controller === opp && chars(s, o).types.includes('Planeswalker'))
      .sort((a, b) => (a.counters.loyalty ?? 0) - (b.counters.loyalty ?? 0));
    const free = [...attackers].sort((a, b) => power(s, obj(s, b)) - power(s, obj(s, a)));
    for (const pw of walkers) {
      let need = pw.counters.loyalty ?? 0;
      while (need > 0 && free.length) {
        const id = free.shift()!;
        at[id] = pw.id;
        need -= Math.max(0, power(s, obj(s, id)));
      }
    }
  }
  const choice: Action = { type: 'attack', attackers, ...(Object.keys(at).length ? { at } : {}) };
  if (isLegal(choice)) return choice;
  const plain: Action = { type: 'attack', attackers };
  return isLegal(plain) ? plain : { type: 'attack', attackers: must };
}

function declareBlockers(ctx: BotContext): Action | undefined {
  return chooseBlocks(ctx.view, ctx.seat, ctx.isLegal);
}

/** Block where the blocker survives or trades fairly; chump only to avoid dying. */
export function chooseBlocks(s: GameState, seat: PlayerId, isLegal: (a: Action) => boolean): Action | undefined {
  if (s.pending?.kind !== 'blockers' || !s.combat) return;
  const attackers = s.combat.attackers.map((id) => obj(s, id)).sort((a, b) => damage(s, b) - damage(s, a));
  const free = new Set(s.pending.options);
  const blocks: { blocker: ObjId; attacker: ObjId }[] = [];
  let incoming = attackers.reduce((n, a) => n + damage(s, a), 0);
  const life = s.players[seat].life;
  for (const a of attackers) {
    const able = [...free].map((id) => obj(s, id)).filter((b) => canBlock(s, b, a));
    const kills = (x: GameObject, y: GameObject) => power(s, x) >= toughness(s, y) || (has(s, x, 'deathtouch') && power(s, x) > 0);
    const good = able.find((b) => !kills(a, b))                                     // survives
      ?? able.find((b) => kills(b, a) && value(s, b) <= value(s, a));                // fair trade
    const chump = incoming >= life ? able.sort((x, y) => value(s, x) - value(s, y))[0] : undefined;
    const b = good ?? chump;
    if (!b) continue;
    blocks.push({ blocker: b.id, attacker: a.id });
    free.delete(b.id);
    if (!has(s, a, 'trample')) incoming -= damage(s, a);
  }
  // Drop blocks from the end until the set is legal (menace and the like).
  while (blocks.length) {
    const choice: Action = { type: 'block', blocks: [...blocks] };
    if (isLegal(choice)) return choice;
    blocks.pop();
  }
  return { type: 'block', blocks: [] };
}

function takePriority(ctx: BotContext): Action | undefined {
  const { view: s, seat } = ctx;
  const pass: Action = { type: 'pass' };
  const mainPhase = s.step === 'main1' || s.step === 'main2';
  if (s.active !== seat || !mainPhase || s.stack.length) return pass;
  const actions = ctx.candidates();
  const land = actions.find((a) => a.type === 'playLand');
  if (land) return land;
  // Cast the most expensive spell we can; among ways to cast it, the best-aimed targets.
  const casts = actions.filter((a): a is Extract<Action, { type: 'cast' }> => a.type === 'cast');
  let best: Action | undefined, bestScore = -Infinity;
  for (const c of casts) {
    const o = s.objects[c.card];
    if (!o) continue;
    const harmful = HARMFUL.test(cardText(s, c.card));
    const aim = targetScore(s, seat, (c.targets ?? []).flat(), harmful);
    if (c.targets?.flat().length && aim < 0) continue; // only bad targets available: hold it
    const score = manaValue(getDef(o.def).cost) * 10 + (c.x ?? 0) * 5 + (c.kicked ?? 0) * 3 + aim;
    if (score > bestScore) { best = c; bestScore = score; }
  }
  if (best) return best;
  // Non-mana abilities are left alone for now; mana is paid automatically for the bot.
  return pass;
}

export const basicPolicy: BotPolicy = {
  id: 'basic',
  label: 'Basic',
  decide(ctx) {
    switch (ctx.view.pending?.kind) {
      case 'question': return answerQuestion(ctx);
      case 'attackers': return declareAttackers(ctx);
      case 'blockers': return declareBlockers(ctx);
      case 'priority': return takePriority(ctx);
      default: return undefined;
    }
  },
};
