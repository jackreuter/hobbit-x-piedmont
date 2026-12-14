// Vintage cube: free spells. Pitch costs ("exile a blue card from your hand"), evoke, life and Phyrexian mana.
import type { CardDef, Ctx } from '../../engine/def';
import { counterItem, dealDamage, destroy, discard, draw, exile, firstObj, firstPlayer, gainLife, pump, stackItemFor, T } from '../../engine/effects';
import { defColors, getDef, register } from '../../engine/registry';
import { chars, exists, log, moveObject, obj, opponent } from '../../engine/state';
import type { Color, GameState, ObjId, Target } from '../../engine/types';
import { announcedSplit } from '../../engine/engine';
import { card, counterTargetSpell, counterUnlessPays, etb, hasType, isCreatureObj, srcSnap, toBottomRandom, TT } from '../lib';

const ofColor = (color: Color) => (d: CardDef) => defColors(d).includes(color);
const COLOR_NAME: Record<Color, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };
/** "Exile a blue card from your hand" as part of an alternative cost. */
const pitch = (color: Color) => ({ count: 1, prompt: `Exile a ${COLOR_NAME[color]} card from your hand`, filter: ofColor(color) });
/** Evoke—Exile a [color] card from your hand. */
const evoke = (color: Color) => ({ name: 'evoke', cost: '', condition: () => true, exileFromHand: pitch(color), evoke: true });
const notYourTurn = (s: GameState, p: number) => s.active !== p;
const isType = (s: GameState, id: ObjId, ...types: string[]) => chars(s, obj(s, id)).types.some((t) => types.includes(t));

/** Deal `total` damage divided among the chosen targets (at least 1 each); the controller picks the split. */
export function divideDamage(c: Ctx, total: number, targets: Target[]): void {
  if (!targets.length) return;
  // Split while casting (rule 601.2d): a target that has become illegal just doesn't get its share.
  const announced = announcedSplit(c.item, targets);
  const split = announced ?? (targets.length === 1 ? [total] : c.ask<number[]>(c.controller, {
    kind: 'divide', prompt: `Divide ${total} damage`, source: c.sourceId, options: targets, lethal: targets.map(() => 0), total, minimum: 1,
  }));
  targets.forEach((t, i) => { if (split[i] > 0) dealDamage(c.s, srcSnap(c), t, split[i]); });
}

/** Remove a spell from the stack to its owner's library (top or bottom). */
function spellToLibrary(s: GameState, cardId: ObjId, position: 'top' | 'bottom'): void {
  const it = stackItemFor(s, cardId);
  if (!it) return;
  s.stack.splice(s.stack.indexOf(it), 1);
  log(s, `${getDef(it.def).name} is put on the ${position} of its owner's library`);
  moveObject(s, cardId, 'library', { position });
}

const creaturesOrWalkers = (prompt: string) => T.where(prompt, (s, o) => isType(s, o.id, 'Creature', 'Planeswalker'));

