// Vintage cube instants and sorceries (first batch): counterspells, removal, tutors, discard, draw and wheels.
import type { CardDef, Ctx, ModeDef, TargetSpec } from '../../engine/def';
import {
  addCounters, addMana, creaturesOf, dealDamage, destroy, discard, draw, exile, firstObj, firstPlayer, gainLife, loseLife, makeTokens,
  orderForTop, pump, sacrifice, scry, searchLibrary, stackItemFor, T, untap,
} from '../../engine/effects';
import { getDef, register, registerSpecial } from '../../engine/registry';
import { randInt, shuffle } from '../../engine/rng';
import { chars, exists, hasKw, log, moveObject, obj, opponent } from '../../engine/state';
import type { GameObject, GameState, ObjId, PlayerId } from '../../engine/types';
import { bounce, counterTargetSpell, counterUnlessPays, cycling, drawDiscard, fetchCard, hasType, isBasicLand, isCreatureObj, lookAndTake, mvOf, payLifeOrTapped, srcSnap, TT, typecycling } from '../lib';
import { vintageCard } from './index';

const isType = (s: GameState, o: GameObject, ...types: string[]) => chars(s, o).types.some((t) => types.includes(t));
const creatureOrWalker = (prompt = 'Target creature or planeswalker') => T.where(prompt, (s, o) => isType(s, o, 'Creature', 'Planeswalker'));
const nonland = (prompt = 'Target nonland permanent', pred: (s: GameState, o: GameObject, c: PlayerId) => boolean = () => true) =>
  T.where(prompt, (s, o, c) => !isType(s, o, 'Land') && pred(s, o, c));
const withFirst = (f: (c: Ctx, id: ObjId) => void) => (c: Ctx) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) f(c, id); };
const damage = (n: number) => (c: Ctx) => { const t = c.targets[0]?.[0]; if (t) dealDamage(c.s, srcSnap(c), t, n); };
const spell = (targets: TargetSpec[], resolve: (c: Ctx) => void): CardDef['spell'] => ({ targets, resolve });
const kill = withFirst((c, id) => destroy(c.s, id));

/** Counter target spell, putting it somewhere other than the graveyard (Memory Lapse, Remand, No More Lies). */
function counterTo(c: Ctx, where: 'top' | 'hand' | 'exile'): void {
  const id = firstObj(c);
  const it = id !== undefined ? stackItemFor(c.s, id) : undefined;
  if (!it) return;
  if (hasKw(c.s, obj(c.s, id!), "can't be countered")) return;
  c.s.stack.splice(c.s.stack.indexOf(it), 1);
  if (it.extra?.flashback) { moveObject(c.s, id!, 'exile'); return; }
  log(c.s, `${getDef(it.def).name} is countered${where === 'top' ? ' and put on top of its library' : where === 'hand' ? ' and returned to its hand' : ' and exiled'}`);
  moveObject(c.s, id!, where === 'top' ? 'library' : where, where === 'top' ? { position: 'top' } : {});
}
/** "Counter target spell unless its controller pays {n}. If countered this way, exile it." */
function counterUnlessPaysExile(c: Ctx, n: number): void {
  const id = firstObj(c);
  if (id === undefined || !c.s.objects[id]) return;
  const { owner, def } = obj(c.s, id);
  counterUnlessPays(c, n);
  if (stackItemFor(c.s, id)) return; // paid
  const gy = c.s.players[owner].graveyard;
  const last = gy[gy.length - 1];
  if (last !== undefined && c.s.objects[last].def === def) moveObject(c.s, last, 'exile');
}

