// More vintage cube creatures.
import type { CardDef, Ctx, TriggerDef } from '../../engine/def';
import { addCounters, dealDamage, discard, draw, firstObj, gainLife, makeTokens, pump, surveil, T } from '../../engine/effects';
import { getDef, register } from '../../engine/registry';
import { chars, exists } from '../../engine/state';
import type { GameState, ObjId, PlayerId } from '../../engine/types';
import { etb, isCreatureObj, srcSnap } from '../lib';
import { vintageCard } from './index';

/** Delirium: four or more card types among cards in p's graveyard. */
const delirium = (s: GameState, p: PlayerId) => new Set(s.players[p].graveyard.flatMap((id) => getDef(s.objects[id].def).types)).size >= 4;

const pestDies: TriggerDef = { text: 'When this token dies, you gain 1 life.', lookBack: true, on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id === self.id, resolve: (c) => gainLife(c.s, c.controller, 1) };

/** Figure of Destiny / Figure of Fable: each ability moves it to a stage (if it's at the stage before). */
function figure(stages: { cost: string; pt: [number, number]; text: string; keywords?: string[] }[]): Partial<CardDef> {
  return {
    activated: stages.map((st, i) => ({
      text: st.text, cost: { mana: st.cost },
      resolve: (c: Ctx) => {
        const o = c.s.objects[c.sourceId];
        if (!o || o.zone !== 'battlefield') return;
        if (i > 0 && Number(o.memory?.stage ?? 0) < i) return; // "If this creature is a Spirit/Scout..."
        o.memory = { ...(o.memory ?? {}), stage: Math.max(i + 1, Number(o.memory?.stage ?? 0)) };
      },
    })),
    statics: [{
      text: 'Its base power and toughness (and keywords) come from the last stage it reached.', layer: '7b',
      affects: (_s, self, o) => self.id === o.id && Number(self.memory?.stage ?? 0) > 0,
      apply: (c, _s, self) => { const st = stages[Number(self.memory?.stage) - 1]; c.power = st.pt[0]; c.toughness = st.pt[1]; for (const k of st.keywords ?? []) c.keywords.add(k as never); },
    }],
  };
}

export const CREATURE2_TOKENS: CardDef[] = [
  { key: 'token-blood', name: 'Blood', token: true, colors: [], types: ['Artifact'], subtypes: ['Blood'],
    activated: [{ text: '{1}, {T}, Discard a card, Sacrifice this token: Draw a card.', cost: { mana: '{1}', tap: true, discard: 1, sacrificeSelf: true }, resolve: (c) => draw(c.s, c.controller, 1) }] },
  { key: 'token-pest', name: 'Pest', token: true, colors: ['B', 'G'], types: ['Creature'], subtypes: ['Pest'], power: 1, toughness: 1, triggers: [pestDies] },
  { key: 'token-human', name: 'Human', token: true, colors: ['W'], types: ['Creature'], subtypes: ['Human'], power: 1, toughness: 1 },
];

