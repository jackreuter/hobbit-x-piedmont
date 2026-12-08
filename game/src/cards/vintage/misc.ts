// Vintage cube cards with self-contained text: rituals, Baubles, manlands, Hierarchs and the like.
import type { ActivatedDef, CardDef, Ctx, TriggerDef } from '../../engine/def';
import { addCounters, addMana, copyPermanent, dealDamage, destroy, discard, draw, firstObj, pump, T, tap } from '../../engine/effects';
import { getDef, register, registerSpecial } from '../../engine/registry';
import { randInt } from '../../engine/rng';
import { chars, exists, log, moveObject, obj, opponent, snapshot } from '../../engine/state';
import type { ObjId, PlayerId } from '../../engine/types';
import { hasType, isCreatureObj, landEnters, mvOf, srcSnap, TT } from '../lib';
import { vintageCard } from './index';

const creatureOrWalker = (prompt = 'Target creature or planeswalker') => T.where(prompt, (s, o) => chars(s, o).types.some((t) => t === 'Creature' || t === 'Planeswalker'));
const nonland = (prompt = 'Target nonland permanent') => T.where(prompt, (s, o) => !chars(s, o).types.includes('Land'));
const destroyFirst = (c: Ctx) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) destroy(c.s, id); };
const firstPlayer = (c: Ctx): PlayerId | undefined => { const t = c.targets[0]?.[0]; return t?.kind === 'player' ? t.id : undefined; };
const handDiscard = (prompt: string) => ({ count: 1, prompt, zone: 'hand' as const, filter: () => true });

/** p discards n cards of their choice. */
function discardN(c: Ctx, p: PlayerId, n: number): void {
  const hand = c.s.players[p].hand;
  const k = Math.min(n, hand.length);
  if (!k) return;
  for (const id of c.ask<ObjId[]>(p, { kind: 'objects', prompt: `Discard ${k} card${k === 1 ? '' : 's'}`, options: [...hand], min: k, max: k })) discard(c.s, id);
}

/** Exalted: "Whenever a creature you control attacks alone, that creature gets +1/+1 until end of turn." */
const exalted: TriggerDef = {
  text: 'Exalted',
  on: (_s, e, self) => e.kind === 'attackersDeclared' && e.controller === self.controller && e.attackers.length === 1,
  resolve: (c) => { const e = c.event; if (e?.kind === 'attackersDeclared' && exists(c.s, e.attackers[0], 'battlefield')) pump(c.s, [e.attackers[0]], 1, 1); },
};

registerSpecial('baubleDraw', {
  text: () => 'Draw a card (Bauble)',
  resolve: (c) => draw(c.s, c.controller, 1),
});
/** A Bauble: look at something, then draw at the beginning of the next turn's upkeep. */
const bauble = (text: string, look: (c: Ctx, p: PlayerId) => void): ActivatedDef => ({
  text, cost: { tap: true, sacrificeSelf: true }, targets: [T.player()],
  resolve: (c) => {
    look(c, firstPlayer(c) ?? opponent(c.controller));
    c.s.delayed.push({ at: 'upkeep', controller: c.controller, sourceId: c.sourceId, source: srcSnap(c), special: { name: 'baubleDraw', data: {} } });
  },
});

/** A manland: "{cost}: Until end of turn, this land becomes a P/T creature ... It's still a land." */
const manland = (cost: string, power: number, toughness: number, keywords: string[], text: string): ActivatedDef => ({
  text, cost: { mana: cost },
  resolve: (c) => {
    if (!exists(c.s, c.sourceId, 'battlefield')) return;
    const objs = [c.sourceId];
    c.s.effects.push({ id: c.s.nextId++, kind: 'types', objs, addTypes: ['Creature'], until: 'eot', timestamp: c.s.timestamp++ });
    c.s.effects.push({ id: c.s.nextId++, kind: 'basept', objs, power, toughness, until: 'eot', timestamp: c.s.timestamp++ });
    if (keywords.length) c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs, keywords: keywords as never, until: 'eot', timestamp: c.s.timestamp++ });
  },
});

