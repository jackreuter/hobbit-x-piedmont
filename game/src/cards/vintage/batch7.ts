// Vintage cube cards, batch 7: converge and sunburst, divided damage, escalate, and assorted artifacts and lands.
import { activatedOf, manaColorsOf } from '../../engine/abilities';
import type { CardDef, Ctx, ModeDef } from '../../engine/def';
import { addCounters, addMana, atNextEndStep, attach, dealDamage, discard, draw, firstObj, gainLife, loseLife, makeTokens, pump, sacrifice, T } from '../../engine/effects';
import { announcedSplit } from '../../engine/engine';
import { manaValue } from '../../engine/mana';
import { getDef, register, registerSpecial } from '../../engine/registry';
import { randInt } from '../../engine/rng';
import { animate, chars, exists, log, moveObject, obj, opponent } from '../../engine/state';
import type { ManaType, ObjId, PlayerId } from '../../engine/types';
import { etb, hasSubtype, hasType, isCreatureObj, srcSnap, TT } from '../lib';
import { chooseModes } from './modal';
import { vintageCard } from './index';

const converge = (c: Ctx) => Number(c.item?.extra?.converge ?? 0);
const isPermanentCard = (def: string) => getDef(def).types.some((t) => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].includes(t));
const remember = (c: Ctx, key: string, id: ObjId) => {
  const src = c.s.objects[c.sourceId];
  if (src?.zone === 'battlefield') src.memory = { ...(src.memory ?? {}), [key]: `${src.memory?.[key] ?? ''}${id},` };
};
const remembered = (s: Ctx['s'], self: { memory?: Record<string, string | number> }, key: string, zone: 'exile') =>
  String(self.memory?.[key] ?? '').split(',').filter(Boolean).map(Number).filter((id) => exists(s, id, zone));

registerSpecial('sacrificeReanimated', {
  text: () => 'Sacrifice the creature put onto the battlefield with Emperor of Bones',
  resolve: (c, d) => { const id = Number(d.id); if (exists(c.s, id, 'battlefield')) sacrifice(c.s, id); },
});

const BRUTALITY: ModeDef[] = [
  { text: 'Target opponent reveals their hand. You choose an instant or sorcery card from it. That player discards that card.', targets: [T.opponent()], resolve: (c) => {
    const t = c.targets[0]?.[0];
    const p = t?.kind === 'player' ? t.id : opponent(c.controller);
    const hand = [...c.s.players[p].hand];
    const options = hand.filter((id) => getDef(c.s.objects[id].def).types.some((k) => k === 'Instant' || k === 'Sorcery'));
    const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Choose an instant or sorcery card to discard', options, min: options.length ? 1 : 0, max: options.length ? 1 : 0, reveal: hand });
    if (pick !== undefined) discard(c.s, pick);
  } },
  { text: 'Target creature gets -2/-2 until end of turn.', targets: [T.creature()], resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) pump(c.s, [id], -2, -2); } },
  { text: 'Target opponent loses 2 life and you gain 2 life.', targets: [T.opponent()], resolve: (c) => {
    const t = c.targets[0]?.[0];
    loseLife(c.s, t?.kind === 'player' ? t.id : opponent(c.controller), 2);
    gainLife(c.s, c.controller, 2);
  } },
];
/** Escalate: each mode beyond the first costs a discard (paid here as the spell resolves). */
/** Escalate—discard a card: the modes, one per combination; `escalateDiscards[mode]` is how many cards that costs. */
const escalated = (modes: ModeDef[]): ModeDef[] => [1, 2, 3].flatMap((k) => chooseModes(modes, k).map((m) => ({
  ...m,
  text: k > 1 ? `${m.text} (escalate: discard ${k - 1})` : m.text,
})));
const escalateDiscards = (modes: ModeDef[]): number[] => [1, 2, 3].flatMap((k) => chooseModes(modes, k).map(() => k - 1));
/** Escalate's discards are an additional cost, paid as the spell is cast. */
const escalateCost = (modes: ModeDef[]): Pick<CardDef, 'castingCost' | 'canPayCastingCost'> => {
  const need = escalateDiscards(modes);
  return {
    canPayCastingCost: (s, p, source, mode) => s.players[p].hand.filter((id) => id !== source).length >= (need[mode ?? 0] ?? 0),
    castingCost: (c) => {
      const n = need[c.mode ?? 0] ?? 0;
      for (let i = 0; i < n; i++) {
        const hand = c.s.players[c.controller].hand.filter((id) => id !== c.sourceId);
        if (!hand.length) break;
        const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `Escalate: discard a card (${i + 1} of ${n})`, options: hand, min: 1, max: 1 });
        if (d !== undefined) discard(c.s, d);
      }
      return { escalated: n };
    },
  };
};

