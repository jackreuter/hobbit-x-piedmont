// Vintage cube transforming double-faced cards. Each back face is a definition of its own ('<key>b' in
// data-vintage.json); transform() in effects.ts swaps a permanent to its other face, and
// moveObject(..., { transformed: true }) returns a card to the battlefield as its back face.
import type { CardDef, Ctx } from '../../engine/def';
import { addCounters, addMana, atNextEndStep, copyPermanent, dealDamage, discard, draw, firstObj, makeTokens, mayPlayFromExile, pump, sacrifice, stackItemFor, T, transform } from '../../engine/effects';
import { getDef, register } from '../../engine/registry';
import { chars, exists, giveEmblem, log, moveObject, nameOf, obj, opponent, snapshot } from '../../engine/state';
import type { ManaType, ObjId, PlayerId } from '../../engine/types';
import { card, etb, hasSubtype, hasType, investigate, isCreatureObj, loyalty, srcSnap, TT } from '../lib';
import { vintageCard } from './index';

/** A back face: its own definition, which turns back into the front face when it leaves the battlefield. */
const backFace = (key: string, behaviour: Partial<CardDef> = {}): CardDef => card(key, { frontFace: key.slice(0, -1), ...behaviour });

/** "Exile this, then return it to the battlefield transformed under its owner's control." */
function exileReturnTransformed(c: Ctx): void {
  const o = c.s.objects[c.sourceId];
  if (!o || o.zone !== 'battlefield') return;
  const owner = o.owner;
  const n = moveObject(c.s, c.sourceId, 'exile');
  if (n !== null) moveObject(c.s, n, 'battlefield', { controller: owner, transformed: true });
}

const transformSelf = (cost: string, text: string, sorcery = false) => ({
  text, cost: { mana: cost }, sorcery,
  resolve: (c: Ctx) => { if (exists(c.s, c.sourceId, 'battlefield')) transform(c.s, c.sourceId); },
});

