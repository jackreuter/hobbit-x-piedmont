// Vintage cube lands: duals, fetches, shocks, fast/surveil/tri lands, horizon lands and the powerful colorless ones.
// Simple "{T}: Add" abilities come from the card text (vintageCard), so ability numbers start with those.
import type { ActivatedDef, CardDef, Ctx } from '../../engine/def';
import { addCounters, creaturesOf, dealDamage, destroy, draw, firstObj, loseLife, sacrifice, surveil, T } from '../../engine/effects';
import { getDef, register } from '../../engine/registry';
import { chars, exists, log, obj, snapshot } from '../../engine/state';
import type { GameObject, GameState, PlayerId } from '../../engine/types';
import { bounce, cycling, etb, fetchCard, hasType, isBasicLand, isCreatureObj, srcSnap } from '../lib';
import { VINTAGE_KEYS, vintageCard } from './index';

const landsOf = (s: GameState, p: PlayerId) => s.battlefield.filter((id) => s.objects[id].controller === p && hasType(s.objects[id], 'Land'));
const controlsSubtype = (s: GameState, p: PlayerId, ...types: string[]) =>
  landsOf(s, p).some((id) => chars(s, s.objects[id]).subtypes.some((t) => types.includes(t)));
const selfDamage = (n: number) => (s: GameState, self: GameObject, p: PlayerId) => void dealDamage(s, snapshot(s, self), { kind: 'player', id: p }, n);

/** "{T}, Pay 1 life, Sacrifice this land: Search your library for a [A] or [B] card, put it onto the battlefield, then shuffle." */
const fetchLand = (key: string, types: string[]) => vintageCard(key, {
  activated: [{
    text: `{T}, Pay 1 life, Sacrifice this land: Search your library for ${types.length ? `a ${types.join(' or ')} card` : 'a basic land card'}, put it onto the battlefield, then shuffle.`,
    cost: { tap: true, payLife: 1, sacrificeSelf: true },
    resolve: (c) => void fetchCard(c, `Search for ${types.length ? `a ${types.join(' or ')} card` : 'a basic land card'}`,
      (o) => types.length ? (getDef(o.def).subtypes ?? []).some((t) => types.includes(t)) : isBasicLand(o), 'battlefield'),
  }],
});
/** "As this land enters, you may pay 2 life. If you don't, it enters tapped." */
const shock = (key: string) => vintageCard(key, {
  asEnters: (c) => {
    const pay = c.s.players[c.controller].life >= 2 && c.ask<boolean>(c.controller, { kind: 'yesno', prompt: `Pay 2 life so ${getDef(c.s.objects[c.sourceId].def).name} enters untapped?` });
    if (pay) { loseLife(c.s, c.controller, 2); log(c.s, `${c.s.players[c.controller].name} pays 2 life`); } else c.s.objects[c.sourceId].tapped = true;
  },
});
/** "This land enters tapped unless you control two or fewer other lands." */
const fastLand = (key: string) => vintageCard(key, { entersTapped: (s, p) => landsOf(s, p).length > 2 });
/** Enters tapped; when it enters, surveil 1. */
const surveilLand = (key: string) => vintageCard(key, { entersTapped: true, triggers: [etb('When this land enters, surveil 1.', (c) => surveil(c, 1))] });
/** Enters tapped; cycling {3}. */
const triome = (key: string) => vintageCard(key, { entersTapped: true, activated: [cycling('{3}')] });
/** "{T}: Add {A}. / {T}: Add {B}. Activate only if you control a [X] or a [Y]." */
const verge = (key: string, second: string, types: string[]) => vintageCard(key, {
  activated: [{
    text: `{T}: Add {${second}}. Activate only if you control a ${types.join(' or a ')}.`, cost: { tap: true },
    mana: { produce: [second as never] }, condition: (s, self) => controlsSubtype(s, self.controller, ...types),
  }],
});
/** Horizon lands: "{T}, Pay 1 life: Add {A} or {B}. / {1}, {T}, Sacrifice this land: Draw a card." */
const horizon = (key: string) => vintageCard(key, {
  activated: [{ text: '{1}, {T}, Sacrifice this land: Draw a card.', cost: { mana: '{1}', tap: true, sacrificeSelf: true }, resolve: (c) => draw(c.s, c.controller) }],
});
/** "This land enters tapped unless you control a [type]." */
const checkLand = (key: string, type: string, more: Parameters<typeof vintageCard>[1] = {}) =>
  vintageCard(key, { entersTapped: (s, p) => !controlsSubtype(s, p, type), ...more });

const destroyLand = (text: string, pred: (s: GameState, o: GameObject) => boolean): ActivatedDef => ({
  text, cost: { tap: true, sacrificeSelf: true },
  targets: [T.where(text.includes('nonbasic') ? 'Target nonbasic land' : 'Target land', pred)],
  resolve: (c) => { const id = firstObj(c); if (id !== undefined) destroy(c.s, id); },
});