export const BATCH7: CardDef[] = [
  vintageCard('mh2-25', { // Prismatic Ending
    spell: { targets: [T.where('Target nonland permanent', (s, o) => !chars(s, o).types.includes('Land'))], resolve: (c) => {
      const id = firstObj(c);
      if (id === undefined || !exists(c.s, id, 'battlefield')) return;
      if (chars(c.s, obj(c.s, id)).manaValue <= converge(c)) moveObject(c.s, id, 'exile');
      else log(c.s, `Prismatic Ending: only ${converge(c)} color${converge(c) === 1 ? '' : 's'} of mana were spent`);
    } },
  }),
  vintageCard('sos-307', { // Together as One
    spell: { targets: [T.player('Target player who draws X cards'), TT.any('Any target dealt X damage')], resolve: (c) => {
      const x = converge(c);
      const p = c.targets[0]?.[0];
      if (p?.kind === 'player') draw(c.s, p.id, x);
      const t = c.targets[1]?.[0];
      if (t && x) dealDamage(c.s, srcSnap(c), t, x);
      gainLife(c.s, c.controller, x);
    } },
  }),
  vintageCard('5dn-143', { // Pentad Prism
    onResolve: (s, id, item) => { const n = Number(item.extra?.converge ?? 0); if (n && exists(s, id, 'battlefield')) addCounters(s, id, 'charge', n); },
    activated: [{ text: 'Remove a charge counter from this artifact: Add one mana of any color.', cost: { removeCounter: { counter: 'charge', count: 1 } }, mana: { produce: 'any' } }],
  }),
  vintageCard('ice-289', { // Fire Covenant
    castingCost: (c) => {
      const max = c.s.players[c.controller].life;
      // X is the damage divided among the targets while casting; without a split (bots), it's asked.
      const x = c.divide ? Math.min(max, c.divide.reduce((n, d) => n + d, 0))
        : c.ask<number>(c.controller, { kind: 'option', prompt: 'Fire Covenant: pay X life', options: Array.from({ length: Math.min(max, 20) + 1 }, (_, i) => String(i)) });
      loseLife(c.s, c.controller, x);
      log(c.s, `${c.s.players[c.controller].name} pays ${x} life`);
      return { x };
    },
    spell: { targets: [{ ...T.creature('Any number of target creatures'), min: 0, max: 10, divide: {} }], resolve: (c) => {
      const x = Number(c.item?.extra?.x ?? 0);
      const ids = (c.targets[0] ?? []).flatMap((t) => (t.kind === 'object' && exists(c.s, t.id, 'battlefield') ? [t.id] : []));
      if (!x || !ids.length) return;
      const announced = announcedSplit(c.item, ids.map((id) => ({ kind: 'object', id })));
      const split = announced ?? (ids.length === 1 ? [x] : c.ask<number[]>(c.controller, { kind: 'divide', prompt: `Divide ${x} damage among the targets`, source: c.sourceId, options: ids,
        lethal: ids.map((id) => Math.max(1, chars(c.s, obj(c.s, id)).toughness - obj(c.s, id).damage)), minimum: x >= ids.length ? 1 : 0, total: x } as never));
      ids.forEach((id, i) => { if ((split[i] ?? 0) > 0) dealDamage(c.s, srcSnap(c), { kind: 'object', id }, split[i]); });
    } },
  }),
  vintageCard('emn-85', { // Collective Brutality
    ...escalateCost(BRUTALITY),
    spell: { modes: escalated(BRUTALITY) },
  }),
  vintageCard('lea-188', { // Channel (the {C} comes from the "channel" action: a button by your name this turn)
    spell: { resolve: (c) => { c.s.turnFlags[`channel:${c.controller}`] = true; log(c.s, `${c.s.players[c.controller].name} may pay 1 life for {C} any time this turn`); } },
  }),
  vintageCard('vis-137', { // Squandered Resources
    activated: [{ text: 'Sacrifice a land: Add one mana of any type the sacrificed land could produce.',
      cost: { sacrifice: { count: 1, prompt: 'Sacrifice a land', filter: (s, o) => chars(s, o).types.includes('Land') } },
      // Before a land is chosen (menus), what any of your lands could make.
      mana: { produce: ['W', 'U', 'B', 'R', 'G', 'C'], colors: (s, self, sacrificed) => {
        const lands = sacrificed.length ? sacrificed : s.battlefield.filter((id) => s.objects[id].controller === self.controller && id !== self.id && chars(s, s.objects[id]).types.includes('Land'));
        return [...new Set(lands.flatMap((id) => activatedOf(s, s.objects[id]).flatMap(({ ab }) => (ab.mana ? (ab.mana.fixed ? Object.keys(ab.mana.fixed) as ManaType[] : manaColorsOf(s, ab, s.objects[id])) : []))))];
      } } }],
  }),
  vintageCard('mh3-215', { // Arena of Glory
    entersTapped: (s, p) => !s.battlefield.some((id) => s.objects[id].controller === p && hasSubtype(s.objects[id], 'Mountain')),
    activated: [{ text: '{R}, {T}, Exert this land: Add {R}{R}. If any of that mana is spent on a creature spell, it gains haste until end of turn.', cost: { mana: '{R}', tap: true },
      mana: { produce: ['R'], amount: 2, restrict: 'haste', after: (_s, self, p) => { self.memory = { ...(self.memory ?? {}), skipUntapPlayer: p }; } } }],
  }),
  vintageCard('woe-261', { // Restless Vinestalk
    entersTapped: true,
    activated: [{ text: '{3}{G}{U}: Until end of turn, this land becomes a 5/5 green and blue Plant creature with trample. It\'s still a land.', cost: { mana: '{3}{G}{U}' }, resolve: (c) => {
      if (!exists(c.s, c.sourceId, 'battlefield')) return;
      const objs = [c.sourceId];
      c.s.effects.push({ id: c.s.nextId++, kind: 'types', objs, addTypes: ['Creature'], until: 'eot', timestamp: c.s.timestamp++ });
      c.s.effects.push({ id: c.s.nextId++, kind: 'basept', objs, power: 5, toughness: 5, until: 'eot', timestamp: c.s.timestamp++ });
      c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs, keywords: ['trample'], until: 'eot', timestamp: c.s.timestamp++ });
    } }],
    triggers: [{ text: 'Whenever this land attacks, up to one other target creature has base power and toughness 3/3 until end of turn.',
      on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id,
      targets: [{ ...T.creature('Up to one other target creature'), min: 0, max: 1 }],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined && id !== c.sourceId && exists(c.s, id, 'battlefield')) c.s.effects.push({ id: c.s.nextId++, kind: 'basept', objs: [id], power: 3, toughness: 3, until: 'eot', timestamp: c.s.timestamp++ }); } }],
  }),
  vintageCard('eld-138', { // Robber of the Rich
    triggers: [{ text: 'Whenever this creature attacks, if defending player has more cards in hand than you, exile the top card of their library. During any turn you attacked with a Rogue, you may cast that card and you may spend mana as though it were mana of any color to cast that spell.',
      on: (s, e, self) => e.kind === 'attacks' && e.attacker === self.id && s.players[opponent(self.controller)].hand.length > s.players[self.controller].hand.length,
      resolve: (c) => {
        const top = c.s.players[opponent(c.controller)].library[0];
        if (top === undefined) return;
        const land = hasType(c.s.objects[top], 'Land');
        const n = moveObject(c.s, top, 'exile');
        // "During any turn you attacked with a Rogue, you may cast that card" (lands can't be cast).
        if (n !== null && !land) c.s.mayPlay.push({ id: n, player: c.controller, untilTurn: 1e9, anyType: true, rogueTurnsOnly: true });
      } }],
  }),
  vintageCard('mh3-85', { // Crabomination
    altCosts: [{ name: 'emerge', cost: '{5}{B}{B}', condition: () => true, reduceBySacrifice: true, sacrifice: { count: 1, prompt: 'Emerge: sacrifice an artifact', filter: (s, o) => chars(s, o).types.includes('Artifact') } }],
    triggers: [etb('When this creature enters, target opponent exiles the top card of their library, a card at random from their graveyard, and a card at random from their hand. You may cast a spell from among cards exiled this way without paying its mana cost.', (c) => {
      const t = c.targets[0]?.[0];
      const p: PlayerId = t?.kind === 'player' ? t.id : opponent(c.controller);
      const pl = c.s.players[p];
      const picks = [pl.library[0], pl.graveyard.length ? pl.graveyard[randInt(c.s, pl.graveyard.length)] : undefined, pl.hand.length ? pl.hand[randInt(c.s, pl.hand.length)] : undefined];
      const group = `crab:${c.s.nextId++}`;
      for (const id of picks) {
        if (id === undefined || !c.s.objects[id]) continue;
        const land = hasType(c.s.objects[id], 'Land');
        const n = moveObject(c.s, id, 'exile');
        if (n !== null && !land) c.s.mayPlay.push({ id: n, player: c.controller, untilTurn: c.s.turn, free: true, group });
      }
    }, { targets: [T.opponent()] })],
  }),
  vintageCard('mh3-90', { // Emperor of Bones
    triggers: [
      { text: 'At the beginning of combat on your turn, exile up to one target card from a graveyard.',
        on: (_s, e, self) => e.kind === 'step' && e.step === 'beginCombat' && e.active === self.controller,
        targets: [TT.cardInGraveyard('Up to one target card in a graveyard', () => true, { min: 0, max: 1 })],
        resolve: (c) => { const id = firstObj(c); if (id === undefined || !exists(c.s, id, 'graveyard')) return; const n = moveObject(c.s, id, 'exile'); if (n !== null) remember(c, 'boned', n); } },
      { text: 'Whenever one or more +1/+1 counters are put on this creature, put a creature card exiled with this creature onto the battlefield under your control with a finality counter on it. It gains haste. Sacrifice it at the beginning of the next end step.',
        on: (_s, e, self) => e.kind === 'counters' && e.obj === self.id && e.counter === '+1/+1' && e.amount > 0,
        resolve: (c) => {
          const self = c.s.objects[c.sourceId];
          const options = self ? remembered(c.s, self, 'boned', 'exile').filter((id) => hasType(c.s.objects[id], 'Creature')) : [];
          if (!options.length) return;
          const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Put a creature card exiled with Emperor of Bones onto the battlefield', options, min: 1, max: 1 });
          if (pick === undefined) return;
          const n = moveObject(c.s, pick, 'battlefield', { controller: c.controller, counters: { finality: 1 }, memory: { exileIfDies: c.s.turn } });
          if (n === null) return;
          c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs: [n], keywords: ['haste'], until: 'eot', timestamp: c.s.timestamp++ });
          atNextEndStep(c, { name: 'sacrificeReanimated', data: { id: n } });
        } },
    ],
    activated: [{ text: '{1}{B}: Adapt 2. (If this creature has no +1/+1 counters on it, put two +1/+1 counters on it.)', cost: { mana: '{1}{B}' }, resolve: (c) => {
      const o = c.s.objects[c.sourceId];
      if (o?.zone === 'battlefield' && !(o.counters['+1/+1'] ?? 0)) addCounters(c.s, o.id, '+1/+1', 2);
    } }],
  }),
  vintageCard('dsk-326', { // Ghost Vacuum
    activated: [
      { text: '{T}: Exile target card from a graveyard.', cost: { tap: true }, targets: [TT.cardInGraveyard('Target card in a graveyard', () => true)],
        resolve: (c) => { const id = firstObj(c); if (id === undefined || !exists(c.s, id, 'graveyard')) return; const n = moveObject(c.s, id, 'exile'); if (n !== null) remember(c, 'vacuumed', n); } },
      { text: '{6}, {T}, Sacrifice this artifact: Put each creature card exiled with this artifact onto the battlefield under your control with a flying counter on it. Each of them is a 1/1 Spirit in addition to its other types. Activate only as a sorcery.',
        cost: { mana: '{6}', tap: true, sacrificeSelf: true }, sorcery: true,
        resolve: (c) => {
          for (const id of remembered(c.s, c.source, 'vacuumed', 'exile')) if (hasType(c.s.objects[id], 'Creature')) { const n = moveObject(c.s, id, 'battlefield', { controller: c.controller, counters: { flying: 1 } }); if (n !== null) animate(c.s, n, 1, 1, 'Spirit'); }
        } },
    ],
  }),
  vintageCard('neo-26', { // Lion Sash
    statics: [
      { text: "Reconfigure: while attached, this isn't a creature.", layer: 4, affects: (s, self, o) => self.id === o.id && o.attachedTo !== null && exists(s, o.attachedTo, 'battlefield'),
        apply: (c) => { c.types = c.types.filter((t) => t !== 'Creature'); c.subtypes = c.subtypes.filter((t) => t !== 'Cat'); } },
      { text: 'Equipped creature gets +1/+1 for each +1/+1 counter on this Equipment.', layer: '7c', affects: (_s, self, o) => self.attachedTo === o.id,
        apply: (c, _s, self) => { const n = self.counters['+1/+1'] ?? 0; c.power += n; c.toughness += n; } },
    ],
    activated: [
      { text: 'Reconfigure {2}: Attach to target creature you control. Reconfigure only as a sorcery.', cost: { mana: '{2}' }, sorcery: true,
        condition: (_s, self) => self.attachedTo === null,
        targets: [T.where('Target creature you control', (s, o, p) => o.controller === p && isCreatureObj(s, o))],
        resolve: (c) => { const id = firstObj(c); if (id !== undefined && id !== c.sourceId && exists(c.s, c.sourceId, 'battlefield') && exists(c.s, id, 'battlefield')) attach(c.s, c.sourceId, id); } },
      { text: 'Reconfigure {2}: Unattach from a creature. Reconfigure only as a sorcery.', cost: { mana: '{2}' }, sorcery: true,
        condition: (_s, self) => self.attachedTo !== null,
        resolve: (c) => { const o = c.s.objects[c.sourceId]; if (o?.zone === 'battlefield') o.attachedTo = null; } },
      { text: '{W}: Exile target card from a graveyard. If it was a permanent card, put a +1/+1 counter on this permanent.', cost: { mana: '{W}' },
      targets: [TT.cardInGraveyard('Target card in a graveyard', () => true)],
      resolve: (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'graveyard')) return;
        const permanent = isPermanentCard(c.s.objects[id].def);
        moveObject(c.s, id, 'exile');
        if (permanent && exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, '+1/+1', 1);
      } },
    ],
  }),
  vintageCard('ulg-80', { // Goblin Welder
    activated: [{ text: "{T}: Choose target artifact a player controls and target artifact card in that player's graveyard. That player simultaneously sacrifices the artifact and returns the artifact card to the battlefield.",
      cost: { tap: true },
      targets: [
        T.where('Target artifact', (s, o) => chars(s, o).types.includes('Artifact')),
        TT.cardInGraveyard("Target artifact card in that player's graveyard", (_s, o) => getDef(o.def).types.includes('Artifact')),
      ],
      resolve: (c) => {
        const a = firstObj(c);
        const t = c.targets[1]?.[0];
        const g = t?.kind === 'object' ? t.id : undefined;
        if (a === undefined || g === undefined || !exists(c.s, a, 'battlefield') || !exists(c.s, g, 'graveyard')) return;
        const p = obj(c.s, a).controller;
        if (obj(c.s, g).owner !== p) return;
        sacrifice(c.s, a);
        moveObject(c.s, g, 'battlefield', { controller: p });
      } }],
  }),
  vintageCard('bro-238', { // The Mightstone and Weakstone
    partial: 'Melding with Urza, Lord Protector is by hand.',
    activated: [{ text: "{T}: Add {C}{C}. This mana can't be spent to cast nonartifact spells.", cost: { tap: true }, mana: { produce: ['C'], fixed: { C: 2 }, restrict: 'artifact' } }],
    triggers: [etb('When The Mightstone and Weakstone enters, choose one — draw two cards; or target creature gets -5/-5 until end of turn.', () => {}, {
      modes: [
        { text: 'Draw two cards.', resolve: (c) => draw(c.s, c.controller, 2) },
        { text: 'Target creature gets -5/-5 until end of turn.', targets: [T.creature()], resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) pump(c.s, [id], -5, -5); } },
      ],
    })],
  }),
];

register(...BATCH7);
void isCreatureObj; void makeTokens; void manaValue;