const pickColor = (c: Ctx): ManaType => {
  const colors: ManaType[] = ['W', 'U', 'B', 'R', 'G'];
  return colors[c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose a color of mana', options: colors.map((k) => `{${k}}`) })] ?? 'R';
};

export const TRANSFORM_TOKENS: CardDef[] = [
  { key: 'token-goblin-shaman', name: 'Goblin Shaman', token: true, colors: ['R'], types: ['Creature'], subtypes: ['Goblin', 'Shaman'], power: 2, toughness: 2,
    triggers: [{ text: 'Whenever this token attacks, create a Treasure token.', on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id, resolve: (c) => void makeTokens(c.s, 'token-treasure', c.controller) }] },
  { key: 'token-cat-warrior', name: 'Cat Warrior', token: true, colors: ['W'], types: ['Creature'], subtypes: ['Cat', 'Warrior'], power: 2, toughness: 1 },
  { key: 'token-dragon-firebending', name: 'Dragon', token: true, colors: ['R'], types: ['Creature'], subtypes: ['Dragon'], power: 4, toughness: 4, keywords: ['flying'],
    triggers: [{ text: 'Firebending 4 (Whenever this creature attacks, add {R}{R}{R}{R}. This mana lasts until end of combat.)', on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id, resolve: (c) => addMana(c.s, c.controller, 'R', 4) }] },
];

const firebending4 = { text: 'Firebending 4 (Whenever this creature attacks, add {R}{R}{R}{R}. This mana lasts until end of combat.)', on: (_s: unknown, e: { kind: string; attacker?: number }, self: { id: number }) => e.kind === 'attacks' && e.attacker === self.id, resolve: (c: Ctx) => addMana(c.s, c.controller, 'R', 4) };

export const TRANSFORM: CardDef[] = [
  // Ulvenwald Oddity // Ulvenwald Behemoth
  vintageCard('vow-225', { activated: [transformSelf('{5}{G}{G}', '{5}{G}{G}: Transform this creature.')] }),
  backFace('vow-225b', {
    keywords: ['trample', 'haste'],
    statics: [{ text: 'Other creatures you control get +1/+1 and have trample and haste.', layer: '7c', affects: (s, self, o) => o.id !== self.id && o.controller === self.controller && isCreatureObj(s, o), apply: (c) => { c.power += 1; c.toughness += 1; c.keywords.add('trample'); c.keywords.add('haste'); } }],
  }),
  // Concealing Curtains // Revealing Eye
  vintageCard('vow-101', { activated: [transformSelf('{2}{B}', '{2}{B}: Transform this creature. Activate only as a sorcery.', true)] }),
  backFace('vow-101b', {
    keywords: ['menace'],
    triggers: [{
      text: 'When this creature transforms into Revealing Eye, target opponent reveals their hand. You may choose a nonland card from it. If you do, that player discards that card, then draws a card.',
      on: (_s, e, self) => e.kind === 'transform' && e.obj === self.id && e.to === 'vow-101b', targets: [T.opponent()],
      resolve: (c) => {
        const t = c.targets[0]?.[0];
        const p = t?.kind === 'player' ? t.id : opponent(c.controller);
        const hand = c.s.players[p].hand;
        const options = hand.filter((id) => !hasType(c.s.objects[id], 'Land'));
        const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'You may choose a nonland card for them to discard', options, min: 0, max: Math.min(1, options.length), reveal: [...hand] });
        if (pick === undefined) return;
        discard(c.s, pick);
        draw(c.s, p, 1);
      },
    }],
  }),
  // Fable of the Mirror-Breaker // Reflection of Kiki-Jiki
  vintageCard('neo-141', {
    saga: [
      { at: [1], text: 'Create a 2/2 red Goblin Shaman creature token with "Whenever this token attacks, create a Treasure token."', resolve: (c) => void makeTokens(c.s, 'token-goblin-shaman', c.controller) },
      { at: [2], text: 'You may discard up to two cards. If you do, draw that many cards.', resolve: (c) => {
        const hand = c.s.players[c.controller].hand;
        const picked = hand.length ? c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Discard up to two cards, then draw that many', options: [...hand], min: 0, max: Math.min(2, hand.length) }) : [];
        for (const id of picked) discard(c.s, id);
        if (picked.length) draw(c.s, c.controller, picked.length);
      } },
      { at: [3], text: 'Exile this Saga, then return it to the battlefield transformed under your control.', resolve: exileReturnTransformed },
    ],
  }),
  backFace('neo-141b', {
    activated: [{
      text: "{1}, {T}: Create a token that's a copy of another target nonlegendary creature you control, except it has haste. Sacrifice it at the beginning of the next end step.",
      cost: { mana: '{1}', tap: true },
      targets: [T.where('Another target nonlegendary creature you control', (s, o, p, src) => o.id !== src && o.controller === p && isCreatureObj(s, o) && !chars(s, o).supertypes.includes('Legendary'))],
      resolve: (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'battlefield')) return;
        for (const t of copyPermanent(c.s, snapshot(c.s, obj(c.s, id)), c.controller)) {
          c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs: [t], keywords: ['haste'], until: 'eot', timestamp: c.s.timestamp++ });
          atNextEndStep(c, { name: 'sneakAttackSacrifice', data: { id: t } });
        }
      },
    }],
  }),
  // The Legend of Roku // Avatar Roku
  vintageCard('tla-145', {
    saga: [
      { at: [1], text: 'Exile the top three cards of your library. Until the end of your next turn, you may play those cards.', resolve: (c) => {
        const until = c.s.turn + (c.s.active === c.controller ? 2 : 1);
        for (const id of c.s.players[c.controller].library.slice(0, 3)) { const n = moveObject(c.s, id, 'exile'); if (n !== null) mayPlayFromExile(c.s, n, c.controller, until); }
      } },
      { at: [2], text: 'Add one mana of any color.', resolve: (c) => addMana(c.s, c.controller, pickColor(c)) },
      { at: [3], text: 'Exile this Saga, then return it to the battlefield transformed under your control.', resolve: exileReturnTransformed },
    ],
  }),
  backFace('tla-145b', {
    triggers: [firebending4 as never],
    activated: [{ text: '{8}: Create a 4/4 red Dragon creature token with flying and firebending 4.', cost: { mana: '{8}' }, resolve: (c) => void makeTokens(c.s, 'token-dragon-firebending', c.controller) }],
  }),
  // Ajani, Nacatl Pariah // Ajani, Nacatl Avenger
  vintageCard('mh3-237', {
    triggers: [
      etb('When Ajani enters, create a 2/1 white Cat Warrior creature token.', (c) => void makeTokens(c.s, 'token-cat-warrior', c.controller)),
      {
        text: "Whenever one or more other Cats you control die, you may exile Ajani, then return him to the battlefield transformed under his owner's control.",
        oneOrMore: true, optional: 'Exile Ajani and return him transformed?',
        on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id !== self.id && e.obj.controller === self.controller && (e.obj.subtypes ?? []).includes('Cat'),
        resolve: exileReturnTransformed,
      },
    ],
  }),
  backFace('mh3-237b', {
    activated: [
      loyalty(2, 'Put a +1/+1 counter on each Cat you control.', (c) => { for (const id of c.s.battlefield) { const o = c.s.objects[id]; if (o.controller === c.controller && isCreatureObj(c.s, o) && hasSubtype(o, 'Cat')) addCounters(c.s, id, '+1/+1', 1); } }),
      loyalty(0, 'Create a 2/1 white Cat Warrior creature token. When you do, if you control a red permanent other than Ajani, he deals damage equal to the number of creatures you control to any target.', (c) => {
        makeTokens(c.s, 'token-cat-warrior', c.controller);
        const red = c.s.battlefield.some((id) => id !== c.sourceId && c.s.objects[id].controller === c.controller && chars(c.s, c.s.objects[id]).colors.includes('R'));
        const t = c.targets[0]?.[0];
        if (red && t) dealDamage(c.s, srcSnap(c), t, c.s.battlefield.filter((id) => c.s.objects[id].controller === c.controller && isCreatureObj(c.s, c.s.objects[id])).length);
      }, { targets: [{ ...TT.any('Any target (if you control another red permanent)'), min: 0, max: 1 }] }),
      loyalty(-4, 'Each opponent chooses an artifact, a creature, an enchantment, and a planeswalker from among the nonland permanents they control, then sacrifices the rest.', (c) => {
        const p: PlayerId = opponent(c.controller);
        const theirs = c.s.battlefield.filter((id) => c.s.objects[id].controller === p && !chars(c.s, c.s.objects[id]).types.includes('Land'));
        const keep = new Set<ObjId>();
        for (const type of ['Artifact', 'Creature', 'Enchantment', 'Planeswalker']) {
          const options = theirs.filter((id) => !keep.has(id) && chars(c.s, c.s.objects[id]).types.includes(type as never));
          if (!options.length) continue;
          const [k] = c.ask<ObjId[]>(p, { kind: 'objects', prompt: `Choose ${type === 'Artifact' || type === 'Enchantment' ? 'an' : 'a'} ${type.toLowerCase()} to keep`, options, min: 1, max: 1 });
          if (k !== undefined) keep.add(k);
        }
        for (const id of theirs) if (!keep.has(id) && exists(c.s, id, 'battlefield')) sacrifice(c.s, id);
      }),
    ],
  }),
  // Tamiyo, Inquisitive Student // Tamiyo, Seasoned Scholar
  vintageCard('mh3-242', {
    triggers: [
      { text: 'Whenever Tamiyo attacks, investigate.', on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id, resolve: (c) => void investigate(c.s, c.controller) },
      { text: 'When you draw your third card in a turn, exile Tamiyo, then return her to the battlefield transformed under her owner’s control.',
        on: (s, e, self) => e.kind === 'draw' && e.player === self.controller && s.turnLog.filter((x) => x.kind === 'draw' && x.player === self.controller).length === 3,
        resolve: exileReturnTransformed },
    ],
  }),
  backFace('mh3-242b', {
    // The +2's delayed trigger: a 'watch' on it lasts until your next turn, even if Tamiyo leaves.
    triggers: [{ text: 'Whenever a creature attacks you or a planeswalker you control, it gets -1/-0 until end of turn.', delayedOnly: true,
      on: (s, e, self) => e.kind === 'attacks' && e.controller !== self.controller && (e.at === undefined || s.objects[e.at]?.controller === self.controller),
      resolve: (c) => { if (c.event?.kind === 'attacks' && exists(c.s, c.event.attacker, 'battlefield')) pump(c.s, [c.event.attacker], -1, 0); } }],
    activated: [
      loyalty(2, 'Until your next turn, whenever a creature attacks you or a planeswalker you control, it gets -1/-0 until end of turn.', (c) => {
        c.s.effects.push({ id: c.s.nextId++, kind: 'watch', source: srcSnap(c), def: 'mh3-242b', ability: 0, until: `next:${c.controller}`, timestamp: c.s.timestamp++ });
      }),
      loyalty(-3, 'Return target instant or sorcery card from your graveyard to your hand. If it’s a green card, add one mana of any color.', (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'graveyard')) return;
        const green = (getDef(c.s.objects[id].def).cost ?? '').includes('G');
        moveObject(c.s, id, 'hand');
        if (green) addMana(c.s, c.controller, pickColor(c));
      }, { targets: [TT.cardInGraveyard('Target instant or sorcery card in your graveyard', (_s, o, p) => o.owner === p && getDef(o.def).types.some((t) => t === 'Instant' || t === 'Sorcery'))] }),
      loyalty(-7, 'Draw cards equal to half the number of cards in your library, rounded up. You get an emblem with "You have no maximum hand size."', (c) => {
        draw(c.s, c.controller, Math.ceil(c.s.players[c.controller].library.length / 2));
        giveEmblem(c.s, c.controller, 'emblem-tamiyo-scholar');
      }),
    ],
  }),
  // Jace, Vryn's Prodigy's back face (the front is in creatures.ts).
  backFace('ori-60b', {
    activated: [
      loyalty(1, 'Up to one target creature gets -2/-0 until your next turn.', (c) => {
        const id = firstObj(c);
        if (id !== undefined && exists(c.s, id, 'battlefield')) c.s.effects.push({ id: c.s.nextId++, kind: 'pt', objs: [id], power: -2, toughness: 0, until: `next:${c.controller}`, timestamp: c.s.timestamp++ });
      }, { targets: [{ ...T.creature('Up to one target creature'), min: 0, max: 1 }] }),
      loyalty(-3, 'You may cast target instant or sorcery card from your graveyard this turn. If that spell would be put into your graveyard, exile it instead.', (c) => {
        const id = firstObj(c);
        if (id !== undefined && exists(c.s, id, 'graveyard')) c.s.mayPlay.push({ id, player: c.controller, untilTurn: c.s.turn, exileAfter: true });
      }, { targets: [TT.cardInGraveyard('Target instant or sorcery card in your graveyard', (_s, o, p) => o.owner === p && getDef(o.def).types.some((t) => t === 'Instant' || t === 'Sorcery'))] }),
      loyalty(-9, 'You get an emblem with "Whenever you cast a spell, target opponent mills five cards."', (c) => giveEmblem(c.s, c.controller, 'emblem-jace-telepath')),
    ],
  }),
  // Aang, Swift Savior // Aang and La, Ocean's Fury
  vintageCard('tla-204', {
    triggers: [etb("When Aang enters, airbend up to one other target creature or spell. (Exile it. While it's exiled, its owner may cast it for {2} rather than its mana cost.)", (c) => {
      const id = firstObj(c);
      if (id === undefined || !c.s.objects[id]) return;
      const o = obj(c.s, id), owner = o.owner;
      if (o.zone === 'stack') {
        // A spell: it leaves the stack (a copy just ceases to exist).
        const it = stackItemFor(c.s, id);
        if (!it) return;
        c.s.stack.splice(c.s.stack.indexOf(it), 1);
      } else if (o.zone !== 'battlefield') return;
      const n = moveObject(c.s, id, 'exile');
      if (n !== null && c.s.objects[n]) { c.s.mayPlay.push({ id: n, player: owner, untilTurn: 1e9, costInstead: '{2}' }); log(c.s, `${nameOf(c.s, n)} is airbent: its owner may cast it for {2}`); }
    }, { targets: [{ prompt: 'Up to one other target creature or spell', zone: 'stack', alsoBattlefield: true, min: 0, max: 1,
      filter: (s, t, _p, src) => t.kind === 'object' && t.id !== src && !!s.objects[t.id] && s.objects[t.id].memory?.abilityOf === undefined
        && (s.objects[t.id].zone === 'stack' ? !!stackItemFor(s, t.id) : isCreatureObj(s, s.objects[t.id])) }] })],
    activated: [{ ...transformSelf('{8}', 'Waterbend {8}: Transform Aang. (Your artifacts and creatures can tap to help: each pays for {1}.)'), waterbend: true }],
  }),
  backFace('tla-204b', {
    keywords: ['reach', 'trample'],
    triggers: [{ text: 'Whenever Aang and La attack, put a +1/+1 counter on each tapped creature you control.', on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id,
      resolve: (c) => { for (const id of c.s.battlefield) { const o = c.s.objects[id]; if (o.controller === c.controller && o.tapped && isCreatureObj(c.s, o)) addCounters(c.s, id, '+1/+1', 1); } } }],
  }),
];

register(...TRANSFORM_TOKENS, ...TRANSFORM);