export const MISC: CardDef[] = [
  vintageCard('lea-98', { spell: { resolve: (c) => addMana(c.s, c.controller, 'B', 3) } }), // Dark Ritual
  vintageCard('tla-46', { // Boomerang Basics
    spell: { targets: [nonland()], resolve: (c) => {
      const id = firstObj(c);
      if (id === undefined || !exists(c.s, id, 'battlefield')) return;
      const mine = obj(c.s, id).controller === c.controller;
      moveObject(c.s, id, 'hand');
      if (mine) draw(c.s, c.controller, 1);
    } },
  }),
  vintageCard('lci-91', { // Bitter Triumph
    additionalCost: { sacrifice: handDiscard('Discard a card') },
    altCosts: [{ name: 'pay 3 life', cost: '{1}{B}', condition: () => true, life: 3, skipAdditional: true }],
    spell: { targets: [creatureOrWalker()], resolve: destroyFirst },
  }),
  vintageCard('mh2-395', { // Bone Shards
    additionalCost: { sacrifice: { count: 1, prompt: 'Sacrifice a creature', filter: (s, o) => isCreatureObj(s, o) } },
    altCosts: [{ name: 'discard a card', cost: '{B}', condition: () => true, skipAdditional: true, sacrifice: handDiscard('Discard a card') }],
    spell: { targets: [creatureOrWalker()], resolve: destroyFirst },
  }),
  vintageCard('con-87', { triggers: [exalted] }), // Noble Hierarch
  vintageCard('mh2-166', { triggers: [exalted] }), // Ignoble Hierarch
  vintageCard('ltr-158', { // Delighted Halfling
    activated: [{ text: '{T}: Add one mana of any color. Spend this mana only to cast a legendary spell, and that spell can’t be countered.', cost: { tap: true }, mana: { produce: 'any', restrict: 'legendary' } }],
  }),
  vintageCard('csp-138', { // Mishra's Bauble
    activated: [bauble("{T}, Sacrifice this artifact: Look at the top card of target player's library. Draw a card at the beginning of the next turn's upkeep.", (c, p) => {
      const top = c.s.players[p].library[0];
      if (top !== undefined) c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `The top card of ${c.s.players[p].name}'s library`, options: [], min: 0, max: 0, reveal: [top] });
    })],
  }),
  vintageCard('me1-170', { // Urza's Bauble
    activated: [bauble("{T}, Sacrifice this artifact: Look at a card at random in target player's hand. You draw a card at the beginning of the next turn's upkeep.", (c, p) => {
      const hand = c.s.players[p].hand;
      if (hand.length) c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `A random card from ${c.s.players[p].name}'s hand`, options: [], min: 0, max: 0, reveal: [hand[randInt(c.s, hand.length)]] });
    })],
  }),
  vintageCard('mir-141', { // Shallow Grave
    spell: { resolve: (c) => {
      const gy = c.s.players[c.controller].graveyard;
      const top = [...gy].reverse().find((id) => hasType(c.s.objects[id], 'Creature'));
      if (top === undefined) return;
      const n = moveObject(c.s, top, 'battlefield', { controller: c.controller });
      if (n === null) return;
      c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs: [n], keywords: ['haste'], until: 'eot', timestamp: c.s.timestamp++ });
      c.s.delayed.push({ at: 'end', controller: c.controller, sourceId: n, source: snapshot(c.s, c.s.objects[n]), special: { name: 'exileTokens', data: { ids: [n] } } });
    } },
  }),
  vintageCard('tmt-83', { // Super Shredder
    triggers: [{ text: 'Whenever another permanent leaves the battlefield, put a +1/+1 counter on Super Shredder.', on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.obj.id !== self.id, resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) addCounters(c.s, c.sourceId, '+1/+1', 1); } }],
  }),
  vintageCard('otj-157', { // Bristly Bill, Spine Sower
    triggers: [{ text: 'Landfall — Whenever a land you control enters, put a +1/+1 counter on target creature.', on: (s, e, self) => landEnters(s, e, self) !== null, targets: [T.creature()], resolve: (c) => { const id = firstObj(c); if (id !== undefined) addCounters(c.s, id, '+1/+1', 1); } }],
    activated: [{ text: '{3}{G}{G}: Double the number of +1/+1 counters on each creature you control.', cost: { mana: '{3}{G}{G}' }, resolve: (c) => {
      for (const id of c.s.battlefield) { const o = c.s.objects[id]; if (o.controller === c.controller && isCreatureObj(c.s, o) && o.counters['+1/+1']) addCounters(c.s, id, '+1/+1', o.counters['+1/+1']); }
    } }],
  }),
  vintageCard('trk-91', { // Armus, Skin of Evil
    triggers: [{ text: 'At the beginning of your end step, target opponent discards two cards.', on: (_s, e, self) => e.kind === 'step' && e.step === 'end' && e.active === self.controller, targets: [T.opponent()], resolve: (c) => discardN(c, firstPlayer(c) ?? opponent(c.controller), 2) }],
    activated: [{ text: '{2}{B}, Discard this card: Target creature gets -4/-4 until end of turn.', zone: 'hand', cost: { mana: '{2}{B}', discardSelf: true }, targets: [T.creature()], resolve: (c) => { const id = firstObj(c); if (id !== undefined) pump(c.s, [id], -4, -4); } }],
  }),
  vintageCard('ecl-108', { // Iron-Shield Elf
    activated: [{ text: 'Discard a card: This creature gains indestructible until end of turn. Tap it.', cost: { discard: 1 }, resolve: (c) => {
      if (!exists(c.s, c.sourceId, 'battlefield')) return;
      c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs: [c.sourceId], keywords: ['indestructible'], until: 'eot', timestamp: c.s.timestamp++ });
      tap(c.s, c.sourceId);
    } }],
  }),
  vintageCard('mh3-122', { // Galvanic Discharge
    partial: 'Unspent energy is not tracked: it deals all three.',
    spell: { targets: [creatureOrWalker()], resolve: (c) => { const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, 3); } },
  }),
  vintageCard('2xm-6', { // Auriok Salvagers
    activated: [{ text: '{1}{W}: Return target artifact card with mana value 1 or less from your graveyard to your hand.', cost: { mana: '{1}{W}' },
      targets: [TT.cardInGraveyard('Target artifact card with mana value 1 or less in your graveyard', (_s, o, c) => o.owner === c && getDef(o.def).types.includes('Artifact') && mvOf(o.def) <= 1)],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'graveyard')) moveObject(c.s, id, 'hand'); } }],
  }),
  vintageCard('dsk-157', { // Screaming Nemesis
    partial: "\"Can't gain life for the rest of the game\" is by hand.",
    triggers: [{
      text: 'Whenever this creature is dealt damage, it deals that much damage to any other target.',
      on: (_s, e, self) => e.kind === 'damage' && e.target.kind === 'object' && e.target.id === self.id && e.amount > 0,
      targets: [{ ...TT.any('Any other target'), filter: (s, t, c, src) => TT.any().filter(s, t, c, src) && !(t.kind === 'object' && t.id === src) }],
      resolve: (c) => { const e = c.event; const t = c.targets[0]?.[0]; if (t && e?.kind === 'damage') dealDamage(c.s, srcSnap(c), t, e.amount); },
    }],
  }),
  vintageCard('wwk-133', { // Celestial Colonnade
    entersTapped: true,
    activated: [manland('{3}{W}{U}', 4, 4, ['flying', 'vigilance'], '{3}{W}{U}: Until end of turn, this land becomes a 4/4 white and blue Elemental creature with flying and vigilance. It’s still a land.')],
  }),
  vintageCard('wwk-134', { // Creeping Tar Pit
    entersTapped: true,
    partial: '"Can\'t be blocked this turn" is by hand.',
    activated: [manland('{1}{U}{B}', 3, 2, [], '{1}{U}{B}: Until end of turn, this land becomes a 3/2 blue and black Elemental creature. It’s still a land. It can’t be blocked this turn.')],
  }),
  vintageCard('c17-37', { // Fractured Identity
    spell: { targets: [nonland()], resolve: (c) => {
      const id = firstObj(c);
      if (id === undefined || !exists(c.s, id, 'battlefield')) return;
      const o = obj(c.s, id);
      const snap = snapshot(c.s, o);
      moveObject(c.s, id, 'exile');
      if (!o.token) copyPermanent(c.s, snap, opponent(snap.controller));
      else log(c.s, `${getDef(snap.def).name} was a token: no copy`);
    } },
  }),
  vintageCard('ons-132', { // Chain of Smog
    partial: 'The discarding player may copy it: do that by hand.',
    spell: { targets: [T.player()], resolve: (c) => discardN(c, firstPlayer(c) ?? opponent(c.controller), 2) },
  }),
  vintageCard('fra-338', { // Sphinx of False Conclusions
    partial: 'The token copy when it dies is by hand.',
    triggers: [{ text: 'Whenever this creature attacks, draw a card, then discard a card.', on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id, resolve: (c) => { draw(c.s, c.controller, 1); discardN(c, c.controller, 1); } }],
  }),
];

register(...MISC);
