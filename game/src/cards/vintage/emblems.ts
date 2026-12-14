// Emblems (rule 114) that vintage cube planeswalkers make. A player's emblems are in PlayerState.emblems; giveEmblem()
// (engine/state.ts) adds one. Each emblem is a definition whose triggers and statics work from there for the rest of
// the game (emit() and chars() read them). Its `text` is what the client shows.
import type { CardDef } from '../../engine/def';
import { changeController, firstObj, firstPlayer, T } from '../../engine/effects';
import { getDef, register } from '../../engine/registry';
import { chars, exists, log, moveObject, nameOf } from '../../engine/state';
import { artifactYouControl, isCreatureObj, mill, robotCounters } from '../lib';

const emblem = (key: string, name: string, text: string, more: Partial<CardDef>): CardDef => ({ key, name, text, emblem: true, token: true, types: [], ...more }); // token: kept out of card lists

export const EMBLEMS: CardDef[] = [
  emblem('emblem-dack', 'Dack Fayden emblem', 'Whenever you cast a spell that targets one or more permanents, gain control of those permanents.', {
    triggers: [{ text: 'Whenever you cast a spell that targets one or more permanents, gain control of those permanents.',
      on: (s, e, self) => {
        if (e.kind !== 'cast' || e.controller !== self.controller) return false;
        const it = s.stack.find((x) => x.id === e.stackId);
        return !!it && it.targets.flat().some((t) => t.kind === 'object' && s.objects[t.id]?.zone === 'battlefield');
      },
      resolve: (c) => {
        const e = c.event;
        const it = e?.kind === 'cast' ? c.s.stack.find((x) => x.id === e.stackId) : undefined;
        for (const t of it?.targets.flat() ?? []) {
          if (t.kind !== 'object' || !exists(c.s, t.id, 'battlefield') || c.s.objects[t.id].controller === c.controller) continue;
          changeController(c.s, t.id, c.controller);
          log(c.s, `${c.s.players[c.controller].name} gains control of ${nameOf(c.s, t.id)}`);
        }
      } }],
  }),
  emblem('emblem-teferi', 'Teferi, Hero of Dominaria emblem', 'Whenever you draw a card, exile target permanent an opponent controls.', {
    triggers: [{ text: 'Whenever you draw a card, exile target permanent an opponent controls.',
      on: (_s, e, self) => e.kind === 'draw' && e.player === self.controller,
      targets: [{ prompt: 'Target permanent an opponent controls', filter: (s, t, p) => t.kind === 'object' && exists(s, t.id, 'battlefield') && s.objects[t.id].controller !== p }],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) moveObject(c.s, id, 'exile'); } }],
  }),
  emblem('emblem-tezzeret', 'Tezzeret, Cruel Captain emblem', "At the beginning of combat on your turn, put three +1/+1 counters on target artifact you control. If it's not a creature, it becomes a 0/0 Robot artifact creature.", {
    triggers: [{ text: "At the beginning of combat on your turn, put three +1/+1 counters on target artifact you control. If it's not a creature, it becomes a 0/0 Robot artifact creature.",
      on: (_s, e, self) => e.kind === 'step' && e.step === 'beginCombat' && e.active === self.controller,
      targets: [artifactYouControl()],
      resolve: (c) => robotCounters(c.s, firstObj(c)) }],
  }),
  emblem('emblem-jace-telepath', 'Jace, Telepath Unbound emblem', 'Whenever you cast a spell, target opponent mills five cards.', {
    triggers: [{ text: 'Whenever you cast a spell, target opponent mills five cards.',
      on: (_s, e, self) => e.kind === 'cast' && e.controller === self.controller,
      targets: [T.opponent()],
      resolve: (c) => { const p = firstPlayer(c); if (p !== undefined) mill(c.s, p, 5); } }],
  }),
  emblem('emblem-wrenn-and-six', 'Wrenn and Six emblem', 'Instant and sorcery cards in your graveyard have retrace. (You may cast them from your graveyard by discarding a land card in addition to paying their other costs.)', {
    grantsRetrace: (_s, _self, card) => getDef(card.def).types.some((t) => t === 'Instant' || t === 'Sorcery'),
  }),
  emblem('emblem-kaito', 'Kaito, Bane of Nightmares emblem', 'Ninjas you control get +1/+1.', {
    statics: [{ text: 'Ninjas you control get +1/+1.', layer: '7c',
      affects: (s, self, o) => o.zone === 'battlefield' && o.controller === self.controller && isCreatureObj(s, o) && chars(s, o).subtypes.includes('Ninja'),
      apply: (c) => { c.power += 1; c.toughness += 1; } }],
  }),
  emblem('emblem-tamiyo-scholar', 'Tamiyo, Seasoned Scholar emblem', 'You have no maximum hand size.', { noMaxHandSize: true }),
  emblem('emblem-nissa', 'Nissa, Who Shakes the World emblem', 'Lands you control have indestructible.', {
    statics: [{ text: 'Lands you control have indestructible.', layer: 6,
      affects: (s, self, o) => o.zone === 'battlefield' && o.controller === self.controller && chars(s, o).types.includes('Land'),
      apply: (c) => { c.keywords.add('indestructible'); } }],
  }),
];

register(...EMBLEMS);