/** Reveal a player's hand; the caster picks a card matching `pred` to discard. */
function pickDiscard(c: Ctx, p: PlayerId, pred: (o: GameObject) => boolean, prompt: string): void {
  const hand = [...c.s.players[p].hand];
  const ok = hand.filter((id) => pred(c.s.objects[id]));
  const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt, options: ok, min: ok.length ? 1 : 0, max: ok.length ? 1 : 0, reveal: hand });
  for (const id of pick) discard(c.s, id);
}
/** Discard n cards at random. */
function randomDiscard(s: GameState, p: PlayerId, n: number): void {
  for (let i = 0; i < n && s.players[p].hand.length; i++) discard(s, s.players[p].hand[randInt(s, s.players[p].hand.length)]);
}
/** Put n cards from your hand on top of your library one at a time (the last chosen ends up on top). */
function putBack(c: Ctx, n: number): void {
  const hand = c.s.players[c.controller].hand;
  const k = Math.min(n, hand.length);
  if (!k) return;
  const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: `Put ${k} card${k === 1 ? '' : 's'} from your hand on top of your library (last = top)`, options: [...hand], min: k, max: k });
  for (const id of pick) moveObject(c.s, id, 'library', { position: 'top' });
}
/** Search for a card and put it somewhere. */
/** `reveal`: the card says to reveal it, so the log names it. */
function tutor(c: Ctx, pred: (o: GameObject) => boolean, prompt: string, where: 'hand' | 'top' | 'graveyard' | 'battlefield', reveal = false): void {
  if (where === 'graveyard') { const id = searchLibrary(c, c.controller, prompt, pred); if (id !== undefined) moveObject(c.s, id, 'graveyard'); return; }
  const id = fetchCard(c, prompt, pred, where);
  if (reveal && id !== null && c.s.objects[id]) log(c.s, `${c.s.players[c.controller].name} reveals ${getDef(c.s.objects[id].def).name}`);
}
/** Each player shuffles their hand and graveyard into their library, then draws seven (Timetwister). */
function twister(s: GameState): void {
  for (const p of [0, 1] as PlayerId[]) {
    for (const id of [...s.players[p].hand, ...s.players[p].graveyard]) moveObject(s, id, 'library');
    shuffle(s, s.players[p].library);
  }
  for (const p of [0, 1] as PlayerId[]) draw(s, p, 7);
}
/** Destroy (or exile) every creature. */
const wipe = (how: 'destroy' | 'exile') => (c: Ctx) => {
  for (const id of c.s.battlefield.filter((x) => isCreatureObj(c.s, c.s.objects[x]))) (how === 'destroy' ? destroy : exile)(c.s, id);
};
/** "Its controller may search their library for a basic land card, put it onto the battlefield tapped, then shuffle." */
function mayFetchBasic(c: Ctx, p: PlayerId): void {
  if (!c.ask<boolean>(p, { kind: 'yesno', prompt: 'Search your library for a basic land card (it enters tapped)?' })) return;
  void fetchCard({ ...c, controller: p }, 'Search for a basic land card', isBasicLand, 'battlefield-tapped');
}
/** Delirium: four or more card types among cards in your graveyard. */
const delirium = (s: GameState, p: PlayerId) => new Set(s.players[p].graveyard.flatMap((id) => getDef(s.objects[id].def).types)).size >= 4;
const reanimateTo = (c: Ctx, id: ObjId) => moveObject(c.s, id, 'battlefield', { controller: c.controller });

const anyCard = () => true;
const counterSpell: CardDef['spell'] = spell([TT.spell()], (c) => void counterTargetSpell(c));

/** Explore: reveal the top card; a land goes to hand, otherwise a +1/+1 counter and you may put the card into your graveyard. */
export function explore(c: Ctx, id: ObjId): void {
  const top = c.s.players[c.controller].library[0];
  if (top === undefined) { if (exists(c.s, id, 'battlefield')) addCounters(c.s, id, '+1/+1', 1); return; }
  log(c.s, `${c.s.players[c.controller].name} reveals ${getDef(c.s.objects[top].def).name}`);
  if (hasType(c.s.objects[top], 'Land')) { moveObject(c.s, top, 'hand'); return; }
  if (exists(c.s, id, 'battlefield')) addCounters(c.s, id, '+1/+1', 1);
  if (c.ask<boolean>(c.controller, { kind: 'yesno', prompt: `Put ${getDef(c.s.objects[top].def).name} into your graveyard?` })) moveObject(c.s, top, 'graveyard');
}