export const CREATURES2: CardDef[] = [
  vintageCard('mh2-121', { // Dragon's Rage Channeler
    partial: 'With delirium it must attack each combat: do that by hand.',
    triggers: [{ text: 'Whenever you cast a noncreature spell, surveil 1.', on: (_s, e, self) => e.kind === 'cast' && e.controller === self.controller && !e.types.includes('Creature'), resolve: (c) => surveil(c, 1) }],
    statics: [{ text: 'Delirium — +2/+2 and flying.', layer: '7c', affects: (s, self, o) => self.id === o.id && delirium(s, self.controller), apply: (c) => { c.power += 2; c.toughness += 2; c.keywords.add('flying'); } }],
  }),
  vintageCard('eld-171', { // Questing Beast
    partial: "Combat damage from your creatures can't be prevented: nothing in the cube prevents it yet.",
    blockRestriction: (s, _attacker, blocker) => chars(s, blocker).power > 2,
    triggers: [{
      text: 'Whenever Questing Beast deals combat damage to an opponent, it deals that much damage to target planeswalker that player controls.',
      on: (_s, e, self) => e.kind === 'damage' && e.combat && e.source.id === self.id && e.target.kind === 'player' && e.target.id !== self.controller,
      targets: [T.where('Target planeswalker that player controls', (s, o, c) => chars(s, o).types.includes('Planeswalker') && o.controller !== c)],
      resolve: (c) => { const id = firstObj(c); const e = c.event; if (id !== undefined && e?.kind === 'damage') dealDamage(c.s, srcSnap(c), { kind: 'object', id }, e.amount); },
    }],
  }),
  vintageCard('vow-232', { // Bloodtithe Harvester
    triggers: [etb('When this creature enters, create a Blood token.', (c) => void makeTokens(c.s, 'token-blood', c.controller))],
    activated: [{ text: '{T}, Sacrifice this creature: Target creature gets -X/-X until end of turn, where X is twice the number of Blood tokens you control. Activate only as a sorcery.',
      cost: { tap: true, sacrificeSelf: true }, sorcery: true, targets: [T.creature()],
      resolve: (c) => {
        const id = firstObj(c);
        const x = 2 * c.s.battlefield.filter((b) => c.s.objects[b].controller === c.controller && c.s.objects[b].def === 'token-blood').length;
        if (id !== undefined && x) pump(c.s, [id], -x, -x);
      } }],
  }),
  vintageCard('mid-1', { // Adeline, Resplendent Cathar
    statics: [{ text: "Adeline's power is equal to the number of creatures you control.", layer: '7a', affects: (_s, self, o) => self.id === o.id, apply: (c, s, self) => { c.power = s.battlefield.filter((id) => s.objects[id].controller === self.controller && isCreatureObj(s, s.objects[id])).length; } }],
    triggers: [{
      text: 'Whenever you attack, for each opponent, create a 1/1 white Human creature token that’s tapped and attacking that player or a planeswalker they control.',
      on: (_s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller,
      resolve: (c) => {
        const [t] = makeTokens(c.s, 'token-human', c.controller, 1, { tapped: true });
        if (t !== undefined && c.s.combat) c.s.combat.attackers.push(t);
      },
    }],
  }),
  vintageCard('stx-306', { // Sedgemoor Witch
    partial: 'Ward—Pay 3 life is by hand.',
    triggers: [{ text: 'Magecraft — Whenever you cast or copy an instant or sorcery spell, create a 1/1 black and green Pest creature token with "When this token dies, you gain 1 life."',
      on: (_s, e, self) => e.kind === 'cast' && e.controller === self.controller && e.types.some((t) => t === 'Instant' || t === 'Sorcery'),
      resolve: (c) => void makeTokens(c.s, 'token-pest', c.controller) }],
  }),
  vintageCard('dsk-136', { // Fear of Missing Out
    partial: 'The delirium extra combat is by hand.',
    triggers: [etb('When this creature enters, discard a card, then draw a card.', (c) => {
      const hand = c.s.players[c.controller].hand;
      if (hand.length) { const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Discard a card', options: [...hand], min: 1, max: 1 }); if (d !== undefined) discard(c.s, d); }
      draw(c.s, c.controller, 1);
    })],
  }),
  vintageCard('eve-139', { // Figure of Destiny
    partial: 'Its creature types (Kithkin Spirit Warrior Avatar) are not added.',
    ...figure([
      { cost: '{R/W}', pt: [2, 2], text: '{R/W}: This creature becomes a Kithkin Spirit with base power and toughness 2/2.' },
      { cost: '{R/W}{R/W}{R/W}', pt: [4, 4], text: '{R/W}{R/W}{R/W}: If this creature is a Spirit, it becomes a Kithkin Spirit Warrior with base power and toughness 4/4.' },
      { cost: '{R/W}{R/W}{R/W}{R/W}{R/W}{R/W}', pt: [8, 8], keywords: ['flying', 'first strike'], text: '{R/W}{R/W}{R/W}{R/W}{R/W}{R/W}: If this creature is a Warrior, it becomes a Kithkin Spirit Warrior Avatar with base power and toughness 8/8, flying, and first strike.' },
    ]),
  }),
  vintageCard('ecl-372', { // Figure of Fable
    partial: 'Its creature types are not added, and protection from opponents at the last stage is by hand.',
    ...figure([
      { cost: '{G/W}', pt: [2, 3], text: '{G/W}: This creature becomes a Kithkin Scout with base power and toughness 2/3.' },
      { cost: '{1}{G/W}{G/W}', pt: [4, 5], text: '{1}{G/W}{G/W}: If this creature is a Scout, it becomes a Kithkin Soldier with base power and toughness 4/5.' },
      { cost: '{3}{G/W}{G/W}{G/W}', pt: [7, 8], text: '{3}{G/W}{G/W}{G/W}: If this creature is a Soldier, it becomes a Kithkin Avatar with base power and toughness 7/8 and protection from each of your opponents.' },
    ]),
  }),
  vintageCard('mh1-168', { // Hexdrinker
    partial: 'Protection from instants (level 3) and from everything (level 8) is by hand.',
    activated: [{ text: 'Level up {1} ({1}: Put a level counter on this. Level up only as a sorcery.)', cost: { mana: '{1}' }, sorcery: true, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, 'level', 1); } }],
    statics: [{ text: 'LEVEL 3-7: 4/4. LEVEL 8+: 6/6.', layer: '7b', affects: (_s, self, o) => self.id === o.id && (self.counters.level ?? 0) >= 3, apply: (c, _s, self) => { const big = (self.counters.level ?? 0) >= 8; c.power = big ? 6 : 4; c.toughness = big ? 6 : 4; } }],
  }),

];

register(...CREATURE2_TOKENS, ...CREATURES2);