export const PITCH: CardDef[] = [
  card('all-28', { // Force of Will
    altCosts: [{ name: 'Force of Will', cost: '', condition: () => true, life: 1, exileFromHand: pitch('U') }],
    spell: { targets: [TT.spell()], resolve: (c) => void counterTargetSpell(c) },
  }),
  card('mh1-52', { // Force of Negation
    altCosts: [{ name: "Force of Negation (not your turn)", cost: '', condition: notYourTurn, exileFromHand: pitch('U') }],
    spell: {
      targets: [TT.spell('Target noncreature spell', (s, o) => !chars(s, o).types.includes('Creature'))],
      resolve: (c) => {
        const id = firstObj(c);
        const it = id !== undefined ? stackItemFor(c.s, id) : undefined;
        if (!it) return;
        const owner = obj(c.s, id!).owner;
        if (!counterItem(c.s, it.id)) return;
        // "exile it instead of putting it into its owner's graveyard"
        const gy = c.s.players[owner].graveyard;
        const moved = gy[gy.length - 1];
        if (moved !== undefined && c.s.objects[moved].def === it.def) moveObject(c.s, moved, 'exile');
      },
    },
  }),
  card('plst-mh1-164', { // Force of Vigor
    altCosts: [{ name: 'Force of Vigor (not your turn)', cost: '', condition: notYourTurn, exileFromHand: pitch('G') }],
    spell: {
      targets: [TT.upTo(T.where('Up to two target artifacts and/or enchantments', (s, o) => isType(s, o.id, 'Artifact', 'Enchantment')), 2)],
      resolve: (c) => { for (const t of c.targets[0] ?? []) if (t.kind === 'object') destroy(c.s, t.id); },
    },
  }),
  card('plst-ddl-32', { // Pyrokinesis
    altCosts: [{ name: 'Pyrokinesis', cost: '', condition: () => true, exileFromHand: pitch('R') }],
    spell: {
      targets: [{ ...T.creature('Any number of target creatures (4 damage divided)'), min: 1, max: 4, divide: { total: 4 } }],
      resolve: (c) => divideDamage(c, 4, c.targets[0] ?? []),
    },
  }),
  card('mh2-126', { // Fury
    altCosts: [evoke('R')],
    triggers: [etb('When this creature enters, it deals 4 damage divided as you choose among any number of target creatures and/or planeswalkers.',
      (c) => divideDamage(c, 4, c.targets[0] ?? []),
      { targets: [{ ...creaturesOrWalkers('Any number of target creatures and/or planeswalkers (4 damage divided)'), min: 0, max: 4 }] })],
  }),
  card('mh2-157', { // Endurance
    altCosts: [evoke('G')],
    triggers: [etb('When this creature enters, up to one target player puts all the cards from their graveyard on the bottom of their library in a random order.', (c) => {
      const p = firstPlayer(c);
      if (p === undefined) return;
      const ids = [...c.s.players[p].graveyard].map((id) => moveObject(c.s, id, 'library', { position: 'bottom' })).filter((id): id is ObjId => id !== null);
      toBottomRandom(c.s, p, ids);
      log(c.s, `${c.s.players[p].name} puts ${ids.length} card${ids.length === 1 ? '' : 's'} from their graveyard on the bottom of their library`);
    }, { targets: [TT.upTo(T.player())] })],
  }),
  card('mh2-311', { // Grief
    altCosts: [evoke('B')],
    triggers: [etb('When this creature enters, target opponent reveals their hand. You choose a nonland card from it. That player discards that card.', (c) => {
      const p = firstPlayer(c) ?? opponent(c.controller);
      const hand = c.s.players[p].hand;
      const nonland = hand.filter((id) => !hasType(c.s.objects[id], 'Land'));
      const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Choose a nonland card to discard', options: nonland, min: nonland.length ? 1 : 0, max: nonland.length ? 1 : 0, reveal: [...hand] });
      for (const id of pick) discard(c.s, id);
    }, { targets: [T.opponent()] })],
  }),
  card('mh2-67', { // Subtlety
    altCosts: [evoke('U')],
    triggers: [etb('When this creature enters, choose up to one target creature spell or planeswalker spell. Its owner puts it on their choice of the top or bottom of their library.', (c) => {
      const id = firstObj(c);
      if (id === undefined || !stackItemFor(c.s, id)) return;
      const owner = obj(c.s, id).owner;
      const top = c.ask<number>(owner, { kind: 'option', prompt: `Put ${getDef(obj(c.s, id).def).name} on the top or bottom of your library?`, options: ['Top', 'Bottom'] }) === 0;
      spellToLibrary(c.s, id, top ? 'top' : 'bottom');
    }, { targets: [TT.upTo(TT.spell('Up to one target creature or planeswalker spell', (s, o) => chars(s, o).types.some((t) => t === 'Creature' || t === 'Planeswalker')))] })],
  }),
  card('pmh2-32s', { // Solitude
    altCosts: [evoke('W')],
    triggers: [etb("When this creature enters, exile up to one other target creature. That creature's controller gains life equal to its power.", (c) => {
      const id = firstObj(c);
      if (id === undefined || !exists(c.s, id, 'battlefield')) return;
      const o = obj(c.s, id), power = Math.max(0, chars(c.s, o).power), who = o.controller;
      exile(c.s, id);
      gainLife(c.s, who, power);
    }, { targets: [TT.upTo({ prompt: 'Up to one other target creature', filter: (s, t, _c, source) => t.kind === 'object' && t.id !== source && exists(s, t.id, 'battlefield') && isCreatureObj(s, obj(s, t.id)) })] })],
  }),
  card('mmq-162', { // Snuff Out
    altCosts: [{
      name: 'Snuff Out (pay 4 life)', cost: '', life: 4,
      condition: (s, p) => s.battlefield.some((id) => s.objects[id].controller === p && chars(s, s.objects[id]).subtypes.includes('Swamp')),
    }],
    spell: {
      targets: [T.where('Target nonblack creature', (s, o) => isCreatureObj(s, o) && !chars(s, o).colors.includes('B'))],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined) destroy(c.s, id); },
    },
  }),
  card('nem-30', { // Daze
    altCosts: [{
      name: 'Daze', cost: '', condition: () => true,
      returnPermanent: { count: 1, prompt: 'Return an Island you control to its owner\'s hand', filter: (s, o) => chars(s, o).subtypes.includes('Island') },
    }],
    spell: { targets: [TT.spell()], resolve: (c) => counterUnlessPays(c, 1) },
  }),
  card('mh2-135', { // Mine Collapse
    altCosts: [{
      name: 'Mine Collapse (sacrifice a Mountain)', cost: '', condition: (s, p) => s.active === p,
      sacrifice: { count: 1, prompt: 'Sacrifice a Mountain', filter: (s, o) => chars(s, o).subtypes.includes('Mountain') },
    }],
    spell: {
      targets: [creaturesOrWalkers('Target creature or planeswalker')],
      resolve: (c) => { const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, 5); },
    },
  }),
  card('otc-126', { // Baleful Mastery
    altCosts: [{ name: 'Baleful Mastery', cost: '{1}{B}', condition: () => true }],
    spell: {
      targets: [creaturesOrWalkers('Target creature or planeswalker')],
      resolve: (c) => {
        const id = firstObj(c);
        if (id !== undefined) exile(c.s, id);
        if (c.item?.alt) draw(c.s, opponent(c.controller));
      },
    },
  }),
  card('nph-35', { // Gitaxian Probe
    spell: {
      targets: [T.player()],
      resolve: (c) => {
        const p = firstPlayer(c);
        if (p !== undefined && p !== c.controller) {
          const hand = [...c.s.players[p].hand];
          c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `${c.s.players[p].name}'s hand`, options: [], min: 0, max: 0, reveal: hand });
        }
        draw(c.s, c.controller);
      },
    },
  }),
  card('nph-57', { // Dismember
    spell: {
      targets: [T.creature()],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined) pump(c.s, [id], -5, -5); },
    },
  }),
];

register(...PITCH);