export const SPELL_TOKENS: CardDef[] = [{
  key: 'token-map', name: 'Map', token: true, colors: [], types: ['Artifact'], subtypes: ['Map'],
  text: '{1}, {T}, Sacrifice this token: Target creature you control explores. Activate only as a sorcery.',
  activated: [{
    text: '{1}, {T}, Sacrifice this token: Target creature you control explores. Activate only as a sorcery.', sorcery: true,
    cost: { mana: '{1}', tap: true, sacrificeSelf: true }, targets: [T.creatureYouControl()],
    resolve: (c) => { const id = firstObj(c); if (id !== undefined) explore(c, id); },
  }],
}];

export const SPELLS: CardDef[] = [
  // ---- counterspells
  vintageCard('lea-54', { spell: counterSpell }), // Counterspell
  vintageCard('sth-36', { spell: spell([TT.spell()], (c) => counterUnlessPays(c, 3)) }), // Mana Leak
  vintageCard('zen-67', { spell: spell([TT.spell('Target noncreature spell', (s, o) => !chars(s, o).types.includes('Creature'))], (c) => counterUnlessPays(c, 2)) }), // Spell Pierce
  vintageCard('ulg-36', { spell: spell([TT.spell()], (c) => counterUnlessPays(c, 2)), activated: [cycling('{2}')] }), // Miscalculation
  vintageCard('hml-32a', { spell: spell([TT.spell()], (c) => counterTo(c, 'top')) }), // Memory Lapse
  vintageCard('rav-63', { spell: spell([TT.spell()], (c) => { counterTo(c, 'hand'); draw(c.s, c.controller); }) }), // Remand
  vintageCard('mkm-221', { spell: spell([TT.spell()], (c) => counterUnlessPaysExile(c, 3)) }), // No More Lies
  vintageCard('ltr-71', { // Stern Scolding
    spell: spell([TT.spell('Target creature spell with power or toughness 2 or less', (s, o) => isCreatureObj(s, o) && (chars(s, o).power <= 2 || chars(s, o).toughness <= 2))], (c) => void counterTargetSpell(c)),
  }),
  vintageCard('leg-65', { // Mana Drain
    spell: spell([TT.spell()], (c) => {
      const id = firstObj(c);
      const mv = id !== undefined ? chars(c.s, obj(c.s, id)).manaValue : 0;
      if (counterTargetSpell(c) && mv > 0) {
        c.s.delayed.push({ at: 'main', controller: c.controller, sourceId: c.sourceId, source: srcSnap(c), special: { name: 'manaDrainMana', data: { n: mv } } });
        log(c.s, `Mana Drain: {C}×${mv} at the beginning of your next main phase`);
      }
    }),
  }),
  vintageCard('lea-169', { spell: { modes: [ // Red Elemental Blast
    { text: 'Counter target blue spell.', targets: [TT.spell('Target blue spell', (s, o) => chars(s, o).colors.includes('U'))], resolve: (c) => void counterTargetSpell(c) },
    { text: 'Destroy target blue permanent.', targets: [T.where('Target blue permanent', (s, o) => chars(s, o).colors.includes('U'))], resolve: kill },
  ] } }),
  vintageCard('mh3-241b', { frontFace: 'mh3-241', asEnters: payLifeOrTapped(3) }), // Soporific Springs (modal back face)
  vintageCard('mh3-241', { // Sink into Stupor
    spell: spell([{
      prompt: 'Target spell or nonland permanent an opponent controls',
      filter: (s, t, c) => t.kind === 'object' && !!s.objects[t.id] && s.objects[t.id].controller !== c
        && ((s.objects[t.id].zone === 'stack' && !!stackItemFor(s, t.id)) || (s.objects[t.id].zone === 'battlefield' && !isType(s, s.objects[t.id], 'Land'))),
    }], (c) => {
      const id = firstObj(c);
      if (id === undefined) return;
      const it = stackItemFor(c.s, id);
      if (it) { c.s.stack.splice(c.s.stack.indexOf(it), 1); moveObject(c.s, id, 'hand'); log(c.s, `${getDef(it.def).name} is returned to its owner's hand`); } else bounce(c.s, id);
    }),
  }),
  // ---- removal
  vintageCard('lea-161', { spell: spell([TT.any()], damage(3)) }), // Lightning Bolt
  vintageCard('zen-119', { // Burst Lightning
    kicker: { cost: '{4}' },
    spell: spell([TT.any()], (c) => damage(c.item?.extra?.kicked ? 4 : 2)(c)),
  }),
  vintageCard('ecl-154', { spell: spell([creatureOrWalker()], damage(4)) }), // Sear
  vintageCard('mh2-145', { spell: spell([creatureOrWalker()], (c) => damage(delirium(c.s, c.controller) ? 6 : 2)(c)) }), // Unholy Heat
  vintageCard('sos-119', { spell: spell([TT.upTo(creatureOrWalker('Up to one target creature or planeswalker'))], (c) => { c.s.turnFlags.noPrevention = true; damage(3)(c); }) }), // Impractical Joke
  vintageCard('hou-83', { spell: { modes: [ // Abrade
    { text: 'Abrade deals 3 damage to target creature.', targets: [T.creature()], resolve: damage(3) },
    { text: 'Destroy target artifact.', targets: [T.where('Target artifact', (s, o) => isType(s, o, 'Artifact'))], resolve: kill },
  ] } }),
  vintageCard('lea-40', { spell: spell([T.creature()], withFirst((c, id) => { const o = obj(c.s, id), p = o.controller, n = Math.max(0, chars(c.s, o).power); exile(c.s, id); gainLife(c.s, p, n); })) }), // Swords to Plowshares
  vintageCard('con-15', { spell: spell([T.creature()], withFirst((c, id) => { const p = obj(c.s, id).controller; exile(c.s, id); mayFetchBasic(c, p); })) }), // Path to Exile
  vintageCard('sos-310', { spell: spell([creatureOrWalker()], withFirst((c, id) => { const p = obj(c.s, id).controller; destroy(c.s, id); mayFetchBasic(c, p); })) }), // Erode
  vintageCard('roe-40', { // Oust
    spell: spell([T.creature()], withFirst((c, id) => {
      const o = obj(c.s, id), p = o.controller, owner = o.owner;
      const n = moveObject(c.s, id, 'library', { position: 'top' });
      if (n !== null) { const lib = c.s.players[owner].library; lib.splice(lib.indexOf(n), 1); lib.splice(Math.min(1, lib.length), 0, n); }
      gainLife(c.s, p, 3);
    })),
  }),
  vintageCard('rtr-141', { keywords: ["can't be countered"], spell: spell([nonland('Target nonland permanent with mana value 3 or less', (s, o) => chars(s, o).manaValue <= 3)], kill) }), // Abrupt Decay
  vintageCard('dmu-89', { spell: spell([T.where('Target creature with total power and toughness 5 or less', (s, o) => isCreatureObj(s, o) && chars(s, o).power + chars(s, o).toughness <= 5)], kill) }), // Cut Down
  vintageCard('mid-107', { spell: spell([T.creature()], (c) => { kill(c); loseLife(c.s, c.controller, 2); }) }), // Infernal Grasp
  vintageCard('apc-126', { spell: spell([T.permanent()], kill) }), // Vindicate
  vintageCard('aer-57', { // Fatal Push
    spell: spell([T.creature()], withFirst((c, id) => {
      const revolt = c.s.turnLog.some((e) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.obj.controller === c.controller);
      if (chars(c.s, obj(c.s, id)).manaValue <= (revolt ? 4 : 2)) destroy(c.s, id);
    })),
  }),
  vintageCard('lci-14', { spell: spell([T.where('Target creature, enchantment, or planeswalker', (s, o) => isType(s, o, 'Creature', 'Enchantment', 'Planeswalker'))], withFirst((c, id) => { // Get Lost
    const p = obj(c.s, id).controller;
    destroy(c.s, id);
    makeTokens(c.s, 'token-map', p, 2);
  })) }),
  vintageCard('drc-89', { // Damn
    altCosts: [{ name: 'overload', cost: '{2}{W}{W}', condition: () => true }],
    spell: {
      targetsFor: (e) => (e.alt === 'overload' ? [] : [T.creature()]),
      resolve: (c) => { if (c.item?.alt === 'overload') wipe('destroy')(c); else kill(c); },
    },
  }),
  vintageCard('plc-85', { spell: { resolve: wipe('destroy') } }), // Damnation
  vintageCard('lea-45', { spell: { resolve: wipe('destroy') } }), // Wrath of God
  vintageCard('c13-96', { // Toxic Deluge
    castingCost: (c) => {
      const max = c.s.players[c.controller].life;
      const x = c.ask<number>(c.controller, { kind: 'option', prompt: 'Toxic Deluge: pay X life', options: Array.from({ length: max + 1 }, (_, i) => String(i)) });
      loseLife(c.s, c.controller, x);
      log(c.s, `${c.s.players[c.controller].name} pays ${x} life`);
      return { x };
    },
    spell: { resolve: (c) => { const x = Number(c.item?.extra?.x ?? 0); pump(c.s, creaturesOf(c.s, 0).concat(creaturesOf(c.s, 1)), -x, -x); } },
  }),
  vintageCard('dmu-183', { // Tear Asunder
    kicker: { cost: '{1}{B}' },
    spell: {
      targetsFor: (e) => [e.kicked ? nonland() : T.where('Target artifact or enchantment', (s, o) => isType(s, o, 'Artifact', 'Enchantment'))],
      resolve: withFirst((c, id) => exile(c.s, id)),
    },
  }),
  vintageCard('fin-164', { spell: { modes: [ // Suplex
    { text: 'Suplex deals 3 damage to target creature. If that creature would die this turn, exile it instead.', targets: [T.creature()], resolve: withFirst((c, id) => {
      const o = obj(c.s, id);
      o.memory = { ...(o.memory ?? {}), exileIfDies: c.s.turn };
      dealDamage(c.s, srcSnap(c), { kind: 'object', id }, 3);
    }) },
    { text: 'Exile target artifact.', targets: [T.where('Target artifact', (s, o) => isType(s, o, 'Artifact'))], resolve: withFirst((c, id) => exile(c.s, id)) },
  ] } }),
  vintageCard('fra-155', { spell: { modes: [ // Theorix Charm
    { text: 'Counter target noncreature spell unless its controller pays {2}.', targets: [TT.spell('Target noncreature spell', (s, o) => !chars(s, o).types.includes('Creature'))], resolve: (c) => counterUnlessPays(c, 2) },
    { text: 'Target creature gets -2/-2 until end of turn.', targets: [T.creature()], resolve: withFirst((c, id) => pump(c.s, [id], -2, -2)) },
    { text: 'Mill three cards, then draw a card.', resolve: (c) => { for (const id of c.s.players[c.controller].library.slice(0, 3)) moveObject(c.s, id, 'graveyard'); draw(c.s, c.controller); } },
  ] as ModeDef[] } }),
  // ---- discard
  vintageCard('usg-132', { spell: spell([T.opponent()], (c) => pickDiscard(c, firstPlayer(c) ?? opponent(c.controller), (o) => !hasType(o, 'Creature') && !hasType(o, 'Land'), 'Choose a noncreature, nonland card to discard')) }), // Duress
  vintageCard('lrw-145', { spell: spell([T.player()], (c) => { pickDiscard(c, firstPlayer(c) ?? opponent(c.controller), (o) => !hasType(o, 'Land'), 'Choose a nonland card to discard'); loseLife(c.s, c.controller, 2); }) }), // Thoughtseize
  vintageCard('md1-4', { spell: spell([T.player()], (c) => pickDiscard(c, firstPlayer(c) ?? opponent(c.controller), (o) => !hasType(o, 'Land') && mvOf(o.def) <= 3, 'Choose a nonland card with mana value 3 or less to discard')) }), // Inquisition of Kozilek
  vintageCard('fem-38a', { spell: spell([T.player()], (c) => randomDiscard(c.s, firstPlayer(c) ?? opponent(c.controller), 2)) }), // Hymn to Tourach
  vintageCard('lea-115', { spell: spell([T.player()], (c) => randomDiscard(c.s, firstPlayer(c) ?? opponent(c.controller), Number(c.item?.extra?.x ?? 0))) }), // Mind Twist
  // ---- tutors
  vintageCard('lea-104', { spell: { resolve: (c) => tutor(c, anyCard, 'Search for a card', 'hand') } }), // Demonic Tutor
  vintageCard('vis-72', { spell: { resolve: (c) => { tutor(c, anyCard, 'Search for a card to put on top', 'top'); loseLife(c.s, c.controller, 2); } } }), // Vampiric Tutor
  vintageCard('ptk-78', { spell: { resolve: (c) => { tutor(c, anyCard, 'Search for a card to put on top', 'top'); loseLife(c.s, c.controller, 2); } } }), // Imperial Seal
  vintageCard('mir-14', { spell: { resolve: (c) => tutor(c, (o) => hasType(o, 'Artifact') || hasType(o, 'Enchantment'), 'Search for an artifact or enchantment card to put on top', 'top', true) } }), // Enlightened Tutor
  vintageCard('mir-80', { spell: { resolve: (c) => tutor(c, (o) => hasType(o, 'Instant') || hasType(o, 'Sorcery'), 'Search for an instant or sorcery card to put on top', 'top', true) } }), // Mystical Tutor
  vintageCard('ody-132', { spell: { resolve: (c) => tutor(c, anyCard, 'Search for a card to put into your graveyard', 'graveyard') } }), // Entomb
  vintageCard('ulg-45', { // Tinker
    additionalCost: { sacrifice: { count: 1, prompt: 'Sacrifice an artifact', filter: (s, o) => isType(s, o, 'Artifact') } },
    spell: { resolve: (c) => tutor(c, (o) => hasType(o, 'Artifact'), 'Search for an artifact card to put onto the battlefield', 'battlefield') },
  }),
  vintageCard('vis-114', { // Natural Order
    additionalCost: { sacrifice: { count: 1, prompt: 'Sacrifice a green creature', filter: (s, o) => isCreatureObj(s, o) && chars(s, o).colors.includes('G') } },
    spell: { resolve: (c) => tutor(c, (o) => hasType(o, 'Creature') && defIsGreen(o), 'Search for a green creature card', 'battlefield') },
  }),
  vintageCard('mbs-81', { // Green Sun's Zenith
    spell: { resolve: (c) => {
      const x = Number(c.item?.extra?.x ?? 0);
      tutor(c, (o) => hasType(o, 'Creature') && defIsGreen(o) && mvOf(o.def) <= x, `Search for a green creature card with mana value ${x} or less`, 'battlefield');
      // "Shuffle Green Sun's Zenith into its owner's library." (a copy just ceases to exist instead)
      if (!c.item?.extra?.copy && exists(c.s, c.sourceId, 'stack')) {
        const owner = c.s.objects[c.sourceId].owner;
        moveObject(c.s, c.sourceId, 'library');
        shuffle(c.s, c.s.players[owner].library);
      }
    } },
  }),
  // ---- draw and selection
  vintageCard('lea-47', { spell: spell([T.player()], (c) => draw(c.s, firstPlayer(c) ?? c.controller, 3)) }), // Ancestral Recall
  vintageCard('ice-61', { spell: { resolve: (c) => { draw(c.s, c.controller, 3); putBack(c, 2); } } }), // Brainstorm
  vintageCard('mh3-399', { spell: { resolve: (c) => { draw(c.s, c.controller, 4); putBack(c, 2); } } }), // Brainsurge
  vintageCard('lrw-79', { spell: { resolve: (c) => { // Ponder
    const top = c.s.players[c.controller].library.slice(0, 3);
    if (c.ask<number>(c.controller, { kind: 'option', prompt: 'Ponder: keep the top three in an order, or shuffle?', options: ['Put them back in any order', 'Shuffle your library'], reveal: top }) === 1) shuffle(c.s, c.s.players[c.controller].library);
    else if (top.length > 1) {
      const order = orderForTop(c, top, undefined, true);
      const lib = c.s.players[c.controller].library;
      lib.splice(0, top.length, ...order);
    }
    draw(c.s, c.controller);
  } } }),
  vintageCard('m11-70', { spell: { resolve: (c) => { scry(c, 2); draw(c.s, c.controller); } } }), // Preordain
  vintageCard('5dn-55', { spell: { resolve: (c) => { draw(c.s, c.controller, 2); loseLife(c.s, c.controller, 2); } } }), // Night's Whisper
  vintageCard('dka-87', { flashback: '{2}{R}', spell: { resolve: (c) => drawDiscard(c, 2, 2) } }), // Faithless Looting
  vintageCard('ulg-32', { spell: { resolve: (c) => { // Frantic Search
    drawDiscard(c, 2, 2);
    const tapped = c.s.battlefield.filter((id) => c.s.objects[id].controller === c.controller && c.s.objects[id].tapped && hasType(c.s.objects[id], 'Land'));
    const pick = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Untap up to three lands', options: tapped, min: 0, max: Math.min(3, tapped.length) });
    for (const id of pick) untap(c.s, id);
  } } }),
  vintageCard('dft-67', { spell: { resolve: (c) => void lookAndTake(c, 5, anyCard, 'Put two of them into your hand', 2, 'ordered-bottom', true) } }), // Stock Up
  vintageCard('ltr-60', { spell: { resolve: (c) => draw(c.s, c.controller, 3) }, activated: [typecycling('Islandcycling', '{1}', (o) => (getDef(o.def).subtypes ?? []).includes('Island'))] }), // Lórien Revealed
  vintageCard('soc-205', { delve: true, spell: { resolve: (c) => draw(c.s, c.controller, 3) } }), // Treasure Cruise
  vintageCard('sos-358', { spell: spell([TT.any()], (c) => { damage(Number(c.item?.extra?.x ?? 0))(c); drawDiscard(c, 2, 1); }) }), // Traumatic Critique
  vintageCard('shm-211', { spell: { resolve: (c) => { // Manamorphose
    const colors = ['W', 'U', 'B', 'R', 'G'] as const;
    for (let i = 0; i < 2; i++) addMana(c.s, c.controller, colors[c.ask<number>(c.controller, { kind: 'option', prompt: `Manamorphose: choose a color (${i + 1} of 2)`, options: ['White', 'Blue', 'Black', 'Red', 'Green'] })]);
    draw(c.s, c.controller);
  } } }),
  vintageCard('tor-51', { spell: { resolve: (c) => addMana(c.s, c.controller, 'B', c.s.players[c.controller].graveyard.length >= 7 ? 5 : 3) } }), // Cabal Ritual
  // ---- reanimation
  vintageCard('tmp-151', { // Reanimate
    spell: spell([TT.cardInGraveyard('Target creature card in a graveyard', (_s, o) => hasType(o, 'Creature'))], (c) => {
      const id = firstObj(c);
      if (id === undefined) return;
      const mv = mvOf(obj(c.s, id).def);
      reanimateTo(c, id);
      loseLife(c.s, c.controller, mv);
    }),
  }),
  vintageCard('usg-134', { spell: { resolve: (c) => { // Exhume
    const picks: ObjId[] = [];
    for (const p of [c.controller, opponent(c.controller)] as PlayerId[]) {
      const options = c.s.players[p].graveyard.filter((id) => hasType(c.s.objects[id], 'Creature'));
      const [pick] = c.ask<ObjId[]>(p, { kind: 'objects', prompt: 'Exhume: put a creature card from your graveyard onto the battlefield', options, min: options.length ? 1 : 0, max: options.length ? 1 : 0 });
      if (pick !== undefined) picks.push(pick);
    }
    for (const id of picks) moveObject(c.s, id, 'battlefield', { controller: obj(c.s, id).owner });
  } } }),
  vintageCard('ulg-72', { // Unearth
    spell: spell([TT.cardInGraveyard('Target creature card with mana value 3 or less in your graveyard', (_s, o, ctl) => o.owner === ctl && hasType(o, 'Creature') && mvOf(o.def) <= 3)], (c) => { const id = firstObj(c); if (id !== undefined) reanimateTo(c, id); }),
    activated: [cycling('{2}')],
  }),
  // ---- mass effects
  vintageCard('lea-84', { spell: { resolve: (c) => twister(c.s) } }), // Timetwister
  vintageCard('mh1-46', { flashback: '{2}{U}', spell: { resolve: (c) => twister(c.s) } }), // Echo of Eons
  vintageCard('lea-183', { spell: { resolve: (c) => { // Wheel of Fortune
    for (const p of [0, 1] as PlayerId[]) for (const id of [...c.s.players[p].hand]) discard(c.s, id);
    for (const p of [0, 1] as PlayerId[]) draw(c.s, p, 7);
  } } }),
  vintageCard('ody-113', { spell: { resolve: (c) => { for (const id of [...c.s.battlefield]) bounce(c.s, id); } } }), // Upheaval
  vintageCard('lea-83', { spell: { resolve: (c) => { (c.s.extraTurns ??= []).unshift(c.controller); log(c.s, `${c.s.players[c.controller].name} will take an extra turn`); } } }), // Time Walk
  vintageCard('one-108', { spell: { modes: [ // Sheoldred's Edict
    { text: 'Each opponent sacrifices a nontoken creature of their choice.', resolve: (c) => edict(c, (s, o) => isCreatureObj(s, o) && !o.token) },
    { text: 'Each opponent sacrifices a creature token of their choice.', resolve: (c) => edict(c, (s, o) => isCreatureObj(s, o) && !!o.token) },
    { text: 'Each opponent sacrifices a planeswalker of their choice.', resolve: (c) => edict(c, (s, o) => isType(s, o, 'Planeswalker')) },
  ] } }),
  vintageCard('dka-12', { flashback: '{1}{B}', spell: { resolve: (c) => void makeTokens(c.s, 'token-spirit', c.controller, 2) } }), // Lingering Souls
];

function defIsGreen(o: GameObject): boolean {
  const d = getDef(o.def);
  return (d.colors ?? [...new Set((d.cost ?? '').match(/[WUBRG]/g) ?? [])]).includes('G');
}
function edict(c: Ctx, pred: (s: GameState, o: GameObject) => boolean): void {
  const p = opponent(c.controller);
  const options = c.s.battlefield.filter((id) => c.s.objects[id].controller === p && pred(c.s, c.s.objects[id]));
  const [pick] = c.ask<ObjId[]>(p, { kind: 'objects', prompt: 'Choose a permanent to sacrifice', options, min: options.length ? 1 : 0, max: options.length ? 1 : 0 });
  if (pick !== undefined) sacrifice(c.s, pick);
}

register(...SPELL_TOKENS, ...SPELLS);

// Mana Drain: "At the beginning of your next main phase, add an amount of {C} equal to that spell's mana value."
registerSpecial('manaDrainMana', {
  text: (data) => `Mana Drain: add {C}×${Number(data.n)}`,
  resolve: (c, data) => { c.s.players[c.controller].manaPool.C += Number(data.n); },
});