/** Channel — {cost}, discard this card: ... */
const channel = (cost: string, text: string, more: Partial<ActivatedDef>, resolve: (c: Ctx) => void): ActivatedDef => ({
  text: `Channel — ${cost}, Discard this card: ${text}`, zone: 'hand', cost: { mana: cost, discardSelf: true }, resolve, ...more,
});

export const LANDS: CardDef[] = [
  // Original duals and basic-typed lands with nothing but mana.
  ...['lea-277', 'cei-279', 'lea-279', 'lea-280', 'lea-281', 'lea-282', 'lea-283', 'lea-284', 'lea-285', 'leb-287', 'mrd-283'].map((k) => vintageCard(k)),
  fetchLand('zen-211', ['Mountain', 'Plains']), fetchLand('ons-313', ['Swamp', 'Mountain']), fetchLand('ons-316', ['Plains', 'Island']),
  fetchLand('zen-219', ['Plains', 'Swamp']), fetchLand('zen-220', ['Forest', 'Island']), fetchLand('ons-321', ['Island', 'Swamp']),
  fetchLand('zen-223', ['Island', 'Mountain']), fetchLand('zen-229', ['Swamp', 'Forest']), fetchLand('ons-328', ['Forest', 'Plains']),
  fetchLand('ons-330', ['Mountain', 'Forest']), fetchLand('mh1-244', []),
  ...['dis-171', 'dis-172', 'gpt-157', 'dis-174', 'rav-279', 'rav-280', 'gpt-164', 'gpt-165', 'rav-284', 'rav-286'].map(shock),
  ...['som-224', 'kld-243', 'kld-244', 'kld-245', 'som-225', 'otc-281', 'kld-246', 'som-228', 'som-229', 'kld-249'].map(fastLand),
  ...['mkm-259', 'mkm-260', 'mkm-262', 'mkm-263', 'mkm-264', 'mkm-266', 'mkm-268', 'mkm-269', 'mkm-270', 'mkm-271'].map(surveilLand),
  ...['iko-248', 'snc-250', 'iko-250', 'snc-254', 'iko-251', 'iko-253', 'snc-257', 'snc-260', 'iko-259', 'snc-261'].map(triome),
  verge('dsk-256', 'R', ['Swamp', 'Mountain']), verge('dft-250', 'W', ['Plains', 'Swamp']), verge('dft-260', 'U', ['Island', 'Mountain']),
  verge('dsk-270', 'G', ['Mountain', 'Forest']), verge('dft-268', 'B', ['Swamp', 'Forest']),
  ...['mh1-238', 'fut-177', 'mh1-243', 'mh1-247', 'mh1-249'].map(horizon),
  vintageCard('tmp-315', { // Ancient Tomb
    activated: [{ text: '{T}: Add {C}{C}. This land deals 2 damage to you.', cost: { tap: true }, mana: { produce: ['C'], fixed: { C: 2 }, after: selfDamage(2) } }],
  }),
  vintageCard('tmc-62', { // City of Brass ("{T}: Add one mana of any color." is parsed from its text)
    triggers: [{ text: 'Whenever this land becomes tapped, it deals 1 damage to you.',
      on: (_s, e, self) => e.kind === 'tapped' && e.id === self.id,
      resolve: (c) => void dealDamage(c.s, srcSnap(c), { kind: 'player', id: c.controller }, 1) }],
  }),
  vintageCard('jou-163'), // Mana Confluence
  vintageCard('exo-143', { // City of Traitors
    triggers: [{
      text: 'When you play another land, sacrifice this land.',
      on: (s, e, self) => e.kind === 'zoneChange' && e.from === 'hand' && e.to === 'battlefield' && e.newId !== null && e.newId !== self.id
        && s.objects[e.newId]?.controller === self.controller && e.obj.types.includes('Land'),
      resolve: (c) => { if (exists(c.s, c.sourceId, 'battlefield')) sacrifice(c.s, c.sourceId); },
    }],
  }),
  vintageCard('usg-321', { // Gaea's Cradle
    activated: [{ text: '{T}: Add {G} for each creature you control.', cost: { tap: true }, mana: { produce: ['G'], amount: (s, self) => creaturesOf(s, self.controller).length } }],
  }),
  vintageCard('usg-330', { // Tolarian Academy
    activated: [{ text: '{T}: Add {U} for each artifact you control.', cost: { tap: true }, mana: { produce: ['U'], amount: (s, self) => s.battlefield.filter((id) => s.objects[id].controller === self.controller && chars(s, s.objects[id]).types.includes('Artifact')).length } }],
  }),
  vintageCard('atq-81', { // Mishra's Workshop
    activated: [{ text: '{T}: Add {C}{C}{C}. Spend this mana only to cast artifact spells.', cost: { tap: true }, mana: { produce: ['C'], amount: 3, restrict: 'artifact' } }],
  }),
  vintageCard('arn-76', { // Library of Alexandria
    activated: [{ text: '{T}: Draw a card. Activate only if you have exactly seven cards in hand.', cost: { tap: true }, condition: (s, self) => s.players[self.controller].hand.length === 7, resolve: (c) => draw(c.s, c.controller) }],
  }),
  vintageCard('atq-82a', { activated: [destroyLand('{T}, Sacrifice this land: Destroy target land.', (s, o) => hasType(o, 'Land'))] }), // Strip Mine
  vintageCard('tmp-330', { activated: [destroyLand('{T}, Sacrifice this land: Destroy target nonbasic land.', (s, o) => hasType(o, 'Land') && !isBasicLand(o))] }), // Wasteland
  vintageCard('leg-303', { // Karakas
    activated: [{
      text: "{T}: Return target legendary creature to its owner's hand.", cost: { tap: true },
      targets: [T.where('Target legendary creature', (s, o) => isCreatureObj(s, o) && chars(s, o).supertypes.includes('Legendary'))],
      resolve: (c) => { const id = firstObj(c); if (id !== undefined) bounce(c.s, id); },
    }],
  }),
  vintageCard('dmr-455', { // Gemstone Mine
    entersWithCounters: { mining: 3 },
    activated: [{
      text: '{T}, Remove a mining counter from this land: Add one mana of any color. If there are no mining counters on this land, sacrifice it.',
      cost: { tap: true, removeCounter: { counter: 'mining', count: 1 } },
      mana: { produce: 'any', after: (s, self) => { if (!(s.objects[self.id]?.counters.mining ?? 0)) sacrifice(s, self.id); } },
    }],
  }),
  vintageCard('fic-430', { // Sunken Ruins
    activated: [{ text: '{U/B}, {T}: Add {U}{U}, {U}{B}, or {B}{B}.', cost: { mana: '{U/B}', tap: true }, mana: { produce: ['U', 'B'], pair: true } }],
  }),
  vintageCard('fin-289', { // Starting Town
    entersTapped: (s) => Math.ceil(s.turn / 2) > 3,
    activated: [{ text: '{T}, Pay 1 life: Add one mana of any color.', cost: { tap: true, payLife: 1 }, mana: { produce: 'any' } }],
  }),
  checkLand('tla-386', 'Basic', { // Abandoned Air Temple ("unless you control a basic land")
    entersTapped: (s, p) => !landsOf(s, p).some((id) => isBasicLand(s.objects[id])),
    activated: [{ text: '{3}{W}, {T}: Put a +1/+1 counter on each creature you control.', cost: { mana: '{3}{W}', tap: true }, resolve: (c) => { for (const id of creaturesOf(c.s, c.controller)) addCounters(c.s, id, '+1/+1', 1); } }],
  }),
  vintageCard('neo-266', { // Boseiju, Who Endures
    activated: [channel('{1}{G}', 'Destroy target artifact, enchantment, or nonbasic land an opponent controls. That player may search their library for a land card with a basic land type, put it onto the battlefield, then shuffle.', {
      targets: [T.where('Target artifact, enchantment, or nonbasic land an opponent controls', (s, o, c) => o.controller !== c
        && (hasType(o, 'Artifact') || hasType(o, 'Enchantment') || (hasType(o, 'Land') && !isBasicLand(o))))],
    }, (c) => {
      const id = firstObj(c);
      if (id === undefined) return;
      const p = obj(c.s, id).controller;
      destroy(c.s, id);
      if (!c.ask<boolean>(p, { kind: 'yesno', prompt: 'Search your library for a land card with a basic land type?' })) return;
      void fetchCard({ ...c, controller: p }, 'Search for a land card with a basic land type', (o) => hasType(o, 'Land') && (getDef(o.def).subtypes ?? []).some((t) => ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(t)), 'battlefield');
    })],
  }),
  vintageCard('neo-271', { // Otawara, Soaring City
    activated: [channel('{3}{U}', "Return target artifact, creature, enchantment, or planeswalker to its owner's hand. This ability costs {1} less to activate for each legendary creature you control.", {
      costReduction: (s, self) => creaturesOf(s, self.owner).filter((id) => chars(s, s.objects[id]).supertypes.includes('Legendary')).length,
      targets: [T.where('Target artifact, creature, enchantment, or planeswalker', (s, o) => ['Artifact', 'Creature', 'Enchantment', 'Planeswalker'].some((t) => chars(s, o).types.includes(t as never)))],
    }, (c) => { const id = firstObj(c); if (id !== undefined) bounce(c.s, id); })],
  }),
];

// Only cube cards belong here (the batch is keyed off the cube list).
const cube = new Set(VINTAGE_KEYS);
for (const d of LANDS) if (!cube.has(d.key)) throw new Error(`${d.key} isn't in the vintage cube`);
register(...LANDS);
