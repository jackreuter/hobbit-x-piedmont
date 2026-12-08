// More vintage cube creatures.
import type { CardDef, Ctx, TriggerDef } from '../../engine/def';
import { addCounters, dealDamage, discard, draw, firstObj, gainLife, makeTokens, pump, surveil, T, untap } from '../../engine/effects';
import { getDef, register } from '../../engine/registry';
import { chars, exists } from '../../engine/state';
import { CREATURE_TYPES } from '../../engine/creature-types';
import type { GameObject, GameState, ObjId, PlayerId } from '../../engine/types';
import { etb, isCreatureObj, srcSnap } from '../lib';
import { vintageCard } from './index';

/** Delirium: four or more card types among cards in p's graveyard. */
const delirium = (s: GameState, p: PlayerId) => new Set(s.players[p].graveyard.flatMap((id) => getDef(s.objects[id].def).types)).size >= 4;

const pestDies: TriggerDef = { text: 'When this token dies, you gain 1 life.', lookBack: true, on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id === self.id, resolve: (c) => gainLife(c.s, c.controller, 1) };

/** Figure of Destiny / Figure of Fable: each ability moves it to a stage (if it's at the stage before). */
/**
 * Figure of Destiny / Figure of Fable: each stage sets its creature types and base power and toughness (keywords and
 * protection it gains stay); a later stage works only if it currently has the previous stage's type ("If this creature is a Spirit").
 */
