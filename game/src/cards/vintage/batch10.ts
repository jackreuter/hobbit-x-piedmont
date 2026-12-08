// Vintage cube cards, batch 10: the last manual cards (Chaos Orb with our house errata, Thieving Skydiver, ...).
import type { ActivatedDef, CardDef, Ctx } from '../../engine/def';
import { addCounters, attach, changeController, copyPermanent, destroy, draw, firstObj, makeTokens, queueAbility, surveil, T } from '../../engine/effects';
import { payMana } from '../../engine/engine';
import { parseCost } from '../../engine/mana';
import { getDef, register, registerSpecial } from '../../engine/registry';
import { animate, chars, exists, log, moveObject, nameOf, obj, on } from '../../engine/state';
import type { GameObject, GameState, ObjId } from '../../engine/types';
import { allTargets, counterOn, drawDiscard, etb, isCreatureObj, landCount, landfall, lookAndTake, loyalty, mill, TT } from '../lib';
import { bestow, isBestowed, plot } from './keywords';
import { vintageCard } from './index';

/** X paid for a "Kicker {X}" permanent (times its {1} kicker was paid). */
const kickedX = (s: GameState, id: ObjId) => Number(s.objects[id]?.memory?.kicked ?? 0);

/** Nog's stage: 0 Rogue, 1 Scout, 2 Officer. */
const nogStage = (o: GameObject | undefined) => Number(o?.memory?.nog ?? 0);

/** A Class's level (rule 716): it starts at 1; level abilities raise it one at a time. */
const classLevel = (o: GameObject | undefined) => Number(o?.memory?.classLevel ?? 1);
/** A Class level ability: {cost}: Level n, as a sorcery, only from level n-1. `then` runs as the level is gained. */
const classLevelUp = (n: number, cost: string, then?: (c: Ctx) => void): ActivatedDef => ({
  text: `${cost}: Level ${n} (Gain the next level as a sorcery to add its ability.)`,
  cost: { mana: cost }, sorcery: true,
  condition: (_s, self) => classLevel(self) === n - 1,
  resolve: (c) => {
    const o = c.s.objects[c.sourceId];
    if (!o || o.zone !== 'battlefield' || classLevel(o) !== n - 1) return;
    o.memory = { ...(o.memory ?? {}), classLevel: n };
    log(c.s, `${nameOf(c.s, o.id)} becomes level ${n}`);
    then?.(c);
  },
});

// Does Machines: "When this Class becomes level 2, return up to two target artifact cards from your graveyard to your hand."
registerSpecial('doesMachinesLevel2', {
  text: () => 'When this Class becomes level 2, return up to two target artifact cards from your graveyard to your hand.',
  targets: () => [TT.cardInGraveyard('Up to two target artifact cards in your graveyard', (_s, o, p) => o.owner === p && getDef(o.def).types.includes('Artifact'), { min: 0, max: 2 })],
  resolve: (c) => { for (const t of allTargets(c)) if (t.kind === 'object' && exists(c.s, t.id, 'graveyard')) moveObject(c.s, t.id, 'hand'); },
});

/**
 * Empower Jace n: put n loyalty counters on a Jace token you control; if you don't control one, first create a
 * blue Jace planeswalker token with "[−1]: Surveil 1" and "[−3]: Draw a card."
 */
function empowerJace(c: Ctx, n: number): void {
  const isJaceToken = (id: ObjId) => { const o = c.s.objects[id]; return o.controller === c.controller && o.token && chars(c.s, o).types.includes('Planeswalker') && chars(c.s, o).subtypes.includes('Jace'); };
  let jace = c.s.battlefield.find(isJaceToken);
  if (jace === undefined) jace = makeTokens(c.s, 'token-jace-empower', c.controller, 1)[0];
  if (jace !== undefined && exists(c.s, jace, 'battlefield')) addCounters(c.s, jace, 'loyalty', n);
}

export const BATCH10_TOKENS: CardDef[] = [
  { key: 'token-jace-empower', name: 'Jace', token: true, colors: ['U'], types: ['Planeswalker'], subtypes: ['Jace'],
    activated: [loyalty(-1, 'Surveil 1.', (c) => surveil(c, 1)), loyalty(-3, 'Draw a card.', (c) => draw(c.s, c.controller, 1))] },
  { key: 'token-insect-g', name: 'Insect', token: true, colors: ['G'], types: ['Creature'], subtypes: ['Insect'], power: 1, toughness: 1 },
];