type FigureStage = { cost: string; pt: [number, number]; types: string[]; requires?: string; text: string; keywords?: string[]; protectedFromOpponents?: boolean };
function figure(stages: FigureStage[]): Partial<CardDef> {
  const stageOf = (o: GameObject) => stages[Number(o.memory?.stage) - 1] as FigureStage | undefined;
  return {
    activated: stages.map((st, i) => ({
      text: st.text, cost: { mana: st.cost },
      resolve: (c: Ctx) => {
        const o = c.s.objects[c.sourceId];
        if (!o || o.zone !== 'battlefield') return;
        if (st.requires && !chars(c.s, o).subtypes.includes(st.requires)) return;
        // A later activation of an earlier stage wins (it's a 2/2 Kithkin Spirit again), but abilities it gained stay.
        const kws = [...new Set([...String(o.memory?.figureKeywords ?? '').split(',').filter(Boolean), ...(st.keywords ?? [])])].join(',');
        o.memory = { ...(o.memory ?? {}), stage: i + 1, ...(kws ? { figureKeywords: kws } : {}), ...(st.protectedFromOpponents ? { protectedFromOpponents: 1 } : {}) };
      },
    })),
    statics: [
      { text: 'Its creature types come from the last stage it became.', layer: 4,
        affects: (_s, self, o) => self.id === o.id && !!stageOf(o),
        apply: (c, _s, _self, o) => { c.subtypes = [...c.subtypes.filter((t) => !CREATURE_TYPES.includes(t)), ...stageOf(o)!.types]; } },
      { text: 'Keywords it gained from a stage (flying and first strike).', layer: 6,
        affects: (_s, self, o) => self.id === o.id && !!o.memory?.figureKeywords,
        apply: (c, _s, _self, o) => { for (const k of String(o.memory!.figureKeywords).split(',')) if (k) c.keywords.add(k as never); } },
      { text: 'Its base power and toughness come from the last stage it became.', layer: '7b',
        affects: (_s, self, o) => self.id === o.id && !!stageOf(o),
        apply: (c, _s, _self, o) => { const st = stageOf(o)!; c.power = st.pt[0]; c.toughness = st.pt[1]; } },
    ],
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
    mustAttack: (s, self) => delirium(s, self.controller),
    triggers: [{ text: 'Whenever you cast a noncreature spell, surveil 1.', on: (_s, e, self) => e.kind === 'cast' && e.controller === self.controller && !e.types.includes('Creature'), resolve: (c) => surveil(c, 1) }],
    statics: [{ text: 'Delirium — +2/+2 and flying.', layer: '7c', affects: (s, self, o) => self.id === o.id && delirium(s, self.controller), apply: (c) => { c.power += 2; c.toughness += 2; c.keywords.add('flying'); } }],
  }),
  vintageCard('eld-171', { // Questing Beast
    damageCantBePrevented: (_s, self, source, combat) => combat && source.controller === self.controller && source.types.includes('Creature'),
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
    statics: [{ text: 'Ward—Pay 3 life.', layer: 6, affects: (_s, self, o) => self.id === o.id, apply: (c) => { c.wardLife = 3; } }],
    triggers: [{ text: 'Magecraft — Whenever you cast or copy an instant or sorcery spell, create a 1/1 black and green Pest creature token with "When this token dies, you gain 1 life."',
      on: (_s, e, self) => (e.kind === 'cast' || e.kind === 'copy') && e.controller === self.controller && e.types.some((t) => t === 'Instant' || t === 'Sorcery'),
      resolve: (c) => void makeTokens(c.s, 'token-pest', c.controller) }],
  }),
  vintageCard('dsk-136', { // Fear of Missing Out
    triggers: [
      etb('When this creature enters, discard a card, then draw a card.', (c) => {
        const hand = c.s.players[c.controller].hand;
        if (hand.length) { const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Discard a card', options: [...hand], min: 1, max: 1 }); if (d !== undefined) discard(c.s, d); }
        draw(c.s, c.controller, 1);
      }),
      { text: 'Delirium — Whenever this creature attacks for the first time each turn, if there are four or more card types among cards in your graveyard, untap target creature. After this phase, there is an additional combat phase.',
        on: (s, e, self) => e.kind === 'attacks' && e.attacker === self.id && delirium(s, self.controller)
          && s.turnLog.filter((x) => x.kind === 'attacks' && x.attacker === self.id).length === 1,
        targets: [T.creature()],
        resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) untap(c.s, id); c.s.extraCombats += 1; } },
    ],
  }),
  vintageCard('eve-139', { // Figure of Destiny
    ...figure([
      { cost: '{R/W}', pt: [2, 2], types: ['Kithkin', 'Spirit'], text: '{R/W}: This creature becomes a Kithkin Spirit with base power and toughness 2/2.' },
      { cost: '{R/W}{R/W}{R/W}', pt: [4, 4], types: ['Kithkin', 'Spirit', 'Warrior'], requires: 'Spirit', text: '{R/W}{R/W}{R/W}: If this creature is a Spirit, it becomes a Kithkin Spirit Warrior with base power and toughness 4/4.' },
      { cost: '{R/W}{R/W}{R/W}{R/W}{R/W}{R/W}', pt: [8, 8], types: ['Kithkin', 'Spirit', 'Warrior', 'Avatar'], requires: 'Warrior', keywords: ['flying', 'first strike'], text: '{R/W}{R/W}{R/W}{R/W}{R/W}{R/W}: If this creature is a Warrior, it becomes a Kithkin Spirit Warrior Avatar with base power and toughness 8/8, flying, and first strike.' },
    ]),
  }),
  vintageCard('ecl-372', { // Figure of Fable
    ...figure([
      { cost: '{G/W}', pt: [2, 3], types: ['Kithkin', 'Scout'], text: '{G/W}: This creature becomes a Kithkin Scout with base power and toughness 2/3.' },
      { cost: '{1}{G/W}{G/W}', pt: [4, 5], types: ['Kithkin', 'Soldier'], requires: 'Scout', text: '{1}{G/W}{G/W}: If this creature is a Scout, it becomes a Kithkin Soldier with base power and toughness 4/5.' },
      { cost: '{3}{G/W}{G/W}{G/W}', pt: [7, 8], types: ['Kithkin', 'Avatar'], requires: 'Soldier', protectedFromOpponents: true, text: '{3}{G/W}{G/W}{G/W}: If this creature is a Soldier, it becomes a Kithkin Avatar with base power and toughness 7/8 and protection from each of your opponents.' },
    ]),
  }),
  vintageCard('mh1-168', { // Hexdrinker
    protection: (_s, self) => { const lv = self.counters.level ?? 0; return lv >= 8 ? ['everything'] : lv >= 3 ? ['Instant'] : []; },
    activated: [{ text: 'Level up {1} ({1}: Put a level counter on this. Level up only as a sorcery.)', cost: { mana: '{1}' }, sorcery: true, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, 'level', 1); } }],
    statics: [{ text: 'LEVEL 3-7: 4/4. LEVEL 8+: 6/6.', layer: '7b', affects: (_s, self, o) => self.id === o.id && (self.counters.level ?? 0) >= 3, apply: (c, _s, self) => { const big = (self.counters.level ?? 0) >= 8; c.power = big ? 6 : 4; c.toughness = big ? 6 : 4; } }],
  }),

];

register(...CREATURE2_TOKENS, ...CREATURES2);