export const BATCH10: CardDef[] = [
  vintageCard('30a-528', { // Chaos Orb — house errata: no flipping, it destroys a target permanent instead.
    text: '{1}, {T}: Destroy target permanent. Then destroy Chaos Orb. (House errata, replacing the flip.)',
    activated: [{ text: '{1}, {T}: Destroy target permanent. Then destroy Chaos Orb.',
      cost: { mana: '{1}', tap: true },
      targets: [T.permanent()],
      resolve: (c) => {
        const id = firstObj(c);
        if (id !== undefined && exists(c.s, id, 'battlefield')) destroy(c.s, id);
        if (exists(c.s, c.sourceId, 'battlefield')) destroy(c.s, c.sourceId);
      } }],
  }),
  vintageCard('otc-118', { // Thieving Skydiver
    kicker: { cost: '{1}', multi: true, x: true, name: 'Kicker {X}' },
    triggers: [etb('When this creature enters, if it was kicked, gain control of target artifact with mana value X or less. If that artifact is an Equipment, attach it to this creature.', (c) => {
      const id = firstObj(c);
      if (id === undefined || !exists(c.s, id, 'battlefield')) return;
      changeController(c.s, id, c.controller);
      log(c.s, `${c.s.players[c.controller].name} gains control of ${nameOf(c.s, id)}`);
      if (chars(c.s, obj(c.s, id)).subtypes.includes('Equipment') && exists(c.s, c.sourceId, 'battlefield')) attach(c.s, id, c.sourceId);
    }, {
      on: (s, e, self) => on.selfEnters(s, e, self) && kickedX(s, self.id) > 0,
      targets: [{ prompt: 'Target artifact with mana value X or less', filter: (s, t, _p, src) => {
        if (t.kind !== 'object' || !exists(s, t.id, 'battlefield')) return false;
        const ch = chars(s, obj(s, t.id));
        return ch.types.includes('Artifact') && ch.manaValue <= kickedX(s, src);
      } }],
    })],
  }),
  vintageCard('trk-249', { // Nog, Ambitious Cadet
    // memory.nog: 1 once he's a Scout, 2 once he's an Officer (the effects have no duration; a new object starts over).
    statics: [
      { text: 'As a Scout or Officer, Nog is a Ferengi of that type.', layer: 4, affects: (_s, self, o) => self.id === o.id && nogStage(o) > 0,
        apply: (c, _s, _self, o) => { c.subtypes = ['Ferengi', nogStage(o) >= 2 ? 'Officer' : 'Scout']; } },
      { text: 'As a Scout or Officer, Nog has base power and toughness 3/4.', layer: '7b', affects: (_s, self, o) => self.id === o.id && nogStage(o) > 0,
        apply: (c) => { c.power = 3; c.toughness = 4; } },
    ],
    triggers: [{ text: 'Whenever Nog becomes tapped, surveil 2. (Gained as a Scout.)',
      on: (s, e, self) => e.kind === 'tapped' && e.id === self.id && nogStage(s.objects[self.id]) > 0,
      resolve: (c) => surveil(c, 2) }],
    graveyardPermission: { allows: (_s, self, card) => nogStage(self) >= 2 && getDef(card.def).types.includes('Land') },
    extraLands: (_s, self) => (nogStage(self) >= 2 ? 1 : 0),
    activated: [
      { text: '{1}: If Nog is a Rogue, he becomes a Ferengi Scout with base power and toughness 3/4 and gains "Whenever Nog becomes tapped, surveil 2."',
        cost: { mana: '{1}' },
        resolve: (c) => {
          if (!exists(c.s, c.sourceId, 'battlefield')) return;
          const o = obj(c.s, c.sourceId);
          if (!chars(c.s, o).subtypes.includes('Rogue')) return;
          o.memory = { ...(o.memory ?? {}), nog: 1 };
          log(c.s, `${nameOf(c.s, o.id)} becomes a Ferengi Scout`);
        } },
      { text: '{3}: If Nog is a Scout, he becomes a Ferengi Officer and gains "You may play lands from your graveyard" and "You may play an additional land on each of your turns."',
        cost: { mana: '{3}' },
        resolve: (c) => {
          if (!exists(c.s, c.sourceId, 'battlefield')) return;
          const o = obj(c.s, c.sourceId);
          if (!chars(c.s, o).subtypes.includes('Scout')) return;
          o.memory = { ...(o.memory ?? {}), nog: 2 };
          log(c.s, `${nameOf(c.s, o.id)} becomes a Ferengi Officer`);
        } },
    ],
  }),
  vintageCard('otj-224', { // Pillage the Bog
    activated: [plot('{1}{B}{G}')],
    spell: { resolve: (c) => {
      lookAndTake(c, 2 * landCount(c.s, c.controller), () => true, 'Pillage the Bog: put one of these into your hand (the rest go on the bottom in a random order)', 1, 'bottom', true);
    } },
  }),
  vintageCard('mh3-171', { // Springheart Nantuko
    partial: 'Cast for its bestow cost, it still counts as a creature spell while on the stack (it should be an Aura spell): for "noncreature spell" or "creature spell" effects, treat it as an Aura by hand.',
    ...bestow('{1}{G}', [{ text: 'Enchanted creature gets +1/+1.', layer: '7c', affects: () => true, apply: (c) => { c.power += 1; c.toughness += 1; } }]),
    triggers: [landfall('Landfall — Whenever a land you control enters, you may pay {1}{G} if this permanent is attached to a creature you control. If you do, create a token that’s a copy of that creature. If you didn’t create a token this way, create a 1/1 green Insect creature token.', (c) => {
      const self = c.s.objects[c.sourceId];
      const host = self?.zone === 'battlefield' && isBestowed(self) ? c.s.objects[self.attachedTo!] : undefined;
      if (host && host.zone === 'battlefield' && host.controller === c.controller && isCreatureObj(c.s, host)) {
        const trial = structuredClone(c.s); trial.autoPay = true;
        if (payMana(trial, c.controller, parseCost('{1}{G}'))
          && c.ask<boolean>(c.controller, { kind: 'yesno', prompt: `Pay {1}{G} to create a token copy of ${nameOf(c.s, host.id)}?` })) {
          const auto = c.s.autoPay; c.s.autoPay = true;
          const paid = payMana(c.s, c.controller, parseCost('{1}{G}'));
          c.s.autoPay = auto;
          if (paid) { copyPermanent(c.s, host, c.controller); return; }
        }
      }
      makeTokens(c.s, 'token-insect-g', c.controller, 1);
    })],
  }),
  vintageCard('tmt-34', { // Does Machines
    triggers: [
      etb('When this Class enters, mill two cards, draw two cards, then discard two cards.', (c) => { mill(c.s, c.controller, 2); drawDiscard(c, 2, 2); }),
      { text: 'Level 3 — At the beginning of combat on your turn, put three +1/+1 counters on target artifact you control. If it isn’t a creature, it becomes a 0/0 Robot creature in addition to its other types.',
        on: (s, e, self) => e.kind === 'step' && e.step === 'beginCombat' && e.active === self.controller && classLevel(s.objects[self.id]) >= 3,
        targets: [{ prompt: 'Target artifact you control', filter: (s, t, p) => t.kind === 'object' && exists(s, t.id, 'battlefield') && s.objects[t.id].controller === p && chars(s, obj(s, t.id)).types.includes('Artifact') }],
        resolve: (c) => {
          const id = firstObj(c);
          if (id === undefined || !exists(c.s, id, 'battlefield')) return;
          counterOn(c.s, id, 3);
          if (!isCreatureObj(c.s, obj(c.s, id))) animate(c.s, id, 0, 0, 'Robot');
        } },
    ],
    activated: [
      classLevelUp(2, '{1}{U}', (c) => queueAbility(c, 'doesMachinesLevel2')),
      classLevelUp(3, '{4}{U}'),
    ],
  }),
  vintageCard('fra-122', { // Avatar of Burgeoning Echoes
    triggers: [landfall('Landfall — Whenever a land you control enters, empower Jace 2.', (c) => empowerJace(c, 2))],
    grantsActivated: {
      to: (s, self, o) => o.zone === 'battlefield' && o.controller === self.controller && chars(s, o).types.includes('Planeswalker'),
      abilities: [loyalty(-10, 'Put a +1/+1 counter on target creature for each land you control.', (c) => counterOn(c.s, firstObj(c), landCount(c.s, c.controller)), { targets: [T.creature()] })],
    },
  }),
];

register(...BATCH10_TOKENS, ...BATCH10);
